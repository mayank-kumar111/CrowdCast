"""Train and evaluate CrowdCast's visitor-flow model on observed attendance.

Evaluation uses a chronological holdout so later visit dates are not randomly mixed
into the training set. The booked-visitors forecast is retained as a simple baseline.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import joblib
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if __package__ in (None, ""):
    sys.path.insert(0, str(PROJECT_ROOT))
from ml.tenant_scope import validate_location_id
from ml.scripts.predict import location_model_path

DEFAULT_DATASET = PROJECT_ROOT / "ml" / "data" / "visitor_flow_dataset.csv"
DEFAULT_MODEL = PROJECT_ROOT / "ml" / "models" / "visitor_flow_model.joblib"
DEFAULT_METADATA = PROJECT_ROOT / "ml" / "models" / "model_metadata.json"

FEATURE_COLUMNS = [
    "capacity",
    "booking_count",
    "booked_visitors",
    "day_of_week",
    "slot_hour",
    "booked_occupancy_percent",
]
TARGET_COLUMN = "target_visitors"
# Require enough real outcomes to leave a meaningful chronological holdout.
MIN_EVALUATION_ROWS = 30
MIN_PEAK_PREDICTION_ROWS = 30
TEST_FRACTION = 0.2


def _metrics(actual: pd.Series, predicted) -> dict[str, float]:
    return {
        "mae": round(float(mean_absolute_error(actual, predicted)), 4),
        "rmse": round(float(mean_squared_error(actual, predicted) ** 0.5), 4),
    }


def _evaluation_metadata(observed: pd.DataFrame) -> tuple[dict | None, str]:
    """Compare RF with booked-visitors baseline on the latest chronological rows."""
    row_count = len(observed)
    if row_count < MIN_EVALUATION_ROWS:
        return None, "insufficient_observed_rows"

    if "slot_date" not in observed.columns:
        raise ValueError("Dataset must contain slot_date for chronological evaluation.")

    ordered = observed.copy()
    ordered["slot_date"] = pd.to_datetime(ordered["slot_date"], errors="raise")
    sort_columns = ["slot_date", "slot_hour"]
    if "slot_id" in ordered.columns:
        sort_columns.append("slot_id")
    ordered = ordered.sort_values(sort_columns, kind="stable").reset_index(drop=True)

    split_index = int(row_count * (1 - TEST_FRACTION))
    split_index = max(1, min(split_index, row_count - 1))
    train_rows = ordered.iloc[:split_index]
    test_rows = ordered.iloc[split_index:]

    model = RandomForestRegressor(
        n_estimators=200,
        random_state=42,
        min_samples_leaf=1,
        n_jobs=1,
    )
    model.fit(train_rows[FEATURE_COLUMNS], train_rows[TARGET_COLUMN])
    rf_predictions = model.predict(test_rows[FEATURE_COLUMNS])

    # A simple operational baseline: assume every booked visitor attends.
    baseline_predictions = test_rows["booked_visitors"].clip(lower=0)
    baseline_metrics = _metrics(test_rows[TARGET_COLUMN], baseline_predictions)
    rf_metrics = _metrics(test_rows[TARGET_COLUMN], rf_predictions)
    rf_metrics["r2"] = round(
        float(r2_score(test_rows[TARGET_COLUMN], rf_predictions)), 4
    )

    improves_on_baseline = rf_metrics["mae"] < baseline_metrics["mae"]
    evaluation = {
        "method": "chronological_holdout",
        "train_rows": int(len(train_rows)),
        "evaluation_rows": int(len(test_rows)),
        "holdout_start_date": test_rows["slot_date"].min().date().isoformat(),
        "baseline": {
            "name": "booked_visitors",
            **baseline_metrics,
        },
        "random_forest": rf_metrics,
        "random_forest_beats_baseline_mae": improves_on_baseline,
    }
    return evaluation, (
        "random_forest_beats_baseline"
        if improves_on_baseline
        else "random_forest_did_not_beat_baseline"
    )


def train_model(dataset_path: Path, model_path: Path, metadata_path: Path, location_id: str | None = None) -> None:
    if not dataset_path.exists():
        raise FileNotFoundError(
            f"Dataset not found: {dataset_path}. Run build_dataset.py first."
        )

    dataframe = pd.read_csv(dataset_path, dtype={"location_id": str})
    if "location_id" in dataframe.columns:
        locations = dataframe["location_id"].unique().tolist()
        if len(locations) != 1:
            raise ValueError("Training requires exactly one location.")
        resolved = validate_location_id(locations[0])
        if location_id is not None and resolved != validate_location_id(location_id):
            raise ValueError("Training dataset location mismatch.")
        location_id = resolved
    elif location_id is not None:
        raise ValueError("Scoped training requires a location-labeled dataset.")
    missing_columns = [
        column
        for column in FEATURE_COLUMNS + [TARGET_COLUMN, "target_source"]
        if column not in dataframe.columns
    ]
    if missing_columns:
        raise ValueError(f"Dataset is missing columns: {', '.join(missing_columns)}")

    observed = dataframe[dataframe["target_source"] == "observed"].copy()
    if location_id is not None:
        # Only completed calendar days; today's slots can still be in progress.
        observed = observed[pd.to_datetime(observed["slot_date"]).dt.date < pd.Timestamp.now(tz="UTC").date()]
    if observed.empty:
        raise ValueError("No observed visit-event rows are available for training.")

    evaluation, evaluation_reason = _evaluation_metadata(observed)
    if evaluation is None:
        print(
            f"Evaluation skipped: only {len(observed)} observed rows available; "
            f"at least {MIN_EVALUATION_ROWS} are required."
        )
    else:
        print("Chronological holdout evaluation:")
        print(json.dumps(evaluation, indent=2))

    X = observed[FEATURE_COLUMNS]
    y = observed[TARGET_COLUMN]
    model = RandomForestRegressor(
        n_estimators=200,
        random_state=42,
        min_samples_leaf=1,
        n_jobs=1,
    )
    # The deployment artifact is refit on all observed outcomes only. Fallback
    # booking targets are never treated as observed attendance.
    model.fit(X, y)

    peak_enabled = bool(
        len(observed) >= MIN_PEAK_PREDICTION_ROWS
        and evaluation is not None
        and evaluation["random_forest_beats_baseline_mae"]
    )
    if len(observed) < MIN_PEAK_PREDICTION_ROWS:
        peak_reason = "insufficient_observed_rows"
    elif evaluation is None:
        peak_reason = "evaluation_unavailable"
    elif not evaluation["random_forest_beats_baseline_mae"]:
        peak_reason = "random_forest_did_not_beat_baseline"
    else:
        peak_reason = "ready"

    metadata = {
        "model_type": "RandomForestRegressor",
        "target": TARGET_COLUMN,
        "features": FEATURE_COLUMNS,
        "training_rows": int(len(observed)),
        "dataset_rows": int(len(dataframe)),
        "target_source_used": "observed",
        "evaluation": evaluation,
        "evaluation_reason": evaluation_reason,
        "peak_period_predictions": {
            "enabled": peak_enabled,
            "minimum_observed_rows": MIN_PEAK_PREDICTION_ROWS,
            "reason": peak_reason,
        },
        "random_state": 42,
    }
    if location_id is not None:
        metadata["location_id"] = location_id
        model.crowdcast_metadata_ = metadata
    model_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_model = model_path.with_name(f".{model_path.name}.{os.getpid()}.tmp")
    joblib.dump(model, temporary_model)
    temporary_model.replace(model_path)

    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_metadata = metadata_path.with_name(
        f".{metadata_path.name}.{os.getpid()}.tmp"
    )
    temporary_metadata.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    temporary_metadata.replace(metadata_path)

    print(f"Model saved to: {model_path}")
    print(f"Metadata saved to: {metadata_path}")
    print(f"Training rows: {len(observed)}")
    print(f"Peak-period predictions enabled: {peak_enabled} ({peak_reason})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", default=str(DEFAULT_DATASET))
    parser.add_argument("--model", default=str(DEFAULT_MODEL))
    parser.add_argument("--metadata", default=str(DEFAULT_METADATA))
    parser.add_argument("--location-id", help="Offline scope; output is isolated under ml/models/locations.")
    args = parser.parse_args()
    if args.location_id is not None:
        location_id = validate_location_id(args.location_id)
        model_path = location_model_path(location_id)
        train_model(Path(args.dataset), model_path,
                    model_path.with_name(DEFAULT_METADATA.name), location_id)
    else:
        train_model(Path(args.dataset), Path(args.model), Path(args.metadata))


if __name__ == "__main__":
    main()
