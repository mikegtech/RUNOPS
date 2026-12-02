import json
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import Mock, patch

from codex_trial import LABEL, verify


TRIAL = "a" * 32


def row(kind, values, trial=TRIAL):
    return {"metric": {f"@resource.{LABEL}": trial, "token_type": kind}, "values": values}


class VerifyTrial(unittest.TestCase):
    def read(self, rows, result_type="matrix"):
        state = {"state": "accepted", "trial": TRIAL, "started_ns": 100 * 10**9, "ended_ns": 101 * 10**9}
        data = {"status": "success", "data": {"resultType": result_type, "result": rows}}
        with (
            patch("codex_trial.request", return_value=(200, "synthetic-aws-receipt", json.dumps(data))),
            patch("codex_trial.time.time", return_value=320),
            patch("codex_trial.save_state") as save,
            redirect_stdout(StringIO()),
        ):
            status = verify(Mock(), state)
        return status, state, save

    def test_rejects_returned_series_without_value_samples(self):
        for missing in ([], [[100, "0"]]):
            with self.subTest(missing=missing):
                status, state, save = self.read(
                    [row("input", [[100, "1"]]), row("output", missing), row("total", [[100, "1"]])]
                )
                self.assertEqual((status, state["state"]), (2, "accepted"))
                save.assert_not_called()

    def test_rejects_nonfinite_wrong_window_and_unrelated_data(self):
        for incorrect in (
            row("input", [[100, "NaN"]]),
            row("input", [[321, "1"]]),
            row("input", [[100, "1"]], trial="b" * 32),
        ):
            with self.subTest(incorrect=incorrect):
                status, _, save = self.read(
                    [incorrect, row("output", [[100, "1"]]), row("total", [[100, "1"]])]
                )
                self.assertEqual(status, 2)
                save.assert_not_called()

    def test_requires_all_core_token_types_and_matrix_shape(self):
        status, _, save = self.read([row("input", [[100, "1"]])])
        self.assertEqual(status, 2)
        save.assert_not_called()
        status, _, save = self.read(
            [row(kind, [[100, "1"]]) for kind in ("input", "output", "total")], result_type="vector"
        )
        self.assertEqual(status, 2)
        save.assert_not_called()

    def test_marks_verified_only_for_positive_scoped_samples(self):
        status, state, save = self.read([row(kind, [[100, "1"]]) for kind in ("input", "output", "total")])
        self.assertEqual((status, state["state"]), (0, "verified"))
        self.assertEqual(state["aws_read_request"], "synthetic-aws-receipt")
        save.assert_called_once_with(state)
