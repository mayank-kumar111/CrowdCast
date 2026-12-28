import unittest
from ml.cloud_staging import ml_config, verify_ml_login, PREFIX, LOGIN

HOST = "ep-fresh-staging-test.c-4.us-east-2.aws.neon.tech"
DB = "crowdcast_staging_cloud_test"
URL = f"postgresql://{LOGIN}:fake%40secret@{HOST}/{DB}?sslmode=verify-full"
ENV = {"NODE_ENV": "production", "PLATFORM_PROVIDER_ENVIRONMENT": "staging",
       "TENANT_CONTEXT_ENFORCED": "true", "PLATFORM_PROVIDER_WRITES_ENABLED": "false",
       "NOTIFICATION_WORKER_ENABLED": "false", "FORECAST_SCHEDULER_ENABLED": "false",
       PREFIX+"RUNTIME": "1", PREFIX+"FRESH_NONPRODUCTION_CONFIRMED": "yes", PREFIX+"ML_RUN": "1",
       PREFIX+"REVIEWED_DIRECT_HOST": HOST, PREFIX+"DATABASE_NAME": DB,
       PREFIX+"ML_DATABASE_URL": URL, "ML_API_KEY": "x"*32, "PORT": "10000"}


class CloudStagingTest(unittest.TestCase):
    def test_config_verified_tls_and_readonly(self):
        result = ml_config(ENV, "/fixture/ca.pem")
        self.assertIn("sslmode=verify-full", result["dsn"])
        self.assertIn("default_transaction_read_only%3Don", result["dsn"])
        self.assertEqual(result["port"], 10000)

    def test_refuses_unsafe_targets_and_configuration(self):
        for patch in [
            {"DATABASE_URL": URL}, {PREFIX+"OWNER_DATABASE_URL": URL},
            {PREFIX+"API_DATABASE_URL": URL}, {"ML_API_KEY": "short"},
            {"NOTIFICATION_WORKER_ENABLED": "true"}, {"PLATFORM_PROVIDER_WRITES_ENABLED": "true"},
            {PREFIX+"ML_DATABASE_URL": URL.replace("verify-full","require")},
            {PREFIX+"ML_DATABASE_URL": URL.replace(LOGIN,"neondb_owner")},
            {PREFIX+"ML_DATABASE_URL": URL+"#"},
            *[{PREFIX+"REVIEWED_DIRECT_HOST": h, PREFIX+"ML_DATABASE_URL": URL.replace(HOST,h)}
              for h in ("ep-frosty-sound-axbsjoef.c-4.us-east-2.aws.neon.tech",
                        "ep-solitary-mode-ax285iot-fmk.c-4.us-east-2.aws.neon.tech",
                        "ep-fresh-staging-test-pooler.c-4.us-east-2.aws.neon.tech")],
        ]:
            with self.subTest(patch=list(patch)), self.assertRaises(ValueError):
                ml_config({**ENV, **patch}, "/fixture/ca.pem")

    def test_catalog_and_scope_preflight(self):
        class Cursor:
            def __init__(self, rows): self.rows = rows
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def execute(self, sql): pass
            def fetchone(self): return next(self.rows)
        class Connection:
            def __init__(self, rows): self.rows = iter(rows); self.rollbacks = 0
            def cursor(self): return Cursor(self.rows)
            def rollback(self): self.rollbacks += 1
        c = Connection([(DB, LOGIN, LOGIN)+(True,)*10, (None,), ("9007199254740993",), (None,)])
        verify_ml_login(c,DB)
        self.assertEqual(c.rollbacks,2)
        with self.assertRaises(RuntimeError):
            verify_ml_login(Connection([(DB,LOGIN,LOGIN)+(True,)*9+(False,)]),DB)
