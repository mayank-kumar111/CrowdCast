"""Rank upcoming slots by predicted attendance when evaluation supports it."""

from __future__ import annotations

import json
import math
import os
from datetime import date
from pathlib import Path

import joblib
import pandas as pd
import psycopg2

from ml.tenant_scope import bind_legacy_tenant, bind_tenant
from ml.scripts.predict import DEFAULT_MODEL, FEATURE_COLUMNS, crowd_level
from ml.scripts.train_model import DEFAULT_METADATA, MIN_PEAK_PREDICTION_ROWS

PEAK_HORIZON_DAYS = 7


def _unavailable(reason: str, training_rows: int = 0) -> dict:
    return {
        "available": False,
        "status": "insufficient_history" if reason == "insufficient_observed_rows" else "unavailable",
        "reason": reason,
        "training_rows": training_rows,
        "minimum_observed_rows": MIN_PEAK_PREDICTION_ROWS,
        "peak_periods": [],
    }


def _peak_readiness(metadata: dict) -> tuple[bool, str, int]:
    training_rows = int(metadata.get("training_rows") or 0)
    if training_rows < MIN_PEAK_PREDICTION_ROWS:
        return False, "insufficient_observed_rows", training_rows

    evaluation = metadata.get("evaluation")
    if not isinstance(evaluation, dict):
        return False, "evaluation_unavailable", training_rows

    baseline = evaluation.get("baseline")
    forest = evaluation.get("random_forest")
    if not isinstance(baseline, dict) or not isinstance(forest, dict):
        return False, "evaluation_unavailable", training_rows

    baseline_mae = baseline.get("mae")
    forest_mae = forest.get("mae")
    if not isinstance(baseline_mae, (int, float)) or not isinstance(forest_mae, (int, float)):
        return False, "evaluation_unavailable", training_rows
    if not all(math.isfinite(value) and value >= 0 for value in (baseline_mae, forest_mae)):
        return False, "evaluation_unavailable", training_rows
    if forest_mae >= baseline_mae:
        return False, "random_forest_did_not_beat_baseline", training_rows
    return True, "ready", training_rows


def get_peak_period_predictions(
    target_date: date | None = None,
    limit: int = 5,
    model_path: Path = DEFAULT_MODEL,
    metadata_path: Path = DEFAULT_METADATA,
    location_id: str | None = None,
    scoped_model=None,
) -> dict:
    """Return top upcoming slots only when observed history and holdout results justify it.

    The API looks across the next seven calendar days and excludes closed slots and
    already-started slots for today. No prediction is returned for an unevaluated or
    baseline-worse model; clients receive an explicit unavailable status instead.
    """
    if location_id is not None:
        metadata = getattr(scoped_model, "crowdcast_metadata_", {})
        if metadata.get("location_id") != location_id:
            return _unavailable("model_location_mismatch")
    else:
        if not metadata_path.is_file():
            return _unavailable("model_metadata_unavailable")
        try:
            metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return _unavailable("model_metadata_unavailable")

    ready, reason, training_rows = _peak_readiness(metadata)
    if not ready:
        result = _unavailable(reason, training_rows)
        result["evaluation"] = metadata.get("evaluation")
        return result

    if scoped_model is None and not model_path.is_file():
        result = _unavailable("model_artifact_unavailable", training_rows)
        result["status"] = "unavailable"
        return result

    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise RuntimeError("DATABASE_URL is not configured for the ML service.")

    connection = psycopg2.connect(database_url)
    try:
        with connection:
            if location_id is None:
                bind_legacy_tenant(connection)
            else:
                bind_tenant(connection, location_id)
            slots = pd.read_sql_query(
                """
                SELECT
                    s.id AS slot_id,
                    s.date AS slot_date,
                    s.start_time,
                    s.capacity,
                    COUNT(b.id) FILTER (
                        WHERE b.status NOT IN ('cancelled', 'completed')
                    )::INTEGER AS booking_count,
                    COALESCE(SUM(b.visitor_count) FILTER (
                        WHERE b.status NOT IN ('cancelled', 'completed')
                    ), 0)::INTEGER AS booked_visitors
                FROM slots s
                LEFT JOIN bookings b ON b.slot_id = s.id AND b.location_id = s.location_id
                WHERE s.location_id = NULLIF(current_setting('crowdcast.location_id', true), '')::bigint
                  AND s.date >= CURRENT_DATE
                  AND s.date < CURRENT_DATE + %s
                  AND s.status <> 'closed'
                  AND (s.date > CURRENT_DATE OR s.start_time >= LOCALTIME)
                  AND (%s::date IS NULL OR s.date = %s::date)
                GROUP BY s.id
                ORDER BY s.date, s.start_time, s.id
                """,
                connection,
                params=(PEAK_HORIZON_DAYS, target_date, target_date),
            )
    finally:
        connection.close()

    if slots.empty:
        return {
            "available": True,
            "status": "ready",
            "reason": "no_upcoming_slots",
            "training_rows": training_rows,
            "horizon_days": PEAK_HORIZON_DAYS,
            "peak_periods": [],
        }

    slots["slot_date"] = pd.to_datetime(slots["slot_date"], errors="raise")
    slots["day_of_week"] = slots["slot_date"].dt.dayofweek
    slots["slot_hour"] = pd.to_datetime(
        slots["start_time"].astype(str)
    ).dt.hour
    slots["booked_occupancy_percent"] = (
        slots["booked_visitors"] / slots["capacity"] * 100
    ).round(2)

    model = scoped_model if scoped_model is not None else joblib.load(model_path)
    features = slots[FEATURE_COLUMNS]
    raw_predictions = model.predict(features)

    predictions = []
    for index, raw in enumerate(raw_predictions):
        slot = slots.iloc[index]
        capacity = int(slot["capacity"])
        predicted_visitors = round(max(0.0, min(float(raw), float(capacity))), 2)
        predicted_occupancy = round(predicted_visitors / capacity * 100, 2)
        predictions.append({
            "slot_id": int(slot["slot_id"]),
            "date": slot["slot_date"].date().isoformat(),
            "start_time": str(slot["start_time"])[:8],
            "capacity": capacity,
            "booked_visitors": int(slot["booked_visitors"]),
            "predicted_visitors": predicted_visitors,
            "predicted_occupancy_percent": predicted_occupancy,
            "crowd_level": crowd_level(predicted_occupancy),
        })

    predictions.sort(
        key=lambda item: (
            -item["predicted_visitors"],
            item["date"],
            item["start_time"],
            item["slot_id"],
        )
    )
    evaluation = metadata.get("evaluation") or {}
    return {
        "available": True,
        "status": "ready",
        "reason": "evaluated_random_forest_beats_baseline",
        "training_rows": training_rows,
        "horizon_days": PEAK_HORIZON_DAYS,
        "evaluation": {
            "baseline": evaluation["baseline"],
            "random_forest": evaluation["random_forest"],
        },
        "count": min(limit, len(predictions)),
        "peak_periods": predictions[:limit],
    }
