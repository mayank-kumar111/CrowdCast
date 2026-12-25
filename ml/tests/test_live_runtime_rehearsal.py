import unittest

from ml.scripts.live_runtime_rehearsal import rehearsal_url


class LiveRuntimeRehearsalTests(unittest.TestCase):
    def test_explicit_local_live_rehearsal_only(self):
        url = "postgresql://ml:fixture@127.0.0.1:5432/crowdcast_staging_roles"
        env = {"CROWDCAST_STAGING_SERVICE_VERIFY": "1",
               "CROWDCAST_STAGING_LIVE_ML_VERIFY": "1", "DATABASE_URL": url}
        self.assertEqual(rehearsal_url(env), url)
        for override in (
            {"CROWDCAST_STAGING_LIVE_ML_VERIFY": "0"},
            {"CROWDCAST_STAGING_SERVICE_VERIFY": "0"},
            {"NODE_ENV": "production"},
            {"DATABASE_URL": url.replace("127.0.0.1", "example.invalid")},
            {"DATABASE_URL": url.replace("_roles", "_other")},
        ):
            with self.subTest(override=override), self.assertRaises(ValueError):
                rehearsal_url({**env, **override})
