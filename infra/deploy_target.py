"""Provision or probe the fixed synthetic RUNOPS target using the selected AWS profile."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import time
import uuid

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


REGION = "us-east-1"
NAME = "runops_sprint2_target"
ROLE = "runops-sprint2-target-runtime"
POLICY = "runops-sprint2-target"
KEY = "runtime/synthetic-health.zip"
TAGS = {"Project": "RUNOPS", "Purpose": "sprint2-disposable-target"}
ROOT = Path(__file__).resolve().parents[1]
RECEIPT = ROOT / "private-evidence" / "sprint2-target.json"


def policy(*statements):
    return json.dumps({"Version": "2012-10-17", "Statement": list(statements)}, sort_keys=True)


def allow(actions, resource, condition=None):
    value = {"Effect": "Allow", "Action": actions, "Resource": resource}
    if condition:
        value["Condition"] = condition
    return value


def receipt_update(receipt, **values):
    receipt.update(values)
    RECEIPT.parent.mkdir(mode=0o700, exist_ok=True)
    tmp = RECEIPT.with_suffix(".tmp")
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        json.dump(receipt, file, indent=2)
    tmp.replace(RECEIPT)


def event(message):
    print(message, flush=True)


def configure_role(iam, account, artifact_arn, log_group=None):
    # The control plane's role assumption check needs the documented regional scope.
    # Data permissions below stay bound to the exact object and, once available, group.
    source = f"arn:aws:bedrock-agentcore:{REGION}:{account}:*"
    trust = policy({
        "Effect": "Allow",
        "Principal": {"Service": "bedrock-agentcore.amazonaws.com"},
        "Action": "sts:AssumeRole",
        "Condition": {"StringEquals": {"aws:SourceAccount": account}, "ArnLike": {"aws:SourceArn": source}},
    })
    try:
        role = iam.get_role(RoleName=ROLE)["Role"]
    except iam.exceptions.NoSuchEntityException:
        role = iam.create_role(RoleName=ROLE, AssumeRolePolicyDocument=trust,
                               Tags=[{"Key": key, "Value": value} for key, value in TAGS.items()])["Role"]
        event("Target execution role created")
    else:
        if not TAGS.items() <= {tag["Key"]: tag["Value"] for tag in role["Tags"]}.items():
            raise ValueError("Target role ownership mismatch")
        iam.update_assume_role_policy(RoleName=ROLE, PolicyDocument=trust)
    statements = [
        allow("s3:GetObject", artifact_arn),
        allow(["xray:GetSamplingRules", "xray:GetSamplingTargets",
               "xray:PutTelemetryRecords", "xray:PutTraceSegments"], "*",
              {"StringEquals": {"aws:RequestedRegion": REGION}}),
    ]
    if log_group:
        arn = f"arn:aws:logs:{REGION}:{account}:log-group:{log_group}"
        statements += [
            allow(["logs:PutResourcePolicy", "logs:DescribeLogStreams"], arn),
            allow(["logs:CreateLogStream", "logs:PutLogEvents"], f"{arn}:log-stream:*"),
        ]
    iam.put_role_policy(RoleName=ROLE, PolicyName=POLICY, PolicyDocument=policy(*statements))
    return role["Arn"]


def prepare_runtime_log_group(aws, account, receipt):
    arn = receipt.get("runtime_arn")
    version = receipt.get("version")
    if not isinstance(arn, str) or not isinstance(version, str):
        raise ValueError("Target Runtime receipt is incomplete")
    match = re.fullmatch(
        rf"arn:aws:bedrock-agentcore:{REGION}:{re.escape(account)}:runtime/({NAME}-[A-Za-z0-9]{{10}})", arn
    )
    if (not match or match[1] != receipt.get("runtime_id") or receipt.get("endpoint") != "DEFAULT"
            or not re.fullmatch(r"[1-9][0-9]{0,4}", version)):
        raise ValueError("Target Runtime receipt scope mismatch")
    runtime_id = match[1]
    group = f"/aws/bedrock-agentcore/runtimes/{runtime_id}-DEFAULT"
    if receipt.get("runtime_log_group", group) != group:
        raise ValueError("Target log group receipt scope mismatch")

    control = aws("bedrock-agentcore-control")
    # Read the current version so a stale receipt for a historical version fails.
    runtime = control.get_agent_runtime(agentRuntimeId=runtime_id)
    expected = {
        "agentRuntimeArn": arn,
        "agentRuntimeId": runtime_id,
        "agentRuntimeName": NAME,
        "agentRuntimeVersion": version,
    }
    if any(runtime.get(key) != value for key, value in expected.items()):
        raise ValueError("Target Runtime identity or version mismatch")
    tags = control.list_tags_for_resource(resourceArn=arn)["tags"]
    if not TAGS.items() <= tags.items():
        raise ValueError("Target Runtime ownership mismatch")

    group_arn = f"arn:aws:logs:{REGION}:{account}:log-group:{group}"
    logs = aws("logs")
    result = logs.describe_log_groups(logGroupIdentifiers=[group])
    groups = result["logGroups"]
    if result.get("nextToken") or len(groups) > 1:
        raise ValueError("Target log group lookup was ambiguous")
    if groups:
        found = groups[0]
        if (found.get("logGroupName") != group
                or found.get("logGroupArn", group_arn) != group_arn
                or found.get("arn", f"{group_arn}:*") != f"{group_arn}:*"
                or {"logGroupArn", "arn"}.isdisjoint(found)):
            raise ValueError("Target log group identity mismatch")
        tags = logs.list_tags_for_resource(resourceArn=group_arn)["tags"]
        if not TAGS.items() <= tags.items():
            raise ValueError("Target log group ownership mismatch")
    else:
        if "runtime_log_group" in receipt:
            raise ValueError("Recorded target log group is missing")
        # A concurrent create must stop this attempt before any further writes.
        logs.create_log_group(logGroupName=group, tags=TAGS)
    return group


def deploy(aws, account, receipt, archive):
    if receipt.get("account") != account or receipt.get("region") != REGION:
        raise ValueError("Private receipt scope differs from caller scope")
    artifact = archive.read_bytes()
    digest = hashlib.sha256(artifact).hexdigest()
    if len(artifact) > 64 * 1024 * 1024 or receipt.get("artifact_sha256", digest) != digest:
        raise ValueError("Target artifact exceeds expected size or does not match the recorded build")
    runtime_fields = {"runtime_id", "runtime_arn", "version", "endpoint", "endpoint_arn", "runtime_log_group",
                      "create_request"}
    group = None
    if not runtime_fields.isdisjoint(receipt):
        group = prepare_runtime_log_group(aws, account, receipt)

    s3 = aws("s3")
    bucket = receipt.get("artifact_bucket")
    if not bucket:
        bucket = f"runops-sprint2-target-{secrets.token_hex(8)}"
        receipt_update(receipt, artifact_bucket=bucket, artifact_sha256=digest)
        s3.create_bucket(Bucket=bucket, ObjectOwnership="BucketOwnerEnforced")
        event("Dedicated private artifact bucket created")
    s3.head_bucket(Bucket=bucket, ExpectedBucketOwner=account)
    s3.put_public_access_block(Bucket=bucket, ExpectedBucketOwner=account, PublicAccessBlockConfiguration={
        "BlockPublicAcls": True, "IgnorePublicAcls": True,
        "BlockPublicPolicy": True, "RestrictPublicBuckets": True,
    })
    s3.put_bucket_lifecycle_configuration(Bucket=bucket, ExpectedBucketOwner=account,
        LifecycleConfiguration={"Rules": [{"ID": "remove-trial-zip", "Status": "Enabled",
                                           "Filter": {"Prefix": KEY}, "Expiration": {"Days": 7}}]})
    uploaded = s3.put_object(Bucket=bucket, Key=KEY, Body=artifact, ServerSideEncryption="AES256",
                             ExpectedBucketOwner=account, ChecksumAlgorithm="SHA256")
    receipt_update(receipt, artifact_upload_request=uploaded["ResponseMetadata"]["RequestId"])

    iam = aws("iam")
    artifact_arn = f"arn:aws:s3:::{bucket}/{KEY}"
    if group is None:
        role = configure_role(iam, account, artifact_arn)
        receipt_update(receipt, execution_role_arn=role)
        # This idempotency token remains stable for this artifact in this account.
        token = hashlib.sha256(f"{account}:{NAME}:{digest}".encode()).hexdigest()
        control = aws("bedrock-agentcore-control")
        for attempt in range(6):
            try:
                response = control.create_agent_runtime(
                    agentRuntimeName=NAME, roleArn=role, clientToken=token,
                    agentRuntimeArtifact={"codeConfiguration": {
                        "code": {"s3": {"bucket": bucket, "prefix": KEY}},
                        "runtime": "PYTHON_3_13", "entryPoint": ["opentelemetry-instrument", "main.py"],
                    }},
                    networkConfiguration={"networkMode": "PUBLIC"},
                    protocolConfiguration={"serverProtocol": "HTTP"},
                    lifecycleConfiguration={"idleRuntimeSessionTimeout": 300, "maxLifetime": 900},
                    environmentVariables={"UNIFIED_TRACES_DESTINATION_ENABLED": "true",
                                          "OTEL_SERVICE_NAME": "runops-disposable-target",
                                          "OTEL_RESOURCE_ATTRIBUTES": "deployment.environment.name=runops-trial"},
                    platformVersion="V2", tags=TAGS,
                )
                break
            except control.exceptions.ValidationException:
                if attempt == 5:
                    raise
                time.sleep(3)
        receipt_update(receipt, runtime_id=response["agentRuntimeId"], runtime_arn=response["agentRuntimeArn"],
                       version=response["agentRuntimeVersion"], create_request=response["ResponseMetadata"]["RequestId"],
                       endpoint="DEFAULT")
        event("Dedicated Runtime create accepted")
        group = prepare_runtime_log_group(aws, account, receipt)

    aws("logs").put_retention_policy(logGroupName=group, retentionInDays=7)
    configure_role(iam, account, artifact_arn, group)
    receipt_update(receipt, runtime_log_group=group)
    event("Dedicated group scoped to Runtime role with seven-day retention")


def configure_probe_access(aws, receipt, identity):
    control = aws("bedrock-agentcore-control")
    endpoint = control.get_agent_runtime_endpoint(agentRuntimeId=receipt["runtime_id"], endpointName="DEFAULT")
    resources = [receipt["runtime_arn"], endpoint["agentRuntimeEndpointArn"]]
    iam = aws("iam")
    if ":assumed-role/" not in identity["Arn"]:
        raise ValueError("Expected the authorized federated session")
    caller = iam.get_role(RoleName=identity["Arn"].split("/")[-2])["Role"]["Arn"]
    trust = policy({"Effect": "Allow", "Principal": {"AWS": caller}, "Action": "sts:AssumeRole",
                    "Condition": {"StringEquals": {"aws:userid": identity["UserId"]}}})
    for suffix, action in (("invoke", "InvokeAgentRuntime"), ("stop", "StopRuntimeSession")):
        field = f"probe_{suffix}_role"
        role_name = f"runops-sprint2-target-{suffix}"
        if field not in receipt:
            role = iam.create_role(RoleName=role_name, AssumeRolePolicyDocument=trust,
                                   Tags=[{"Key": key, "Value": value} for key, value in TAGS.items()])["Role"]
            receipt_update(receipt, **{field: role["Arn"]})
        role_arn = receipt[field]
        if iam.get_role(RoleName=role_name)["Role"]["Arn"] != role_arn:
            raise ValueError("Probe access role differs from the private receipt")
        allowed = f"bedrock-agentcore:{action}"
        denied = f"bedrock-agentcore:{'StopRuntimeSession' if suffix == 'invoke' else 'InvokeAgentRuntime'}"
        iam.put_role_policy(RoleName=role_name, PolicyName=POLICY, PolicyDocument=policy(allow(allowed, resources)))
        outcomes = iam.simulate_principal_policy(PolicySourceArn=role_arn,
                                                ActionNames=[allowed, denied], ResourceArns=resources)
        expected = {allowed: "allowed", denied: "implicitDeny"}
        if not all(row["EvalDecision"] == expected[row["EvalActionName"]] for row in outcomes["EvaluationResults"]):
            raise ValueError("Probe role policy simulation differed from exact action")
    receipt_update(receipt, endpoint_arn=resources[1], probe_access_verified=True)
    event("Separate invocation-only and cleanup-only roles scoped and verified")


def scoped_probe_client(aws, role_arn, label):
    session = aws("sts").assume_role(RoleArn=role_arn, RoleSessionName=f"runops-target-{label}",
                                     DurationSeconds=900)["Credentials"]
    return boto3.client("bedrock-agentcore", region_name=REGION,
                        aws_access_key_id=session["AccessKeyId"], aws_secret_access_key=session["SecretAccessKey"],
                        aws_session_token=session["SessionToken"],
                        config=Config(connect_timeout=5, read_timeout=30, retries={"total_max_attempts": 1}))



def probe(aws, receipt):
    if receipt.get("invocation_verified") and receipt.get("probe_stop_request"):
        event("A verified baseline and matching stop are already recorded")
        return 0
    if receipt.get("probe_started_ms"):
        raise ValueError("A prior probe must be reconciled before another invocation")
    control = aws("bedrock-agentcore-control")
    runtime = control.get_agent_runtime(agentRuntimeId=receipt["runtime_id"])
    endpoint = control.get_agent_runtime_endpoint(agentRuntimeId=receipt["runtime_id"], endpointName="DEFAULT")
    if any(value.endswith("_FAILED") for value in (runtime["status"], endpoint["status"])):
        raise ValueError("Dedicated Runtime deployment failed")
    if runtime["status"] != "READY" or endpoint["status"] != "READY":
        event("Dedicated Runtime or default endpoint pending")
        return 2
    if runtime["agentRuntimeArn"] != receipt["runtime_arn"] or endpoint["liveVersion"] != receipt["version"]:
        raise ValueError("Dedicated Runtime or version changed")

    data = scoped_probe_client(aws, receipt["probe_invoke_role"], "invoke")
    cleanup = scoped_probe_client(aws, receipt["probe_stop_role"], "stop")
    session_id = str(uuid.uuid4())
    trace_id = secrets.token_hex(16)
    parent = f"00-{trace_id}-{secrets.token_hex(8)}-01"
    receipt_update(receipt, probe_runtime_session=session_id, probe_trace_id=trace_id, probe_started_ms=int(time.time() * 1000))
    try:
        response = data.invoke_agent_runtime(agentRuntimeArn=receipt["runtime_arn"], qualifier="DEFAULT",
            runtimeSessionId=session_id, contentType="application/json", accept="application/json",
            payload=b'{"op":"health"}', traceParent=parent)
        with response["response"] as body:
            success = response["statusCode"] == 200 and json.loads(body.read(1024)) == {"status": "ok"}
        if not success:
            raise ValueError("Dedicated target returned an unexpected health result")
        receipt_update(receipt, probe_request=response["ResponseMetadata"]["RequestId"], invocation_verified=True)
        event(f"Dedicated Runtime version {receipt['version']} independently invoked")
    finally:
        try:
            stopped = cleanup.stop_runtime_session(agentRuntimeArn=receipt["runtime_arn"], qualifier="DEFAULT",
                                                runtimeSessionId=session_id)
            receipt_update(receipt, probe_stop_request=stopped["ResponseMetadata"]["RequestId"])
            event("Dedicated Runtime probe session stopped")
        except cleanup.exceptions.ResourceNotFoundException:
            event("Dedicated Runtime probe session was not present")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("deploy", "probe-access", "probe"))
    parser.add_argument("--archive", type=Path)
    args = parser.parse_args()
    try:
        session = boto3.Session(profile_name=os.environ["AWS_PROFILE"], region_name=REGION)
        config = Config(connect_timeout=5, read_timeout=30, retries={"total_max_attempts": 1})

        def aws(service):
            return session.client(service, config=config)

        identity = aws("sts").get_caller_identity()
        account = identity["Account"]
        receipt = json.loads(RECEIPT.read_text()) if RECEIPT.exists() else {"account": account, "region": REGION}
        if receipt["account"] != account or receipt["region"] != REGION:
            raise ValueError("Private receipt scope differs from caller scope")
        if args.operation == "deploy":
            if not args.archive:
                parser.error("--archive is required for deploy")
            deploy(aws, account, receipt, args.archive)
        elif args.operation == "probe-access":
            configure_probe_access(aws, receipt, identity)
        else:
            return probe(aws, receipt)
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        safe_codes = {"AccessDenied", "AccessDeniedException", "ValidationException", "ConflictException",
                      "ResourceNotFoundException", "ServiceQuotaExceededException"}
        event(f"Target operation blocked by {code if code in safe_codes else 'AWS API error'}")
        return 1
    except Exception:
        event("Target operation blocked by local validation or transport")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
