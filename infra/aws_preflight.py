"""Collect non-identifying RUNOPS readiness evidence using read-only AWS calls."""

import datetime
import http.client
import json
import logging
import os

import boto3
from botocore.auth import SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.config import Config
from botocore.exceptions import ClientError, EndpointConnectionError, UnknownServiceError


REGION = "us-east-1"
CONFIG = Config(connect_timeout=5, read_timeout=8, retries={"total_max_attempts": 1})


def result(probe):
    try:
        return {"status": "observed", **probe()}
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code")
        if code in {"AccessDenied", "AccessDeniedException", "ForbiddenException", "UnauthorizedOperation"}:
            return {"status": "access-denied"}
        if code in {"NotFound", "ResourceNotFoundException", "ResourceNotFound", "NoSuchEntity"}:
            return {"status": "absent"}
        if code in {"ExpiredToken", "ExpiredTokenException", "InvalidClientTokenId", "UnrecognizedClientException"}:
            return {"status": "authentication-failed"}
        return {"status": "api-error"}
    except UnknownServiceError:
        return {"status": "sdk-model-unavailable"}
    except EndpointConnectionError:
        return {"status": "endpoint-unreachable"}
    except Exception:
        return {"status": "unavailable"}


def list_all(client, operation, result_key, token="nextToken", **params):
    operation = getattr(client, operation)
    items = []
    while True:
        page = operation(**params)
        items.extend(page[result_key])
        if not page.get(token):
            return items
        params[token] = page[token]


def omni_spaces(client, account):
    items = list_all(client, "list_spaces", "items")
    local = [item for item in items if item.get("region") == REGION and item.get("ownerAccountId") == account]
    return {"owned_in_region": len(local), "visible_elsewhere": len(items) - len(local)}


def registry_scope(client):
    registries = list_all(client, "list_registries", "registries")
    configured = [item.get("autoDetection") or {} for item in registries]
    account = [item for item in configured if item.get("scope") == "ACCOUNT"]
    return {
        "registries": len(registries),
        "account_scope_reserved": len(account),
        "account_scope_active": sum(item.get("status") == "ACTIVE" for item in account),
        "organization_scope_configured": sum(item.get("scope") == "ORGANIZATION" for item in configured),
    }


def dataset_integrations(client):
    items = list_all(client, "list_dataset_integrations", "DatasetIntegrationSummaries", "NextToken")
    return {"integrations": len(items), "default_configured": any(
        item.get("Arn", "").endswith(":dataset-integration/default") for item in items
    )}


def log_group_metadata(client):
    groups = list_all(client, "describe_log_groups", "logGroups", logGroupNamePrefix="/aws/bedrock-agentcore/runtimes")
    spans = list_all(client, "describe_log_groups", "logGroups", logGroupNamePrefix="aws/spans")
    return {
        "agentcore_runtime_groups": len(groups),
        "runtime_groups_without_explicit_retention": sum("retentionInDays" not in group for group in groups),
        "transaction_search_group_present": any(group.get("logGroupName") == "aws/spans" for group in spans),
    }


def trace_destination(client):
    info = client.get_trace_segment_destination()
    return {"cloudwatch_logs_active": info.get("Destination") == "CloudWatchLogs" and info.get("Status") == "ACTIVE"}


def bma_list_status(credentials):
    # Sign a GET and close it without reading session metadata.
    host = f"bedrock-mantle.{REGION}.api.aws"
    path = "/openai/v1/agents/sessions?limit=1"
    signed = AWSRequest(method="GET", url=f"https://{host}{path}")
    SigV4Auth(credentials, "bedrock-mantle", REGION).add_auth(signed)
    connection = http.client.HTTPSConnection(host, timeout=8)
    try:
        connection.request("GET", path, headers=dict(signed.headers))
        with connection.getresponse() as response:
            return {"http_status": response.status, "list_allowed": response.status == 200}
    finally:
        connection.close()


def main():
    logging.disable(logging.CRITICAL)
    evidence = {
        "scope": {"region": REGION},
        "observed_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    }
    profile = os.getenv("AWS_PROFILE")
    if not profile:
        evidence["identity"] = {"status": "profile-required"}
        print(json.dumps(evidence, indent=2))
        return 1
    try:
        session = boto3.Session(profile_name=profile, region_name=REGION)
        credentials = session.get_credentials().get_frozen_credentials()

        def aws(service):
            return session.client(service, config=CONFIG)

        account = aws("sts").get_caller_identity()["Account"]
    except Exception:
        evidence["identity"] = {"status": "unavailable"}
        print(json.dumps(evidence, indent=2))
        return 1

    evidence["identity"] = {"status": "observed"}
    probes = {
        "agentcore_runtimes": lambda: {"count": len(list_all(aws("bedrock-agentcore-control"),
                                                           "list_agent_runtimes", "agentRuntimes"))},
        "agentcore_gateways": lambda: {"count": len(list_all(aws("bedrock-agentcore-control"),
                                                           "list_gateways", "items"))},
        "registry": lambda: registry_scope(aws("agent-registry-control")),
        "omni_domains": lambda: {"visible": len(list_all(aws("cloudwatchomni"), "list_domains", "items"))},
        "omni_spaces": lambda: omni_spaces(aws("cloudwatchomni"), account),
        "default_dataset": lambda: {"customer_managed_key": bool(
            aws("cloudwatch").get_dataset(DatasetIdentifier="default").get("KmsKeyArn")
        )},
        "dataset_forwarding_integration": lambda: dataset_integrations(aws("observabilityadmin")),
        "runtime_log_group_metadata": lambda: log_group_metadata(aws("logs")),
        "trace_destination": lambda: trace_destination(aws("xray")),
        "bma_list_sessions": lambda: bma_list_status(credentials),
    }
    evidence.update({key: result(probe) for key, probe in probes.items()})
    evidence["telemetry_profile_selected"] = bool(os.getenv("RUNOPS_TELEMETRY_AWS_PROFILE"))
    print(json.dumps(evidence, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
