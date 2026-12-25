"""A workspace's files, and the shared space's, as the Files tab reaches them: fixed scripts the
shell there runs with ``-c``, as a short question (a path's kind, a listing, an upload's early
checks: transfers.py ``Place.ask``), as an exec of its own (a folder's scan), or as a stream
(runtime.py ``Runtime.stream``: a download, a file opened in the page, an upload, a delete).

**One resolver.** Every script begins with ``RESOLVE``, in the same process as what it reads or
writes. Its arguments are the volume (``Layout.volume``), the names at its top that are hidden
(``Layout.hidden``) and the path, relative to the volume. The path is resolved by ``realpath``,
links and ``..`` followed, and refused (``REFUSED``) unless it stays in the volume and out of
the hidden folders at its top; what is not there is ``NOT_FOUND``, tested by the script itself,
since ``realpath`` passes a path whose last part is missing. A link is so followed only where
its target stays reachable.

**A folder** goes out as a zip that the workspace's own bsdtar (``Layout.bsdtar``) writes on its
standard output: deflated, each link stored as a link with its target as text and never
followed, each name of a hard link with its bytes, and every name taken as it is. A name is
handed to bsdtar after ``./``, so that none is read as an option or as an archive to take in
(``@``), and ``./`` is taken off the names it stores (``-s``), but not off a link's target (its
``S``). Below the top a folder is zipped under the name it resolved to; the top by naming each
of its entries but the hidden ones; entries chosen of a folder by naming each. Before any of
these downloads, ``SCAN`` looks through it with stats only, reading no file's bytes: the first
path the workspace cannot read, and, with a limit, its size.

**A file** comes in through a stream of ``UPLOAD``: written to a temporary file of its own beside
where it goes (``TEMPORARY_PREFIX``), then linked to its name, which fails where the name is
taken, so that no file is replaced; or, with ``overwrite``, renamed over the file of that name,
which never writes through a link. A stream ended before that has its temporary file removed by
its end (``Stream.end``). A name hidden at the top, and the name of a folder or a link, are
refused.

**Entries are deleted** by ``DELETE``, with what is in them, a link and never its target: every
name is checked first, and nothing goes until a line on its standard input lets it.

Python standard library and the backend's runtime only.
"""

from __future__ import annotations

import itertools
import posixpath
import secrets
import shlex
import stat
from collections.abc import Sequence
from dataclasses import dataclass

from helpers import rules
from rcman.runtime import Layout

# What a temporary file is called before its token, in the folder the file goes to: an upload's, and
# that of the file that says where links to a workspace's files start (workspaces.py).
TEMPORARY_PREFIX = ".rcman-upload-"
# How many entries a listing holds at most: folders first, then the rest.
LISTING_CAP = 500

# The exit codes the scripts refuse with, beside their programs' own.
REFUSED = 10  # outside the volume, or in a hidden folder at its top
NOT_FOUND = 11  # nothing is there
NOT_A_FOLDER = 12
EXISTS = 13  # a file of the upload's name is there, and no overwrite was asked for
TAKEN = 14  # a folder, a link or something else than a file has the upload's name
NOT_A_FILE = 15  # neither a regular file nor a folder
KEPT = 16  # a name at the volume's top that is never deleted

# The resolver, the head of every script: $1 the volume, $2 the hidden names as one word, each
# after a slash and the last one before one too (``names_word``), $3 the path; the rest are
# the script's own. It leaves the path resolved in $p.
RESOLVE = """volume=$1 hidden=$2 path=$3;
shift 3;
reachable() {
  case $1 in
    "$volume") return 0 ;;
    "$volume"/*) top=${1#"$volume"/}; top=${top%%/*} ;;
    *) return 1 ;;
  esac;
  case $hidden in */"$top"/*) return 1 ;; esac;
};
volume=$(@REALPATH@ "$volume") || exit 1;
p=$(@REALPATH@ "$volume/$path" 2>/dev/null) || exit 11;
reachable "$p" || exit 10;
[ -e "$p" ] || [ -L "$p" ] || exit 11;
"""

