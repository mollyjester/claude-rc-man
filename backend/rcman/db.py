"""The SQLite database and its migrations.

Each entry of :data:`MIGRATIONS` is applied once, in order; ``user_version``
records how many have been applied. A script and its version are applied in
one transaction, so a script never begins or commits one of its own.
"""

from __future__ import annotations

import contextlib
import sqlite3
from pathlib import Path

MIGRATIONS = [
    """
    create table audit (
        id integer primary key,
        at text not null,
        email text not null,
        action text not null,
        target text,
        result text not null
    );
    create index audit_at on audit (at);
    -- Audit events are never changed; retention deletes them, nothing else touches them.
    create trigger audit_append_only before update on audit
    begin
        select raise(abort, 'append-only');
    end;

    -- The people who may use rcman. Each has a slot of their own: the uid range their
    -- workspaces run in (workspaces.py), never another's and never rcman's own, 0.
    -- An id is never given again (autoincrement): it names the person's volume and slice.
    create table people (
        id integer primary key autoincrement,
        email text not null unique collate nocase,
        admin integer not null check (admin in (0, 1)),
        slot integer not null unique check (slot >= 1),
        state text not null check (state in ('active', 'deleting'))
    );

    -- Each person's own settings. A setting left unset is null and means its default:
    -- the workspace's name for the prefix, the person's address for the author's email.
    create table user_settings (
        email text primary key collate nocase,
        prefix text,
        author_name text,
        author_email text
    );

    -- A person's workspaces, and what rcman brings back when it starts: whether a
    -- server is recorded in it (from its start until it is forgotten), whether it
    -- should be running, and the prefix it was started with.
    -- An id is never given again (autoincrement): it names the container, volume and slice.
    create table workspaces (
        id integer primary key autoincrement,
        person integer not null references people (id),
        name text not null,
        state text not null check (state in ('creating', 'ready', 'failed', 'deleting')),
        error text,
        server integer not null default 0 check (server in (0, 1)),
        wanted integer not null default 0 check (wanted in (0, 1)),
        prefix text,
        unique (person, name)
    );
    """,
    """
    -- Each person's Claude account, as their last sign-in named it ({"oauthAccount": ...},
    -- seeded into a workspace before its server starts; null before a sign-in and after
    -- a sign-out), and whether a sign-out waits for their running servers to stop.
    alter table people add column claude_account text;
    alter table people add column claude_signing_out integer not null default 0
        check (claude_signing_out in (0, 1));
    """,
    """
    -- A person's GitHub token, kept for git in their workspaces (gitaccount.py): it is
    -- written into their volume first, and recorded here only once it is there.
    create table github_tokens (
        person integer primary key references people (id) on delete cascade,
        token text not null
    );
    """,
    """
    -- A workspace made by cloning a repository: the address as it was given (no credentials
    -- are in one, rules.GITHUB_URL), null for an empty one; and the steps rcman wrote while
    -- making it (workspaces.py), cut to their last characters, cleared once it is ready.
    alter table workspaces add column source text;
    alter table workspaces add column log text;
    """,
    """
    -- What a workspace made from a repository's devcontainer.json is made from, as JSON
    -- (devcontainer.Plan): the image, the user, the environment, the lifecycle commands and the
    -- keys that were ignored. Null for a workspace made from rcman's own image. A restore makes
    -- the container again from it.
    alter table workspaces add column environment text;
    """,
    """
    -- The Claude Code versions an administrator approved, oldest first (claude_versions.py):
    -- the latest row is the approved version, and a rollback is a new row. Rows are only ever
    -- added.
    create table claude_approvals (
        id integer primary key,
        version text not null,
        at text not null,
        by text not null
    );
    create trigger claude_approvals_no_update before update on claude_approvals
    begin
        select raise(abort, 'append-only');
    end;
    create trigger claude_approvals_no_delete before delete on claude_approvals
    begin
        select raise(abort, 'append-only');
    end;

    -- The Claude Code version the workspace's server started with, which it keeps until it is
    -- stopped; null while none is recorded to run.
    alter table workspaces add column claude_version text;
    """,
    """
    -- What a person's workspaces together, and each workspace, may use (limits.py): memory in
    -- mebibytes, CPU in percent of one core, and processes (threads count). Null is no limit.
    -- The unit manager holds them only until the machine restarts; restore applies these again.
    alter table people add column memory_mib integer check (memory_mib > 0);
    alter table people add column cpu_percent integer check (cpu_percent > 0);
    alter table people add column pids integer check (pids > 0);
    alter table workspaces add column memory_mib integer check (memory_mib > 0);
    alter table workspaces add column cpu_percent integer check (cpu_percent > 0);
    alter table workspaces add column pids integer check (pids > 0);
    """,
    """
    -- The id of the image a workspace made from rcman's default image was made from, kept so
    -- that a container lost later is made again from that image and not from a newer default.
    -- A workspace made from a devcontainer.json keeps the id in its plan.
    alter table workspaces add column image_id text;
    """,
    """
    -- The id of this database, made when it is: put in the labels of the volumes and containers
    -- rcman makes, so that those of another database with the same ids (a backup that was
    -- restored) are never taken for this one's. One row.
    create table meta (
        id integer primary key check (id = 1),
        install text not null
    );
    insert into meta (id, install) values (1, lower(hex(randomblob(16))));
    """,
    """
    -- Rebuilding a workspace on its volume (workspaces.py). The digest of the devcontainer.json
    -- it was made or last rebuilt from (devcontainer.digest), null where it is not known; the
    -- phase of a rebuild under way, which a restart of rcman reads; the steps of the last
    -- rebuild and why it did not finish; and what kind of failure a failed workspace had
    -- (workspaces.RECOVERABLE names those a rebuild may mend), null where it is none of them.
    alter table workspaces add column devcontainer_digest text;
    alter table workspaces add column rebuild_state text
        check (rebuild_state in ('preparing', 'switching', 'promoting'));
    alter table workspaces add column rebuild_log text;
    alter table workspaces add column rebuild_error text;
    alter table workspaces add column failure text;
    """,
    """
    -- The Monitor page's settings (monitor.py): how often each of its rounds runs, in seconds,
    -- and which scopes it collects. One row, made by the first save; none means the defaults,
    -- which monitor.py holds, as it holds the bounds a save is refused outside of.
    create table monitor_settings (
        id integer primary key check (id = 1),
        usage_interval_seconds integer not null check (usage_interval_seconds > 0),
        disk_interval_seconds integer not null check (disk_interval_seconds > 0),
        host integer not null check (host in (0, 1)),
        people integer not null check (people in (0, 1)),
        containers integer not null check (containers in (0, 1))
    );
    """,
    """
    -- The Claude Code versions an administrator marked as failed (claude_versions.py), which
    -- are neither rolled out nor approved again while marked: who marked each and when, and
    -- why, null where no reason was given. Removing a mark deletes its row, and the audit trail
    -- keeps what was marked and removed. A mark outlives its version's file in the store.
    create table claude_failures (
        version text primary key not null,
        at text not null,
        by text not null,
        reason text
    );
    """,
    """
    -- The settings of port forwarding (forwarding_settings.py): whether ports are forwarded, and
    -- how long a session lasts with nothing going on and in all, in seconds, which the page shows
    -- as whole minutes and whole hours. One row, made by the first save; none means the defaults,
    -- which forwarding_settings.py holds, as it holds the bounds a save is refused outside of.
    create table forwarding_settings (
        id integer primary key check (id = 1),
        enabled integer not null check (enabled in (0, 1)),
        idle_seconds integer not null check (idle_seconds > 0 and idle_seconds % 60 = 0),
        absolute_seconds integer not null
            check (absolute_seconds > 0 and absolute_seconds % 3600 = 0)
    );
    """,
    """
    -- Whether the monitor collects rcman's own use of the disk (monitor.py, the scope storage):
    -- on unless an administrator switched it off, in a row saved before it was there too.
    alter table monitor_settings add column storage integer not null default 1
        check (storage in (0, 1));
    """,
    """
    -- A workspace a person stopped (workspaces.py, HALTED): its container is stopped on purpose
    -- and stays so, its volume, image and row kept, until it is started. SQLite changes a check
    -- only by making the table again: every column and check as they were, the rows with their
    -- ids, and the id the table gives next (sqlite_sequence), which a dropped table loses and a
    -- deleted highest row or an empty table would otherwise lower. foreign_keys stays on
    -- (db.connect): dropping the old table is safe only because no table references workspaces.
    create table workspaces_new (
        id integer primary key autoincrement,
        person integer not null references people (id),
        name text not null,
        state text not null
            check (state in ('creating', 'ready', 'failed', 'deleting', 'halted')),
        error text,
        server integer not null default 0 check (server in (0, 1)),
        wanted integer not null default 0 check (wanted in (0, 1)),
        prefix text,
        source text,
        log text,
        environment text,
        claude_version text,
        memory_mib integer check (memory_mib > 0),
        cpu_percent integer check (cpu_percent > 0),
        pids integer check (pids > 0),
        image_id text,
        devcontainer_digest text,
        rebuild_state text
            check (rebuild_state in ('preparing', 'switching', 'promoting')),
        rebuild_log text,
        rebuild_error text,
        failure text,
        unique (person, name)
    );
    insert into workspaces_new (id, person, name, state, error, server, wanted, prefix, source,
        log, environment, claude_version, memory_mib, cpu_percent, pids, image_id,
        devcontainer_digest, rebuild_state, rebuild_log, rebuild_error, failure)
    select id, person, name, state, error, server, wanted, prefix, source,
        log, environment, claude_version, memory_mib, cpu_percent, pids, image_id,
        devcontainer_digest, rebuild_state, rebuild_log, rebuild_error, failure
    from workspaces;
    update sqlite_sequence
        set seq = max(seq, coalesce((select seq from sqlite_sequence where name = 'workspaces'), 0))
        where name = 'workspaces_new';
    insert into sqlite_sequence (name, seq)
        select 'workspaces_new', seq from sqlite_sequence
        where name = 'workspaces'
            and not exists (select 1 from sqlite_sequence where name = 'workspaces_new');
    drop table workspaces;
    alter table workspaces_new rename to workspaces;
    """,
    """
    -- The settings of Microsoft sign-in (microsoft_settings.py): whether it is on, the app
    -- registration's application (client) ID and directory (tenant) ID, each empty or in
    -- lowercase, its client secret sealed with rcman's secret key (sealing.py), null where none
    -- is stored, and the generation the sessions it issues carry. One row, made by the first
    -- save; none means sign-in off and nothing stored.
    create table microsoft_sign_in (
        id integer primary key check (id = 1),
        enabled integer not null check (enabled in (0, 1)),
        client_id text not null,
        tenant_id text not null,
        secret text,
        generation integer not null check (generation >= 0)
    );
    """,
    """
    -- The settings of the Files tab (files_settings.py): the most that may go into a zip a person
    -- downloads, in decimal megabytes, 0 for no limit. One row, made by the first save; none
    -- means the defaults, which files_settings.py holds, as it holds the bounds a save is refused
    -- outside of.
    create table files_settings (
        id integer primary key check (id = 1),
        folder_download_limit_mb integer not null check (folder_download_limit_mb >= 0)
    );
    """,
    """
    -- The host's history (monitor.py, store_sample): a sample of each usage round with the
    -- host on, at its time in seconds since the epoch, its CPU a percent of the whole machine,
    -- null where a figure was not known; kept for RAW_SECONDS. And the buckets of
    -- BUCKET_SECONDS each, by their start, kept for HISTORY_SECONDS: the sums and counts of
    -- the figures known, for their averages, and the peaks.
    create table monitor_host_samples (
        at integer not null,
        cpu_percent real,
        memory_used_bytes integer,
        memory_total_bytes integer
    );
    create index monitor_host_samples_at on monitor_host_samples (at);
    create table monitor_host_buckets (
        start integer primary key,
        cpu_sum real not null,
        cpu_count integer not null,
        cpu_peak real,
        memory_used_sum integer not null,
        memory_used_count integer not null,
        memory_used_peak integer,
        memory_total_bytes integer
    );
    """,
    """
    -- A workspace paused: every process in its container frozen until it was resumed, its
    -- server and the Claude Code version it ran kept (the migration after the next takes the
    -- state away again). The table is made
    -- again as for 'halted' above: every column and check as they were, the rows with their ids,
    -- and the id the table gives next.
    create table workspaces_new (
        id integer primary key autoincrement,
        person integer not null references people (id),
        name text not null,
        state text not null
            check (state in ('creating', 'ready', 'failed', 'deleting', 'halted', 'paused')),
        error text,
        server integer not null default 0 check (server in (0, 1)),
        wanted integer not null default 0 check (wanted in (0, 1)),
        prefix text,
        source text,
        log text,
        environment text,
        claude_version text,
        memory_mib integer check (memory_mib > 0),
        cpu_percent integer check (cpu_percent > 0),
        pids integer check (pids > 0),
        image_id text,
        devcontainer_digest text,
        rebuild_state text
            check (rebuild_state in ('preparing', 'switching', 'promoting')),
        rebuild_log text,
        rebuild_error text,
        failure text,
        unique (person, name)
    );
    insert into workspaces_new (id, person, name, state, error, server, wanted, prefix, source,
        log, environment, claude_version, memory_mib, cpu_percent, pids, image_id,
        devcontainer_digest, rebuild_state, rebuild_log, rebuild_error, failure)
    select id, person, name, state, error, server, wanted, prefix, source,
        log, environment, claude_version, memory_mib, cpu_percent, pids, image_id,
        devcontainer_digest, rebuild_state, rebuild_log, rebuild_error, failure
    from workspaces;
    update sqlite_sequence
        set seq = max(seq, coalesce((select seq from sqlite_sequence where name = 'workspaces'), 0))
        where name = 'workspaces_new';
    insert into sqlite_sequence (name, seq)
        select 'workspaces_new', seq from sqlite_sequence
        where name = 'workspaces'
            and not exists (select 1 from sqlite_sequence where name = 'workspaces_new');
    drop table workspaces;
    alter table workspaces_new rename to workspaces;
    """,
    """
    -- The largest file the Files tab opens as text (files_settings.py), in thousands of bytes,
    -- which a row saved before it was there has as its default.
    alter table files_settings add column open_text_limit_kb integer not null default 512
        check (open_text_limit_kb > 0);
    """,
    """
    -- A workspace is no longer paused by rcman: a paused row is ready, and the restore unpauses
    -- its container. And how fast a workspace may run (workspaces.py, set_speed): the percent of
    -- its CPU limit its slice is given, null for 100, not slowed. The table is made again as for
    -- 'halted' above: every column and check as they were, the rows with their ids, and the id
    -- the table gives next.
    create table workspaces_new (
        id integer primary key autoincrement,
        person integer not null references people (id),
        name text not null,
        state text not null
            check (state in ('creating', 'ready', 'failed', 'deleting', 'halted')),
        error text,
        server integer not null default 0 check (server in (0, 1)),
        wanted integer not null default 0 check (wanted in (0, 1)),
        prefix text,
        source text,
        log text,
        environment text,
        claude_version text,
        memory_mib integer check (memory_mib > 0),
        cpu_percent integer check (cpu_percent > 0),
        pids integer check (pids > 0),
        image_id text,
        devcontainer_digest text,
        rebuild_state text
            check (rebuild_state in ('preparing', 'switching', 'promoting')),
        rebuild_log text,
        rebuild_error text,
        failure text,
        speed_percent integer check (speed_percent between 1 and 100),
        unique (person, name)
    );
    insert into workspaces_new (id, person, name, state, error, server, wanted, prefix, source,
        log, environment, claude_version, memory_mib, cpu_percent, pids, image_id,
        devcontainer_digest, rebuild_state, rebuild_log, rebuild_error, failure)
    select id, person, name, case state when 'paused' then 'ready' else state end, error, server,
        wanted, prefix, source, log, environment, claude_version, memory_mib, cpu_percent, pids,
        image_id, devcontainer_digest, rebuild_state, rebuild_log, rebuild_error, failure
    from workspaces;
    update sqlite_sequence
        set seq = max(seq, coalesce((select seq from sqlite_sequence where name = 'workspaces'), 0))
        where name = 'workspaces_new';
    insert into sqlite_sequence (name, seq)
        select 'workspaces_new', seq from sqlite_sequence
        where name = 'workspaces'
            and not exists (select 1 from sqlite_sequence where name = 'workspaces_new');
    drop table workspaces;
    alter table workspaces_new rename to workspaces;
    """,
]


