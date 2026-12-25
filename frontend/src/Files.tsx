import {
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type TouchEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ApiError, api, downloadUrl, filesOf, SHARED_FILES } from "./api";
import { browser } from "./browser";
import { Dialog } from "./Dialog";
import { formatAge, formatBytes, formatCount, utcMoment } from "./format";
import {
  BackIcon,
  CloseIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  LinkIcon,
  NextIcon,
  RefreshIcon,
  TrashIcon,
  UploadIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "./Icons";
import { MessageBar } from "./MessageBar";
import { m } from "./messages";
import { asApiError, ProblemView } from "./ProblemView";

// A folder's entry, as GET /api/workspaces/{id}/files gives it (backend/rcman/routers/files.py):
// its size a file's only, when it last changed by the workspace's clock, where a link points
// (null where that cannot be reached from here), what may be done with it, and whether it opens
// as an image, which the server judges by the name a link resolves to.
type Entry = {
  name: string;
  kind: "folder" | "file" | "link" | "other";
  size: number | null;
  changed: number;
  target: "folder" | "file" | "other" | null;
  deletable: boolean;
  downloadable: boolean;
  image: boolean;
};
// A file named, and whether it opens as an image.
type Opened = { name: string; image: boolean };
// The listing of the folder `path`, from the top; asked for by the path of a file, that is the
// `file` in it, listed or not, and by one of nothing that is there, its name is `missing`.
type Listing = {
  path: string;
  file: Opened | null;
  missing: string | null;
  entries: Entry[];
  more: number;
  now: number;
  reserved?: string[];
};
// What became of each entry of a delete.
type Deleted = {
  deleted: string[];
  absent: string[];
  failed: { name: string; code: string; title: string }[];
};
// Whose files are shown: where they are asked for, and what their top is called.
type Place = { base: string; top: string; shared: boolean };
// What the address's path names: a folder, or the file or the missing name in it.
type Named = Pick<Listing, "file" | "missing"> & { folder: string };
// A refusal about one name: of a row's download, shown under it, or said under the card's head.
type Refused = { name: string; error: ApiError };
// The question before an upload: the files to send, and the names among them already there.
type Asking = { files: File[]; existing: string[]; folder: string };
// The question before a delete: the entries that go, of the folder.
type Deleting = { entries: Entry[]; folder: string };

const ICONS = { folder: FolderIcon, file: FileIcon, link: LinkIcon, other: FileIcon };
// What the server answers an upload over a file's name sent without overwrite, and a download of
// what is gone.
const FILE_EXISTS = "file_exists";
const FILE_NOT_FOUND = "file_not_found";
// The address's word for the space everyone shares (`?space=`); the workspace's own has none.
const SHARED = "shared";
// A line as the address gives it (`?line=`), counted from one.
const LINE = /^[1-9]\d*$/;
// A megabyte and a kilobyte as the server counts the limits: a million bytes and a thousand.
const MB = 1_000_000;
const KB = 1000;

const join = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);
const opensAsFolder = (e: Entry) =>
  e.kind === "folder" || (e.kind === "link" && e.target === "folder");
const selectable = (e: Entry) => e.deletable || e.downloadable;
const namesOf = (entries: Entry[]) => entries.map((e) => e.name);
const asFolder = (folder: string): Named => ({ folder, file: null, missing: null });
// The query with its path another, and what went with the path before gone: the row marked and the
// line of the file.
function withPath(query: URLSearchParams, path: string): URLSearchParams {
  const next = new URLSearchParams(query);
  if (path === "") next.delete("path");
  else next.set("path", path);
  next.delete("file");
  next.delete("line");
  return next;
}
// The error with what it is about before its own words.
const led = (lead: string, error: ApiError) =>
  new ApiError(error.status, error.code, `${lead} ${error.title}`, error.errors, error.extra);

// The Files tab of a workspace: its own files, or the space everyone shares, as the address says
// (`?space=shared`), each a FileBrowser of its own, so that nothing said of one is shown in the
// other. The shared space is there whatever the workspace's state (`power`).
export function Files({
  workspace,
  shown,
  power,
}: {
  workspace: number;
  shown: boolean;
  power: string | null;
}) {
  const [params, setParams] = useSearchParams();
  const shared = params.get("space") === SHARED;
  const place: Place = shared
    ? { base: SHARED_FILES, top: m.filesShared, shared }
    : { base: filesOf(workspace), top: m.filesTop, shared };
  // Set as the other space is chosen, whose own switch then takes the focus this one had.
  const switched = useRef(false);

  function choose(toShared: boolean) {
    switched.current = true;
    setParams(
      (params) => {
        const next = withPath(params, "");
        if (toShared) next.set("space", SHARED);
        else next.delete("space");
        return next;
      },
      { replace: true },
    );
  }

  return (
    <FileBrowser
      key={place.base}
      place={place}
      shown={shown}
      power={shared ? null : power}
      switched={switched}
      onSpace={choose}
    />
  );
}

