"""Peak-period forecasting is withheld until historical model evaluation is credible."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from datetime import date, time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pandas as pd

from ml.peak_periods import get_peak_period_predictions


class FakeModel:
    def predict(self, features):
        self.features = features.copy()
        return [30.0, 80.0][: len(features)]


class PeakPeriodTests(unittest.TestCase):
    def _metadata(self, training_rows: int, baseline_mae: float, forest_mae: float) -> dict:
        return {
            "training_rows": training_rows,
            "evaluation": {
                "baseline": {"name": "booked_visitors", "mae": baseline_mae, "rmse": baseline_mae},
                "random_forest": {"mae": forest_mae, "rmse": forest_mae, "r2": 0.7},
                "random_forest_beats_baseline_mae": forest_mae < baseline_mae,
            },
        }

    def test_withholds_forecasts_when_observed_history_is_too_small(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            metadata_path = root / "metadata.json"
            metadata_path.write_text(json.dumps(self._metadata(5, 10, 1)), encoding="utf-8")
            model_path = root / "model.joblib"
            model_path.write_bytes(b"model")

            with patch("ml.peak_periods.psycopg2.connect") as connect:
                result = get_peak_period_predictions(
                    model_path=model_path,
                    metadata_path=metadata_path,
                )

        self.assertFalse(result["available"])
        self.assertEqual(result["reason"], "insufficient_observed_rows")
        self.assertEqual(result["training_rows"], 5)
        connect.assert_not_called()

    def test_withholds_forecasts_when_random_forest_does_not_beat_baseline(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            metadata_path = root / "metadata.json"
            metadata_path.write_text(json.dumps(self._metadata(40, 5, 8)), encoding="utf-8")
            model_path = root / "model.joblib"
            model_path.write_bytes(b"model")

            with patch("ml.peak_periods.psycopg2.connect") as connect:
                result = get_peak_period_predictions(
                    model_path=model_path,
                    metadata_path=metadata_path,
                )

        self.assertFalse(result["available"])
        self.assertEqual(result["reason"], "random_forest_did_not_beat_baseline")
        connect.assert_not_called()

    def test_ranks_upcoming_slots_by_forecast_when_evaluation_is_sufficient(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            metadata_path = root / "metadata.json"
            metadata_path.write_text(json.dumps(self._metadata(40, 20, 5)), encoding="utf-8")
            model_path = root / "model.joblib"
            model_path.write_bytes(b"model")

            connection = MagicMock()
            connection.autocommit = False
            connection.cursor.return_value.__enter__.return_value.fetchall.return_value = [("1",)]
            connection.__enter__.return_value = connection
            connection.__exit__.return_value = False
            slots = pd.DataFrame([
                {
                    "slot_id": 101,
                    "slot_date": date(2026, 10, 20),
                    "start_time": time(10, 0),
                    "capacity": 100,
                    "booking_count": 8,
                    "booked_visitors": 20,
                },
                {
                    "slot_id": 102,
                    "slot_date": date(2026, 10, 21),
                    "start_time": time(11, 0),
                    "capacity": 100,
                    "booking_count": 15,
                    "booked_visitors": 40,
                },
            ])
            model = FakeModel()
            with patch.dict(os.environ, {"DATABASE_URL": "postgresql://test.invalid/db"}):
                with patch("ml.peak_periods.psycopg2.connect", return_value=connection) as connect:
                    with patch("ml.peak_periods.pd.read_sql_query", return_value=slots):
                        with patch("ml.peak_periods.joblib.load", return_value=model):
                            result = get_peak_period_predictions(
                                target_date=date(2026, 10, 21),
                                limit=1,
                                model_path=model_path,
                                metadata_path=metadata_path,
                            )

        connect.assert_called_once()
        self.assertTrue(result["available"])
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["count"], 1)
        self.assertEqual(result["peak_periods"][0]["slot_id"], 102)
        self.assertEqual(result["peak_periods"][0]["predicted_visitors"], 80.0)
        self.assertEqual(result["peak_periods"][0]["crowd_level"], "Almost Full")
        self.assertIn("booked_occupancy_percent", model.features.columns)


if __name__ == "__main__":
    unittest.main()
