from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from investigation_assignment import operator_row, register, update_assignment


class AssignmentDataTest(unittest.TestCase):
    def setUp(self):
        self.rows = {}
        self.partition = {"caseKey": {"S": "fixture-partition"}}
        self.operator = {**self.partition, "recordKey": {"S": "operator#fixture"}}
        self.now = datetime(2026, 10, 1, tzinfo=timezone.utc)

    def run_data(self, operation, request):
        if operation == "get-item":
            self.assertTrue(request["ConsistentRead"])
            return {"Item": self.rows.get(request["Key"]["recordKey"]["S"], {})}
        self.assertEqual(operation, "put-item")
        item = request["Item"]
        key = item["recordKey"]["S"]
        existing = self.rows.get(key)
        if existing:
            self.assertEqual(request["ConditionExpression"], "revision = :prior")
            self.assertEqual(request["ExpressionAttributeValues"][":prior"], existing["revision"])
        else:
            self.assertEqual(request["ConditionExpression"], "attribute_not_exists(recordKey)")
        self.rows[key] = item

    def test_assign_and_revoke_while_other_case_remains(self):
        with TemporaryDirectory() as folder:
            original = Path(folder) / "receipt.json"
            for id_ in ["case-a", "case-b"]:
                data = {"ownerSubject": "fixture-owner", "caseKey": "original-case",
                        "input": {"investigationId": id_, "targetRef": "fixture-target"},
                        "proof": {"independentlyVerified": True, "observedAt": "2026-01-01T13:14:15.012Z"}}
                original.write_text(json.dumps(data, indent=2) + "\n")
                register(self.run_data, "fixture-table", {**self.partition, "recordKey": {"S": f"investigation#{id_}"}}, original)
                item = self.rows[f"investigation#{id_}"]
                self.assertEqual(item["receiptJson"]["S"].encode(), original.read_bytes())
                self.assertEqual(json.loads(item["recordJson"]["S"])["receiptSha256"], hashlib.sha256(original.read_bytes()).hexdigest())

        def change(case, hours):
            update_assignment(self.run_data, "fixture-table", self.operator, case, hours, self.now)
            return json.loads(self.rows["operator#fixture"]["assignmentsJson"]["S"])

        original_a = change("case-a", 4)["case-a"]
        both = change("case-b", 4)
        self.assertEqual(set(both), {"case-a", "case-b"})
        self.assertEqual(both["case-a"], original_a)
        self.assertEqual(change("case-b", None), {"case-a": original_a})
        self.assertNotEqual(change("case-b", 4)["case-b"]["grantId"], both["case-b"]["grantId"])
        with self.assertRaisesRegex(ValueError, "Register the reviewed authoritative receipt"):
            change("unregistered-case", 4)

    def test_key_is_derived_from_verified_issuer_and_subject(self):
        with TemporaryDirectory() as folder:
            principal = Path(folder) / "principal.json"
            issuer = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Fixture"
            subject = "74189803-5b6a-4cc1-9636-2638eaef167e"
            principal.write_text(json.dumps({"issuer": issuer, "subject": subject, "displayName": "Fixture"}))
            expected = hashlib.sha256(f'["{issuer}","{subject}"]'.encode()).hexdigest()
            self.assertEqual(operator_row(principal), f"operator#{expected}")


if __name__ == "__main__":
    unittest.main()
