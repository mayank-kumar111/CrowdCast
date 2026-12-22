"""Transaction-local tenant binding for ML; explicit draft scope is offline only."""


def validate_location_id(location_id: str) -> str:
    if (not isinstance(location_id, str) or not location_id.isascii()
            or not location_id.isdecimal() or location_id.startswith("0")
            or len(location_id) > 19 or int(location_id) > 9223372036854775807):
        raise ValueError("Invalid location identity.")
    return location_id


def bind_tenant(connection, location_id=None, *, offline=False) -> str:
    if connection.autocommit:
        raise RuntimeError("Tenant ML reads require a database transaction.")
    with connection.cursor() as cursor:
        if location_id is None:
            cursor.execute(
                "SELECT id::text FROM locations WHERE slug = 'science-express' AND status = 'legacy'"
            )
        else:
            validate_location_id(location_id)
            # An offline operator can prepare an isolated draft model, but HTTP
            # inference must retain the legacy-only operational gate.
            cursor.execute(
                "SELECT id::text FROM locations WHERE id = %s::bigint"
                + ("" if offline else " AND slug = 'science-express' AND status = 'legacy'"),
                (location_id,),
            )
        rows = cursor.fetchall()
        if len(rows) != 1:
            raise RuntimeError("Location is unavailable.")
        try:
            resolved = validate_location_id(rows[0][0])
        except ValueError as error:
            raise RuntimeError("Invalid registry location identity.") from error
        if location_id is not None and resolved != location_id:
            raise RuntimeError("Location identity mismatch.")
        cursor.execute("SELECT set_config('crowdcast.location_id', %s, true)", (resolved,))
        return resolved


def bind_legacy_tenant(connection) -> str:
    return bind_tenant(connection)
