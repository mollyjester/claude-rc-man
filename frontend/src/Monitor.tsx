import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ADMIN } from "./AdminPages";
import { type ApiError, api } from "./api";
import { formatBytes, formatCount, formatPercent, localMoment } from "./format";
import { ClockIcon, DownIcon, MonitorIcon, RefreshIcon, UpIcon } from "./Icons";
import { MessageBar } from "./MessageBar";
import { m } from "./messages";
import { asApiError, ProblemView, useFieldErrors } from "./ProblemView";
import { WorkspaceBadge } from "./Servers";
import {
  asSent,
  INTERVAL_LABELS,
  type Interval,
  IntervalFields,
  type Monitoring,
} from "./ServiceSettings";
import { ROLE, TableScroll } from "./TableScroll";
import { usePopup } from "./usePopup";

// What GET /api/monitor answers (backend/rcman/routers/monitor.py). A figure not known is null,
// never 0; a scope that is off is null.
type Usage = { cpu_percent: number | null; memory_bytes: number | null; tasks: number | null };
type PersonFigures = Usage & {
  id: number;
  email: string;
  workspaces: number;
  disk_bytes: number | null;
};
type ContainerFigures = Usage & {
  id: number;
  name: string;
  owner: string;
  state: string;
  disk_bytes: number | null;
  // What the container may use: the smaller of its workspace's limit and its person's, null
  // where neither has one.
  limits: Usage;
};
type Filesystem = {
  path: string;
  roles: string[];
  size_bytes: number | null;
  used_bytes: number | null;
  available_bytes: number | null;
};
type Host = {
  cpu_percent: number | null;
  cpus: number | null;
  memory_used_bytes: number | null;
  memory_total_bytes: number | null;
  tasks: number | null;
  disks: Filesystem[];
};
// rcman's own use of the disk, by part, in bytes.
type Storage = {
  images_bytes: number | null;
  workspace_volumes_bytes: number | null;
  other_volumes_bytes: number | null;
  claude_versions_bytes: number | null;
  total_bytes: number | null;
};
type Round = { collected_at: string | null; error: string | null };
type Snapshot = {
  usage: Round;
  disk: Round;
  // Whether a round is asked for or under way: a refresh is not over until it is false.
  refreshing: boolean;
  host: Host | null;
  storage: Storage | null;
  people: PersonFigures[] | null;
  containers: ContainerFigures[] | null;
};

// A percent of one core in a core.
const PERCENT_PER_CORE = 100;

// How often the page reads what is known again: it reads what rcman collected, and collects
// nothing itself, so a read costs rcman little.
export const MONITOR_POLL_MS = 5000;

// The later of two collection times, null where neither round has collected; a time that is not
// one is taken as it is only where there is no other.
function later(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return new Date(b).getTime() > new Date(a).getTime() ? b : a;
}

