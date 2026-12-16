"""The settings of the Files tab, for administrators (routers/files_settings.py, the Service
settings page), for a workspace's files and the shared space's (routers/files.py): the largest zip
a person may download, of a folder or of entries chosen together, in decimal megabytes (10**6
bytes), 0 for no limit; and the largest file opened as text in the page, in thousands of bytes. A
single file's download is never limited, nor is an image opened.

They are kept in the table ``files_settings``, one row (``id = 1``) the first save makes; no row
is ``DEFAULTS``.
"""

from __future__ import annotations

import sqlite3
import threading
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, Field, StrictInt

from rcman import db

FOLDER_LIMIT_MB_MAX = 1_000_000
MEGABYTE = 10**6
OPEN_TEXT_LIMIT_KB_MAX = 5000
KILOBYTE = 1000


class FilesSettings(BaseModel):
    """What may be downloaded and opened in the Files tab. Every one is sent on a save."""

    folder_download_limit_mb: Annotated[
        StrictInt,
        Field(
            ge=0,
            le=FOLDER_LIMIT_MB_MAX,
            description="The largest zip a person may download, of a folder or of several files "
            "and folders together, by what goes into it, in megabytes of a million bytes; 0 for "
            "no limit.",
        ),
    ]
    open_text_limit_kb: Annotated[
        StrictInt,
        Field(
            ge=1,
            le=OPEN_TEXT_LIMIT_KB_MAX,
            description="The largest file opened as text in the page, in thousands of bytes; an "
            "image is opened whatever its size.",
        ),
    ]

    @property
    def folder_limit_bytes(self) -> int:
        """The limit on a zip in bytes, 0 for none."""
        return self.folder_download_limit_mb * MEGABYTE

    @property
    def open_text_limit_bytes(self) -> int:
        """The limit on a file opened as text, in bytes."""
        return self.open_text_limit_kb * KILOBYTE


DEFAULTS = FilesSettings(folder_download_limit_mb=0, open_text_limit_kb=512)


def read_settings(con: sqlite3.Connection) -> FilesSettings:
    """The settings saved, or ``DEFAULTS`` where none are."""
    row = con.execute(
        "select folder_download_limit_mb, open_text_limit_kb from files_settings where id = 1"
    ).fetchone()
    return DEFAULTS if row is None else FilesSettings(**dict(row))


def write_settings(con: sqlite3.Connection, settings: FilesSettings) -> None:
    """Save the whole set, over any saved before."""
    con.execute(
        "insert into files_settings (id, folder_download_limit_mb, open_text_limit_kb) "
        "values (1, :folder_download_limit_mb, :open_text_limit_kb) on conflict (id) do update "
        "set folder_download_limit_mb = excluded.folder_download_limit_mb, "
        "open_text_limit_kb = excluded.open_text_limit_kb",
        settings.model_dump(),
    )
    con.commit()


class Store:
    """The settings as rcman holds them (``app.state.files_settings``): read from the database
    once, then from memory, and taken up at once by a save."""

    def __init__(self, database: Path):
        self.database = database
        self._lock = threading.Lock()
        self._settings: FilesSettings | None = None

    def settings(self) -> FilesSettings:
        with self._lock:
            if self._settings is None:
                con = db.connect(self.database)
                try:
                    self._settings = read_settings(con)
                finally:
                    con.close()
            return self._settings

    def save(self, settings: FilesSettings) -> None:
        with self._lock:
            con = db.connect(self.database)
            try:
                write_settings(con, settings)
            finally:
                con.close()
            self._settings = settings
