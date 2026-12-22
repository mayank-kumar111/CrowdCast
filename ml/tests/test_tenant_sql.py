"""Execute the ML data queries against two-location PostgreSQL temp fixtures.

Set CROWDCAST_ML_TEST_DATABASE_URL to a disposable DB. No permanent tables
or rows are modified, and no model is trained or sent to a hosted service.
"""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import psycopg2
from ml.peak_periods import get_peak_period_predictions
from ml.scripts.build_dataset import build_dataset


TEST_DATABASE_URL = os.getenv("CROWDCAST_ML_TEST_DATABASE_URL")


class FixedModel:
    def predict(self, features):
        return features["booked_visitors"].tolist()


@unittest.skipUnless(TEST_DATABASE_URL, "disposable PostgreSQL URL required")
class TenantSqlTests(unittest.TestCase):
    def setUp(self):
        self.connection = psycopg2.connect(TEST_DATABASE_URL)
        self.addCleanup(self.connection.close)
        with self.connection.cursor() as cursor:
            cursor.execute("""
                CREATE TEMP TABLE locations(id bigint PRIMARY KEY, slug text, status text);
                CREATE TEMP TABLE slots(id integer PRIMARY KEY, location_id bigint, date date,
                    start_time time, end_time time, capacity integer, status text);
                CREATE TEMP TABLE bookings(id integer PRIMARY KEY, slot_id integer,
                    location_id bigint, status text, visitor_count integer);
                CREATE TEMP TABLE visit_events(id integer PRIMARY KEY, booking_id integer,
                    location_id bigint, event_type text, visitor_count integer);
                INSERT INTO locations VALUES
                    (9007199254740993,'science-express','legacy'),
                    (9007199254740995,'other-venue','draft');
                INSERT INTO slots VALUES
                    (101,9007199254740993,CURRENT_DATE+1,'10:00','11:00',20,'available'),
                    (201,9007199254740995,CURRENT_DATE+1,'10:00','11:00',100,'available');
                INSERT INTO bookings VALUES
                    (301,101,9007199254740993,'confirmed',2),
                    (302,201,9007199254740995,'confirmed',70),
                    (303,101,9007199254740995,'confirmed',90);
                INSERT INTO visit_events VALUES
                    (401,301,9007199254740993,'entry',2),
                    (402,302,9007199254740995,'entry',70),
                    (403,301,9007199254740995,'entry',99),
                    (404,303,9007199254740995,'entry',90);
            """)
        self.connection.commit()

    def test_training_dataset_excludes_foreign_rows_and_cross_location_joins(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {"DATABASE_URL": TEST_DATABASE_URL}), patch(
                "ml.scripts.build_dataset.psycopg2.connect", return_value=self.connection
            ):
                rows = build_dataset(Path(directory) / "dataset.csv")
            self.assertEqual(rows["location_id"].tolist(), ["9007199254740993"])
            self.assertEqual(rows["slot_id"].tolist(), [101])
            self.assertEqual(rows["booking_count"].tolist(), [1])
            self.assertEqual(rows["booked_visitors"].tolist(), [2])
            self.assertEqual(rows["entry_visitors"].tolist(), [2])
            self.assertEqual(rows["target_visitors"].tolist(), [2])

    def test_offline_draft_dataset_is_isolated(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {"DATABASE_URL": TEST_DATABASE_URL}), patch(
                "ml.scripts.build_dataset.psycopg2.connect", return_value=self.connection
            ):
                rows = build_dataset(Path(directory) / "draft.csv", "9007199254740995")
            self.assertEqual(rows["location_id"].tolist(), ["9007199254740995"])
            self.assertEqual(rows["slot_id"].tolist(), [201])
            self.assertEqual(rows["booked_visitors"].tolist(), [70])
            self.assertEqual(rows["entry_visitors"].tolist(), [70])

    def test_peak_forecast_returns_only_legacy_slot_and_features(self):
        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory) / "model.joblib"
            model.touch()
            metadata = Path(directory) / "metadata.json"
            metadata.write_text(json.dumps({
                "training_rows": 40,
                "evaluation": {"baseline": {"mae": 10}, "random_forest": {"mae": 2}},
            }))
            with patch.dict(os.environ, {"DATABASE_URL": TEST_DATABASE_URL}), patch(
                "ml.peak_periods.psycopg2.connect", return_value=self.connection
            ), patch("ml.peak_periods.joblib.load", return_value=FixedModel()):
                result = get_peak_period_predictions(model_path=model, metadata_path=metadata)
            self.assertTrue(result["available"])
            self.assertEqual([r["slot_id"] for r in result["peak_periods"]], [101])
            self.assertEqual(result["peak_periods"][0]["booked_visitors"], 2)
            self.assertEqual(result["peak_periods"][0]["predicted_visitors"], 2)
