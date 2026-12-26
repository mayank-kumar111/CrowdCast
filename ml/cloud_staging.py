"""Hosted staging ML guard; no live providers, no training or model publication."""
import os
import re
import ssl
from urllib.parse import urlsplit, unquote, urlencode

PREFIX = "CROWDCAST_CLOUD_STAGING_"
FORBIDDEN = ("ep-frosty-sound-axbsjoef", "ep-solitary-mode-ax285iot")
LOGIN = "crowdcast_cloud_staging_ml_login"
_approved = False


def ml_config(env, ca_file):
    host = env.get(PREFIX + "REVIEWED_DIRECT_HOST", "")
    database = env.get(PREFIX + "DATABASE_NAME", "")
    endpoint = host.split(".")[0]
    flags = {"NODE_ENV": "production", "PLATFORM_PROVIDER_ENVIRONMENT": "staging",
             "TENANT_CONTEXT_ENFORCED": "true", "PLATFORM_PROVIDER_WRITES_ENABLED": "false",
             "NOTIFICATION_WORKER_ENABLED": "false", "FORECAST_SCHEDULER_ENABLED": "false",
             PREFIX + "RUNTIME": "1", PREFIX + "FRESH_NONPRODUCTION_CONFIRMED": "yes",
             PREFIX + "ML_RUN": "1"}
    if (any(env.get(k) != v for k, v in flags.items())
            or any(env.get(k) for k in ("DATABASE_URL", PREFIX+"OWNER_DATABASE_URL",
                PREFIX+"API_DATABASE_URL", PREFIX+"PLATFORM_DATABASE_URL", PREFIX+"WORKER_DATABASE_URL",
                "RESEND_API_KEY", "RESEND_FROM_EMAIL"))
            or env.get("CROWDCAST_STAGING_SPLIT_POOLS") == "1"
            or not re.fullmatch(r"ep-[a-z0-9-]+\.(?:[a-z0-9-]+\.){1,2}aws\.neon\.tech", host)
            or "-pooler" in endpoint or any(endpoint == e or endpoint.startswith(e+"-") for e in FORBIDDEN)
            or not re.fullmatch(r"crowdcast_staging_cloud_[a-z0-9_]{1,32}", database)
            or not re.fullmatch(r"[A-Za-z0-9_-]{32,256}", env.get("ML_API_KEY", ""))
            or not re.fullmatch(r"[1-9][0-9]{0,4}", env.get("PORT", "")) or int(env["PORT"]) > 65535
            or not ca_file):
        raise ValueError("Reviewed hosted ML configuration required.")
    try:
        raw = env[PREFIX + "ML_DATABASE_URL"]
        if any(ord(c) <= 32 or ord(c) == 127 for c in raw):
            raise ValueError()
        url = urlsplit(raw)
        password = unquote(url.password or "", errors="strict")
        if (url.scheme not in ("postgres", "postgresql") or url.hostname != host
                or url.port not in (None, 5432) or url.path != "/" + database
                or url.username != LOGIN or not password or any(ord(c) < 32 or ord(c) == 127 for c in password)
                or url.query != "sslmode=verify-full" or url.fragment or "#" in raw
                or re.search(r"%(?![0-9a-fA-F]{2})", url.password or "")):
            raise ValueError()
    except (KeyError, ValueError, UnicodeError):
        raise ValueError("Invalid hosted ML login connection.") from None
    # Explicit CA path and readonly default for every libpq connection.
    query = urlencode({"sslmode": "verify-full", "sslrootcert": ca_file, "connect_timeout": 10,
                       "options": "-c default_transaction_read_only=on -c statement_timeout=15000"})
    dsn = url._replace(query=query).geturl()
    return {"dsn": dsn, "database": database, "port": int(env["PORT"])}


def verify_ml_login(connection, database):
    # Read-only actual connection, catalog and transaction-local scope evidence.
    with connection.cursor() as cursor:
        cursor.execute("""SELECT current_database(), current_user, session_user,
          current_setting('transaction_read_only')='on',
          rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication),
          pg_has_role(current_user,'crowdcast_ml_runtime','USAGE'),
          NOT EXISTS (SELECT 1 FROM pg_roles p WHERE (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication)
            AND pg_has_role(current_user,p.oid,'MEMBER')),
          NOT has_schema_privilege(current_user,'public','CREATE') AND
            NOT has_database_privilege(current_user,current_database(),'CREATE,TEMPORARY'),
          NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='public' AND c.relkind IN ('r','p') AND
              (c.relrowsecurity OR c.relforcerowsecurity OR pg_has_role(current_user,c.relowner,'MEMBER') OR
              has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') OR
              has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES'))),
          NOT has_any_column_privilege('public.visitors','SELECT') AND
            NOT has_any_column_privilege('public.notifications','SELECT') AND
            NOT has_any_column_privilege('public.platform_provider_operations','SELECT'),
          has_column_privilege('public.bookings','visitor_count','SELECT') AND
            has_column_privilege('public.visit_events','visitor_count','SELECT') AND
            has_column_privilege('public.slots','capacity','SELECT'),
          NOT EXISTS (SELECT 1 FROM pg_roles p WHERE p.rolname IN
            ('crowdcast_api_runtime','crowdcast_worker_runtime','crowdcast_platform_runtime')
            AND pg_has_role(current_user,p.oid,'MEMBER')),
          has_database_privilege(current_user,current_database(),'CONNECT') AND
            NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datallowconn AND d.datname<>current_database()
              AND has_database_privilege(current_user,d.oid,'CONNECT'))
          FROM pg_roles WHERE rolname=current_user""")
        if cursor.fetchone() != (database, LOGIN, LOGIN) + (True,) * 10:
            raise RuntimeError("Hosted ML privileges refused.")
        cursor.execute("SELECT NULLIF(current_setting('crowdcast.location_id',true),'')")
        if cursor.fetchone() != (None,):
            raise RuntimeError("Unexpected tenant scope.")
        cursor.execute("SELECT set_config('crowdcast.location_id','9007199254740993',true)")
        if cursor.fetchone() != ("9007199254740993",):
            raise RuntimeError("Scope verification failed.")
    connection.rollback()
    with connection.cursor() as cursor:
        cursor.execute("SELECT NULLIF(current_setting('crowdcast.location_id',true),'')")
        if cursor.fetchone() != (None,):
            raise RuntimeError("Tenant scope cleanup failed.")
    connection.rollback()


def prepare_ml(env=os.environ):
    global _approved
    ca_file = ssl.get_default_verify_paths().cafile
    config = ml_config(env, ca_file)
    for key in list(env):
        if key.upper().startswith("PG"):
            del env[key]
    import psycopg2
    from contextlib import closing
    with closing(psycopg2.connect(config["dsn"])) as connection:
        verify_ml_login(connection, config["database"])
    env["DATABASE_URL"] = config["dsn"]
    _approved = True
    return config["port"]


def require_hosted_ml_startup():
    if (PREFIX + "RUNTIME" in os.environ or os.environ.get(PREFIX + "ML_DATABASE_URL")) and not _approved:
        raise RuntimeError("Use the verified hosted ML launcher.")
