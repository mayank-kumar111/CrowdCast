"""Background bootstrap for the ML model.

Model training is deliberately kept out of the image build. At runtime, the
service retries dataset extraction/training until PostgreSQL is reachable and
at least one observed attendance row is available. The API can start before
that condition is met, while predictions remain unavailable until an actual
model artifact has been saved.
"""

from __future__ import annotations

import asyncio
import json
import joblib
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from ml.scripts.build_dataset import build_dataset
from ml.scripts.predict import DEFAULT_MODEL
from ml.scripts.train_model import DEFAULT_DATASET, DEFAULT_METADATA, train_model


DEFAULT_RETRY_INTERVAL_SECONDS = 60
DEFAULT_MODEL_REFRESH_INTERVAL_SECONDS = 6 * 60 * 60


def resolve_retry_interval_seconds(value: int | float | str | None = None) -> int:
    """Return a safe positive retry interval, defaulting to 60 seconds."""
    configured = value if value is not None else os.getenv(
        "ML_BOOTSTRAP_RETRY_INTERVAL_SECONDS",
        str(DEFAULT_RETRY_INTERVAL_SECONDS),
    )
    try:
        parsed = int(configured)
    except (TypeError, ValueError):
        return DEFAULT_RETRY_INTERVAL_SECONDS
    return parsed if parsed > 0 else DEFAULT_RETRY_INTERVAL_SECONDS


def _log_event(level: str, event: str, **fields: object) -> None:
    """Emit one JSON log line without exposing exception messages/secrets."""
    payload = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": level,
        "event": event,
        "service": os.getenv("SERVICE_NAME", "crowdcast-ml"),
        "environment": os.getenv("NODE_ENV", os.getenv("ENVIRONMENT", "production")),
        **fields,
    }
    print(json.dumps(payload, default=str), flush=True)


def train_model_from_database() -> None:
    """Refresh the dataset and train a model from observed attendance rows."""
    dataframe = build_dataset(DEFAULT_DATASET)
    train_model(
        dataset_path=DEFAULT_DATASET,
        model_path=DEFAULT_MODEL,
        metadata_path=DEFAULT_METADATA,
    )
    _log_event(
        "info",
        "ml.model_training_completed",
        dataset_rows=len(dataframe),
        model_path=str(DEFAULT_MODEL.name),
    )


def _bootstrap_ready(model_path: Path) -> bool:
    if not model_path.is_file():
        return False
    # Upgrade old legacy artifacts at startup instead of serving an untagged
    # model or waiting six hours for the refresh loop. Custom test paths retain
    # the existing file-readiness contract.
    if model_path != DEFAULT_MODEL:
        return True
    try:
        return bool(getattr(joblib.load(model_path), "crowdcast_metadata_", {}).get("location_id"))
    except Exception:
        return False


async def ensure_model_available(
    model_path: Path = DEFAULT_MODEL,
    train_fn: Callable[[], object] = train_model_from_database,
    retry_interval_seconds: int | float | str | None = None,
    sleep: Callable[[float], object] = asyncio.sleep,
    run_in_thread: Callable[..., object] = asyncio.to_thread,
) -> None:
    """Retry runtime training until a model artifact exists or task is cancelled."""
    interval = resolve_retry_interval_seconds(retry_interval_seconds)

    while not _bootstrap_ready(model_path):
        try:
            await run_in_thread(train_fn)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # database outage or insufficient observed rows
            _log_event(
                "warning",
                "ml.model_bootstrap_retry",
                error_type=type(error).__name__,
                retry_interval_seconds=interval,
                reason="database_unavailable_or_observed_attendance_insufficient",
            )

        if _bootstrap_ready(model_path):
            _log_event(
                "info",
                "ml.model_ready",
                model_available=True,
                model_path=str(model_path.name),
            )
            return

        await sleep(interval)



def resolve_model_refresh_interval_seconds(
    value: int | float | str | None = None,
) -> int:
    """Return the refresh cadence; defaults to six hours."""
    configured = value if value is not None else os.getenv(
        "ML_MODEL_REFRESH_INTERVAL_SECONDS",
        str(DEFAULT_MODEL_REFRESH_INTERVAL_SECONDS),
    )
    try:
        parsed = int(configured)
    except (TypeError, ValueError):
        return DEFAULT_MODEL_REFRESH_INTERVAL_SECONDS
    return parsed if parsed > 0 else DEFAULT_MODEL_REFRESH_INTERVAL_SECONDS


async def refresh_model_periodically(
    model_path: Path = DEFAULT_MODEL,
    train_fn: Callable[[], object] = train_model_from_database,
    refresh_interval_seconds: int | float | str | None = None,
    sleep: Callable[[float], object] = asyncio.sleep,
    run_in_thread: Callable[..., object] = asyncio.to_thread,
) -> None:
    """Refresh model/metadata as real attendance history grows, preserving old model on errors."""
    interval = resolve_model_refresh_interval_seconds(refresh_interval_seconds)

    while True:
        await sleep(interval)
        if not _bootstrap_ready(model_path):
            # Initial bootstrap owns retries while there is no model yet.
            continue

        try:
            await run_in_thread(train_fn)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            _log_event(
                "warning",
                "ml.model_refresh_failed",
                error_type=type(error).__name__,
                retry_interval_seconds=interval,
                model_available=True,
            )
            continue

        _log_event(
            "info",
            "ml.model_refresh_completed",
            model_available=True,
            model_path=str(model_path.name),
            refresh_interval_seconds=interval,
        )
