"""The peak-period API applies the same internal API-key gate as predictions."""

from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from ml import api


class PeakPeriodApiTests(unittest.TestCase):
    def test_requires_configured_ml_api_key(self) -> None:
        with patch.dict(os.environ, {"ML_API_KEY": "correct-test-key"}):
            with self.assertRaises(HTTPException) as context:
                api.peak_periods(target_date=None, limit=5, x_ml_api_key="wrong-key")

        self.assertEqual(context.exception.status_code, 401)

    def test_returns_explicit_unavailable_status_when_history_is_not_sufficient(self) -> None:
        payload = {
            "available": False,
            "status": "insufficient_history",
            "reason": "insufficient_observed_rows",
            "training_rows": 5,
            "minimum_observed_rows": 30,
            "peak_periods": [],
        }
        with patch.dict(os.environ, {"ML_API_KEY": "correct-test-key"}):
            with patch.object(api, "_scoped_model", return_value=("1", "test-model")), patch.object(api, "get_peak_period_predictions", return_value=payload) as get_peaks:
                result = api.peak_periods(
                    target_date=None,
                    limit=5,
                    x_ml_api_key="correct-test-key",
                )

        self.assertEqual(result, {**payload, "location_id": "1"})
        get_peaks.assert_called_once_with(target_date=None, limit=5, location_id="1", scoped_model="test-model")


if __name__ == "__main__":
    unittest.main()
