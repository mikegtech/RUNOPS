import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call, patch

from botocore.exceptions import ClientError

from deploy_target import NAME, REGION, ROLE, TAGS, deploy


ACCOUNT = "0" * 12
RUNTIME_ID = f"{NAME}-{'A' * 10}"
RUNTIME_ARN = f"arn:aws:bedrock-agentcore:{REGION}:{ACCOUNT}:runtime/{RUNTIME_ID}"
GROUP = f"/aws/bedrock-agentcore/runtimes/{RUNTIME_ID}-DEFAULT"
GROUP_ARN = f"arn:aws:logs:{REGION}:{ACCOUNT}:log-group:{GROUP}"
VERSION = "2"
OWNERSHIP_READS = {
    "control.get_agent_runtime",
    "control.list_tags_for_resource",
    "logs.describe_log_groups",
    "logs.list_tags_for_resource",
}


class ResumeTarget(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(TemporaryDirectory())
        self.archive = Path(temp) / "synthetic.zip"
        self.archive.write_bytes(b"synthetic artifact")
        self.receipt = {
            "account": ACCOUNT, "region": REGION, "artifact_bucket": "synthetic-target-bucket",
            "runtime_id": RUNTIME_ID, "runtime_arn": RUNTIME_ARN,
            "version": VERSION, "endpoint": "DEFAULT", "runtime_log_group": GROUP,
        }
        self.clients = Mock()
        self.control = self.clients.control
        self.logs = self.clients.logs
        self.s3 = self.clients.s3
        self.iam = self.clients.iam
        self.services = {"bedrock-agentcore-control": self.control, "logs": self.logs, "s3": self.s3, "iam": self.iam}
        self.control.get_agent_runtime.return_value = {
            "agentRuntimeArn": RUNTIME_ARN, "agentRuntimeId": RUNTIME_ID,
            "agentRuntimeName": NAME, "agentRuntimeVersion": VERSION,
        }
        self.control.list_tags_for_resource.return_value = {"tags": dict(TAGS)}
        self.group_description = {"logGroupName": GROUP, "logGroupArn": GROUP_ARN, "arn": f"{GROUP_ARN}:*"}
        self.logs.describe_log_groups.return_value = {"logGroups": [self.group_description]}
        self.logs.list_tags_for_resource.return_value = {"tags": dict(TAGS)}
        self.s3.put_object.return_value = {"ResponseMetadata": {"RequestId": "synthetic-upload"}}
        self.iam.get_role.return_value = {"Role": {
            "Arn": f"arn:aws:iam::{ACCOUNT}:role/{ROLE}",
            "Tags": [{"Key": key, "Value": value} for key, value in TAGS.items()],
        }}
        self.save = self.enterContext(patch("deploy_target.receipt_update"))
        self.enterContext(patch("deploy_target.event"))

    def resume(self):
        deploy(self.services.__getitem__, ACCOUNT, self.receipt, self.archive)

    def assert_denied_without_writes(self, message):
        self.clients.reset_mock()
        with self.assertRaisesRegex(ValueError, message):
            self.resume()
        writes = [operation for operation, _, _ in self.clients.mock_calls if operation not in OWNERSHIP_READS]
        self.assertEqual(writes, [])
        self.save.assert_not_called()

    def test_denies_mismatched_or_incomplete_receipt(self):
        for changes in (
            {"runtime_id": f"other_runtime-{'A' * 10}"},
            {"runtime_arn": RUNTIME_ARN.replace(ACCOUNT, "1" * 12)},
            {"runtime_arn": RUNTIME_ARN.replace(NAME, "other_runtime"), "runtime_id": f"other_runtime-{'A' * 10}"},
            {"runtime_log_group": f"{GROUP}-other"},
            {"version": "02"},
        ):
            with self.subTest(fields=list(changes)), patch.dict(self.receipt, changes):
                self.assert_denied_without_writes("receipt scope mismatch")
        del self.receipt["runtime_arn"]
        self.assert_denied_without_writes("receipt is incomplete")

    def test_denies_runtime_identity_or_version_drift(self):
        runtime = self.control.get_agent_runtime.return_value
        for field, value in (
            ("agentRuntimeArn", f"{RUNTIME_ARN}-other"),
            ("agentRuntimeId", f"{RUNTIME_ID}-other"),
            ("agentRuntimeName", "other_runtime"),
            ("agentRuntimeVersion", "3"),
        ):
            with self.subTest(field=field), patch.dict(runtime, {field: value}):
                self.assert_denied_without_writes("Runtime identity or version mismatch")

    def test_denies_runtime_or_log_group_ownership_drift(self):
        for client, resource in ((self.control, "Runtime"), (self.logs, "log group")):
            with self.subTest(resource=resource), patch.dict(
                client.list_tags_for_resource.return_value["tags"], {"Purpose": "shared"},
            ):
                self.assert_denied_without_writes(f"{resource} ownership mismatch")

    def test_denies_unrelated_or_missing_recorded_log_group(self):
        foreign_arn = GROUP_ARN.replace(ACCOUNT, "1" * 12)
        with patch.dict(self.group_description, {"logGroupArn": foreign_arn}):
            self.assert_denied_without_writes("log group identity mismatch")
        self.logs.describe_log_groups.return_value = {"logGroups": []}
        self.assert_denied_without_writes("Recorded target log group is missing")

    def test_conflicting_group_create_stops_before_other_writes(self):
        del self.receipt["runtime_log_group"]
        self.logs.describe_log_groups.return_value = {"logGroups": []}
        self.logs.create_log_group.side_effect = ClientError(
            {"Error": {"Code": "ResourceAlreadyExistsException"}}, "CreateLogGroup",
        )
        with self.assertRaises(ClientError):
            self.resume()
        writes = [operation for operation, _, _ in self.clients.mock_calls if operation not in OWNERSHIP_READS]
        self.assertEqual(writes, ["logs.create_log_group"])
        self.save.assert_not_called()

    def test_resumes_interrupted_setup_with_unrecorded_group(self):
        del self.receipt["runtime_log_group"]
        self.logs.describe_log_groups.return_value = {"logGroups": []}
        self.resume()
        first_write = next(operation for operation in self.clients.mock_calls if operation[0] not in OWNERSHIP_READS)
        self.assertEqual(first_write, call.logs.create_log_group(logGroupName=GROUP, tags=TAGS))
        self.logs.put_retention_policy.assert_called_once_with(logGroupName=GROUP, retentionInDays=7)

    def test_resumes_only_after_exact_runtime_and_group_readback(self):
        self.resume()
        self.assertEqual(self.clients.mock_calls[:4], [
            call.control.get_agent_runtime(agentRuntimeId=RUNTIME_ID),
            call.control.list_tags_for_resource(resourceArn=RUNTIME_ARN),
            call.logs.describe_log_groups(logGroupIdentifiers=[GROUP]),
            call.logs.list_tags_for_resource(resourceArn=GROUP_ARN),
        ])
        self.control.create_agent_runtime.assert_not_called()
        self.logs.create_log_group.assert_not_called()
        self.logs.put_retention_policy.assert_called_once_with(logGroupName=GROUP, retentionInDays=7)
