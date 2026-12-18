from pathlib import Path
import re

MIGRATION = Path(__file__).parents[1] / "supabase" / "migrations" / "202612180001_skysource_multitenant.sql"
SQL = MIGRATION.read_text(encoding="utf-8").lower()


def test_all_tenant_tables_enable_row_level_security():
    tables = [
        "workspaces", "agents", "conversations", "messages", "tasks",
        "task_events", "memories", "usage_ledger", "provider_credentials", "files",
    ]
    for table in tables:
        assert f"create table if not exists public.skysource_{table}" in SQL
        assert f"alter table public.skysource_{table} enable row level security" in SQL


def test_tenant_child_relations_bind_owner_to_parent():
    required = [
        "foreign key (workspace_id, owner_id)",
        "foreign key (agent_id, workspace_id, owner_id)",
        "foreign key (conversation_id, workspace_id, owner_id)",
        "foreign key (task_id, workspace_id, owner_id)",
    ]
    for constraint in required:
        assert constraint in SQL


def test_client_writes_cannot_forge_worker_or_secret_records():
    assert "create policy skysource_messages_owner_all" in SQL
    assert "create policy skysource_files_owner_all" in SQL
    assert "create policy skysource_tasks_owner_read" in SQL
    assert "create policy skysource_task_events_owner_read" in SQL
    assert "create policy skysource_usage_owner_read" in SQL
    assert "provider credentials are accessed only through the authenticated api" in SQL
    assert "grant usage, select on all sequences" not in SQL


def test_every_owner_policy_uses_verified_auth_uid():
    policies = [part.split(";", 1)[0] for part in SQL.split("create policy ")[1:]]
    assert policies
    for policy in policies:
        if "_owner_" in policy or "_user_insert" in policy:
            assert "auth.uid()" in policy


def test_browser_grants_exclude_anon_and_server_secrets():
    grants = Path(__file__).parents[1] / "supabase" / "migrations" / "202612180002_skysource_restrict_client_grants.sql"
    sql = grants.read_text(encoding="utf-8").lower()
    assert "from anon" in sql
    assert "revoke all on table public.skysource_provider_credentials from authenticated" in sql
    assert "grant select on" in sql