# A path's kind (folder, file, other), the volume and where the path resolved to, and a file's
# size, a NUL after each but the last.
KIND = (
    RESOLVE
    + """size=;
if [ -d "$p" ]; then kind=folder;
elif [ -f "$p" ]; then kind=file; size=$(@STAT@ -c %s "$p") || exit 1;
else kind=other;
fi;
printf '%s\\0%s\\0%s\\0%s' "$kind" "$volume" "$p" "$size";
"""
)

# A folder's entries, but those hidden at the top: the container's time now, and 1 at the top or
# 0 below it; then, folders first and at most $1 of them, each entry's name, then its raw mode,
# size, time changed and, for a link, what its target is (folder, file, other; out where it
# cannot be reached or is not there), then the name a link to a file reached resolves to, empty
# for any other entry, each followed by a NUL; last, how many more were left out.
LIST = (
    RESOLVE
    + """cap=$1;
[ -d "$p" ] || exit 12;
cd "$p" || exit 11;
top=0; [ "$p" = "$volume" ] && top=1;
printf '%s\\0%s\\0' "$(@DATE@ +%s)" "$top";
shown=0 more=0;
for pass in folders others; do
  for e in * .[!.]* ..?*; do
    [ -e "$e" ] || [ -L "$e" ] || continue;
    if [ "$p" = "$volume" ]; then case $hidden in */"$e"/*) continue ;; esac; fi;
    if [ -d "$e" ]; then [ $pass = folders ] || continue; else [ $pass = others ] || continue; fi;
    if [ $shown -ge "$cap" ]; then more=$((more + 1)); continue; fi;
    s=$(@STAT@ -c '%f %s %Y' "./$e" 2>/dev/null) || continue;
    t=- n=;
    if [ -L "$e" ]; then
      t=out;
      if [ -e "$e" ] && r=$(@REALPATH@ "$p/$e" 2>/dev/null) && reachable "$r"; then
        if [ -d "$e" ]; then t=folder; elif [ -f "$e" ]; then t=file n=${r##*/}; else t=other; fi;
      fi;
    fi;
    printf '%s\\0%s %s\\0%s\\0' "$e" "$s" "$t" "$n";
    shown=$((shown + 1));
  done;
done;
printf '%s' "$more";
"""
)

# The entries at the top that are not hidden, each as ./name in "$@", from the volume.
_TOP_ENTRIES = """  cd "$volume" || exit 1;
  set --;
  for e in * .[!.]* ..?*; do
    [ -e "$e" ] || [ -L "$e" ] || continue;
    case $hidden in */"$e"/*) continue ;; esac;
    set -- "$@" "./$e";
  done;
"""

# Every name in "$@", an entry chosen of the folder the path resolved to, checked: one part of a
# path, and at the top neither hidden nor one of $kept.
_CHECKED = """for name in "$@"; do
  case $name in ""|*/*|.|..) exit 10 ;; esac;
  if [ "$p" = "$volume" ]; then
    case $hidden in */"$name"/*) exit 10 ;; esac;
    case $kept in */"$name"/*) exit 16 ;; esac;
  fi;
done;
"""

# The entries chosen to download, checked, each put in "$@" after $prefix. One that is not there,
# or is neither a file, a folder nor a link, is printed and ends it.
_CHOSEN = (
    "kept=;\n"
    + _CHECKED
    + """for name in "$@"; do
  shift;
  if [ -L "$p/$name" ] || [ -f "$p/$name" ] || [ -d "$p/$name" ]; then
    set -- "$@" "$prefix$name";
  else
    printf %s "$name";
    if [ -e "$p/$name" ]; then exit 15; fi;
    exit 11;
  fi;
done;
"""
)

# What every zip is written with.
_BSDTAR = "@BSDTAR@ -c -f - --format zip --options zip:compression=deflate -s '|^\\./||S'"

