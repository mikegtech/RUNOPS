"""Provision the account-scoped RUNOPS Omni domain without console side effects."""

import argparse
import hashlib
import json
import os
import re
import stat
import time

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from deploy_target import REGION, ROOT, allow, policy


BINDING = ROOT / ".secrets" / "omni-operator-binding.json"
RECEIPT = ROOT / "private-evidence" / "sprint2-omni.json"
DOMAIN = os.getenv("RUNOPS_OMNI_DOMAIN", "")
SPACE = os.getenv("RUNOPS_OMNI_SPACE", "")
SPACE_ROLE = "runops-sprint2-omni-space-data"
SERVICE_ROLES = (
    "AWSServiceRoleForCloudWatch_Omni",
    "AWSServiceRoleForObservabilityAdmin",
    "AWSServiceRoleForObservabilityAdminTelemetryEnablement",
)


class OmniError(Exception):
    """A fixed diagnostic safe for reporting."""


def read_private(path):
    if path.is_symlink() or path.parent.is_symlink() or stat.S_IMODE(path.stat().st_mode) != 0o600:
        raise OmniError("Private file is not restricted to its owner")
    if path.stat().st_uid != os.getuid():
        raise OmniError("Private file is owned by another principal")
    return json.loads(path.read_text())


def save(receipt, **new):
    receipt.update(new)
    tmp = RECEIPT.with_suffix(".tmp")
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as into:
        json.dump(receipt, into, indent=2)
    tmp.replace(RECEIPT)


def pages(client, method, key, **params):
    call = getattr(client, method)
    found = []
    while True:
        response = call(**params)
        found.extend(response[key])
        if response.get("nextToken"):
            params["nextToken"] = response["nextToken"]
        elif response.get("NextToken"):
            params["NextToken"] = response["NextToken"]
        else:
            return found


def baseline(aws):
    iam = aws("iam")
    seen = []
    for role in SERVICE_ROLES:
        try:
            iam.get_role(RoleName=role)
            seen.append(role)
        except iam.exceptions.NoSuchEntityException:
            pass
    dataset = aws("cloudwatch").get_dataset(DatasetIdentifier="default")
    trace = aws("xray").get_trace_segment_destination()
    integrations = pages(aws("observabilityadmin"), "list_dataset_integrations", "DatasetIntegrationSummaries")
    return {
        "service_roles": seen,
        "dataset": [dataset["Arn"], dataset.get("KmsKeyArn")],
        "trace": [trace["Status"], trace["Destination"]],
        "integrations": sorted(item["Arn"] for item in integrations),
    }


def ensure_baseline(aws, previous):
    if baseline(aws) != previous:
        raise OmniError("Unexpected account-side effect detected. Stop and review the private receipt")


