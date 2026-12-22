"""Bind legacy ML reads to a transaction-local tenant context.

The model is still legacy-only. No tenant ID is accepted from a request or
environment variable; a trusted registry lookup is the only source.
"""


def bind_legacy_tenant(connection) -> str:
    if connection.autocommit:
        raise RuntimeError("Tenant ML reads require a database transaction.")
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT id::text FROM locations WHERE slug = 'science-express' AND status = 'legacy'"
        )
        rows = cursor.fetchall()
        if len(rows) != 1:
            raise RuntimeError("Legacy location is unavailable.")
        location_id = rows[0][0]
        if (not isinstance(location_id, str) or not location_id.isascii()
                or not location_id.isdecimal() or not 0 < int(location_id) <= 9223372036854775807):
            raise RuntimeError("Invalid legacy location identity.")
        cursor.execute("SELECT set_config('crowdcast.location_id', %s, true)", (location_id,))
        return location_id