# A folder's zip on standard output: below the top under its own name, so that it unzips to one
# folder of that name; the top as its entries; and with names, $1 and on, those entries of it, a
# link among them stored as a link.
ZIP = (
    RESOLVE
    + '[ -d "$p" ] || exit 12;\nif [ $# != 0 ]; then\nprefix=./;\n'
    + _CHOSEN
    + f"""  cd "$p" || exit 11;
  exec {_BSDTAR} -- "$@";
fi;
if [ "$p" = "$volume" ]; then
"""
    + _TOP_ENTRIES
    + f"""  exec {_BSDTAR} -- "$@";
fi;
parent=${{p%/*}};
exec {_BSDTAR} -C "${{parent:-/}}" -- "./${{p##*/}}";
"""
)

# A file's bytes on standard output.
CAT = RESOLVE + '[ -f "$p" ] || exit 15;\nexec @CAT@ "$p";\n'

# A file opened in the page, on standard output, as no audit row is written for it: $1 what the
# name it resolved to must end with, the ending its kind was judged by, empty for any. The path may
# lead elsewhere by now than when it was judged, so the file is opened first, and what is checked
# is the path realpath finds for what was opened: it takes the name the kernel gives that and walks
# it again. The bytes are sent from what was opened. A file that cannot be opened ends the shell.
OPEN = (
    RESOLVE
    + """[ -f "$p" ] || exit 15;
exec < "$p";
opened=$(@REALPATH@ /proc/self/fd/0) || exit 11;
reachable "$opened" || exit 10;
case $opened in *"$1") ;; *) exit 10 ;; esac;
exec @CAT@;
"""
)

# The images the page opens as images, by the ending of their names in lower case, each with the
# type it is sent as. Any other file is opened as text: SVG and HTML, which a browser would run
# scripts of, among them.
IMAGE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}
TEXT_TYPE = "text/plain; charset=utf-8"


def image_type(name: str) -> tuple[str, str] | None:
    """Whether the file named so opens as an image: the ending that says so, as the name has it,
    and the type it is sent as (``IMAGE_TYPES``); none for a text."""
    ending = posixpath.splitext(name)[1]
    media = IMAGE_TYPES.get(ending.lower())
    return None if media is None else (ending, media)


# A folder looked through before it downloads, from the volume: $1 the limit in bytes, 0 for
# none, $2 the seconds each of find and du may take, after which it is killed (TIMED_OUT), and the
# rest the names chosen of it, where not all of it downloads. On standard output, each path the
# workspace cannot read, as ./path from the volume, followed by a NUL (find's batches each stop at
# their first); then, with a limit, how many entries were measured and du's line for each, which
# counts a hard link at each of its names (``-l``), as the zip holds it. The names reach the test
# as arguments, never as lines, and every test is a stat. A name refused is all it prints.
SCAN = (
    RESOLVE
    + 'limit=$1 seconds=$2;\nshift 2;\n[ -d "$p" ] || exit 12;\n'
    + "if [ $# != 0 ]; then\nprefix=./;\n"
    + 'if [ "$p" != "$volume" ]; then prefix=./${p#"$volume"/}/; fi;\n'
    + _CHOSEN
    + '  cd "$volume" || exit 1;\nelif [ "$p" = "$volume" ]; then\n'
    + _TOP_ENTRIES
    + """else
  cd "$volume" || exit 1;
  set -- "./${p#"$volume"/}";
fi;
if [ $# = 0 ]; then printf '0\\n'; exit 0; fi;
check='for f; do
  if [ -d "$f" ]; then [ -r "$f" ] && [ -x "$f" ]; else [ -r "$f" ]; fi ||
    { printf "%s\\0" "$f"; exit 1; };
done';
@TIMEOUT@ -s KILL "$seconds" @FIND@ "$@" ! -type l -exec @SH@ -c "$check" sh {} + 2>/dev/null;
case $? in 0|1) ;; 124|137) exit 124 ;; *) exit 1 ;; esac;
[ "$limit" = 0 ] && exit 0;
sizes=$(@TIMEOUT@ -s KILL "$seconds" @DU@ -sbl "$@" 2>/dev/null);
case $? in 124|137) exit 124 ;; esac;
printf '%s\\n%s\\n' "$#" "$sizes";
"""
)