// The Monitor page, for administrators: what the host, rcman's own storage, each person and each
// workspace container use now, as rcman last collected it, read again every MONITOR_POLL_MS;
// when it last collected, in the browser's time zone; the two intervals of collection, from the
// monitor's settings, which Collection intervals changes; and Refresh, which asks rcman to collect
// every reading again at once.
export function Monitor() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  // Why the last read of the figures failed; the figures read before stay shown.
  const [readError, setReadError] = useState<ApiError | null>(null);
  // The settings as saved, which Collection intervals shows and saves with the scopes unchanged.
  const [saved, setSaved] = useState<Monitoring | null>(null);
  const [settingsError, setSettingsError] = useState<ApiError | null>(null);
  // Whether Collection intervals saved, which the header's status region says until it opens again.
  const [intervalsSaved, setIntervalsSaved] = useState(false);
  const forgetSaved = useCallback(() => setIntervalsSaved(false), []);
  // The last read asked for, settled either way, which the next waits for: reads never overlap.
  const inflight = useRef<Promise<void>>(Promise.resolve());
  // A read now, after those out, its answer shown as a poll's is; set by the reading effect.
  const readNow = useRef<() => Promise<void>>(() => Promise.resolve());
  // Whether Refresh's request is out, and why it was refused.
  const [posting, setPosting] = useState(false);
  const [refreshError, setRefreshError] = useState<ApiError | null>(null);

  useEffect(() => {
    api.get<{ settings: Monitoring }>("/api/monitor/settings").then(
      (answer) => setSaved(answer.settings),
      (e) => setSettingsError(asApiError(e)),
    );
  }, []);

  // The figures, read now and then again a while after each answer, each read after the one
  // asked for before it has settled, so that reads never overlap; one timer waits at a time. The
  // read as the page opens notes its failure for rcman; every later one is quiet: its failure is
  // shown here.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reading = async (first: boolean) => {
      if (stopped) return;
      try {
        const answer = await (first
          ? api.get<Snapshot>("/api/monitor")
          : api.poll<Snapshot>("/api/monitor"));
        if (stopped) return;
        setSnapshot(answer);
        setReadError(null);
      } catch (e) {
        if (stopped) return;
        setReadError(asApiError(e));
      }
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(() => read(false), MONITOR_POLL_MS);
    };
    const read = (first: boolean) => {
      const next = inflight.current.then(() => reading(first));
      inflight.current = next.catch(() => undefined);
      return inflight.current;
    };
    readNow.current = () => read(false);
    read(true);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  // Refresh: rcman collects every reading again at once, and the page reads again as soon as it
  // has asked; it stays busy until the snapshot says the rounds are in.
  const refreshing = posting || snapshot?.refreshing === true;
  async function refresh() {
    if (refreshing) return; // disabled, while keeping its focus
    setPosting(true);
    setRefreshError(null);
    try {
      await api.post("/api/monitor/refresh");
      await readNow.current();
    } catch (e) {
      setRefreshError(asApiError(e));
    } finally {
      setPosting(false);
    }
  }

  // The live region's words change only when the later collection time does: a read that finds
  // the same times leaves it as it is.
  const usageAt = snapshot?.usage.collected_at ?? null;
  const diskAt = snapshot?.disk.collected_at ?? null;
  const latest = snapshot === null ? undefined : later(usageAt, diskAt);
  const collected = useMemo(() => {
    if (latest === undefined) return null;
    if (latest === null) return m.monitorNotCollectedYet;
    return (
      <>
        {m.monitorLastCollected} <time dateTime={latest}>{localMoment(latest)}</time>
      </>
    );
  }, [latest]);

  return (
    <section className="cards">
      <div className="page-head">
        <h1>{m.monitorTitle}</h1>
        <div className="monitor-controls">
          {/* the live region of the collection: when rcman last collected, and that the
              intervals were saved */}
          <p role="status" className="monitor-collected muted">
            {intervalsSaved && <span>{m.monitorIntervalsSaved} </span>}
            {collected}
          </p>
          {saved && (
            <CollectionIntervals
              saved={saved}
              usageAt={usageAt}
              diskAt={diskAt}
              onSaved={(settings) => {
                setSaved(settings);
                setIntervalsSaved(true);
              }}
              onOpen={forgetSaved}
            />
          )}
          {/* its name stays Refresh while its words say it is busy */}
          <button
            type="button"
            className={refreshing ? "spinning" : undefined}
            aria-label={m.monitorRefresh}
            aria-disabled={refreshing}
            onClick={refresh}
          >
            <RefreshIcon />
            {refreshing ? m.monitorRefreshing : m.monitorRefresh}
          </button>
        </div>
      </div>
      <ProblemView error={readError} />
      <ProblemView error={refreshError} />
      <ProblemView error={settingsError} />
      {snapshot?.usage.error && (
        <RoundFailed said={m.monitorUsageFailed} error={snapshot.usage.error} />
      )}
      {snapshot?.disk.error && (
        <RoundFailed said={m.monitorDiskFailed} error={snapshot.disk.error} />
      )}
      {snapshot === null && !readError && <p>{m.loading}</p>}
      {snapshot && (
        <>
          <HostCard host={snapshot.host} />
          <StorageCard storage={snapshot.storage} />
          <PeopleCard people={snapshot.people} />
          <ContainersCard containers={snapshot.containers} host={snapshot.host} />
        </>
      )}
    </section>
  );
}

