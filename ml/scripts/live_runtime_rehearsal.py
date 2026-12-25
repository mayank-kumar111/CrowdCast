"""Loopback-only actual ML HTTP routes with a temporary synthetic model."""

import os
import socket
import sys
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlsplit

from ml.scripts.verify_runtime import local_url


def rehearsal_url(env):
    if env.get("CROWDCAST_STAGING_LIVE_ML_VERIFY") != "1":
        raise ValueError("Explicit live ML rehearsal required.")
    url = local_url(env)
    if urlsplit(url).path != "/crowdcast_staging_roles":
        raise ValueError("Dedicated local role database required.")
    return url


def main():
    from contextlib import closing

    url = rehearsal_url(os.environ)
    if not os.getenv("ML_API_KEY") or len(os.environ["ML_API_KEY"]) < 32:
        raise ValueError("Ephemeral internal API key required.")
    for key in list(os.environ):
        if key.upper().startswith("PG"):
            del os.environ[key]
    os.environ["PGOPTIONS"] = "-c default_transaction_read_only=on -c statement_timeout=5000"

    import psycopg2
    import uvicorn
    from ml import api
    from ml.scripts.build_dataset import build_dataset
    from ml.scripts.train_model import train_model
    from ml.tenant_scope import bind_tenant

    with closing(psycopg2.connect(url)) as connection:
        with connection:
            with connection.cursor() as cursor:
                cursor.execute("""SELECT current_setting('transaction_read_only')='on',
                    pg_has_role(current_user,'crowdcast_ml_runtime','USAGE'),
                    NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
                    FROM pg_roles WHERE rolname=current_user""")
                if cursor.fetchone() != (True, True, True):
                    raise RuntimeError("ML login or transaction mode invalid.")
            legacy = bind_tenant(connection)

    with tempfile.TemporaryDirectory(prefix="crowdcast-live-ml-") as directory:
        root = Path(directory)
        dataset = root / "dataset.csv"
        frame = build_dataset(dataset)
        if len(frame) != 1 or set(frame["location_id"]) != {legacy} or frame.iloc[0]["target_source"] != "observed":
            raise RuntimeError("Expected exactly one synthetic legacy observed fixture.")
        model = root / "model.joblib"
        train_model(dataset, model, root / "metadata.json", legacy)
        # Only this isolated process uses the temporary artifact. The real
        # route handlers, identity checks and model loading remain unchanged.
        # Do not start bootstrap/refresh tasks that write the default paths.
        api.DEFAULT_MODEL = model
        server = uvicorn.Server(uvicorn.Config(api.app, host="127.0.0.1", port=0,
                                                 lifespan="off", access_log=False, log_level="critical"))
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen(64)
            port = listener.getsockname()[1]

            def wait_for_stop():
                # Parent sends STOP or closes stdin on exit. Graceful shutdown
                # lets the TemporaryDirectory remove the temporary artifacts.
                sys.stdin.readline()
                server.should_exit = True

            threading.Thread(target=wait_for_stop, daemon=True).start()
            print(f"READY {port}", flush=True)
            server.run(sockets=[listener])


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Local ML HTTP rehearsal failed; check historical synthetic fixture and dependencies.")
