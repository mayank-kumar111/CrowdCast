"""Local-only read-only ML dataset rehearsal; no training or model publication."""

import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


def local_url(env):
    if env.get("CROWDCAST_STAGING_SERVICE_VERIFY") != "1" or env.get("NODE_ENV") == "production":
        raise ValueError("Explicit local rehearsal required.")
    url = urlsplit(env.get("DATABASE_URL", ""))
    if (url.scheme not in ("postgresql", "postgres") or url.hostname != "127.0.0.1"
            or not url.port or not url.username or not url.password or url.query or url.fragment
            or not re.fullmatch(r"/crowdcast_staging_[a-z0-9_]{1,40}", url.path)):
        raise ValueError("Explicit local staging role URL required.")
    return url.geturl()


def main():
    from contextlib import closing
    url = local_url(os.environ)
    # Never rely on inherited libpq options, services, or a project .env.
    for key in list(os.environ):
        if key.upper().startswith("PG"):
            del os.environ[key]
    os.environ["PGOPTIONS"] = "-c default_transaction_read_only=on -c statement_timeout=5000"
    import psycopg2
    from ml.tenant_scope import bind_tenant
    from ml.scripts.build_dataset import build_dataset

    with closing(psycopg2.connect(url)) as connection:
        with connection:
            with connection.cursor() as cursor:
                cursor.execute("""SELECT current_setting('transaction_read_only')='on',
                    pg_has_role(current_user,'crowdcast_ml_runtime','USAGE'),
                    NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
                    FROM pg_roles WHERE rolname=current_user""")
                if cursor.fetchone() != (True, True, True):
                    raise RuntimeError("ML role preflight failed.")
                cursor.execute("SELECT id::text FROM locations WHERE status='draft' ORDER BY id LIMIT 1")
                draft = cursor.fetchone()
            legacy = bind_tenant(connection)
            if not draft:
                raise RuntimeError("Draft fixture required.")
            try:
                bind_tenant(connection, draft[0])
            except RuntimeError:
                pass
            else:
                raise RuntimeError("Draft scope unexpectedly allowed.")

    with tempfile.TemporaryDirectory(prefix="crowdcast-ml-rehearsal-") as directory:
        frame = build_dataset(Path(directory) / "dataset.csv")
        if frame.empty or set(frame["location_id"]) != {legacy} or not (frame["target_source"] == "observed").any():
            raise RuntimeError("Observed legacy fixture required.")
    print("PASS | ML scoped dataset and draft denial")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("ML rehearsal refused or failed; check local ML role and fixture.")
