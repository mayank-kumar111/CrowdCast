"""Offline, read-only aggregate audit of an explicitly selected scoped dataset.

No database, dotenv, training, model deserialization, publication or output-file writes.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import statistics
import sys
from datetime import date, datetime, timedelta, timezone, time
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from ml.tenant_scope import validate_location_id

FEATURES = ["capacity", "booking_count", "booked_visitors", "day_of_week", "slot_hour", "booked_occupancy_percent"]
REQUIRED = set(FEATURES + ["location_id", "slot_id", "slot_date", "start_time", "end_time",
                            "target_source", "target_visitors", "entry_visitors", "entered_bookings"])
MAX_CSV = 32 * 1024 * 1024
MAX_METADATA = 1024 * 1024
MAX_MODEL = 256 * 1024 * 1024
MIN_TRAINING_ROWS = 30
MIN_WINDOW_ROWS = 10
WINDOW_DAYS = 30


def read_bounded(path: Path, limit: int) -> bytes:
    if not path.is_file():
        raise ValueError("Input must be an explicit local file.")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Input exceeds audit size limit.")
    return data


def fingerprint(path: Path, limit: int) -> str:
    if not path.is_file():
        raise ValueError("Input must be an explicit local file.")
    digest, size = hashlib.sha256(), 0
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            size += len(chunk)
            if size > limit:
                raise ValueError("Input exceeds audit size limit.")
            digest.update(chunk)
    return digest.hexdigest()


def calendar_day(value: str) -> date:
    day = date.fromisoformat(value)
    if day.isoformat() != value:
        raise ValueError("Expected a calendar date.")
    return day


def integer(value: str) -> int:
    if not value.isascii() or not value.isdecimal() or len(value) > 16:
        raise ValueError("Invalid count.")
    result = int(value)
    if result > 9007199254740991:
        raise ValueError("Count exceeds safe range.")
    return result


def valid_row(row: dict, as_of: date) -> dict:
    day = calendar_day(row["slot_date"])
    start, end = time.fromisoformat(row["start_time"]), time.fromisoformat(row["end_time"])
    if start.tzinfo is not None or end.tzinfo is not None or start >= end:
        raise ValueError("Invalid slot time.")
    values = {field: integer(row[field]) for field in FEATURES if field != "booked_occupancy_percent"}
    values.update({field: integer(row[field]) for field in ("target_visitors", "entry_visitors", "entered_bookings")})
    occupancy = float(row["booked_occupancy_percent"])
    if (not values["capacity"] or not math.isfinite(occupancy) or occupancy < 0
            or abs(occupancy - values["booked_visitors"] / values["capacity"] * 100) > 0.011
            or values["day_of_week"] != day.weekday() or values["slot_hour"] != start.hour):
        raise ValueError("Inconsistent slot features.")
    source = row["target_source"]
    if source == "observed":
        if not values["entered_bookings"] or values["target_visitors"] != values["entry_visitors"]:
            raise ValueError("Inconsistent observed target.")
    elif source == "booking_fallback":
        if values["entered_bookings"] or values["entry_visitors"] or values["target_visitors"] != values["booked_visitors"]:
            raise ValueError("Invalid fallback target.")
    else:
        raise ValueError("Unknown target source.")
    return {**values, "booked_occupancy_percent": occupancy, "day": day, "source": source,
            "completed": day < as_of}


def dataset_audit(data: bytes, location: str, as_of: date) -> tuple[dict, list]:
    validate_location_id(location)
    reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    fields = reader.fieldnames or []
    if len(set(fields)) != len(fields) or not REQUIRED.issubset(fields):
        raise ValueError("Dataset schema is incomplete or has duplicate columns.")
    quality = dict(rows=0, invalid_rows=0, duplicate_slots=0, observed_completed=0,
                   observed_not_completed=0, fallback_rows=0, booked_over_capacity=0, observed_over_capacity=0)
    seen, observed = set(), []
    for row in reader:
        quality["rows"] += 1
        # Mixed/unknown tenant data is refused entirely, never aggregated.
        if row.get("location_id") != location:
            raise ValueError("Dataset scope mismatch.")
        try:
            if None in row or any(row.get(key) is None for key in REQUIRED):
                raise ValueError("Malformed row.")
            slot_id = validate_location_id(row["slot_id"])
            value = valid_row(row, as_of)
        except (ValueError, TypeError, OverflowError):
            quality["invalid_rows"] += 1
            continue
        if slot_id in seen:
            quality["duplicate_slots"] += 1
            continue
        seen.add(slot_id)
        quality["booked_over_capacity"] += value["booked_visitors"] > value["capacity"]
        if value["source"] == "booking_fallback":
            quality["fallback_rows"] += 1
        elif value["completed"]:
            quality["observed_completed"] += 1
            quality["observed_over_capacity"] += value["target_visitors"] > value["capacity"]
            observed.append(value)
        else:
            quality["observed_not_completed"] += 1
    return quality, observed


def drift_report(observed: list, as_of: date) -> dict:
    split = as_of - timedelta(days=WINDOW_DAYS)
    start = split - timedelta(days=WINDOW_DAYS)
    reference = [row for row in observed if start <= row["day"] < split]
    recent = [row for row in observed if split <= row["day"] < as_of]
    base = {"reference_rows": len(reference), "recent_rows": len(recent), "window_days": WINDOW_DAYS,
            "minimum_rows_per_window": MIN_WINDOW_ROWS, "reference_from": start.isoformat(),
            "recent_from": split.isoformat(), "to_exclusive": as_of.isoformat()}
    if min(len(reference), len(recent)) < MIN_WINDOW_ROWS:
        return {**base, "status": "insufficient_observed_rows", "metrics": []}
    metrics = []
    for key in ("capacity", "booking_count", "booked_visitors", "booked_occupancy_percent", "target_visitors"):
        before = statistics.mean(row[key] for row in reference)
        after = statistics.mean(row[key] for row in recent)
        change = (after - before) / before * 100 if before else None
        metrics.append({"feature": key, "reference_mean": round(before, 4), "recent_mean": round(after, 4),
                        "change_percent": round(change, 2) if change is not None else None,
                        "review": (abs(change) >= 20 if change is not None else after != before)})
    return {**base, "status": "review_shift" if any(item["review"] for item in metrics) else "no_threshold_shift",
            "threshold_percent": 20, "metrics": metrics}


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate metadata key.")
        result[key] = value
    return result


def metadata_audit(data: bytes, location: str, as_of: date) -> dict:
    metadata = json.loads(data, object_pairs_hook=unique_object)
    if not isinstance(metadata, dict) or metadata.get("location_id") != location:
        raise ValueError("Metadata scope mismatch.")
    is_count = lambda n: type(n) is int and 0 <= n <= 9007199254740991
    finite = lambda n: type(n) in (int, float) and math.isfinite(n) and n >= 0
    training, total = metadata.get("training_rows"), metadata.get("dataset_rows")
    if (metadata.get("model_type") != "RandomForestRegressor" or metadata.get("features") != FEATURES
            or metadata.get("target") != "target_visitors" or metadata.get("target_source_used") != "observed"
            or not is_count(training) or not is_count(total) or not 0 < training <= total):
        raise ValueError("Metadata contract is inconsistent.")
    evaluation = metadata.get("evaluation")
    reason = metadata.get("evaluation_reason")
    result = {"metadata_sha256": hashlib.sha256(data).hexdigest(), "training_rows": training, "dataset_rows": total}
    if evaluation is None:
        if training >= MIN_TRAINING_ROWS or reason != "insufficient_observed_rows":
            raise ValueError("Missing evaluation does not match metadata.")
        return {**result, "status": "evaluation_unavailable"}
    if not isinstance(evaluation, dict):
        raise ValueError("Malformed evaluation.")
    fit, holdout = evaluation.get("train_rows"), evaluation.get("evaluation_rows")
    baseline, model = evaluation.get("baseline"), evaluation.get("random_forest")
    if (evaluation.get("method") != "chronological_holdout" or training < MIN_TRAINING_ROWS
            or not is_count(fit) or not is_count(holdout) or not fit or not holdout or fit + holdout != training
            or calendar_day(evaluation.get("holdout_start_date", "")) >= as_of
            or not isinstance(baseline, dict) or baseline.get("name") != "booked_visitors" or not isinstance(model, dict)
            or not all(finite(item.get(key)) for item in (baseline, model) for key in ("mae", "rmse"))):
        raise ValueError("Evaluation evidence is inconsistent.")
    beats = model["mae"] < baseline["mae"]
    if evaluation.get("random_forest_beats_baseline_mae") is not beats or reason != (
            "random_forest_beats_baseline" if beats else "random_forest_did_not_beat_baseline"):
        raise ValueError("Baseline decision is inconsistent.")
    return {**result, "status": reason, "holdout_rows": holdout, "model_mae": model["mae"],
            "model_rmse": model["rmse"], "baseline_mae": baseline["mae"], "baseline_rmse": baseline["rmse"]}


def audit(dataset: bytes, location: str, as_of: date, metadata: bytes | None = None,
          model_digest: str | None = None) -> dict:
    quality, observed = dataset_audit(dataset, location, as_of)
    clean = not (quality["invalid_rows"] or quality["duplicate_slots"] or quality["booked_over_capacity"])
    drift = drift_report(observed, as_of) if clean else {"status": "dataset_quality_blocked", "metrics": []}
    evidence = metadata_audit(metadata, location, as_of) if metadata is not None else {"status": "not_provided"}
    review = clean and quality["observed_completed"] >= MIN_TRAINING_ROWS
    return {"audit_only": True, "as_of_utc": as_of.isoformat(), "quality": quality,
            "metadata": evidence, "model_file_sha256": model_digest, "artifact_pair_verified": False,
            "drift": drift, "dataset_review_status": "reviewable" if review else "blocked",
            "training_authorized": False, "publication_authorized": False}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--location-id", required=True)
    parser.add_argument("--metadata", type=Path)
    parser.add_argument("--model", type=Path, help="Optional binary hash; never deserialized")
    parser.add_argument("--as-of", type=calendar_day, default=datetime.now(timezone.utc).date())
    args = parser.parse_args(argv)
    try:
        validate_location_id(args.location_id)
        if args.as_of > datetime.now(timezone.utc).date():
            raise ValueError("Future cutoff refused.")
        report = audit(read_bounded(args.dataset, MAX_CSV), args.location_id, args.as_of,
                       read_bounded(args.metadata, MAX_METADATA) if args.metadata else None,
                       fingerprint(args.model, MAX_MODEL) if args.model else None)
    except (OSError, ValueError, TypeError, OverflowError, csv.Error):
        print("Audit refused: check scoped input files, schema, metadata and cutoff.", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, allow_nan=False))
    return 0 if report["dataset_review_status"] == "reviewable" else 1


if __name__ == "__main__":
    raise SystemExit(main())
