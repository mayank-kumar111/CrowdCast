import unittest
from ml.scripts.verify_runtime import local_url


class RuntimeRehearsalTests(unittest.TestCase):
    def test_only_explicit_local_staging_url(self):
        url = "postgresql://ml:fixture@127.0.0.1:5432/crowdcast_staging_roles"
        env = {"CROWDCAST_STAGING_SERVICE_VERIFY": "1", "DATABASE_URL": url}
        self.assertEqual(local_url(env), url)
        for override in (
            {"CROWDCAST_STAGING_SERVICE_VERIFY": "0"},
            {"NODE_ENV": "production"},
            {"DATABASE_URL": url.replace("127.0.0.1", "example.invalid")},
            {"DATABASE_URL": url.replace("crowdcast_staging_roles", "postgres")},
            {"DATABASE_URL": url + "?sslmode=disable"},
        ):
            with self.subTest(override=override), self.assertRaises(ValueError):
                local_url({**env, **override})
