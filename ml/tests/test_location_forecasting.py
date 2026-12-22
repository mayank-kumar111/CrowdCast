import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import pandas as pd
from fastapi import HTTPException

from ml import api
from ml.tenant_scope import bind_tenant, validate_location_id
from ml.scripts.train_model import train_model
from ml.scripts.predict import load_location_model, predict, location_model_path
from ml.peak_periods import get_peak_period_predictions

A = "9007199254740993"
B = "9007199254740995"


class LocationForecastTests(unittest.TestCase):
    def test_invalid_ids_and_draft_registry_denied(self):
        for value in ("../1", "01", "0", "9223372036854775808", 1):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_location_id(value)
        connection = MagicMock(autocommit=False)
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        with self.assertRaises(RuntimeError):
            bind_tenant(connection, B)
        self.assertIn("status = 'legacy'", cursor.execute.call_args.args[0])
        self.assertEqual(cursor.execute.call_args.args[1], (B,))
        cursor.fetchall.return_value = [(B,)]
        self.assertEqual(bind_tenant(connection, B, offline=True), B)

    def test_training_rejects_mixed_or_mismatched_location_labels(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            dataset = root / "data.csv"
            pd.DataFrame({"location_id": [A, B]}).to_csv(dataset, index=False)
            with self.assertRaisesRegex(ValueError, "exactly one"):
                train_model(dataset, root / "model", root / "metadata", A)
            pd.DataFrame({"location_id": [B]}).to_csv(dataset, index=False)
            with self.assertRaisesRegex(ValueError, "mismatch"):
                train_model(dataset, root / "model", root / "metadata", A)
            self.assertFalse((root / "model").exists())

    def test_two_location_models_are_identity_bound_and_sparse_peaks_withheld(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            models = {}
            for location, attendance in ((A, 2), (B, 70)):
                folder = root / location
                folder.mkdir()
                dataset = folder / "data.csv"
                pd.DataFrame([dict(location_id=location, slot_date="2020-01-01",
                    capacity=100, booking_count=1, booked_visitors=80, day_of_week=2,
                    slot_hour=10, booked_occupancy_percent=80, target_visitors=attendance,
                    target_source="observed")]).to_csv(dataset, index=False)
                train_model(dataset, folder / "model", folder / "metadata", location)
                models[location] = load_location_model(location, folder / "model")
                self.assertEqual(models[location].crowdcast_metadata_["location_id"], location)
            self.assertNotEqual(location_model_path(A), location_model_path(B))
            for location, expected in ((A, 2), (B, 70)):
                forecast = predict(root / location / "model", 100, 1, 80, 2, 10, model=models[location])
                self.assertEqual(forecast["predicted_visitors"], expected)
            with self.assertRaisesRegex(ValueError, "mismatch"):
                load_location_model(A, root / B / "model")
            with patch.dict(os.environ, {"ML_API_KEY": "test-key"}), patch(
                "ml.api._scoped_model", return_value=(A, models[A])
            ):
                result = api.predict_visitors(api.PredictionRequest(location_id=A,
                    capacity=100, booking_count=1, booked_visitors=80,
                    day_of_week=2, slot_hour=10), x_ml_api_key="test-key")
                self.assertEqual(result["location_id"], A)
                self.assertEqual(result["predicted_visitors"], 2)
                self.assertEqual(result["training_rows"], 1)
                self.assertEqual(result["evaluation_status"], "insufficient_observed_rows")
            result = get_peak_period_predictions(location_id=A, scoped_model=models[A])
            self.assertEqual(result["reason"], "insufficient_observed_rows")
            result = get_peak_period_predictions(location_id=A, scoped_model=models[B])
            self.assertEqual(result["reason"], "model_location_mismatch")
            connection = MagicMock()
            with patch.dict(os.environ, {"DATABASE_URL": "test", "ML_API_KEY": "test-key"}), patch(
                "ml.api.psycopg2.connect", return_value=connection
            ), patch("ml.api.bind_tenant", return_value=A), patch("ml.scripts.predict.joblib.load", return_value=models[B]):
                with self.assertRaises(HTTPException) as error:
                    api._scoped_model(A)
                self.assertEqual(error.exception.status_code, 503)

    def test_explicit_scope_requires_configured_internal_key(self):
        with patch.dict(os.environ, {"ML_API_KEY": ""}), patch("ml.api._scoped_model") as model:
            with self.assertRaises(HTTPException) as error:
                api.peak_periods(target_date=None, limit=5, x_ml_api_key=None, location_id=A)
            self.assertEqual(error.exception.status_code, 503)
            with self.assertRaises(HTTPException) as legacy_error:
                api.peak_periods(target_date=None, limit=5, x_ml_api_key=None)
            self.assertEqual(legacy_error.exception.status_code, 503)
            model.assert_not_called()