# An upload into the folder the path resolved to: $1 the file's name there, $2 the temporary
# file's name, $3 1 to replace a file of that name, $4 1 to check only, writing nothing. A link
# of the name is never followed (``ln -n``, ``mv -T``).
UPLOAD = (
    RESOLVE
    + """name=$1 temporary=$2 overwrite=$3 only_check=$4;
[ -d "$p" ] || exit 12;
case $name in ""|*/*|.|..) exit 10 ;; esac;
if [ "$p" = "$volume" ]; then case $hidden in */"$name"/*) exit 10 ;; esac; fi;
target=$p/$name;
if [ -L "$target" ] || [ -d "$target" ]; then exit 14; fi;
if [ -e "$target" ]; then [ -f "$target" ] || exit 14; [ "$overwrite" = 1 ] || exit 13; fi;
[ "$only_check" = 1 ] && exit 0;
@CAT@ > "$p/$temporary" || exit 1;
if [ "$overwrite" = 1 ]; then exec @MV@ -f -T "$p/$temporary" "$target"; fi;
if ! @LN@ -n "$p/$temporary" "$target" 2>/dev/null; then
  { [ -e "$target" ] || [ -L "$target" ]; } && exit 13;
  exit 1;
fi;
exec @RM@ -f "$p/$temporary";
"""
)

# Entries of the folder the path resolved to, deleted with what is in them: $1 the names kept at
# the top, as the hidden ones are given, the rest the entries' names. Every name is checked before
# anything goes. Then a line, ready, on standard output, and nothing goes until a line comes on
# standard input: where the input ends first, nothing is deleted. Then a line for each name in
# turn: absent where nothing of the name is there, else the exit code of its rm, which takes a link
# and never its target.
DELETE = (
    RESOLVE
    + """kept=$1;
shift;
[ -d "$p" ] || exit 12;
cd "$p" || exit 11;
"""
    + _CHECKED
    + """echo ready;
read -r go || exit 1;
for name in "$@"; do
  code=absent;
  if [ -e "./$name" ] || [ -L "./$name" ]; then @RM@ -rf "./$name" < /dev/null; code=$?; fi;
  echo "$code";
done;
"""
)

# The layout's programs the scripts name, as @NAME@.
TOOLS = ("cat", "ln", "rm", "mv", "realpath", "stat", "date", "find", "du", "timeout")


# What a line of a script may end with, so that a space may join it to the next.
_JOINS = (";", "then", "do", "else", "{", " in", "||", "&&", "'")


def one_line(script: str) -> str:
    """The script as one line, as a channel's request is; ValueError for a line that a space
    would not join to the next."""
    lines = [line.strip() for line in script.splitlines() if line.strip()]
    for line in lines:
        if not line.endswith(_JOINS):
            raise ValueError(f"a line of a script cannot be joined: {line!r}")
    return " ".join(lines)


def _script(layout: Layout, text: str) -> str:
    """``text`` as one line, with the layout's own programs in place of ``@NAME@``."""
    text = one_line(text)
    for tool in TOOLS:
        text = text.replace(f"@{tool.upper()}@", shlex.join(layout.tool(tool)))
    text = text.replace("@BSDTAR@", shlex.quote(layout.bsdtar))
    return text.replace("@SH@", shlex.quote(layout.shell))


def names_word(names: tuple[str, ...]) -> str:
    """Names at the volume's top as the scripts take them: ``/claude/home/``."""
    return "/" + "".join(f"{name}/" for name in names)


def _argv(layout: Layout, script: str, path: str, *rest: str) -> list[str]:
    head = [layout.shell, "-c", _script(layout, script), "rcman-files"]
    return [*head, layout.volume, names_word(layout.hidden), path, *rest]