// Collection intervals: an icon-only button beside Refresh that opens a pop-up of the two
// intervals, each with when its round last collected, saved with the scopes as they are. A save
// closes it, focus back on its button, unless it was left closed meanwhile, and the page says it
// was saved (onSaved); opening it again takes that away (onOpen).
function CollectionIntervals({
  saved,
  usageAt,
  diskAt,
  onSaved,
  onOpen,
}: {
  saved: Monitoring;
  usageAt: string | null;
  diskAt: string | null;
  onSaved: (settings: Monitoring) => void;
  onOpen: () => void;
}) {
  const popup = usePopup("CollectionIntervals");
  useEffect(() => {
    if (popup.open) onOpen();
  }, [popup.open, onOpen]);
  const done = (settings: Monitoring) => {
    onSaved(settings);
    if (popup.isOpen()) popup.close(true);
  };
  return (
    <div ref={popup.rootRef}>
      <button
        type="button"
        className="subtle monitor-intervals-button"
        aria-label={m.monitorIntervals}
        title={m.monitorIntervals}
        {...popup.buttonProps}
      >
        <ClockIcon />
      </button>
      {popup.open && (
        <div className="popover monitor-intervals-panel" {...popup.panelProps}>
          <IntervalsForm
            saved={saved}
            usageAt={usageAt}
            diskAt={diskAt}
            onSaved={done}
            onCancel={() => popup.close(true)}
          />
        </div>
      )}
    </div>
  );
}

// The intervals as typed, filled with those saved each time the pop-up opens.
const typed = (settings: Monitoring): Record<Interval, string> => ({
  usage_interval_seconds: String(settings.usage_interval_seconds),
  disk_interval_seconds: String(settings.disk_interval_seconds),
});

// The pop-up's form: opened, focus goes to its first field; Save, its one primary button, is
// disabled while its save is out, and a refusal is shown under the field it is about.
function IntervalsForm({
  saved,
  usageAt,
  diskAt,
  onSaved,
  onCancel,
}: {
  saved: Monitoring;
  usageAt: string | null;
  diskAt: string | null;
  onSaved: (settings: Monitoring) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(() => typed(saved));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const fields = useFieldErrors(error);
  const when = (at: string | null) => m.monitorRoundCollected(at === null ? null : localMoment(at));

  useEffect(() => {
    fields.form.current?.querySelector("input")?.focus();
  }, [fields.form]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const answer = await api.put<{ settings: Monitoring }>("/api/monitor/settings", {
        ...saved,
        usage_interval_seconds: asSent(values.usage_interval_seconds),
        disk_interval_seconds: asSent(values.disk_interval_seconds),
      });
      onSaved(answer.settings);
    } catch (e) {
      setError(asApiError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form noValidate onSubmit={save} ref={fields.form} aria-busy={busy}>
        <IntervalFields
          values={values}
          onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
          fields={fields}
          help={{ usage_interval_seconds: when(usageAt), disk_interval_seconds: when(diskAt) }}
        />
        <div className="actions">
          <button
            type="submit"
            className="primary"
            disabled={busy}
            aria-label={m.monitorIntervalsSave}
          >
            {m.save}
          </button>
          <button type="button" onClick={onCancel}>
            {m.cancel}
          </button>
        </div>
      </form>
      <ProblemView error={error} labels={INTERVAL_LABELS} inline />
    </>
  );
}

// A round whose last run failed: that the figures are the last read, and what it failed with,
// as the server said it.
function RoundFailed({ said, error }: { said: string; error: string }) {
  return (
    <MessageBar kind="problem">
      <p>{said}</p>
      <p className="monitor-error">{error}</p>
    </MessageBar>
  );
}

// A figure, or that it is not known.
const known = <T,>(value: T | null, shown: (value: T) => string) =>
  value === null ? m.monitorNotKnown : shown(value);

// A main figure, large and in tabular numerals, with what it is of beside it, quieter.
function Figure({ value, aside }: { value: string | null; aside?: string | null }) {
  if (value === null) return <span className="muted">{m.monitorNotKnown}</span>;
  return (
    <>
      <span className="figure">{value}</span>
      {aside && (
        <>
          {" "}
          <span className="muted">{aside}</span>
        </>
      )}
    </>
  );
}

// A figure over a bar of how much of its maximum it is: a meter from 0 to the maximum, its value
// held to it, named by what it is of, which reads as `text`, the real figure, and draws the text
// over it (`children`, or `text`). `limited` marks a maximum that is a limit, which a tick at its
// end shows.
function Bar({
  value,
  max,
  text,
  name,
  labelledBy,
  limited = false,
  children,
}: {
  value: number;
  max: number;
  text: string;
  name?: string;
  labelledBy?: string;
  limited?: boolean;
  children?: ReactNode;
}) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <meter> draws its own gauge and holds no text, and the figure is drawn over the fill
    <div
      role="meter"
      className={limited ? "bar limited" : "bar"}
      aria-label={name}
      aria-labelledby={labelledBy}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={text}
    >
      <span className="bar-fill" style={{ inlineSize: `${share * 100}%` }} />
      <span className="bar-text">{children ?? text}</span>
    </div>
  );
}

