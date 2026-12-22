"""Predict expected visitors and occupancy for a future slot."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import joblib
import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if __package__ in (None, ""):
    sys.path.insert(0, str(PROJECT_ROOT))
from ml.tenant_scope import validate_location_id

DEFAULT_MODEL = PROJECT_ROOT / "ml" / "models" / "visitor_flow_model.joblib"

def location_model_path(location_id: str) -> Path:
    return DEFAULT_MODEL.parent / "locations" / validate_location_id(location_id) / DEFAULT_MODEL.name


def load_location_model(location_id: str, model_path: Path | None = None):
    """Load an operator-generated artifact and reject untagged or foreign models."""
    validate_location_id(location_id)
    model = joblib.load(model_path if model_path is not None else location_model_path(location_id))
    metadata = getattr(model, "crowdcast_metadata_", {})
    if metadata.get("location_id") != location_id:
        raise ValueError("Model location mismatch.")
    return model


FEATURE_COLUMNS = [
    "capacity",
    "booking_count",
    "booked_visitors",
    "day_of_week",
    "slot_hour",
    "booked_occupancy_percent",
]


def crowd_level(occupancy_percent: float) -> str:
    """Match the application's slot-status thresholds."""
    if occupancy_percent >= 100:
        return "Full"
    if occupancy_percent >= 80:
        return "Almost Full"
    return "Available"


def validate_inputs(
    capacity: int,
    booking_count: int,
    booked_visitors: int,
    day_of_week: int,
    slot_hour: int,
) -> None:
    if capacity <= 0:
        raise ValueError("capacity must be greater than 0")
    if booking_count < 0:
        raise ValueError("booking_count cannot be negative")
    if booked_visitors < 0:
        raise ValueError("booked_visitors cannot be negative")
    if booked_visitors > capacity:
        raise ValueError("booked_visitors cannot exceed capacity")
    if day_of_week not in range(7):
        raise ValueError("day_of_week must be between 0 (Monday) and 6 (Sunday)")
    if slot_hour not in range(24):
        raise ValueError("slot_hour must be between 0 and 23")


def predict(
    model_path: Path,
    capacity: int,
    booking_count: int,
    booked_visitors: int,
    day_of_week: int,
    slot_hour: int,
    model=None,
) -> dict[str, float | int | str]:
    if model is None and not model_path.exists():
        raise FileNotFoundError(
            f"Model not found: {model_path}. Run train_model.py first."
        )

    validate_inputs(
        capacity, booking_count, booked_visitors, day_of_week, slot_hour
    )

    booked_occupancy_percent = round(booked_visitors / capacity * 100, 2)
    features = pd.DataFrame(
        [
            [
                capacity,
                booking_count,
                booked_visitors,
                day_of_week,
                slot_hour,
                booked_occupancy_percent,
            ]
        ],
        columns=FEATURE_COLUMNS,
    )

    if model is None:
        model = joblib.load(model_path)
    raw_prediction = float(model.predict(features)[0])

    # A visitor count cannot be negative or exceed the slot capacity.
    predicted_visitors = round(max(0.0, min(raw_prediction, float(capacity))), 2)
    predicted_occupancy_percent = round(
        predicted_visitors / capacity * 100, 2
    )

    return {
        "predicted_visitors": predicted_visitors,
        "predicted_occupancy_percent": predicted_occupancy_percent,
        "crowd_level": crowd_level(predicted_occupancy_percent),
        "capacity": capacity,
        "booked_visitors": booked_visitors,
        "booked_occupancy_percent": booked_occupancy_percent,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capacity", type=int, required=True)
    parser.add_argument("--booking-count", type=int, required=True)
    parser.add_argument("--booked-visitors", type=int, required=True)
    parser.add_argument(
        "--day-of-week",
        type=int,
        required=True,
        help="0=Monday, 1=Tuesday, ..., 6=Sunday",
    )
    parser.add_argument("--slot-hour", type=int, required=True, help="0-23")
    parser.add_argument("--model", default=str(DEFAULT_MODEL))
    parser.add_argument("--location-id", help="Use the separate, identity-bound offline model.")
    args = parser.parse_args()
    model = load_location_model(args.location_id) if args.location_id is not None else None

    result = predict(
        model_path=Path(args.model),
        capacity=args.capacity,
        booking_count=args.booking_count,
        booked_visitors=args.booked_visitors,
        day_of_week=args.day_of_week,
        slot_hour=args.slot_hour,
        model=model,
    )

    print("Visitor Flow Prediction")
    print(f"Predicted visitors: {result['predicted_visitors']}")
    print(f"Predicted occupancy: {result['predicted_occupancy_percent']}%")
    print(f"Crowd level: {result['crowd_level']}")
    print(f"Booked visitors: {result['booked_visitors']}")
    print(f"Booked occupancy: {result['booked_occupancy_percent']}%")


if __name__ == "__main__":
    main()