def kind_argv(layout: Layout, path: str) -> list[str]:
    """What prints the kind of ``path`` and where it resolved to (``KIND``)."""
    return _argv(layout, KIND, path)


def list_argv(layout: Layout, path: str) -> list[str]:
    return _argv(layout, LIST, path, str(LISTING_CAP))


def zip_argv(layout: Layout, path: str, names: Sequence[str] = ()) -> list[str]:
    """What writes the zip of the folder ``path``, or of its entries ``names`` where there are
    any, on standard output."""
    return _argv(layout, ZIP, path, *names)


def cat_argv(layout: Layout, path: str) -> list[str]:
    """What writes the file ``path`` on standard output."""
    return _argv(layout, CAT, path)


def open_argv(layout: Layout, path: str, ending: str) -> list[str]:
    """What writes the file ``path`` on standard output, once its own name ends with ``ending``
    (``OPEN``)."""
    return _argv(layout, OPEN, path, ending)


def scan_argv(
    layout: Layout, path: str, limit_bytes: int, seconds: int, names: Sequence[str] = ()
) -> list[str]:
    """What looks through the folder ``path``, or its entries ``names`` where there are any
    (``SCAN``), each of its programs for at most ``seconds``; a limit of 0 measures nothing."""
    return _argv(layout, SCAN, path, str(limit_bytes), str(seconds), *names)


def upload_argv(
    layout: Layout, path: str, name: str, temporary: str, overwrite: bool, only_check: bool
) -> list[str]:
    """What writes its standard input into the file ``name`` of the folder ``path``, through
    the temporary file ``temporary`` there; with ``only_check``, what only says whether it may."""
    flags = (str(int(overwrite)), str(int(only_check)))
    return _argv(layout, UPLOAD, path, name, temporary, *flags)


def delete_argv(layout: Layout, path: str, names: Sequence[str]) -> list[str]:
    """What deletes the entries ``names`` of the folder ``path``, once a line on its standard
    input lets it (``DELETE``)."""
    return _argv(layout, DELETE, path, names_word(layout.kept), *names)


# The line DELETE prints once it has checked every name, and the one that then lets it delete.
DELETE_READY = b"ready\n"
DELETE_GO = b"go\n"


@dataclass
class Deleted:
    """What became of each name a delete was asked for."""

    deleted: list[str]
    absent: list[str]  # nothing of the name was there
    failed: list[str]  # something of it may still be there
    unfinished: list[str]  # not reached, or under way, when the delete ended


def parse_deleted(out: bytes, names: Sequence[str]) -> Deleted:
    """What ``DELETE`` printed after its ready line: a line for each name in turn, fewer where it
    was ended first."""
    said = Deleted([], [], [], [])
    lines = out.split(b"\n")[:-1]  # the last is not whole, or empty
    for name, line in itertools.zip_longest(names, lines[: len(names)]):
        if line is None:
            said.unfinished.append(name)
        elif line == b"absent":
            said.absent.append(name)
        else:
            (said.deleted if line == b"0" else said.failed).append(name)
    return said


def temporary_name() -> str:
    """A new name for the temporary file of an upload, or of the write of where links to a
    workspace's files start."""
    return f"{TEMPORARY_PREFIX}{secrets.token_hex(8)}"


@dataclass(frozen=True)
class Kind:
    kind: str  # folder, file or other
    volume: str  # the volume, resolved
    path: str  # where the path resolved to
    size: int | None  # a file's

    def download_name(self, layout: Layout) -> str:
        """What a download of it is saved as: a file by its name, a folder as a zip of its
        name, and the top as the layout's own (``Layout.top_zip``)."""
        if self.path == self.volume:
            return layout.top_zip
        name = self.path.rpartition("/")[2]
        return f"{name}.zip" if self.kind == "folder" else name

    def image(self) -> tuple[str, str] | None:
        """Where it is opened as an image, by the name it resolved to (``image_type``)."""
        return image_type(self.path)

    def selection_name(self, layout: Layout) -> str:
        """What a zip of entries chosen of this folder is saved as, told apart from the whole
        folder's."""
        return f"{self.download_name(layout).removesuffix('.zip')}-selection.zip"


