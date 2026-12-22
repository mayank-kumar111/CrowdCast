"""Dataset builder creates its output directory when called by runtime bootstrap."""

from __future__ import annotations

import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import pandas as pd

from ml.scripts.build_dataset import build_dataset


class BuildDatasetOutputTests(unittest.TestCase):
    def test_build_dataset_creates_missing_parent_directory(self) -> None:
        dataframe = pd.DataFrame(
            {
                "slot_date": ["2026-01-01"],
                "start_time": ["10:00:00"],
                "capacity": [10],
                "booking_count": [1],
                "booked_visitors": [3],
                "entry_visitors": [3],
                "entered_bookings": [1],
                "target_source": ["observed"],
                "target_visitors": [3],
            }
        )

        with tempfile.TemporaryDirectory() as directory:
            output_path = Path(directory) / "new" / "nested" / "dataset.csv"
            with (
                patch.dict("os.environ", {"DATABASE_URL": "postgresql://test"}),
                patch("ml.scripts.build_dataset.psycopg2.connect", return_value=nullcontext(object())),
                patch("ml.scripts.build_dataset.pd.read_sql_query", return_value=dataframe),
                patch("ml.scripts.build_dataset.bind_legacy_tenant", return_value="1"),
            ):
                result = build_dataset(output_path)

            self.assertTrue(output_path.is_file())
            self.assertEqual(len(result), 1)
            written = pd.read_csv(output_path)
            self.assertEqual(len(written), 1)
            self.assertEqual(written.loc[0, "target_source"], "observed")


if __name__ == "__main__":
    unittest.main()