def domain_and_owner(aws, account, owner, receipt):
    sso = aws("sso-admin")
    ident = aws("identitystore")
    instance = owner["identityCenterInstanceArn"]
    user = owner["userId"]
    instances = pages(sso, "list_instances", "Instances")
    if not any(item["InstanceArn"] == instance and item["IdentityStoreId"] == owner["identityStoreId"]
               for item in instances):
        raise OmniError("Owner Identity Center instance is unavailable in the scoped Region")
    if (ident.describe_user(IdentityStoreId=owner["identityStoreId"], UserId=user)["UserId"] != user
            or owner["verifiedAgainstCallerDirectorySession"] is not True):
        raise OmniError("Owner directory binding failed verification")

    omni = aws("cloudwatchomni")
    before = baseline(aws)
    if before["integrations"]:
        raise OmniError("A Dataset integration exists. Stop and review before setup")
    token = hashlib.sha256(f"{account}:{DOMAIN}".encode()).hexdigest()
    domains = pages(omni, "list_domains", "items")
    if "domain_id" not in receipt:
        if domains:
            raise OmniError("An account Omni domain exists outside this receipt")
        configured = omni.create_domain(name=DOMAIN, identityProviders=["IDC"],
            identityProviderConfiguration={"identityCenterConfiguration": {"identityCenterInstanceArn": instance}},
            clientToken=token)
        save(receipt, domain_id=configured["domain"]["domainId"],
             domain_request=configured["ResponseMetadata"]["RequestId"])
        print("Account Omni domain created with Identity Center only", flush=True)
    ensure_baseline(aws, before)
    domain = omni.get_domain(domainId=receipt["domain_id"])["domain"]
    if (domain["name"] != DOMAIN or domain["region"] != REGION or domain["status"] != "ACTIVE"
            or domain["identityProviders"] != ["IDC"]):
        raise OmniError("Omni domain read-back differs from authorized scope")
    app = domain["identityCenterApplicationArn"]
    details = sso.describe_application(ApplicationArn=app)
    if details["InstanceArn"] != instance or details["ApplicationAccount"] != account:
        raise OmniError("Omni Identity Center application does not match the approved account/instance")
    save(receipt, domain_arn=domain["domainArn"], identity_center_application=app)
    assignment = sso.get_application_assignment_configuration(ApplicationArn=app)
    if not assignment["AssignmentRequired"]:
        sso.put_application_assignment_configuration(ApplicationArn=app, AssignmentRequired=True)
    assignments = pages(sso, "list_application_assignments", "ApplicationAssignments", ApplicationArn=app)
    approved = {(assignment["PrincipalType"], assignment["PrincipalId"]) for assignment in assignments}
    if approved - {("USER", user)}:
        raise OmniError("Unexpected principal has access to the isolated application")
    if not approved:
        sso.create_application_assignment(ApplicationArn=app, PrincipalType="USER", PrincipalId=user)
    active = pages(sso, "list_application_assignments", "ApplicationAssignments", ApplicationArn=app)
    if not sso.get_application_assignment_configuration(ApplicationArn=app)["AssignmentRequired"] or [
        (assignment["PrincipalType"], assignment["PrincipalId"]) for assignment in active
    ] != [("USER", user)]:
        raise OmniError("Isolated application must require assignment to exactly the verified owner")
    ensure_baseline(aws, before)
    save(receipt, owner_application_verified=True)
    print("Active Omni domain and exactly one required owner application assignment verified", flush=True)


def create_space(aws, account, owner, receipt):
    if not receipt.get("owner_application_verified"):
        raise OmniError("Owner-only Identity Center application must verify first")
    sso = aws("sso-admin")
    app = receipt["identity_center_application"]
    active = pages(sso, "list_application_assignments", "ApplicationAssignments", ApplicationArn=app)
    if not sso.get_application_assignment_configuration(ApplicationArn=app)["AssignmentRequired"] or [
        (assignment["PrincipalType"], assignment["PrincipalId"]) for assignment in active
    ] != [("USER", owner["userId"])]:
        raise OmniError("Owner-only application access did not read back")
    before = baseline(aws)
    if before["integrations"]:
        raise OmniError("A Dataset integration already exists. Stop and review")
    omni = aws("cloudwatchomni")
    iam = aws("iam")
    same_region = [space for space in pages(omni, "list_spaces", "items")
                   if space["region"] == REGION and space["ownerAccountId"] == account]
    if any(space["spaceId"] != receipt.get("space_id") for space in same_region):
        raise OmniError("An Omni space exists outside this receipt")
    if "space_role" not in receipt:
        trust = policy({"Effect": "Allow", "Principal": {"Service": "cloudwatch.amazonaws.com"},
                        "Action": ["sts:AssumeRole", "sts:TagSession", "sts:SetContext"]})
        role = iam.create_role(RoleName=SPACE_ROLE, AssumeRolePolicyDocument=trust,
                               Tags=[{"Key": "Project", "Value": "RUNOPS"}])["Role"]
        save(receipt, space_role=role["Arn"])
        print("Dedicated Omni space role created", flush=True)
    if iam.get_role(RoleName=SPACE_ROLE)["Role"]["Arn"] != receipt["space_role"]:
        raise OmniError("Space role differs from the private receipt")
    iam.put_role_policy(RoleName=SPACE_ROLE, PolicyName="runops-dataset-read",
        PolicyDocument=policy(allow(["cloudwatch:GetDataset", "cloudwatch:GetMetricData", "cloudwatch:ListMetrics"],
                                    before["dataset"][0])))
    if "space_id" not in receipt:
        token = hashlib.sha256(f"{account}:{SPACE}:{REGION}".encode()).hexdigest()
        configured = omni.create_space(name=SPACE, domainId=receipt["domain_id"],
                                       dataAccessRoleArn=receipt["space_role"], clientToken=token)
        save(receipt, space_id=configured["space"]["spaceId"],
             space_request=configured["ResponseMetadata"]["RequestId"])
        print("Omni space created without forwarding or evaluation setup", flush=True)
    ensure_baseline(aws, before)
    space = omni.get_space(spaceId=receipt["space_id"])["space"]
    if (space["name"] != SPACE or space["region"] != REGION or space["ownerAccountId"] != account
            or space["status"] != "ACTIVE" or space["dataAccessRoleArn"] != receipt["space_role"]):
        raise OmniError("Omni space did not read back in the authorized scope")
    save(receipt, space_arn=space["spaceArn"])
    print("Active Omni space read back. Classify the automatic creator grant before forwarding", flush=True)