// A part whose scope is switched off: what is not there, and the way to the page that holds the
// monitoring settings.
function Off({ scope }: { scope: string }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <MonitorIcon />
      </span>
      <strong>{m.monitorOff}</strong>
      <p>{m.monitorOffBody(scope)}</p>
      <Link className="button" to={ADMIN.settings.path}>
        {m.monitorOffLink}
      </Link>
    </div>
  );
}

// A fact of the Host card: its name, and its figure, over a bar where its maximum is known.
type HostFact = {
  key: string;
  term: ReactNode;
  value: number | null;
  max: number | null;
  shown: string | null;
  aside: string | null;
};

// The facts of a list, each name labelling its bar.
function HostFacts({ facts }: { facts: HostFact[] }) {
  const base = useId();
  return (
    <dl className="facts monitor-figures">
      {facts.map((fact, i) => {
        const term = `${base}-${i}`;
        const text = fact.aside ? `${fact.shown} ${fact.aside}` : (fact.shown ?? "");
        return (
          <Fragment key={fact.key}>
            <dt id={term}>{fact.term}</dt>
            <dd>
              {fact.value !== null && fact.max !== null && fact.shown !== null ? (
                <Bar value={fact.value} max={fact.max} text={text} labelledBy={term}>
                  <Figure value={fact.shown} aside={fact.aside} />
                </Bar>
              ) : (
                <Figure value={fact.shown} aside={fact.aside} />
              )}
            </dd>
          </Fragment>
        );
      })}
    </dl>
  );
}