def parse_kind(out: bytes) -> Kind:
    """What ``KIND`` printed."""
    kind, volume, path, size = (text(field) for field in out.split(b"\0"))
    return Kind(kind, volume, path, int(size) if size else None)


def text(raw: bytes) -> str:
    """A name as the page is given it: what is not UTF-8 replaced."""
    return raw.decode("utf-8", "replace")


@dataclass(frozen=True)
class Entry:
    name: str
    kind: str  # folder, file, link or other
    size: int | None  # a file's; none for the rest
    changed: int  # seconds since the epoch, by the workspace's clock
    target: str | None  # a link's: folder, file or other; none where it cannot be reached
    # Whether the name can be sent back as it is: UTF-8, and one a request may hold.
    passable: bool = True
    deletable: bool = False  # and not a name kept at the top
    resolved: str = ""  # the name a link to a file that can be reached resolves to

    @property
    def image(self) -> bool:
        """Whether it opens as an image: a file, or a link to one, whose name, the one the link
        resolves to for a link, ends as an image's (``image_type``), as opening it judges."""
        if not self.downloadable or self.is_folder:
            return False
        return image_type(self.resolved or self.name) is not None

    @property
    def is_folder(self) -> bool:
        return self.kind == "folder" or (self.kind == "link" and self.target == "folder")

    @property
    def downloadable(self) -> bool:
        """Whether it downloads by itself: a file, a folder, or a link to either that can be
        reached."""
        return self.passable and (self.target if self.kind == "link" else self.kind) in (
            "file",
            "folder",
        )


def _passable(raw: bytes) -> bool:
    try:
        name = raw.decode()
    except UnicodeDecodeError:
        return False
    return rules.FILE_NAME.fullmatch(name) is not None and len(name) <= rules.MAX_FILE_NAME_LENGTH


def _kind(mode: int) -> str:
    if stat.S_ISLNK(mode):
        return "link"
    if stat.S_ISDIR(mode):
        return "folder"
    if stat.S_ISREG(mode):
        return "file"
    return "other"


@dataclass(frozen=True)
class Listing:
    now: int  # by the workspace's clock
    top: bool  # the volume itself
    entries: list[Entry]  # folders first, then the rest, each group by name
    more: int  # how many more there were


def parse_listing(out: bytes, layout: Layout) -> Listing:
    """What ``LIST`` printed."""
    now, top, *records, more = out.split(b"\0")
    entries = []
    for name, fields, resolved in zip(records[::3], records[1::3], records[2::3], strict=True):
        mode, size, changed, target = fields.split(b" ")
        kind = _kind(int(mode, 16))
        passable = _passable(name)
        kept = top == b"1" and text(name) in layout.kept
        entries.append(
            Entry(
                name=text(name),
                kind=kind,
                size=int(size) if kind == "file" else None,
                changed=int(changed),
                target=None if target in (b"-", b"out") else target.decode(),
                passable=passable,
                deletable=passable and not kept,
                resolved=text(resolved),
            )
        )
    entries.sort(key=lambda e: (not e.is_folder, e.name))
    return Listing(int(now), top == b"1", entries, int(more))


def parse_scan(out: bytes, measured: bool) -> tuple[str | None, int | None]:
    """What ``SCAN`` printed: the first path that cannot be read, from the volume, if any; and
    where it ``measured``, the size du gave. ValueError where du did not give one line for each
    entry, so that a size it could not take never reads as none."""
    *unreadable, sizes = out.split(b"\0")
    first = text(unreadable[0]).removeprefix("./") if unreadable else None
    if not measured or first is not None:
        return first, None
    count, *lines = [line for line in sizes.splitlines() if line.strip()]
    if len(lines) != int(count):
        raise ValueError(f"du measured {len(lines)} of {int(count)} entries")
    return first, sum(int(line.split()[0]) for line in lines)