def owner_space_access(aws, account, owner, receipt):
    if not receipt.get("owner_application_verified") or not receipt.get("space_arn"):
        raise OmniError("Owner-only application and active Omni space must verify first")
    before = baseline(aws)
    if before["integrations"]:
        raise OmniError("Stop before access remediation while forwarding exists")
    sso = aws("sso-admin")
    app = receipt["identity_center_application"]
    assignments = pages(sso, "list_application_assignments", "ApplicationAssignments", ApplicationArn=app)
    if not sso.get_application_assignment_configuration(ApplicationArn=app)["AssignmentRequired"] or [
        (assignment["PrincipalType"], assignment["PrincipalId"]) for assignment in assignments
    ] != [("USER", owner["userId"])]:
        raise OmniError("Exact owner application assignment did not read back")

    omni = aws("cloudwatchomni")
    iam = aws("iam")
    sts = aws("sts")
    identity = sts.get_caller_identity()
    if ":assumed-role/" not in identity["Arn"]:
        raise OmniError("Expected the verified federated owner session")
    creator = iam.get_role(RoleName=identity["Arn"].split("/")[-2])["Role"]
    scope = {"domainId": receipt["domain_id"], "spaceId": receipt["space_id"]}
    principal = {"principalType": "IDC_USER", "principalId": owner["userId"]}

    def who(grant):
        value = grant["principal"]
        return value["principalType"], value.get("principalId")

    def owner_grant(grant):
        return who(grant) == ("IDC_USER", owner["userId"]) and grant["permission"] == "SPACE_ADMIN"

    def creator_grant(grant):
        kind, value = who(grant)
        return (kind == "IAM_ROLE" and value in (creator["Arn"], creator["RoleId"])
                and grant["grantType"] == "SERVICE_MANAGED" and grant["permission"] == "SPACE_ADMIN")

    def service_agent(grant):
        return who(grant)[0] == "AGENT" and grant["grantType"] == "SERVICE_MANAGED"

    listing = pages(omni, "list_access_grants", "items", **scope)
    if any(not (owner_grant(grant) or creator_grant(grant) or service_agent(grant)) for grant in listing):
        raise OmniError("Unexpected grant outside the approved creator remediation")
    default = [grant for grant in listing if creator_grant(grant)]
    if len(default) > 1:
        raise OmniError("Creator grant is ambiguous")
    if not any(owner_grant(grant) for grant in listing):
        token = hashlib.sha256(f"{account}:{SPACE}:owner".encode()).hexdigest()
        grant = omni.create_access_grant(**scope, name="runops-owner", principal=principal,
                                         permission="SPACE_ADMIN", clientToken=token)
        save(receipt, owner_grant_request=grant["ResponseMetadata"]["RequestId"])
    if sum(owner_grant(grant) for grant in pages(omni, "list_access_grants", "items", **scope)) != 1:
        raise OmniError("Required owner has no unique verified Space Admin grant")
    print("Verified exact owner Space Admin grant before removing the creator grant", flush=True)

    if default:
        grant = default[0]
        arn = grant["grantArn"]
        if not arn.startswith(f"arn:aws:cloudwatch:{REGION}:{account}:access-grant/"):
            raise OmniError("Creator grant ARN differs from the authorized scope")
        role_name = "runops-sprint2-omni-grant-removal"
        trust = policy({"Effect": "Allow", "Principal": {"AWS": creator["Arn"]}, "Action": "sts:AssumeRole",
                        "Condition": {"StringEquals": {"aws:userid": identity["UserId"]}}})
        role = iam.create_role(RoleName=role_name, AssumeRolePolicyDocument=trust,
                               Tags=[{"Key": "Project", "Value": "RUNOPS"}])["Role"]
        installed = False
        try:
            iam.put_role_policy(RoleName=role_name, PolicyName="remove-exact-creator-grant",
                                PolicyDocument=policy(allow("cloudwatch:DeleteAccessGrant", arn)))
            installed = True
            for attempt in range(4):
                try:
                    creds = sts.assume_role(RoleArn=role["Arn"], RoleSessionName="runops-grant-removal",
                                            DurationSeconds=900)["Credentials"]
                    break
                except ClientError as error:
                    if attempt == 3 or error.response.get("Error", {}).get("Code") != "AccessDenied":
                        raise
                    time.sleep(3)
            remover = boto3.client("cloudwatchomni", region_name=REGION, aws_access_key_id=creds["AccessKeyId"],
                aws_secret_access_key=creds["SecretAccessKey"], aws_session_token=creds["SessionToken"])
            try:
                response = remover.delete_access_grant(grantId=grant["grantId"])
            except remover.exceptions.ConflictException as error:
                body = error.response.get("Error", {}).get("Message", "").lower()
                terms = ("last space admin", "service managed", "service-managed", "system managed", "own grant",
                         "own access", "immutable", "cannot be deleted", "not allowed", "use the console")
                categories = [term for term in terms if term in body]
                save(receipt, creator_grant_conflict=categories,
                     creator_grant_conflict_request=error.response["ResponseMetadata"]["RequestId"])
                print("Exact creator grant deletion conflicted. Categories: " + ", ".join(categories), flush=True)
                raise
            save(receipt, creator_grant_removal_request=response["ResponseMetadata"]["RequestId"])
        finally:
            if installed:
                iam.delete_role_policy(RoleName=role_name, PolicyName="remove-exact-creator-grant")
            iam.delete_role(RoleName=role_name)

    grants = pages(omni, "list_access_grants", "items", **scope)
    if sum(owner_grant(grant) for grant in grants) != 1 or any(
        not (owner_grant(grant) or service_agent(grant)) for grant in grants
    ):
        raise OmniError("Owner-only human grants did not read back")
    save(receipt, owner_space_grant_verified=True)
    ensure_baseline(aws, before)
    print("Verified the owner is the sole human Omni grantee. The automatic service agent grant remains", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("domain", "space", "owner"))
    args = parser.parse_args()
    try:
        if not all(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name) and 3 <= len(name) <= 63
                   for name in (DOMAIN, SPACE)):
            raise OmniError("Configure authorized Omni domain and space names in the environment")
        session = boto3.Session(profile_name=os.environ["AWS_PROFILE"], region_name=REGION)
        config = Config(connect_timeout=5, read_timeout=20, retries={"total_max_attempts": 1})

        def aws(service):
            return session.client(service, config=config)

        account = aws("sts").get_caller_identity()["Account"]
        receipt = read_private(RECEIPT) if RECEIPT.exists() else {"account": account, "region": REGION}
        if receipt["account"] != account or receipt["region"] != REGION:
            raise OmniError("Receipt region or account differs from the AWS caller")
        owner = read_private(BINDING)
        operation = {"domain": domain_and_owner, "space": create_space, "owner": owner_space_access}[args.stage]
        operation(aws, account, owner, receipt)
    except OmniError as error:
        print(str(error), flush=True)
        return 1
    except ClientError as error:
        operation = error.operation_name
        code = error.response.get("Error", {}).get("Code")
        allowed = {"AccessDeniedException", "AccessDenied", "ValidationException", "ConflictException",
                   "ResourceNotFoundException", "ServiceQuotaExceededException"}
        print(f"Omni {operation} blocked by {code if code in allowed else 'AWS API error'}", flush=True)
        return 1
    except Exception:
        print("Omni setup blocked by validation or transport", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