// The host: CPU out of every core, memory out of the total and each filesystem out of its size
// as bars, all as wide as the widest of their texts (src/styles.css), and the processes plain.
function HostCard({ host }: { host: Host | null }) {
  const heading = useId();
  const filesystems = useId();
  const facts: HostFact[] =
    host === null
      ? []
      : [
          {
            key: "cpu",
            term: m.monitorCpu,
            value: host.cpu_percent,
            max: host.cpus === null ? null : host.cpus * PERCENT_PER_CORE,
            shown: host.cpu_percent === null ? null : formatPercent(host.cpu_percent),
            aside: host.cpus === null ? null : m.monitorCores(host.cpus),
          },
          {
            key: "memory",
            term: m.monitorMemory,
            value: host.memory_used_bytes,
            max: host.memory_total_bytes,
            shown: host.memory_used_bytes === null ? null : formatBytes(host.memory_used_bytes),
            aside:
              host.memory_total_bytes === null
                ? null
                : m.monitorMemoryOf(formatBytes(host.memory_total_bytes)),
          },
          {
            key: "tasks",
            term: m.monitorProcesses,
            value: host.tasks,
            max: null,
            shown: host.tasks === null ? null : formatCount(host.tasks),
            aside: null,
          },
        ];
  const disks: HostFact[] = (host?.disks ?? []).map((disk) => ({
    key: `${disk.path}|${disk.roles.join()}`,
    term: <code translate="no">{disk.path}</code>,
    value: disk.used_bytes,
    max: disk.size_bytes,
    shown: disk.used_bytes === null ? null : formatBytes(disk.used_bytes),
    aside:
      disk.size_bytes === null || disk.available_bytes === null
        ? null
        : m.monitorDiskOf(formatBytes(disk.size_bytes), formatBytes(disk.available_bytes)),
  }));
  return (
    <section aria-labelledby={heading} className="card monitor-host">
      <h2 id={heading} className="card-title">
        {m.monitorHost}
      </h2>
      {host === null ? (
        <Off scope={m.monitorHost} />
      ) : (
        // one grid, which each list shares, so that every bar is as wide as the widest
        <div className="monitor-host-body">
          <HostFacts facts={facts} />
          {disks.length > 0 && (
            <section aria-labelledby={filesystems} className="monitor-filesystems">
              <h3 id={filesystems} className="monitor-subhead">
                {m.monitorFilesystems}
              </h3>
              <p className="monitor-note muted">{m.monitorFilesystemsLine}</p>
              <HostFacts facts={disks} />
            </section>
          )}
        </div>
      )}
    </section>
  );
}

