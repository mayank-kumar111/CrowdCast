"""Build the Module 3 visitor-flow training dataset from PostgreSQL.

Target: one row per historical slot, using actual entry events when available
and booking volume as a fallback target for slots with no scan history.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import pandas as pd
import psycopg2
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[2]
# Preserve the documented direct script invocation as well as module imports.
if __package__ in (None, ""):
    sys.path.insert(0, str(PROJECT_ROOT))
from ml.tenant_scope import bind_legacy_tenant, bind_tenant, validate_location_id

if os.getenv("CROWDCAST_STAGING_SERVICE_VERIFY") != "1":
    load_dotenv(PROJECT_ROOT / "server" / ".env")

QUERY = """
WITH slot_bookings AS (
    SELECT
        s.id AS slot_id,
        s.date AS slot_date,
        s.start_time,
        s.end_time,
        s.capacity,
        COUNT(b.id) FILTER (WHERE b.status <> 'cancelled')::INTEGER AS booking_count,
        COALESCE(
            SUM(b.visitor_count) FILTER (WHERE b.status <> 'cancelled'),
            0
        )::INTEGER AS booked_visitors
    FROM slots s
    LEFT JOIN bookings b ON b.slot_id = s.id AND b.location_id = s.location_id
    WHERE s.location_id = NULLIF(current_setting('crowdcast.location_id', true), '')::bigint
    GROUP BY s.id, s.date, s.start_time, s.end_time, s.capacity
),
slot_entries AS (
    SELECT
        b.slot_id,
        COALESCE(SUM(e.visitor_count) FILTER (WHERE e.event_type = 'entry'), 0)::INTEGER AS entry_visitors,
        COUNT(DISTINCT b.id) FILTER (WHERE e.event_type = 'entry')::INTEGER AS entered_bookings
    FROM bookings b
    LEFT JOIN visit_events e ON e.booking_id = b.id AND e.location_id = b.location_id
    JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
    WHERE b.location_id = NULLIF(current_setting('crowdcast.location_id', true), '')::bigint
      AND b.status <> 'cancelled'
    GROUP BY b.slot_id
)
SELECT
    sb.slot_id,
    sb.slot_date,
    sb.start_time,
    sb.end_time,
    sb.capacity,
    sb.booking_count,
    sb.booked_visitors,
    COALESCE(se.entry_visitors, 0)::INTEGER AS entry_visitors,
    COALESCE(se.entered_bookings, 0)::INTEGER AS entered_bookings,
    CASE
        WHEN COALESCE(se.entered_bookings, 0) > 0 THEN 'observed'
        ELSE 'booking_fallback'
    END AS target_source,
    CASE
        WHEN COALESCE(se.entered_bookings, 0) > 0 THEN COALESCE(se.entry_visitors, 0)
        ELSE sb.booked_visitors
    END::INTEGER AS target_visitors
FROM slot_bookings sb
LEFT JOIN slot_entries se ON se.slot_id = sb.slot_id
ORDER BY sb.slot_date, sb.start_time, sb.slot_id;
"""


def build_dataset(output_path: Path, location_id: str | None = None) -> pd.DataFrame:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise RuntimeError(
            "DATABASE_URL is missing. Add it to server/.env before running this script."
        )

    with psycopg2.connect(database_url) as connection:
        resolved = (bind_legacy_tenant(connection) if location_id is None
                    else bind_tenant(connection, location_id, offline=True))
        dataframe = pd.read_sql_query(QUERY, connection)

    dataframe.insert(0, "location_id", resolved)

    dataframe["slot_date"] = pd.to_datetime(dataframe["slot_date"])
    dataframe["day_of_week"] = dataframe["slot_date"].dt.dayofweek
    dataframe["day_name"] = dataframe["slot_date"].dt.day_name()
    dataframe["slot_hour"] = pd.to_datetime(
        dataframe["start_time"].astype(str)
    ).dt.hour
    dataframe["booked_occupancy_percent"] = (
        dataframe["booked_visitors"] / dataframe["capacity"] * 100
    ).round(2)
    dataframe["target_occupancy_percent"] = (
        dataframe["target_visitors"] / dataframe["capacity"] * 100
    ).round(2)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    dataframe.to_csv(output_path, index=False)
    return dataframe


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        default=str(PROJECT_ROOT / "ml" / "data" / "visitor_flow_dataset.csv"),
        help="CSV output path",
    )
    parser.add_argument("--location-id", help="Offline registry ID; requires a separate output path.")
    args = parser.parse_args()
    if args.location_id is not None:
        validate_location_id(args.location_id)
        if Path(args.output).resolve() == (PROJECT_ROOT / "ml/data/visitor_flow_dataset.csv").resolve():
            parser.error("--location-id requires a separate --output path")

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    dataframe = build_dataset(output_path, args.location_id)
    print(f"Dataset written to: {output_path}")
    print(f"Rows: {len(dataframe)}")
    if dataframe.empty:
        print("WARNING: No slots were found. Create historical slots/bookings before training.")
    else:
        print("Target source counts:")
        print(dataframe["target_source"].value_counts().to_string())
        print("Columns:")
        print(", ".join(dataframe.columns))


if __name__ == "__main__":
    main()