// One card of the folder the address leads to (`?path=`, the top where it names none): the folder
// it names, or the one with the file it names, which is then open over the page, at the line it
// gives (`&line=`), or the one where nothing of the name is, which is said. Only the server tells
// which (Listing), so a path not met before is asked for, and what each one named is kept: opening
// a file, moving between images and closing change the address and ask for no listing. At its head
// the switch between the two spaces, the folder's crumbs, and Refresh, Download, Upload and
// Delete, the second and the last acting on the entries selected; under it its entries, folders
// first as the server lists them, each with its checkbox, its size, the time since it changed and
// its own Download, a file opened by its name; the row the address marks (`&file=`)
// is marked, and focus starts on it. A download is looked at first, and a refusal is shown under
// its row, or under the head for several; Upload, or files dropped on the card, sends files into
// the folder shown one by one, after one question for the names already there; Delete asks first.
// While the workspace is not up (`power`, the code the listing gives for its server) it says so,
// and asks for nothing. While it is `shown`, a file dropped anywhere on the page is not opened by
// the browser.
function FileBrowser({
  place,
  shown,
  power,
  switched,
  onSpace,
}: {
  place: Place;
  shown: boolean;
  power: string | null;
  switched: RefObject<boolean>;
  onSpace: (shared: boolean) => void;
}) {
  const { base, top } = place;
  const [params, setParams] = useSearchParams();
  const asked = params.get("path") ?? "";
  const [listing, setListing] = useState<Listing | null>(null);
  // What each path the address held names, and a refused listing with the path it was of.
  const [known, setKnown] = useState<ReadonlyMap<string, Named>>(new Map());
  const [refusal, setRefusal] = useState<{ path: string; error: ApiError } | null>(null);
  const named = known.get(asked);
  // The folder shown: none while what the address names is not known. What was refused is taken for
  // a folder, whose crumbs lead back, but not a full path, whose first part is no folder here.
  const refusedFolder = refusal?.path === asked && !asked.startsWith("/") ? asked : null;
  const folder = named?.folder ?? refusedFolder;
  // The file open, only while the tab, whose panel stays on the page, is shown.
  const file = (shown && named?.file) || null;
  const marked = named?.file ? null : params.get("file");
  const line = params.get("line") ?? "";
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // The row whose download is looked at, and whether several entries' is.
  const [preparing, setPreparing] = useState<string | null>(null);
  const [preparingChosen, setPreparingChosen] = useState(false);
  const [refused, setRefused] = useState<Refused | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [confirming, setConfirming] = useState<Deleting | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [status, setStatus] = useState("");
  const [failures, setFailures] = useState<Refused[]>([]);
  const [chosenRefusal, setChosenRefusal] = useState<ReactNode>(null);
  const [absent, setAbsent] = useState<string[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  const [foldersSkipped, setFoldersSkipped] = useState(false);
  const [dropping, setDropping] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLButtonElement>(null);
  const space = useRef<HTMLFieldSetElement>(null);
  // Set as a folder is opened from the card, which moves focus to the list.
  const opened = useRef(false);
  // The folder and file the marked row was last brought into view for.
  const landed = useRef<string | null>(null);
  // Set as a file is opened from its row, to which its dialog gives focus back; and the name of one
  // closed that a link opened, whose row then takes it.
  const fromRow = useRef(false);
  const closed = useRef<string | null>(null);
  // The folder shown now, for what ends after another may have been opened.
  const shownPath = useRef(folder);
  shownPath.current = folder;

  // What the paths named, for load() and the effect that calls it.
  const knownNow = useRef(known);
  knownNow.current = known;
  // The folder listed, or being listed; none where that is not known.
  const held = useRef<string | null>(null);
  // An answer older than one asked for since is dropped.
  const latest = useRef(0);
  const load = useCallback(
    async (path: string) => {
      const mine = ++latest.current;
      held.current = knownNow.current.get(path)?.folder ?? null;
      setLoading(true);
      try {
        const answer = await api.files.list<Listing>(base, path);
        if (mine !== latest.current) return;
        const { path: folder, file, missing } = answer;
        held.current = folder;
        setKnown((before) =>
          new Map(before).set(folder, asFolder(folder)).set(path, { folder, file, missing }),
        );
        setListing(answer);
        setRefusal(null);
        // what is no longer there is no longer selected
        const there = new Set(namesOf(answer.entries));
        setPicked((before) => new Set([...before].filter((name) => there.has(name))));
      } catch (e) {
        if (mine !== latest.current) return;
        held.current = null;
        setKnown((before) => new Map([...before].filter(([asked]) => asked !== path)));
        setListing(null);
        setRefusal({ path, error: asApiError(e) });
      } finally {
        if (mine === latest.current) setLoading(false);
      }
    },
    [base],
  );

  // The folder shown, listed again: asked for as the address writes it where that names the folder,
  // so that the answer is known as the address's whatever has become of the folder.
  const relist = () => load(named?.file || named?.missing ? named.folder : asked);
  const loadNow = useRef(relist);
  loadNow.current = relist;
  // Refresh does so too, or asks again for what the address names while that is refused or said to
  // be missing, since it may be there by now, or while the folder shown is not the one listed.
  const refresh = () => (refusal !== null || missing || !current ? load(asked) : relist());

  // Listed anew once the workspace is up again, whatever was asked for or answered meanwhile.
  const wasDown = useRef(false);
  useEffect(() => {
    if (power) {
      wasDown.current = true;
      return;
    }
    const known = held.current !== null && !wasDown.current;
    wasDown.current = false;
    if (!known || knownNow.current.get(asked)?.folder !== held.current) void load(asked);
  }, [asked, load, power]);

  // What was said of what was done before goes as something else is done.
  const clearSaid = useCallback(() => {
    setRefused(null);
    setStatus("");
    setFailures([]);
    setChosenRefusal(null);
    setAbsent([]);
    setKept([]);
    setFoldersSkipped(false);
  }, []);

  // What was said of the folder before, and selected in it, is not of another.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cleared whenever the folder shown changes
  useEffect(() => {
    clearSaid();
    setPicked(new Set());
    if (opened.current) {
      opened.current = false;
      list.current?.focus();
    }
  }, [folder]);

  const fileOpen = file !== null;
  useEffect(() => {
    if (fileOpen) return;
    fromRow.current = false;
    const name = closed.current;
    if (name === null) return;
    closed.current = null;
    const rows = list.current?.querySelectorAll<HTMLElement>("button.entry-name") ?? [];
    ([...rows].find((row) => row.textContent === name) ?? list.current)?.focus();
  }, [fileOpen]);

  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    space.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, [switched]);

  // Landing on a marked row: it is brought into view and its Download, not the button its name
  // may be, takes focus, once.
  useEffect(() => {
    if (!shown || marked === null || listing === null || listing.path !== folder) return;
    const at = `${folder}\n${marked}`;
    if (landed.current === at) return;
    landed.current = at;
    const row = list.current?.querySelector<HTMLElement>('li[aria-current="true"]');
    row?.scrollIntoView?.({ block: "nearest" });
    const download = row?.querySelector<HTMLElement>(".entry-action button");
    (download ?? row?.querySelector("a") ?? list.current)?.focus();
  }, [shown, marked, folder, listing]);

  // While the tab is shown, a file dropped outside the card is not opened by the browser.
  useEffect(() => {
    if (!shown) return;
    const keep = (event: globalThis.DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, [shown]);

  // What the card is about to have the address name is known before it does, so that it is not
  // asked for.
  const naming = (path: string, what: Named) =>
    setKnown((before) => new Map(before).set(path, what));
  // The address of a folder of the card, and what goes with opening it.
  const at = (folder: string) => ({ search: `?${withPath(params, folder)}` });
  const open = (to: string) => {
    opened.current = to !== folder;
    naming(to, asFolder(to));
  };
  // The address made to name a file of the folder, over the page from then on; or the folder alone.
  function show(folder: string, file: Opened | null) {
    const path = file === null ? folder : join(folder, file.name);
    naming(path, { folder, file, missing: null });
    setParams((params) => withPath(params, path), { replace: true });
  }
  function close() {
    if (folder === null || file === null) return;
    if (!fromRow.current) closed.current = file.name;
    show(folder, null);
  }

  const up = !power;
  const current = listing !== null && listing.path === folder;
  const busy = uploading || deleting;
  const canUpload = up && current && !busy;
  const choosable = current ? listing.entries.filter(selectable) : [];
  const selected = choosable.filter((e) => picked.has(e.name));
  // Each of the head's buttons acts on those of the selected it can.
  const going = selected.filter((e) => e.downloadable);
  const removing = selected.filter((e) => e.deletable);
  const waiting = preparing !== null || preparingChosen;
  const canDownload = going.length > 0 && !waiting;
  const canDelete = removing.length > 0 && !busy;

  function toggle(name: string) {
    const next = new Set(picked);
    if (!next.delete(name)) next.add(name);
    setPicked(next);
  }

  // One entry, with what to say once its download has started. A refusal is said beside its row, or
  // under the head for a file the listing leaves out, and only while its folder is still shown.
  async function download(name: string, said = "") {
    if (waiting || listing === null) return;
    const full = join(listing.path, name);
    clearSaid();
    setPreparing(name);
    try {
      await api.files.check(base, full);
      browser.download(downloadUrl(base, { path: full }));
      if (said && shownPath.current === listing.path) setStatus(said);
    } catch (e) {
      const error = asApiError(e);
      if (shownPath.current !== listing.path) return;
      if (listing.entries.some((e) => e.name === name)) setRefused({ name, error });
      else setChosenRefusal(<ProblemView error={error} />);
    } finally {
      setPreparing(null);
    }
  }

  // The selected entries, one as its own row's Download does, several as one zip; those that
  // cannot be downloaded are left out, which is said.
  async function downloadSelected() {
    if (!canDownload || listing === null) return;
    const folder = listing.path;
    const here = () => shownPath.current === folder;
    const some = going.length < selected.length;
    const said = some ? m.filesDownloadSome(going.length, selected.length) : "";
    if (going.length === 1) return download(going[0].name, said);
    clearSaid();
    setPreparingChosen(true);
    try {
      const names = namesOf(going);
      const { selection } = await api.files.checkChosen<{ selection: string }>(base, folder, names);
      browser.download(downloadUrl(base, { selection }));
      if (said && here()) setStatus(said);
    } catch (e) {
      const error = asApiError(e);
      if (here()) {
        setChosenRefusal(<ChosenRefusal count={going.length} error={error} />);
        if (error.code === FILE_NOT_FOUND) void loadNow.current();
      }
    } finally {
      setPreparingChosen(false);
    }
  }

  // The entries deleted, each failure named, then the folder listed again; nothing more is said
  // once another folder is shown.
  async function remove({ entries, folder }: Deleting) {
    const here = () => shownPath.current === folder;
    const names = namesOf(entries);
    setConfirming(null);
    clearSaid();
    setDeleting(true);
    setStatus(m.filesDeleting(names.length));
    try {
      const answer = await api.files.remove<Deleted>(base, folder, names);
      if (!here()) return;
      const { deleted } = answer;
      if (names.length > 1) setStatus(m.filesDeletedCount(deleted.length, names.length));
      else setStatus(deleted.length === 1 ? m.filesDeleted(deleted[0]) : "");
      setAbsent(answer.absent);
      setFailures(
        answer.failed.map(({ name, code, title }) => ({
          name,
          error: led(m.filesDeleteFailed(name), new ApiError(0, code, title)),
        })),
      );
      setPicked(new Set());
    } catch (e) {
      if (!here()) return;
      setStatus("");
      setChosenRefusal(<ProblemView error={asApiError(e)} />);
    } finally {
      setDeleting(false);
      if (here()) void loadNow.current();
    }
  }

  // Files chosen or dropped into the folder shown: the names rcman keeps there are refused, a
  // dropped folder is skipped, and the names already there are asked about once.
  function chosen(files: File[], folders: number) {
    if (listing === null || busy) return;
    const reserved = listing.reserved ?? [];
    const sending = files.filter((f) => !reserved.includes(f.name));
    clearSaid();
    setKept(files.filter((f) => reserved.includes(f.name)).map((f) => f.name));
    setFoldersSkipped(folders > 0);
    const there = new Set(namesOf(listing.entries.filter((e) => e.kind === "file")));
    const existing = sending.filter((f) => there.has(f.name)).map((f) => f.name);
    if (existing.length > 0) {
      // The dialog gives focus back to Upload, whatever had it: after a drop, nothing did.
      upload.current?.focus();
      setAsking({ files: sending, existing, folder: listing.path });
    } else void send(sending, [], listing.path);
  }

  // Each file in turn, into `folder`, those named in `replacing` with overwrite: a failure is
  // named and the rest go on; a name the listing did not show that is already there is asked
  // about once the others have gone; then the folder is listed again. Once another folder is
  // shown, nothing more is said of this one, nor is it listed.
  async function send(files: File[], replacing: string[], folder: string) {
    if (files.length === 0) return;
    const here = () => shownPath.current === folder;
    setUploading(true);
    const there: File[] = [];
    let done = 0;
    for (const [i, file] of files.entries()) {
      if (here()) setStatus(m.filesUploading(file.name, i + 1, files.length));
      const replace = replacing.includes(file.name);
      try {
        await api.files.upload(base, folder, file, replace);
        done += 1;
      } catch (e) {
        const error = asApiError(e);
        if (error.code === FILE_EXISTS && !replace) there.push(file);
        else if (here()) {
          // beside those told before, as of the files held back to be asked about first; a new
          // batch (chosen) clears them
          const failed = { name: file.name, error: led(m.filesUploadFailed(file.name), error) };
          setFailures((told) => [...told, failed]);
        }
      }
    }
    setUploading(false);
    if (!here()) return;
    const sent = files.length - there.length;
    if (sent > 1) setStatus(m.filesUploadedCount(done, sent));
    else
      setStatus(
        done === 1 ? m.filesUploaded(files.find((f) => !there.includes(f))?.name ?? "") : "",
      );
    void loadNow.current();
    if (there.length > 0) {
      upload.current?.focus();
      setAsking({ files: there, existing: there.map((f) => f.name), folder });
    }
  }

  function answered(replace: boolean) {
    if (asking === null) return;
    const { files, existing, folder } = asking;
    setAsking(null);
    void send(
      replace ? files : files.filter((f) => !existing.includes(f.name)),
      replace ? existing : [],
      folder,
    );
  }

  function dragging(event: DragEvent) {
    if (!canUpload || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropping(true);
  }
  function left(event: DragEvent) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
  }
  function dropped(event: DragEvent) {
    event.preventDefault();
    setDropping(false);
    if (!canUpload) return;
    const { files, folders } = droppedFiles(event.dataTransfer);
    chosen(files, folders);
  }

  let body: ReactNode;
  if (power)
    body = (
      <p className="card-empty muted">{m.filesPower[power] ?? m.filesPower.workspace_stopped}</p>
    );
  else if (refusal)
    body = (
      <div className="file-browser-refusal">
        <ProblemView error={refusal.error} />
        {asked !== "" && <p className="muted">{m.filesGoUp}</p>}
      </div>
    );
  else if (listing === null)
    body = (
      <p className="card-empty muted" aria-busy="true">
        {m.filesLoading}
      </p>
    );
  else {
    const all = choosable.length > 0 && selected.length === choosable.length;
    body = (
      <>
        {listing.entries.length > 0 && (
          <div className="entries-all">
            <label className="select-all">
              <input
                type="checkbox"
                name="all"
                checked={all}
                disabled={choosable.length === 0}
                onChange={() => setPicked(new Set(all ? [] : namesOf(choosable)))}
              />
              {m.selectAll}
            </label>
            <span className="muted" role="status">
              {preparingChosen
                ? m.filesPreparing
                : selected.length > 0 && m.filesSelected(selected.length)}
            </span>
          </div>
        )}
        <ul
          ref={list}
          className="entries"
          aria-label={m.filesAt(listing.path, top)}
          aria-busy={loading && !current}
          tabIndex={-1}
        >
          {listing.entries.map((entry) => (
            <EntryRow
              key={entry.name}
              entry={entry}
              now={listing.now}
              marked={current && entry.name === (file?.name ?? marked)}
              picked={current && picked.has(entry.name)}
              preparing={preparing === entry.name}
              refused={refused?.name === entry.name ? refused.error : null}
              to={at(join(listing.path, entry.name))}
              onPick={() => toggle(entry.name)}
              onOpen={() => open(join(listing.path, entry.name))}
              onOpenFile={() => {
                fromRow.current = true;
                show(listing.path, { name: entry.name, image: entry.image });
              }}
              onDownload={() => download(entry.name)}
            />
          ))}
        </ul>
        {listing.more > 0 && (
          <p className="card-empty muted">{m.filesMore(formatCount(listing.more))}</p>
        )}
        {listing.entries.length === 0 && listing.more === 0 && (
          <div className="empty-state">
            <span className="empty-icon">
              <FolderIcon />
            </span>
            <strong>{m.filesEmpty}</strong>
            <p>{m.filesEmptyBody}</p>
            <button
              type="button"
              className="primary"
              aria-disabled={!canUpload}
              onClick={() => canUpload && chooser.current?.click()}
            >
              <UploadIcon />
              {m.filesUpload}
            </button>
          </div>
        )}
      </>
    );
  }

  const parts = folder ? folder.split("/") : [];
  // Said until the folder's listing has the name after all.
  const missing =
    up && current && !listing.entries.some((e) => e.name === named?.missing) && named?.missing;
  let downloadLabel: string = m.filesDownloadSelected;
  if (going.length === 1) downloadLabel = downloadNamed(going[0]);
  else if (going.length > 1) downloadLabel = m.filesDownloadCount(going.length);
  let deleteLabel: string = m.filesDelete;
  if (removing.length === 1) deleteLabel = m.filesDeleteNamed(removing[0].name);
  else if (removing.length > 1) deleteLabel = m.filesDeleteCount(removing.length);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the card takes files dropped on it; Upload does the same for keyboard and touch
    <div
      className={dropping ? "card flush file-browser dropping" : "card flush file-browser"}
      onDragEnter={dragging}
      onDragOver={dragging}
      onDragLeave={left}
      onDrop={dropped}
    >
      <div className="card-head file-browser-head">
        {/* waits for an upload or a delete, whose outcome would be lost */}
        <fieldset ref={space} className="span-picker file-space" disabled={busy}>
          <legend className="visually-hidden">{m.filesSpace}</legend>
          {[false, true].map((shared) => (
            <label key={String(shared)} className="span-choice">
              <input
                type="radio"
                className="visually-hidden"
                name="space"
                checked={shared === place.shared}
                onChange={() => onSpace(shared)}
              />
              {shared ? m.filesShared : m.filesOwn}
            </label>
          ))}
        </fieldset>
        <nav aria-label={m.filesPath} className="crumbs">
          <ol>
            <li>
              <Link
                to={at("")}
                replace
                onClick={() => open("")}
                translate={place.shared ? undefined : "no"}
                aria-current={parts.length === 0 ? "location" : undefined}
              >
                {top}
              </Link>
            </li>
            {parts.map((part, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a part's place is what it is; two parts can have one name
              <li key={i}>
                <span className="crumb-divider" aria-hidden="true">
                  /
                </span>
                <Link
                  to={at(parts.slice(0, i + 1).join("/"))}
                  replace
                  onClick={() => open(parts.slice(0, i + 1).join("/"))}
                  translate="no"
                  aria-current={i === parts.length - 1 ? "location" : undefined}
                >
                  {part}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        {up && (
          <div className="file-browser-actions">
            <button
              type="button"
              className={loading ? "subtle icon-button spinning" : "subtle icon-button"}
              aria-label={m.filesRefresh}
              title={m.filesRefresh}
              onClick={() => void refresh()}
            >
              <RefreshIcon />
            </button>
            <button
              type="button"
              className="subtle icon-button"
              aria-label={downloadLabel}
              title={downloadLabel}
              aria-disabled={!canDownload}
              onClick={() => void downloadSelected()}
            >
              <DownloadIcon />
            </button>
            <button
              ref={upload}
              type="button"
              className="subtle icon-button"
              aria-label={m.filesUpload}
              title={m.filesUpload}
              aria-disabled={!canUpload}
              onClick={() => canUpload && chooser.current?.click()}
            >
              <UploadIcon />
            </button>
            <span className="file-sep" aria-hidden="true" />
            <button
              type="button"
              className="icon-button secondary-danger file-delete"
              aria-label={deleteLabel}
              title={deleteLabel}
              aria-disabled={!canDelete}
              onClick={() =>
                canDelete &&
                listing !== null &&
                setConfirming({ entries: removing, folder: listing.path })
              }
            >
              <TrashIcon />
            </button>
          </div>
        )}
      </div>
      <p className="card-status" role="status">
        {status}
      </p>
      {missing && (
        <MessageBar kind="warning" role="alert">
          <p>{m.filesMissing(missing)}</p>
        </MessageBar>
      )}
      {chosenRefusal}
      {failures.map(({ name, error }) => (
        <ProblemView key={name} error={error} />
      ))}
      {absent.length > 0 && (
        <MessageBar kind="info" role="status">
          {absent.map((name) => (
            <p key={name}>{m.filesDeleteAbsent(name)}</p>
          ))}
        </MessageBar>
      )}
      {kept.length > 0 && (
        <MessageBar kind="problem" role="alert">
          {kept.map((name) => (
            <p key={name}>{m.filesReserved(name)}</p>
          ))}
        </MessageBar>
      )}
      {foldersSkipped && (
        <MessageBar kind="warning" role="alert">
          <p>{m.filesNoFolders}</p>
        </MessageBar>
      )}
      <div className="file-browser-body">
        {body}
        {dropping && (
          <p className="drop-line" aria-hidden="true">
            <UploadIcon />
            {m.filesDrop(folder ?? "", top)}
          </p>
        )}
      </div>
      <input
        ref={chooser}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          chosen(files, 0);
        }}
      />
      {folder !== null && file !== null && !file.image && (
        <OpenDialog
          base={base}
          path={join(folder, file.name)}
          name={file.name}
          line={LINE.test(line) ? Number(line) : null}
          onDownload={() => {
            close();
            void download(file.name);
          }}
          onClose={close}
        />
      )}
      {folder !== null && file?.image && (
        <ImageViewer
          base={base}
          folder={folder}
          images={current ? namesOf(listing.entries.filter((e) => e.image)) : []}
          name={file.name}
          onShown={(name) => show(folder, { name, image: true })}
          onClose={close}
        />
      )}
      {asking && (
        <ReplaceDialog
          names={asking.existing}
          folder={asking.folder}
          top={top}
          onAnswer={answered}
          onCancel={() => setAsking(null)}
        />
      )}
      {confirming && (
        <DeleteDialog
          entries={confirming.entries}
          shared={place.shared}
          onDelete={() => void remove(confirming)}
          onCancel={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

// What was dropped: its files, and how many folders, which are not uploaded. A browser that
// cannot tell a folder from a file gives each as a file, which the server then refuses.
function droppedFiles(data: DataTransfer): { files: File[]; folders: number } {
  const items = data.items ? [...data.items].filter((item) => item.kind === "file") : [];
  if (items.length === 0) return { files: [...(data.files ?? [])], folders: 0 };
  const files: File[] = [];
  let folders = 0;
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) folders += 1;
    else {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return { files, folders };
}

const downloadNamed = (entry: Entry) =>
  opensAsFolder(entry) ? m.filesDownloadFolder(entry.name) : m.filesDownload(entry.name);

// An entry's row: its checkbox, named after it, in a label of its own, so that a touch screen
// gives the box a finger's room (the name beside it may be a link); its kind's icon, its name, a
// folder's a link that opens it and a file's a button that opens it over the page, its size and
// the time since it changed, and Download, named after it; a link pointing out of reach says so in
// their place. One that can be neither downloaded nor deleted has no checkbox. While its download
// is looked at, Download waits, keeping focus, and a refusal is shown under the row.
function EntryRow({
  entry,
  now,
  marked,
  picked,
  preparing,
  refused,
  to,
  onPick,
  onOpen,
  onOpenFile,
  onDownload,
}: {
  entry: Entry;
  now: number;
  marked: boolean;
  picked: boolean;
  preparing: boolean;
  refused: ApiError | null;
  to: { search: string };
  onPick: () => void;
  onOpen: () => void;
  onOpenFile: () => void;
  onDownload: () => void;
}) {
  const Icon = ICONS[entry.kind];
  const folder = opensAsFolder(entry);
  const outside = entry.kind === "link" && entry.target === null;
  const changed = new Date(entry.changed * 1000).toISOString();
  return (
    <li
      className={marked ? "list-row entry selected" : "list-row entry"}
      aria-current={marked ? "true" : undefined}
    >
      {selectable(entry) ? (
        <label className="entry-check">
          <input
            type="checkbox"
            name="entry"
            aria-label={entry.name}
            checked={picked}
            onChange={onPick}
          />
        </label>
      ) : (
        <span className="no-entry-check" aria-hidden="true" />
      )}
      <span className="entry-icon" role="img" aria-label={m.filesKinds[entry.kind]}>
        <Icon />
      </span>
      <span className="entry-main">
        {folder ? (
          <Link className="entry-name" to={to} replace onClick={onOpen} translate="no">
            {entry.name}
          </Link>
        ) : entry.downloadable ? (
          <button type="button" className="entry-name" translate="no" onClick={onOpenFile}>
            {entry.name}
          </button>
        ) : (
          <span className="entry-name" translate="no">
            {entry.name}
          </span>
        )}
        {outside ? (
          <span className="entry-meta muted">{m.filesLinkOutside}</span>
        ) : (
          <span className="entry-meta muted">
            <span className="entry-size">{entry.size === null ? "" : formatBytes(entry.size)}</span>
            <span className="entry-age" title={`${utcMoment(changed)} UTC`}>
              {formatAge(now - entry.changed)}
            </span>
          </span>
        )}
      </span>
      <span className="entry-action">
        {preparing && <span className="muted">{m.filesPreparing}</span>}
        {entry.downloadable && (
          <button
            type="button"
            className={preparing ? "subtle icon-button spinning" : "subtle icon-button"}
            aria-label={downloadNamed(entry)}
            title={downloadNamed(entry)}
            aria-disabled={preparing || undefined}
            onClick={() => !preparing && onDownload()}
          >
            {preparing ? <RefreshIcon /> : <DownloadIcon />}
          </button>
        )}
      </span>
      {refused && <RowRefusal name={entry.name} error={refused} />}
    </li>
  );
}

// Why a row cannot be downloaded: a folder over the limit with its size and the limit, one with
// something in it that cannot be read with what and what to do, else as the server said.
function RowRefusal({ name, error }: { name: string; error: ApiError }) {
  const { size, limit_mb: limit, path } = error.extra;
  let said: ReactNode = null;
  if (error.code === "folder_too_big" && typeof size === "number" && typeof limit === "number")
    said = <p>{m.filesTooBig(name, formatBytes(size), formatBytes(limit * MB))}</p>;
  else if (error.code === "folder_unreadable" && typeof path === "string")
    said = (
      <>
        <p>{m.filesUnreadable(name, path)}</p>
        <p>{m.filesUnreadableNext}</p>
      </>
    );
  return (
    <div className="entry-problem">
      {said === null ? (
        <ProblemView error={error} />
      ) : (
        <MessageBar kind="problem" role="alert">
          {said}
        </MessageBar>
      )}
    </div>
  );
}

// Why several entries cannot be downloaded together, as RowRefusal says it of one; and which of
// them is gone.
function ChosenRefusal({ count, error }: { count: number; error: ApiError }) {
  const { size, limit_mb: limit, path, name } = error.extra;
  let said: string | null = null;
  if (error.code === "selection_too_big" && typeof size === "number" && typeof limit === "number")
    said = m.filesChosenTooBig(count, formatBytes(size), formatBytes(limit * MB));
  else if (error.code === "folder_unreadable" && typeof path === "string")
    said = m.filesChosenUnreadable(path);
  else if (error.code === FILE_NOT_FOUND && typeof name === "string")
    said = m.filesChosenGone(name);
  if (said === null) return <ProblemView error={error} />;
  return (
    <MessageBar kind="problem" role="alert">
      <p>{said}</p>
      {error.code === "folder_unreadable" && <p>{m.filesUnreadableNext}</p>}
    </MessageBar>
  );
}

// A file of `base` opened at `path`: nothing while it loads, then what it is, or why not. What it
// is, the server says by its answer's type, one of a fixed few: an image, given as an object URL
// that is revoked once another path is opened or the caller goes, or text. Another path, or the
// caller going, ends the loading. What was got is kept with the path it is of, so that what an
// earlier path got is never given as this one's, not even in the render before the loading starts.
function useOpened(base: string, path: string) {
  const [got, setGot] = useState<{
    path: string;
    shown: { text: string } | { image: string } | null;
    error: ApiError | null;
  } | null>(null);

  useEffect(() => {
    const closed = new AbortController();
    let url: string | null = null;
    async function load() {
      const file = await api.files.open(base, path, closed.signal);
      const text = file.type.startsWith("image/") ? null : await file.text();
      if (closed.signal.aborted) return;
      if (text !== null) return setGot({ path, shown: { text }, error: null });
      url = URL.createObjectURL(file);
      setGot({ path, shown: { image: url }, error: null });
    }
    load().catch((e) => {
      if (!closed.signal.aborted) setGot({ path, shown: null, error: asApiError(e) });
    });
    return () => {
      closed.abort();
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [base, path]);

  return got?.path === path ? got : { shown: null, error: null };
}

// The zoom levels the image viewer steps through, the first the image fitted to the screen.
const ZOOMS = [1, 1.5, 2, 3, 4];
// How far a finger moves sideways, in CSS pixels, for a swipe to another image.
const SWIPE = 48;
// How far an arrow key moves a zoomed image.
const PAN = 64;

// The images of a folder, as listed when one was opened (`images`), over the whole screen on
// black, starting at `name`, which is alone where they leave it out: one fitted to the screen, or
// zoomed through ZOOMS in a box that scrolls, which keeps the point in its middle as the zoom
// changes. Over it, shown as the viewer opens and hidden or shown again by a tap or a click on the
// image, the controls: its name and which of how many it is, Close, the previous and next images,
// and zoom out and in with the level between, each waiting at its end, with no going round. A
// swipe sideways, at the fitted zoom only, and the arrow keys move between them; once zoomed the
// arrow keys and a finger move the image instead; `+` or `=`, `-` and `0` zoom in, out and back to
// fitted. Moving to another image fits it again. Tab shows the controls hidden. Escape closes it,
// as every dialog's does.
function ImageViewer({
  base,
  folder,
  images,
  name: start,
  onShown,
  onClose,
}: {
  base: string;
  folder: string;
  images: string[];
  name: string;
  onShown: (name: string) => void;
  onClose: () => void;
}) {
  const [names] = useState(images.includes(start) ? images : [start]);
  const [at, setAt] = useState(names.indexOf(start));
  const [controls, setControls] = useState(true);
  const [zoom, setZoom] = useState(0);
  // The object URL of an image that could not be drawn.
  const [broken, setBroken] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  // Set as Tab shows the controls, which then take focus once drawn.
  const revealed = useRef(false);
  // Where a single finger went down, to tell a swipe.
  const touched = useRef<{ x: number; y: number } | null>(null);
  // The point in the middle of the stage, as a share of what scrolls, kept as the zoom changes.
  const middle = useRef({ x: 0.5, y: 0.5 });
  const name = names[at];
  const { shown, error } = useOpened(base, join(folder, name));
  const fitted = zoom === 0;
  const first = at === 0;
  const last = at === names.length - 1;

  // The image moved to is told once it has loaded or failed, not as each is passed by: a browser
  // refuses an address changed as often as a held key repeats.
  const told = useRef(name);
  const settled = shown !== null || error !== null;
  useEffect(() => {
    if (!settled || told.current === name) return;
    told.current = name;
    onShown(name);
  }, [settled, name, onShown]);

  function go(to: number) {
    if (to < 0 || to >= names.length) return;
    setAt(to);
    setZoom(0);
    middle.current = { x: 0.5, y: 0.5 };
  }

  function zoomTo(to: number) {
    const next = Math.min(Math.max(to, 0), ZOOMS.length - 1);
    const box = stage.current;
    if (box !== null && box.scrollWidth > 0 && box.scrollHeight > 0)
      middle.current = {
        x: (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth,
        y: (box.scrollTop + box.clientHeight / 2) / box.scrollHeight,
      };
    setZoom(next);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: what sets this off is the zoom or the image changing, after which the stage scrolls to the point kept
  useLayoutEffect(() => {
    const box = stage.current;
    if (box === null) return;
    box.scrollLeft = middle.current.x * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = middle.current.y * box.scrollHeight - box.clientHeight / 2;
  }, [zoom, at]);

  useLayoutEffect(() => {
    if (!controls || !revealed.current) return;
    revealed.current = false;
    overlay.current?.querySelector("button")?.focus();
  }, [controls]);

  function pressed(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const box = stage.current;
    const pan = (left: number, top: number) => box?.scrollBy?.({ left, top });
    switch (event.key) {
      case "ArrowLeft":
        if (fitted) go(at - 1);
        else pan(-PAN, 0);
        break;
      case "ArrowRight":
        if (fitted) go(at + 1);
        else pan(PAN, 0);
        break;
      case "ArrowUp":
      case "ArrowDown":
        if (fitted) return;
        pan(0, event.key === "ArrowUp" ? -PAN : PAN);
        break;
      case "+":
      case "=":
        zoomTo(zoom + 1);
        break;
      case "-":
        zoomTo(zoom - 1);
        break;
      case "0":
        zoomTo(0);
        break;
      case "Tab":
        // shown, and focus put on the first of them once drawn, in the place of Tab's own move
        if (controls) return;
        revealed.current = true;
        setControls(true);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  function touchStarted(event: TouchEvent) {
    const finger = event.touches[0];
    touched.current = event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
  }

  function touchEnded(event: TouchEvent) {
    const from = touched.current;
    touched.current = null;
    const to = event.changedTouches[0] as Touch | undefined;
    if (from === null || to === undefined || !fitted || event.touches.length > 0) return;
    const dx = to.clientX - from.x;
    if (Math.abs(dx) < SWIPE || Math.abs(dx) <= Math.abs(to.clientY - from.y)) return;
    // no click follows, so the swipe does not also show or hide the controls
    event.preventDefault();
    go(dx < 0 ? at + 1 : at - 1);
  }

  let body: ReactNode;
  if (error)
    body = (
      <div className="viewer-said">
        <ProblemView error={error} />
      </div>
    );
  else if (shown !== null && (!("image" in shown) || broken === shown.image))
    body = (
      <div className="viewer-said">
        <MessageBar kind="problem" role="alert">
          <p>{m.viewerNoImage}</p>
        </MessageBar>
      </div>
    );
  else if (shown === null)
    body = (
      <p className="viewer-said" role="status">
        {m.filesOpening}
      </p>
    );
  else {
    const { image } = shown;
    const size = `${ZOOMS[zoom] * 100}%`;
    body = (
      <img
        key={image}
        className="viewer-image"
        src={image}
        alt={name}
        draggable={false}
        style={fitted ? undefined : { width: size, height: size }}
        onError={() => setBroken(image)}
      />
    );
  }
  const button = (label: string, waits: boolean, act: () => void, more = "") => ({
    type: "button" as const,
    className: `viewer-button${more}`,
    "aria-label": label,
    title: label,
    "aria-disabled": waits || undefined,
    onClick: () => !waits && act(),
  });
  return (
    <Dialog owner="ImageViewer" title={name} onClose={onClose} bare focusDialog onKeyDown={pressed}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a tap or a click shows or hides the controls; Tab shows them for a keyboard (pressed) */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: as above; the stage is where the image is, not a control */}
      <div
        ref={stage}
        className={fitted ? "viewer-stage" : "viewer-stage zoomed"}
        onClick={() => setControls(!controls)}
        onTouchStart={touchStarted}
        onTouchEnd={touchEnded}
      >
        {body}
      </div>
      {/* which image is shown, said as it changes, the controls shown or not */}
      <p className="visually-hidden" role="status">
        {m.viewerAt(name, at + 1, names.length)}
      </p>
      <div ref={overlay} className="viewer-controls" hidden={!controls}>
        <p className="viewer-title">
          <span className="viewer-name" translate="no">
            {name}
          </span>
          <span className="viewer-count">{m.viewerCount(at + 1, names.length)}</span>
        </p>
        <button {...button(m.closeDialog, false, onClose, " viewer-close")}>
          <CloseIcon />
        </button>
        <button {...button(m.viewerPrevious, first, () => go(at - 1), " viewer-side previous")}>
          <BackIcon />
        </button>
        <button {...button(m.viewerNext, last, () => go(at + 1), " viewer-side next")}>
          <NextIcon />
        </button>
        <div className="viewer-zoom">
          <button {...button(m.viewerZoomOut, fitted, () => zoomTo(zoom - 1))}>
            <ZoomOutIcon />
          </button>
          <span className="viewer-level" role="status">
            {fitted ? m.viewerFit : m.viewerZoom(ZOOMS[zoom] * 100)}
          </span>
          <button {...button(m.viewerZoomIn, zoom === ZOOMS.length - 1, () => zoomTo(zoom + 1))}>
            <ZoomInIcon />
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// The line `line` of the text: its number, and where it starts and ends, its line break in it. Past
// the end it is the last line, and not the nothing after a final line break.
type Line = { number: number; start: number; end: number };
function lineOf(text: string, line: number): Line {
  let start = 0;
  let number = 1;
  for (; number < line; number++) {
    const next = text.indexOf("\n", start) + 1;
    if (next === 0 || next === text.length) break;
    start = next;
  }
  return { number, start, end: text.indexOf("\n", start) + 1 || text.length };
}

// A file's text as it is written, with the line a link gave, if one did, marked and brought to the
// middle as it is drawn, or, where it wraps over more than half the dialog, its start to the top.
function OpenedText({ text, line }: { text: string; line: Line | null }) {
  const mark = useRef<HTMLElement>(null);
  const start = line?.start;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolled to whenever another line, or a line of another text, is marked
  useLayoutEffect(() => {
    const marked = mark.current;
    if (marked === null) return;
    const room = marked.closest("dialog")?.clientHeight ?? 0;
    marked.scrollIntoView?.({ block: marked.offsetHeight > room / 2 ? "start" : "center" });
  }, [text, start]);
  if (line === null)
    return (
      <pre className="opened-text" translate="no">
        {text}
      </pre>
    );
  return (
    <pre className="opened-text" translate="no">
      {text.slice(0, line.start)}
      <mark ref={mark}>{text.slice(line.start, line.end)}</mark>
      {text.slice(line.end)}
    </pre>
  );
}

// A file opened over the page as text, at `line` if one is given: "Opening…" while it loads, then
// it, or why not, over Download, which closes the dialog and downloads it as its row does. It is
// put in as text and never as a page, whatever it holds; an image the server says it is instead is
// shown as one. Closing the dialog ends the loading. Focus starts on the dialog, which the arrow
// keys then scroll.
function OpenDialog({
  base,
  path,
  name,
  line,
  onDownload,
  onClose,
}: {
  base: string;
  path: string;
  name: string;
  line: number | null;
  onDownload: () => void;
  onClose: () => void;
}) {
  const { shown, error } = useOpened(base, path);
  const [broken, setBroken] = useState(false);
  const text = shown !== null && "text" in shown ? shown.text : "";
  const at = line === null || text === "" ? null : lineOf(text, line);

  function download(event: FormEvent) {
    event.preventDefault();
    onDownload();
  }

  let body: ReactNode;
  if (error) body = <OpenRefusal error={error} />;
  else if (broken)
    body = (
      <MessageBar kind="problem" role="alert">
        <p>{m.filesOpenNoImage}</p>
      </MessageBar>
    );
  else if (shown === null)
    body = (
      <p className="muted" role="status">
        {m.filesOpening}
      </p>
    );
  else if ("image" in shown)
    body = (
      <img className="opened-image" src={shown.image} alt={name} onError={() => setBroken(true)} />
    );
  else if (text === "") body = <p className="muted">{m.filesOpenEmpty}</p>;
  else body = <OpenedText text={text} line={at} />;
  return (
    <Dialog owner="OpenDialog" title={name} onClose={onClose} large focusDialog>
      <form noValidate onSubmit={download}>
        {/* the line marked, said once the text is there */}
        <p className="visually-hidden" role="status">
          {at !== null && m.filesOpenLine(at.number)}
        </p>
        {body}
        <div className="actions footer">
          <button type="submit" className="primary">
            {m.filesOpenDownload}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// Why a file is not opened: one over the limit with the limit, else as the server said. Its size is
// not given, as rounded it can read the same as the limit.
function OpenRefusal({ error }: { error: ApiError }) {
  const { limit_kb: limit } = error.extra;
  if (error.code !== "file_too_big_to_open" || typeof limit !== "number")
    return <ProblemView error={error} />;
  return (
    <MessageBar kind="problem" role="alert">
      <p>{m.filesOpenTooBig(formatBytes(limit * KB))}</p>
    </MessageBar>
  );
}

// Asks once before files replace those of the same names in the folder: Replace sends them all,
// Skip sends only the others, and closing it sends nothing.
function ReplaceDialog({
  names,
  folder,
  top,
  onAnswer,
  onCancel,
}: {
  names: string[];
  folder: string;
  top: string;
  onAnswer: (replace: boolean) => void;
  onCancel: () => void;
}) {
  const one = names.length === 1;
  function replace(event: FormEvent) {
    event.preventDefault();
    onAnswer(true);
  }
  return (
    <Dialog
      owner="ReplaceDialog"
      title={one ? m.filesReplaceTitle(names[0]) : m.filesReplaceTitleCount(names.length)}
      onClose={onCancel}
    >
      <form noValidate onSubmit={replace}>
        <p>
          {one ? m.filesReplaceBody(names[0], folder, top) : m.filesReplaceBodyCount(folder, top)}
        </p>
        {!one && <Names names={names} />}
        <div className="actions footer">
          <button type="submit" className="danger">
            {m.filesReplace}
          </button>
          <button type="button" onClick={() => onAnswer(false)}>
            {m.filesSkip}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// Asks before the entries are deleted for good, each named.
function DeleteDialog({
  entries,
  shared,
  onDelete,
  onCancel,
}: {
  entries: Entry[];
  shared: boolean;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const one = entries.length === 1;
  const folder = entries.some((e) => e.kind === "folder");
  function remove(event: FormEvent) {
    event.preventDefault();
    onDelete();
  }
  return (
    <Dialog
      owner="DeleteDialog"
      title={one ? m.filesDeleteTitle(entries[0].name) : m.filesDeleteTitleCount(entries.length)}
      onClose={onCancel}
    >
      <form noValidate onSubmit={remove}>
        {!one && <Names names={namesOf(entries)} />}
        <p>{m.filesDeleteBody(one, folder, shared)}</p>
        <div className="actions footer">
          <button type="submit" className="danger">
            {m.filesDelete}
          </button>
          <button type="button" onClick={onCancel}>
            {m.cancel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// The names a question is about.
function Names({ names }: { names: string[] }) {
  return (
    <ul className="replace-names" translate="no">
      {names.map((name) => (
        <li key={name}>{name}</li>
      ))}
    </ul>
  );
}