// rcman's own use of the disk: each part, largest first, those not read after them, and their
// total, each large in tabular numerals, the total set apart by a rule; a part not read is Not
// known, and so is the total then. Each name and its figure are a group of their own (a div, as
// a list of facts may have), the total's the row the rule is drawn on.
function StorageCard({ storage }: { storage: Storage | null }) {
  const heading = useId();
  const parts: [string, number | null][] =
    storage === null
      ? []
      : [
          ...largestFirst<[string, number | null]>(
            [
              [m.monitorImages, storage.images_bytes],
              [m.monitorWorkspaceVolumes, storage.workspace_volumes_bytes],
              [m.monitorOtherVolumes, storage.other_volumes_bytes],
              [m.monitorClaudeVersions, storage.claude_versions_bytes],
            ],
            ([, value]) => value,
          ),
          [m.monitorStorageTotal, storage.total_bytes],
        ];
  return (
    <section aria-labelledby={heading} className="card monitor-storage">
      <h2 id={heading} className="card-title">
        {m.monitorStorage}
      </h2>
      {storage === null ? (
        <Off scope={m.monitorStorage} />
      ) : (
        <>
          <p className="monitor-note muted">{m.monitorStorageLine}</p>
          <dl className="facts monitor-figures">
            {parts.map(([term, value], i) => (
              <div key={term} className={i === parts.length - 1 ? "monitor-total" : "monitor-part"}>
                <dt>{term}</dt>
                <dd>
                  <Figure value={value === null ? null : formatBytes(value)} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}

// Rows by a figure, largest first, or smallest first where not descending; rows whose figure is
// not known come last either way, in the order they came.
function largestFirst<T>(rows: T[], figure: (row: T) => number | null, descending = true): T[] {
  return [...rows].sort((a, b) => {
    const x = figure(a);
    const y = figure(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return descending ? y - x : x - y;
  });
}

// A table in a card of its own, named by its heading, or the empty state of a scope that is off.
function TableCard({ title, off, children }: { title: string; off: boolean; children: ReactNode }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="card flush">
      <div className="card-head">
        <h2 id={heading}>{title}</h2>
      </div>
      {off ? <Off scope={title} /> : children}
    </section>
  );
}

// The headings of the figures each table shows after its own columns.
function UsageHeadings() {
  return (
    <>
      <th className="number" {...ROLE.columnheader}>
        {m.monitorCpu}
      </th>
      <th className="number" {...ROLE.columnheader}>
        {m.monitorMemoryWithSwap}
      </th>
      <th className="number" {...ROLE.columnheader}>
        {m.monitorProcesses}
      </th>
      <th className="number" {...ROLE.columnheader}>
        {m.monitorDisk}
      </th>
    </>
  );
}

// A figure in a table, named by its column on the line a phone draws it in.
function Cell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <td className="number meta named" data-label={label} {...ROLE.cell}>
      {value}
    </td>
  );
}

function UsageCells({ row }: { row: Usage & { disk_bytes: number | null } }) {
  return (
    <>
      <Cell label={m.monitorCpu} value={known(row.cpu_percent, formatPercent)} />
      <Cell label={m.monitorMemoryWithSwap} value={known(row.memory_bytes, formatBytes)} />
      <Cell label={m.monitorProcesses} value={known(row.tasks, formatCount)} />
      <Cell label={m.monitorDisk} value={known(row.disk_bytes, formatBytes)} />
    </>
  );
}

function PeopleCard({ people }: { people: PersonFigures[] | null }) {
  return (
    <TableCard title={m.monitorPeople} off={people === null}>
      <TableScroll label={m.tableTitle}>
        {/* on a phone a list of rows: the address, then the figures in a line */}
        <table className="stacked" {...ROLE.table}>
          <thead {...ROLE.rowgroup}>
            <tr {...ROLE.row}>
              <th {...ROLE.columnheader}>{m.monitorPerson}</th>
              <th className="number" {...ROLE.columnheader}>
                {m.usersWorkspaces}
              </th>
              <UsageHeadings />
            </tr>
          </thead>
          <tbody {...ROLE.rowgroup}>
            {(people ?? []).map((p) => (
              <tr key={p.id} {...ROLE.row}>
                <td className="strong lead" {...ROLE.cell}>
                  {p.email}
                </td>
                <Cell label={m.usersWorkspaces} value={formatCount(p.workspaces)} />
                <UsageCells row={p} />
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </TableCard>
  );
}

// The containers' figures, each by the name the address keeps a sort by, with its heading, its
// figure, how it is written, the container's limit of it and the host's capacity, which is the
// bar's maximum where the container has no limit of it.
type Column = "cpu" | "memory" | "tasks" | "disk";
type ContainerColumn = {
  key: Column;
  label: string;
  figure: (row: ContainerFigures) => number | null;
  shown: (value: number) => string;
  limit: (row: ContainerFigures) => number | null;
  capacity: (host: Host) => number | null;
};
const CONTAINER_COLUMNS: ContainerColumn[] = [
  {
    key: "cpu",
    label: m.monitorCpu,
    figure: (row) => row.cpu_percent,
    shown: formatPercent,
    limit: (row) => row.limits.cpu_percent,
    capacity: (host) => (host.cpus === null ? null : host.cpus * PERCENT_PER_CORE),
  },
  {
    key: "memory",
    label: m.monitorMemoryWithSwap,
    figure: (row) => row.memory_bytes,
    shown: formatBytes,
    limit: (row) => row.limits.memory_bytes,
    capacity: (host) => host.memory_total_bytes,
  },
  {
    key: "tasks",
    label: m.monitorProcesses,
    figure: (row) => row.tasks,
    shown: formatCount,
    limit: (row) => row.limits.tasks,
    capacity: (host) => host.tasks,
  },
  {
    key: "disk",
    label: m.monitorDisk,
    figure: (row) => row.disk_bytes,
    shown: formatBytes,
    limit: () => null,
    // the filesystem of Podman's storage, which holds every workspace's disk
    capacity: (host) =>
      host.disks.find((disk) => disk.roles.includes("podman"))?.size_bytes ?? null,
  },
];
const DEFAULT_SORT: Column = "memory";

// The containers' sort, kept in the address: by a column, largest first, the default memory with
// swap's left out of the address. Choosing a column sorts by it largest first; choosing it again
// reverses it.
function useSort(): [Column, boolean, (column: Column) => void] {
  const [params, setParams] = useSearchParams();
  const asked = params.get("sort");
  const column = CONTAINER_COLUMNS.find((c) => c.key === asked)?.key ?? DEFAULT_SORT;
  const descending = params.get("order") !== "asc";
  const choose = (next: Column) =>
    setParams(
      (current) => {
        const params = new URLSearchParams(current);
        const nextDescending = next === column ? !descending : true;
        if (next === DEFAULT_SORT && nextDescending) {
          params.delete("sort");
          params.delete("order");
        } else {
          params.set("sort", next);
          if (nextDescending) params.delete("order");
          else params.set("order", "asc");
        }
        return params;
      },
      { replace: true },
    );
  return [column, descending, choose];
}

function ContainersCard({
  containers,
  host,
}: {
  containers: ContainerFigures[] | null;
  host: Host | null;
}) {
  const [sort, descending, choose] = useSort();
  const by = CONTAINER_COLUMNS.find((c) => c.key === sort) ?? CONTAINER_COLUMNS[0];
  const rows = largestFirst(containers ?? [], by.figure, descending);
  return (
    <TableCard title={m.monitorContainers} off={containers === null}>
      {containers?.length === 0 ? (
        <p className="card-empty muted">{m.monitorNoContainers}</p>
      ) : (
        <TableScroll label={m.tableTitle}>
          {/* on a phone a list of rows: the workspace with its state at the right, then its
              owner and the figures in a line, with neither sorting nor bars */}
          <table className="stacked monitor-containers" {...ROLE.table}>
            <thead {...ROLE.rowgroup}>
              <tr {...ROLE.row}>
                <th {...ROLE.columnheader}>{m.everyoneWorkspace}</th>
                <th {...ROLE.columnheader}>{m.versionsOwner}</th>
                <th {...ROLE.columnheader}>{m.monitorState}</th>
                {CONTAINER_COLUMNS.map((column) => {
                  const sorted = column.key === sort;
                  return (
                    <th
                      key={column.key}
                      className="number"
                      aria-sort={sorted ? (descending ? "descending" : "ascending") : undefined}
                      {...ROLE.columnheader}
                    >
                      <button
                        type="button"
                        className="subtle sort"
                        onClick={() => choose(column.key)}
                      >
                        {column.label}
                        {sorted && (descending ? <DownIcon /> : <UpIcon />)}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody {...ROLE.rowgroup}>
              {rows.map((c) => (
                <tr key={c.id} {...ROLE.row}>
                  <td className="strong lead" {...ROLE.cell}>
                    {c.name}
                  </td>
                  <td className="meta" {...ROLE.cell}>
                    {c.owner}
                  </td>
                  <td className="result" {...ROLE.cell}>
                    <WorkspaceBadge state={c.state} />
                  </td>
                  {CONTAINER_COLUMNS.map((column) => {
                    const value = column.figure(c);
                    const limit = column.limit(c);
                    const max = limit ?? (host === null ? null : column.capacity(host));
                    const text = known(value, column.shown);
                    return (
                      <Cell
                        key={column.key}
                        label={column.label}
                        value={
                          value === null || max === null ? (
                            text
                          ) : (
                            <Bar
                              value={value}
                              max={max}
                              text={
                                limit === null ? text : m.monitorOfLimit(text, column.shown(limit))
                              }
                              name={column.label}
                              limited={limit !== null}
                            >
                              {text}
                            </Bar>
                          )
                        }
                      />
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </TableCard>
  );
}
