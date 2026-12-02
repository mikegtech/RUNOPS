"""Capture a Codex turn served by a loopback fixture and verify its CloudWatch metrics."""

import argparse
import gzip
from http.client import HTTPSConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import threading
import time
from urllib.parse import quote, urlencode

import boto3
from botocore.auth import SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.credentials import Credentials
from botocore.exceptions import ClientError
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import (
    ExportMetricsServiceRequest,
    ExportMetricsServiceResponse,
)

from deploy_target import REGION, ROOT, policy


METRIC = "codex.turn.token_usage"
MODEL = "gpt-5.1-codex"
TYPES = {"input", "output", "cached_input", "cache_write_input", "reasoning_output", "total"}
LABEL = "runops.trial.id"
MARKER = "RUNOPS_SYNTHETIC_OK"
HOST = f"monitoring.{REGION}.amazonaws.com"
FOLDER = ROOT / "private-evidence"
STATE = FOLDER / "sprint2-codex-trial.json"
PAYLOAD = FOLDER / "sprint2-codex-safe.pb"
WRITER_POLICY = ROOT / "infra" / "codex-metrics-writer-policy.json"


def save_new(path, contents):
    FOLDER.mkdir(mode=0o700, exist_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
        out.write(contents)


def save_state(state):
    temporary = STATE.with_suffix(".tmp")
    save_new(temporary, json.dumps(state, indent=2).encode())
    temporary.replace(STATE)


def attr(target, key, value):
    target.add(key=key).value.string_value = value


def scoped_metrics(batches, trial, started, ended):
    """Build a fresh protobuf rather than forwarding an edited input object."""
    if not re.fullmatch(r"[a-f0-9]{32}", trial):
        raise ValueError("Invalid opaque correlation label")
    output = ExportMetricsServiceRequest()
    resource = output.resource_metrics.add()
    attr(resource.resource.attributes, "service.name", "codex_exec")
    attr(resource.resource.attributes, LABEL, trial)
    metric = resource.scope_metrics.add().metrics.add(name=METRIC)
    types_seen = set()
    for batch in batches:
        for resource_metrics in batch.resource_metrics:
            for scope in resource_metrics.scope_metrics:
                for incoming in scope.metrics:
                    if incoming.name != METRIC:
                        continue
                    if incoming.WhichOneof("data") != "histogram":
                        raise ValueError("Unexpected token metric shape")
                    if incoming.histogram.aggregation_temporality not in (1, 2):
                        raise ValueError("Unexpected token metric temporality")
                    if types_seen and incoming.histogram.aggregation_temporality != metric.histogram.aggregation_temporality:
                        raise ValueError("Inconsistent token metric temporality")
                    metric.histogram.aggregation_temporality = incoming.histogram.aggregation_temporality
                    for point in incoming.histogram.data_points:
                        labels = {label.key: label.value.string_value for label in point.attributes}
                        kind = labels.get("token_type")
                        observed_model = labels.get("model", MODEL)
                        if kind not in TYPES or kind in types_seen or observed_model != MODEL:
                            raise ValueError("Unexpected or duplicate token metric dimensions")
                        if not (
                            started <= point.time_unix_nano <= ended
                            and 0 < point.start_time_unix_nano <= point.time_unix_nano
                            and point.count == 1
                            and point.HasField("sum") and math.isfinite(point.sum) and 0 <= point.sum <= 1000
                        ):
                            raise ValueError("Unexpected trial datapoint amount or bounds")
                        clean = metric.histogram.data_points.add(
                            start_time_unix_nano=point.start_time_unix_nano,
                            time_unix_nano=point.time_unix_nano,
                            count=point.count,
                            sum=point.sum,
                            bucket_counts=[point.count],
                        )
                        attr(clean.attributes, "token_type", kind)
                        attr(clean.attributes, "model", MODEL)
                        types_seen.add(kind)
    if not {"input", "output", "total"} <= types_seen:
        raise ValueError("No complete one-turn token metric found")
    return output


def local_response():
    item = {"id": "msg_local", "type": "message", "role": "assistant", "status": "completed",
            "content": [{"type": "output_text", "text": MARKER, "annotations": []}]}
    response = {"id": "resp_local", "object": "response", "status": "completed", "output": [item],
                "usage": {"input_tokens": 5, "output_tokens": 3, "total_tokens": 8,
                          "input_tokens_details": {"cached_tokens": 0},
                          "output_tokens_details": {"reasoning_tokens": 0}}}
    events = [
        {"type": "response.created", "response": {**response, "status": "in_progress", "output": []}},
        {"type": "response.output_item.added", "output_index": 0,
         "item": {**item, "status": "in_progress", "content": []}},
        {"type": "response.output_item.done", "output_index": 0, "item": item},
        {"type": "response.completed", "response": response},
    ]
    return "".join("data: " + json.dumps(event) + "\n\n" for event in events).encode()


def capture(workspace):
    if PAYLOAD.exists() or STATE.exists():
        raise ValueError("Trial already recorded")
    # Require an isolated network with loopback as the only interface.
    if sorted(name for _, name in socket.if_nameindex()) != ["lo"]:
        raise ValueError("Capture requires a loopback-only network namespace")
    received = []
    model_requests = []
    unauthorized_signals = []
    failures = []

    class LocalEndpoint(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            try:
                size = int(self.headers["Content-Length"])
                if not 0 < size <= 1024 * 1024:
                    raise ValueError
                payload = self.rfile.read(size)
                if self.path == "/v1/responses":
                    model_requests.append(True)
                    self.reply("text/event-stream", local_response())
                elif self.path == "/v1/metrics":
                    if self.headers.get("Content-Encoding") == "gzip":
                        payload = gzip.decompress(payload)
                    received.append(ExportMetricsServiceRequest.FromString(payload))
                    self.reply("application/x-protobuf", b"")
                else:
                    if self.path in ("/v1/logs", "/v1/traces"):
                        unauthorized_signals.append(True)
                    self.send_error(404)
            except Exception:
                failures.append(True)
                self.send_error(400)

        def reply(self, media_type, body):
            self.send_response(200)
            self.send_header("Content-Type", media_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    workspace.mkdir(mode=0o700, parents=True, exist_ok=True)
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalEndpoint) as endpoint:
        thread = threading.Thread(target=endpoint.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{endpoint.server_port}"
        options = {
            "model_provider": "runops-loopback",
            "model": MODEL,
            "model_providers.runops-loopback.name": "RUNOPS local fixture",
            "model_providers.runops-loopback.base_url": url + "/v1",
            "model_providers.runops-loopback.requires_openai_auth": False,
            "model_providers.runops-loopback.stream_max_retries": 0,
            "model_providers.runops-loopback.request_max_retries": 0,
            "analytics.enabled": False,
            "approval_policy": "never",
            "check_for_update_on_startup": False,
            "web_search": "disabled",
            "sqlite_home": str(workspace),
            "log_dir": str(workspace),
            "otel.exporter": "none",
            "otel.trace_exporter": "none",
            "otel.log_user_prompt": False,
            "otel.log_agent_responses": False,
            "otel.metrics_exporter.otlp-http.endpoint": url + "/v1/metrics",
            "otel.metrics_exporter.otlp-http.protocol": "binary",
        }
        args = ["codex", "exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
                "--sandbox", "read-only", "--json", "-C", str(workspace)]
        for key, value in options.items():
            args.extend(["-c", f"{key}={json.dumps(value)}"])
        args.append("Return the fixed synthetic marker RUNOPS_SYNTHETIC_OK.")
        env = {key: os.environ[key] for key in ("PATH", "HOME") if key in os.environ}
        env["OTEL_METRIC_EXPORT_INTERVAL"] = "1000"
        started = time.time_ns()
        try:
            result = subprocess.run(args, env=env, capture_output=True, timeout=40, check=True)
        except subprocess.SubprocessError:
            print(f"Isolated Codex process stopped, model requests={len(model_requests)}, metric batches={len(received)}", flush=True)
            raise
        finally:
            endpoint.shutdown()
        ended = time.time_ns()
    lines = [json.loads(line) for line in result.stdout.splitlines() if line.startswith(b"{")]
    completed = sum(line.get("type") == "turn.completed" for line in lines)
    if (completed != 1 or len(model_requests) != 1
            or MARKER.encode() not in result.stdout or unauthorized_signals or failures):
        print(f"Local protocol check turns={completed}, model requests={len(model_requests)}, extra signals={len(unauthorized_signals)}, transport errors={len(failures)}", flush=True)
        raise ValueError("Local Codex turn or signal isolation did not verify")
    trial = secrets.token_hex(16)
    try:
        safe = scoped_metrics(received, trial, started, ended)
    except ValueError as error:
        print(f"Local metric allowlist rejected data ({error})", flush=True)
        raise
    save_new(PAYLOAD, safe.SerializeToString())
    save_state({"trial": trial, "started_ns": started, "ended_ns": ended, "state": "sanitized"})
    print("Fresh synthetic Codex turn captured and token metric sanitized before export")


def request(creds, method, path, body=None, headers=None):
    signed = AWSRequest(method=method, url=f"https://{HOST}{path}", data=body, headers=headers or {})
    SigV4Auth(creds, "monitoring", REGION).add_auth(signed)
    conn = HTTPSConnection(HOST, timeout=10)
    try:
        conn.request(method, path, body=body, headers=dict(signed.headers.items()))
        with conn.getresponse() as response:
            return response.status, response.getheader("x-amzn-requestid"), response.read(128 * 1024)
    finally:
        conn.close()


def publish(session, state):
    if state["state"] != "sanitized":
        raise ValueError("Trial already submitted or ambiguous")
    payload = PAYLOAD.read_bytes()
    original = ExportMetricsServiceRequest.FromString(payload)
    # Re-validate the actual file before AWS and discard any extra fields again.
    clean = scoped_metrics([original], state["trial"], state["started_ns"], state["ended_ns"]).SerializeToString()
    if clean != payload:
        raise ValueError("Saved payload did not match the strict allowlist")

    sts = session.client("sts")
    identity = sts.get_caller_identity()
    if ":assumed-role/" not in identity["Arn"]:
        raise ValueError("Expected the authorized federated session")
    iam = session.client("iam")
    caller = iam.get_role(RoleName=identity["Arn"].split("/")[-2])["Role"]["Arn"]
    role_name = "runops-sprint2-codex-metrics-" + state["trial"][:8]
    trust = policy({"Effect": "Allow", "Principal": {"AWS": caller}, "Action": "sts:AssumeRole",
                    "Condition": {"StringEquals": {"aws:userid": identity["UserId"]}}})
    role = iam.create_role(RoleName=role_name, AssumeRolePolicyDocument=trust,
                           Tags=[{"Key": "Project", "Value": "RUNOPS"}])["Role"]
    print("Temporary session-bound CloudWatch metrics writer created", flush=True)
    policy_set = False
    try:
        iam.put_role_policy(RoleName=role_name, PolicyName="metrics-only", PolicyDocument=WRITER_POLICY.read_text())
        policy_set = True
        expected = {"cloudwatch:PutMetricData": "allowed", "logs:PutLogEvents": "implicitDeny",
                    "xray:PutTraceSegments": "implicitDeny", "cloudwatch:GetMetricData": "implicitDeny",
                    "cloudwatch:PutProfileRecords": "implicitDeny", "bedrock:InvokeModel": "implicitDeny"}
        observed = iam.simulate_principal_policy(PolicySourceArn=role["Arn"], ActionNames=list(expected),
                    ContextEntries=[{"ContextKeyName": "aws:RequestedRegion",
                                     "ContextKeyValues": [REGION], "ContextKeyType": "string"}])
        if {r["EvalActionName"]: r["EvalDecision"] for r in observed["EvaluationResults"]} != expected:
            raise ValueError("Metrics-only IAM policy simulation differed from allowlist")
        for attempt in range(4):
            try:
                temporary = sts.assume_role(RoleArn=role["Arn"], RoleSessionName="runops-metrics-trial",
                                            DurationSeconds=900)["Credentials"]
                break
            except ClientError as error:
                if attempt == 3 or error.response.get("Error", {}).get("Code") != "AccessDenied":
                    raise
                time.sleep(3)
        creds = Credentials(temporary["AccessKeyId"], temporary["SecretAccessKey"],
                            temporary["SessionToken"]).get_frozen_credentials()
        state["state"] = "upload-attempted"
        save_state(state)
        status, request_id, result = request(creds, "POST", "/v1/metrics", clean,
                                            {"Content-Type": "application/x-protobuf"})
        if status != 200 or ExportMetricsServiceResponse.FromString(result).partial_success.rejected_data_points:
            raise ValueError(f"CloudWatch did not accept the entire batch, HTTP {status}")
        state.update(state="accepted", aws_ingest_request=request_id)
        save_state(state)
        print("CloudWatch accepted a single sanitized metric export", flush=True)
    finally:
        if policy_set:
            iam.delete_role_policy(RoleName=role_name, PolicyName="metrics-only")
        iam.delete_role(RoleName=role_name)
        print("Temporary metrics writer removed", flush=True)


def has_scoped_token_samples(data, trial, start, end):
    if not isinstance(data, dict) or data.get("resultType") != "matrix":
        return False
    rows = data.get("result")
    if not isinstance(rows, list):
        return False
    token_types = set()
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("metric"), dict):
            return False
        labels = row["metric"]
        kind = labels.get("token_type")
        if (labels.get(f"@resource.{LABEL}") != trial or not isinstance(kind, str)
                or kind not in TYPES or kind in token_types):
            return False
        values = row.get("values")
        if not isinstance(values, list) or not values:
            return False
        positive_count = False
        for sample in values:
            if not isinstance(sample, list) or len(sample) != 2:
                return False
            timestamp, count = sample
            if type(timestamp) not in (int, float) or not start <= timestamp <= end:
                return False
            if not isinstance(count, str):
                return False
            try:
                count = float(count)
            except ValueError:
                return False
            if not math.isfinite(count) or count < 0 or not count.is_integer():
                return False
            positive_count |= count > 0
        if not positive_count:
            return False
        token_types.add(kind)
    return {"input", "output", "total"} <= token_types


def verify(session, state):
    if state["state"] not in {"accepted", "verified", "upload-attempted"}:
        raise ValueError("No AWS export to verify")
    trial = state["trial"]
    if not re.fullmatch(r"[a-f0-9]{32}", trial):
        raise ValueError("Unexpected trial correlation")
    selector = f'{{__name__="{METRIC}", "@resource.{LABEL}"="{trial}"}}'
    start = state["started_ns"] // 10**9 - 60
    end = min(int(time.time()), state["ended_ns"] // 10**9 + 240)
    fields = urlencode({"query": f"histogram_count({selector})", "start": start,
                        "end": end, "step": "15"}, quote_via=quote)
    creds = session.get_credentials().get_frozen_credentials()
    status, request_id, body = request(creds, "GET", "/api/v1/query_range?" + fields)
    if status != 200:
        raise ValueError(f"CloudWatch query rejected, HTTP {status}")
    answer = json.loads(body)
    if answer.get("status") != "success":
        raise ValueError("CloudWatch query failed")
    if not has_scoped_token_samples(answer.get("data"), trial, start, end):
        print("CloudWatch did not return complete scoped token samples", flush=True)
        return 2
    state.update(state="verified", aws_read_request=request_id)
    save_state(state)
    print("CloudWatch queried independently by the exact opaque trial correlation")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("capture", "publish", "verify"))
    args = parser.parse_args()
    try:
        if args.operation == "capture":
            capture(ROOT / ".runops" / "sprint2-codex")
        else:
            session = boto3.Session(profile_name=os.environ["AWS_PROFILE"], region_name=REGION)
            state = json.loads(STATE.read_text())
            if args.operation == "publish":
                publish(session, state)
            else:
                return verify(session, state)
    except (ValueError, KeyError, OSError, subprocess.SubprocessError):
        print(f"Codex trial {args.operation} did not complete validation", flush=True)
        return 1
    except Exception:
        print(f"Codex trial {args.operation} blocked by an AWS or local error", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
