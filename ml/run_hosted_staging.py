"""Explicit staging startup; intentionally no model artifact, bootstrap or refresh."""
import tempfile
from pathlib import Path
from ml.cloud_staging import prepare_ml


def main():
    port = prepare_ml()
    import uvicorn
    from ml import api
    # Keep predictions unavailable until a separately reviewed synthetic model
    # is supplied in a later phase. Never load an existing production artifact.
    with tempfile.TemporaryDirectory(prefix="crowdcast-hosted-ml-") as folder:
        api.DEFAULT_MODEL = Path(folder) / "unpublished.joblib"
        uvicorn.run(api.app, host="0.0.0.0", port=port, lifespan="off",
                    access_log=False, log_level="critical")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Hosted ML refused or failed; review approved read-only configuration.") from None
