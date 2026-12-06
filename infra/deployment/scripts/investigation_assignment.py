"""Maintain approved RUNOPS investigation rows with an authorized data profile."""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile
from uuid import uuid4


REFERENCE = re.compile(r"[A-Za-z0-9_-]{1,80}")
TABLE = re.compile(r"runops-private-[A-Za-z0-9_.-]{1,80}")
PARTITION = re.compile(r"[A-Za-z0-9_.:#-]{1,256}")
ISSUER = re.compile(r"https://(?:issuer-)?cognito-idp\.us-east-1\.amazonaws\.com/us-east-1_[A-Za-z0-9]+")
SUBJECT = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", re.I)


def ref(value):
    return isinstance(value, str) and REFERENCE.fullmatch(value) and not re.fullmatch(r"[0-9]{12}", value)


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def operator_row(path):
    principal = json.loads(path.read_text())
    issuer = principal["issuer"]
    subject = principal["subject"]
    if not ISSUER.fullmatch(issuer) or not SUBJECT.fullmatch(subject):
        raise ValueError("The verified Cognito principal is invalid.")
    key = hashlib.sha256(compact([issuer, subject]).encode()).hexdigest()
    return f"operator#{key}"


def call(profile, operation, request):
    # AWS CLI can load the file more than once. Use a private temporary file.
    with NamedTemporaryFile(mode="w", encoding="utf-8") as payload:
        payload.write(compact(request))
        payload.flush()
        result = subprocess.run(
            ["aws", "--profile", profile, "--region", "us-east-1", "--no-cli-pager",
             "dynamodb", operation, "--cli-input-json", "file://" + payload.name, "--output", "json"],
            text=True, capture_output=True, check=False,
        )
    if result.returncode:
        if "ConditionalCheckFailedException" in result.stderr:
            raise ValueError("The row changed. Read it again and confirm the update before retrying.")
        raise ValueError("DynamoDB rejected the operation. Check the authorized profile and table.")
    return json.loads(result.stdout or "{}")


def get(run, table, key):
    return run("get-item", {"TableName": table, "Key": key, "ConsistentRead": True}).get("Item", {})


def register(run, table, key, path):
    raw = path.read_bytes()
    if len(raw) > 128 * 1024:
        raise ValueError("The original receipt is too large.")
    receipt_json = raw.decode()
    source = json.loads(receipt_json)
    input_ = source["input"]
    proof = source["proof"]
    investigation = input_["investigationId"]
    if not all(map(ref, [investigation, source["caseKey"], source["ownerSubject"], input_["targetRef"]])):
        raise ValueError("The original receipt has invalid references.")
    if key["recordKey"]["S"] != f"investigation#{investigation}" or proof["independentlyVerified"] is not True:
        raise ValueError("The approved receipt must match the investigation and have independent verification.")
    record = {"investigationId": investigation, "caseKey": source["caseKey"], "targetRef": input_["targetRef"],
              "retainedOwnerSubject": source["ownerSubject"], "receiptSha256": hashlib.sha256(raw).hexdigest()}
    run("put-item", {"TableName": table, "Item": {**key,
        "recordJson": {"S": compact(record)}, "receiptJson": {"S": receipt_json}},
        "ConditionExpression": "attribute_not_exists(recordKey)"})
    return "Registered independently verified receipt."


def update_assignment(run, table, key, investigation, hours, now):
    stored = get(run, table, key)
    entries = json.loads(stored["assignmentsJson"]["S"]) if stored else {}
    if hours is None:
        if investigation not in entries:
            return "Investigation was already unassigned."
        del entries[investigation]
        message = "Revoked investigation assignment."
    else:
        case_key = {**key, "recordKey": {"S": f"investigation#{investigation}"}}
        case = get(run, table, case_key)
        if not case.get("recordJson", {}).get("S") or not case.get("receiptJson", {}).get("S"):
            raise ValueError("Register the reviewed authoritative receipt before assigning this investigation.")
        entries[investigation] = {"grantId": str(uuid4()), "approvedAt": now.isoformat(),
                                  "expiresAt": (now + timedelta(hours=hours)).isoformat()}
        message = "Assigned the investigation."

    def active(entry):
        return datetime.fromisoformat(entry["expiresAt"]) > now

    entries = {id_: entry for id_, entry in entries.items() if active(entry)}
    request = {"TableName": table, "Item": {**key, "revision": {"S": str(uuid4())},
               "assignmentsJson": {"S": compact(entries)}}}
    if stored:
        request.update(ConditionExpression="revision = :prior",
                       ExpressionAttributeValues={":prior": stored["revision"]})
    else:
        request.update(ConditionExpression="attribute_not_exists(recordKey)")
    run("put-item", request)
    return message


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", required=True, help="authorized private data custodian profile")
    parser.add_argument("--table", required=True)
    parser.add_argument("--partition", required=True)
    parser.add_argument("--investigation", required=True)
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("register").add_argument("--receipt-file", required=True, type=Path)
    assign = subparsers.add_parser("assign")
    assign.add_argument("--principal-file", required=True, type=Path)
    assign.add_argument("--hours", type=int, choices=range(1, 25), required=True)
    subparsers.add_parser("revoke").add_argument("--principal-file", required=True, type=Path)
    args = parser.parse_args()
    if not TABLE.fullmatch(args.table) or not PARTITION.fullmatch(args.partition) or not ref(args.investigation):
        parser.error("Use the approved private table, partition and opaque investigation reference.")

    def run(operation, request):
        return call(args.profile, operation, request)

    try:
        sort_key = f"investigation#{args.investigation}" if args.command == "register" else operator_row(args.principal_file)
        key = {"caseKey": {"S": args.partition}, "recordKey": {"S": sort_key}}
        if args.command == "register":
            print(register(run, args.table, key, args.receipt_file))
        else:
            print(update_assignment(run, args.table, key, args.investigation, getattr(args, "hours", None), datetime.now(timezone.utc)))
    except (OSError, KeyError, TypeError, json.JSONDecodeError):
        sys.exit("The private input or stored record is unavailable or malformed.")
    except ValueError as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
