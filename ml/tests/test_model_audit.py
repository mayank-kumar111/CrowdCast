import csv
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from datetime import date, timedelta
from pathlib import Path

from ml.scripts.audit_model import FEATURES, audit, main, metadata_audit

LOCATION = "9007199254740993"
AS_OF = date(2025, 12, 30)


def row(index, day, booked=10, source="observed"):
    observed = source == "observed"
    return dict(location_id=LOCATION, slot_id=str(index), slot_date=day.isoformat(),
                start_time="10:00:00", end_time="11:00:00", capacity=100,
                booking_count=2, booked_visitors=booked, day_of_week=day.weekday(),
                slot_hour=10, booked_occupancy_percent=booked, target_source=source,
                target_visitors=booked if not observed else booked+1,
                entry_visitors=booked+1 if observed else 0, entered_bookings=1 if observed else 0)


def csv_bytes(rows):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode()


def metadata():
    return dict(location_id=LOCATION,model_type="RandomForestRegressor",features=FEATURES,target="target_visitors",
                target_source_used="observed",training_rows=30,dataset_rows=40,evaluation_reason="random_forest_beats_baseline",
                evaluation=dict(method="chronological_holdout",train_rows=24,evaluation_rows=6,holdout_start_date="2025-12-15",
                    baseline=dict(name="booked_visitors",mae=2,rmse=3),random_forest=dict(mae=1,rmse=2),
                    random_forest_beats_baseline_mae=True))


class ModelAuditTests(unittest.TestCase):
    def setUp(self):
        self.rows = [row(i+1, AS_OF-timedelta(days=45),10) for i in range(15)]
        self.rows += [row(i+16, AS_OF-timedelta(days=15),20) for i in range(15)]

    def test_completed_observed_only_and_shift_detection(self):
        rows=self.rows+[row(31,AS_OF),row(32,AS_OF-timedelta(days=1),source="booking_fallback")]
        report=audit(csv_bytes(rows),LOCATION,AS_OF,json.dumps(metadata()).encode())
        self.assertEqual(report["quality"]["observed_completed"],30)
        self.assertEqual(report["quality"]["observed_not_completed"],1)
        self.assertEqual(report["quality"]["fallback_rows"],1)
        self.assertEqual(report["drift"]["status"],"review_shift")
        self.assertEqual(report["drift"]["reference_rows"],15)
        self.assertEqual(report["metadata"]["model_mae"],1)
        self.assertEqual(report["dataset_review_status"],"reviewable")
        self.assertFalse(report["training_authorized"])
        self.assertFalse(report["publication_authorized"])
        self.assertFalse(report["artifact_pair_verified"])

    def test_sparse_windows_and_no_zero_baseline_imputation(self):
        report=audit(csv_bytes(self.rows[:8]),LOCATION,AS_OF)
        self.assertEqual(report["drift"]["status"],"insufficient_observed_rows")
        self.assertEqual(report["dataset_review_status"],"blocked")
        rows=[row(i+1,AS_OF-timedelta(days=45),0) for i in range(15)]
        rows+=self.rows[15:]
        report=audit(csv_bytes(rows),LOCATION,AS_OF)
        feature=next(m for m in report["drift"]["metrics"] if m["feature"]=="booked_visitors")
        self.assertIsNone(feature["change_percent"])
        self.assertTrue(feature["review"])

    def test_mixed_or_missing_location_is_refused(self):
        for patch in [{"location_id":"2"},{"location_id":""},{"location_id":"09007199254740993"}]:
            with self.assertRaises(ValueError):
                audit(csv_bytes([self.rows[0],{**self.rows[1],**patch}]),LOCATION,AS_OF)

    def test_invalid_duplicate_and_excess_counts_block_review(self):
        rows=self.rows+[self.rows[0],{**row(90,AS_OF-timedelta(days=2)),"target_visitors":"NaN"},
                       row(91,AS_OF-timedelta(days=2),101)]
        report=audit(csv_bytes(rows),LOCATION,AS_OF)
        self.assertEqual(report["quality"]["duplicate_slots"],1)
        self.assertEqual(report["quality"]["invalid_rows"],1)
        self.assertEqual(report["quality"]["booked_over_capacity"],1)
        self.assertEqual(report["dataset_review_status"],"blocked")
        self.assertEqual(report["drift"]["status"],"dataset_quality_blocked")

    def test_observed_entries_over_capacity_not_clipped(self):
        r={**self.rows[0],"entry_visitors":120,"target_visitors":120}
        report=audit(csv_bytes([r]),LOCATION,AS_OF)
        self.assertEqual(report["quality"]["observed_over_capacity"],1)

    def test_metadata_scope_and_inconsistent_baseline_refused(self):
        for patch in [{"location_id":"2"},{"features":["capacity"]},{"evaluation_reason":"random_forest_did_not_beat_baseline"}]:
            with self.assertRaises(ValueError):
                metadata_audit(json.dumps({**metadata(),**patch}).encode(),LOCATION,AS_OF)
        bad=metadata();bad["evaluation"]["random_forest"]["mae"]=float("nan")
        with self.assertRaises(ValueError):
            metadata_audit(json.dumps(bad).encode(),LOCATION,AS_OF)

    def test_cli_hashes_without_loading_and_never_prints_scope_or_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            dataset=Path(directory)/"private.csv";dataset.write_bytes(csv_bytes(self.rows))
            model=Path(directory)/"not-a-pickle.joblib";model.write_bytes(b"opaque bytes")
            out,err=io.StringIO(),io.StringIO()
            with redirect_stdout(out),redirect_stderr(err):
                code=main(["--dataset",str(dataset),"--location-id",LOCATION,"--model",str(model),"--as-of",AS_OF.isoformat()])
            self.assertEqual(code,0);self.assertEqual(err.getvalue(),"")
            report=json.loads(out.getvalue())
            self.assertEqual(len(report["model_file_sha256"]),64)
            self.assertNotIn(LOCATION,out.getvalue())
            self.assertNotIn(directory,out.getvalue())
            self.assertEqual(model.read_bytes(),b"opaque bytes")

    def test_cli_refuses_foreign_scope_without_echo(self):
        with tempfile.TemporaryDirectory() as directory:
            dataset=Path(directory)/"private.csv";dataset.write_bytes(csv_bytes(self.rows))
            out,err=io.StringIO(),io.StringIO()
            with redirect_stdout(out),redirect_stderr(err):
                code=main(["--dataset",str(dataset),"--location-id","2","--as-of",AS_OF.isoformat()])
            self.assertEqual(code,2);self.assertEqual(out.getvalue(),"")
            self.assertNotIn(directory,err.getvalue())


if __name__ == "__main__":
    unittest.main()
