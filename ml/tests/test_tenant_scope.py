import unittest
from unittest.mock import MagicMock

from ml.tenant_scope import bind_legacy_tenant


class TenantScopeTests(unittest.TestCase):
    def setUp(self):
        self.connection = MagicMock()
        self.connection.autocommit = False
        self.cursor = self.connection.cursor.return_value.__enter__.return_value

    def test_lossless_legacy_identity_is_parameterized(self):
        self.cursor.fetchall.return_value = [("9007199254740993",)]
        self.assertEqual(bind_legacy_tenant(self.connection), "9007199254740993")
        self.cursor.execute.assert_called_with(
            "SELECT set_config('crowdcast.location_id', %s, true)", ("9007199254740993",)
        )

    def test_missing_or_ambiguous_registry_fails_closed(self):
        for rows in ([], [("1",), ("2",)], [("0",)], [("9223372036854775808",)]):
            with self.subTest(rows=rows):
                self.cursor.reset_mock()
                self.cursor.fetchall.return_value = rows
                with self.assertRaises(RuntimeError):
                    bind_legacy_tenant(self.connection)
                self.assertEqual(self.cursor.execute.call_count, 1)

    def test_autocommit_is_rejected_before_query(self):
        self.connection.autocommit = True
        with self.assertRaises(RuntimeError):
            bind_legacy_tenant(self.connection)
        self.connection.cursor.assert_not_called()