class DatabaseTooNew(Exception):
    """The database was written by a newer rcman than this one."""


# The database names everyone, and oauth2-proxy shares rcman's group to read the allowed
# list: the database is its owner's alone. SQLite makes its -wal and -shm files with the
# database file's mode.
MODE = 0o600


def connect(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(path, check_same_thread=False)
    for file in (path, path.with_name(path.name + "-wal"), path.with_name(path.name + "-shm")):
        # The -wal and -shm files are removed when the last connection closes, so one that was
        # there a moment ago may not be.
        with contextlib.suppress(FileNotFoundError):
            if file.exists() and (file.stat().st_mode & 0o777) != MODE:
                file.chmod(MODE)
    con.row_factory = sqlite3.Row
    con.execute("pragma journal_mode = wal")
    con.execute("pragma foreign_keys = on")
    return con


def install_id(con: sqlite3.Connection) -> str:
    """The id of this database (``meta``)."""
    return con.execute("select install from meta where id = 1").fetchone()[0]


def migrate(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    con = connect(path)
    try:
        version = con.execute("pragma user_version").fetchone()[0]
        if version > len(MIGRATIONS):
            raise DatabaseTooNew(
                f"{path} is at schema version {version}, newer than this rcman's "
                f"{len(MIGRATIONS)}; install the rcman that wrote it"
            )
        for number, script in enumerate(MIGRATIONS[version:], start=version + 1):
            # A script and the version that records it are one transaction, so a
            # migration that stops part way leaves nothing behind.
            try:
                con.executescript(f"begin;\n{script}\npragma user_version = {number};\ncommit;")
            except BaseException:
                if con.in_transaction:
                    con.rollback()
                raise
    finally:
        con.close()
