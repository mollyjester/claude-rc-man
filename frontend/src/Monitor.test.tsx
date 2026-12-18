import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

import { formatBytes } from "./format";
import { MONITOR_POLL_MS } from "./Monitor";
import { m } from "./messages";
import { ADMIN_USER, fakeApi, NOTHING_TO_ATTEND, type Reply, type Routes } from "./test/fakeApi";
import { renderApp } from "./test/render";

const PATH = "/admin/monitor";
const USAGE_AT = "2026-10-23T10:00:00+00:00";
const DISK_AT = "2026-10-23T09:00:00+00:00";

type Snapshot = Record<string, unknown>;

const NO_LIMITS = { cpu_percent: null, memory_bytes: null, tasks: null };
const UNKNOWN = { ...NO_LIMITS, disk_bytes: null };

// What GET /api/monitor answers with every scope on, after a round of each.
const SNAPSHOT: Snapshot = {
  scopes: { host: true, people: true, containers: true, storage: true },
  usage: { collected_at: USAGE_AT, error: null },
  disk: { collected_at: DISK_AT, error: null },
  refreshing: false,
  // rcman's own use of the disk; one part not known, and so not its total
  storage: {
    images_bytes: 13_500_000_000,
    workspace_volumes_bytes: 10_600_000_000,
    shared_bytes: 4_200_000_000,
    other_volumes_bytes: 20_000_000_000,
    claude_versions_bytes: null,
    total_bytes: null,
  },
  host: {
    cpu_percent: 250.5,
    cpus: 8,
    memory_used_bytes: 6_200_000_000,
    memory_total_bytes: 16_800_000_000,
    tasks: 412,
    disks: [
      {
        path: "/var/lib/rcman",
        roles: ["database", "root"],
        size_bytes: 100_000_000_000,
        used_bytes: 45_000_000_000,
        available_bytes: 50_000_000_000,
      },
      {
        path: "/srv/podman/storage",
        roles: ["podman"],
        size_bytes: null,
        used_bytes: null,
        available_bytes: null,
      },
    ],
  },
  people: [
    {
      id: 1,
      email: "alice@example.com",
      workspaces: 2,
      cpu_percent: 12.5,
      memory_bytes: 1_234_000_000,
      tasks: 40,
      disk_bytes: 3_000_000_000,
    },
    { id: 2, email: "bob@example.com", workspaces: 0, ...UNKNOWN },
  ],
  containers: [
    {
      id: 1,
      name: "alpha",
      owner: "alice@example.com",
      person: 1,
      speed: "1",
      state: "ready",
      cpu_percent: 7.5,
      memory_bytes: 812_000_000,
      tasks: 31,
      disk_bytes: 1_500_000_000,
      // limited in memory only, by its workspace or its person
      limits: { ...NO_LIMITS, memory_bytes: 1_000_000_000 },
    },
    {
      id: 2,
      name: "beta",
      owner: "alice@example.com",
      person: 1,
      speed: "1",
      state: "failed",
      ...UNKNOWN,
      limits: NO_LIMITS,
    },
    {
      id: 3,
      name: "gamma",
      owner: "alice@example.com",
      person: 1,
      speed: "1",
      state: "halted",
      ...UNKNOWN,
      limits: NO_LIMITS,
    },
    {
      id: 4,
      name: "delta",
      owner: "bob@example.com",
      person: 2,
      speed: "1",
      state: "ready",
      cpu_percent: 1,
      memory_bytes: 2_000_000_000,
      tasks: 12,
      disk_bytes: 500_000_000,
      limits: NO_LIMITS,
    },
  ],
};

const SETTINGS = {
  usage_interval_seconds: 60,
  disk_interval_seconds: 3600,
  host: true,
  people: true,
  containers: true,
  storage: true,
};

// What GET /api/monitor/history answers: an hour of the host, a gap in it, and a peak above
// its average.
const HISTORY = {
  span: "live",
  from: "2026-10-23T09:00:00+00:00",
  to: "2026-10-23T10:00:00+00:00",
  step_seconds: 60,
  memory_total_bytes: 16_800_000_000,
  points: [
    {
      at: "2026-10-23T09:00:00+00:00",
      cpu_percent: 10,
      cpu_peak_percent: 75,
      memory_used_bytes: 5_000_000_000,
      memory_peak_bytes: 5_000_000_000,
    },
    {
      at: "2026-10-23T09:01:00+00:00",
      cpu_percent: null,
      cpu_peak_percent: null,
      memory_used_bytes: null,
      memory_peak_bytes: null,
    },
    {
      at: "2026-10-23T09:02:00+00:00",
      cpu_percent: 30,
      cpu_peak_percent: 30,
      memory_used_bytes: 6_200_000_000,
      memory_peak_bytes: 7_000_000_000,
    },
  ],
};

function api(snapshot: Reply = SNAPSHOT, extra: Routes = {}) {
  return fakeApi({
    "GET /api/me": ADMIN_USER,
    "GET /api/attention": NOTHING_TO_ATTEND,
    "GET /api/monitor": snapshot,
    "GET /api/monitor/settings": { settings: SETTINGS },
    "GET /api/monitor/history": HISTORY,
    ...extra,
  });
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const card = (name: string) => screen.findByRole("region", { name });
// The value of a fact, by what its name reads.
const fact = (part: HTMLElement, term: string) =>
  [...part.querySelectorAll("dt")].find((dt) => dt.textContent === term)?.nextElementSibling ??
  null;
// What an element reads, its non-breaking spaces read as plain ones.
const NBSP = /\u00a0/g;
const read = (element: Element | null) => (element?.textContent ?? "").replace(NBSP, " ");
// The cells of the row of a table that names something.
const cells = async (table: string, row: RegExp) => {
  const found = within(await card(table)).getByRole("row", { name: row });
  return within(found)
    .getAllByRole("cell")
    .map((cell) => read(cell));
};

// A meter's figures: its value, its maximum and what it reads.
const meter = (element: HTMLElement) => [
  element.getAttribute("aria-valuenow"),
  element.getAttribute("aria-valuemax"),
  read(element),
];

test("the host card shows CPU, memory and each whole filesystem as bars, the Storage card rcman's own use by part, largest first, and each heading when its round last collected, in local time", async () => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  // A card's heading, and the time in it.
  const heading = (part: HTMLElement) => within(part).getByRole("heading", { level: 2 });
  try {
    api();
    renderApp(PATH);
    // the regions keep their names; each heading says when its round collected, in the
    // browser's zone: Host the usage round's, Storage the disk round's
    const usage = heading(await card(m.monitorHost));
    const disk = heading(await card(m.monitorStorage));
    expect(usage).toHaveTextContent(`${m.monitorHost} ${m.monitorAt} 19:00:00`);
    expect(usage.querySelector("time")).toHaveAttribute("datetime", USAGE_AT);
    expect(disk).toHaveTextContent(`${m.monitorStorage} ${m.monitorAt} 18:00:00`);
    expect(disk.querySelector("time")).toHaveAttribute("datetime", DISK_AT);
    expect(document.querySelector(".page-intro")).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
  const host = await card(m.monitorHost);
  const storage = await card(m.monitorStorage);
  // CPU out of every core, memory out of the total, each filesystem out of its size
  expect(meter(within(host).getByRole("meter", { name: m.monitorCpu }))).toEqual([
    "250.5",
    "800",
    "250.5% of one core; 8 cores in all",
  ]);
  expect(meter(within(host).getByRole("meter", { name: m.monitorMemory }))).toEqual([
    "6200000000",
    "16800000000",
    "6.2 GB used of 16.8 GB",
  ]);
  expect(meter(within(host).getByRole("meter", { name: "/var/lib/rcman" }))).toEqual([
    "45000000000",
    "100000000000",
    "45 GB used of 100 GB, 50 GB free",
  ]);
  // processes plain, and a filesystem not read is Not known, with nothing about what it holds
  expect(read(fact(host, m.monitorProcesses))).toBe("412");
  expect(read(fact(host, "/srv/podman/storage"))).toBe(m.monitorNotKnown);
  expect(within(host).queryByText(/^Holds/)).toBeNull();
  // the main figures in large tabular numerals
  for (const term of [m.monitorCpu, m.monitorMemory, m.monitorProcesses])
    expect(fact(host, term)?.querySelector(".figure")).not.toBeNull();
  // each filesystem said to be the whole of it, not rcman's share
  expect(within(host).getByText(m.monitorFilesystemsLine)).toBeInTheDocument();
  // rcman's own use, by part, largest first, those not known after them, and their total last;
  // a part not known reads so, and so does the total
  expect(within(storage).getByText(m.monitorStorageLine)).toBeInTheDocument();
  expect([...storage.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual([
    m.monitorOtherVolumes,
    m.monitorImages,
    m.monitorWorkspaceVolumes,
    m.monitorShared,
    m.monitorClaudeVersions,
    m.monitorStorageTotal,
  ]);
  expect(read(fact(storage, m.monitorImages))).toBe("13.5 GB");
  expect(read(fact(storage, m.monitorWorkspaceVolumes))).toBe("10.6 GB");
  expect(read(fact(storage, m.monitorShared))).toBe("4.2 GB");
  expect(read(fact(storage, m.monitorOtherVolumes))).toBe("20 GB");
  expect(read(fact(storage, m.monitorClaudeVersions))).toBe(m.monitorNotKnown);
  expect(read(fact(storage, m.monitorStorageTotal))).toBe(m.monitorNotKnown);
  expect(fact(storage, m.monitorImages)?.querySelector(".figure")).not.toBeNull();
});

test("the History panel, above Host, charts the host's CPU and memory over the span chosen, kept in the address, its times in local time", async () => {
  let snapshot: Snapshot = SNAPSHOT;
  const fake = api(() => snapshot);
  vi.stubEnv("TZ", "Asia/Tokyo");
  let rendered: ReturnType<typeof renderApp>;
  let history: HTMLElement;
  try {
    rendered = renderApp(PATH);
    history = await card(m.monitorHistory);
    // the charts' names hold their summaries: the lowest and latest averages, the highest peak
    await within(history).findByRole("img", {
      name: m.monitorChartSummary(m.monitorCpuMachine, m.monitorSpans.live, "10%", "75%", "30%"),
    });
    // a time on the x axis, in the browser's zone: the span's start, 09:00 UTC
    expect(within(history).getAllByText("18:00").length).toBeGreaterThan(0);
  } finally {
    vi.unstubAllEnvs();
  }
  // Live by default, left out of the address
  const reads = () => fake.made("GET", "/api/monitor/history");
  expect(reads()[0].query.get("span")).toBe("live");
  expect(rendered.location().search).toBe("");
  // above Host
  const host = await card(m.monitorHost);
  expect(history.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const memory = within(history).getByRole("img", {
    name: m.monitorChartSummary(
      m.monitorMemory,
      m.monitorSpans.live,
      formatBytes(5_000_000_000),
      formatBytes(7_000_000_000),
      formatBytes(6_200_000_000),
    ),
  });
  expect(memory).toBeInTheDocument();
  // the CPU chart's top label, of the whole machine
  const cpu = within(history).getByRole("img", { name: new RegExp(`^${m.monitorCpuMachine}`) });
  expect(cpu.closest("figure")?.querySelector(".chart-y")?.firstElementChild).toHaveTextContent(
    "100%",
  );
  // another span chosen: read, and kept in the address
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.click(within(history).getByRole("radio", { name: m.monitorSpans["1w"] }));
  await waitFor(() => expect(reads().at(-1)?.query.get("span")).toBe("1w"));
  expect(rendered.location().search).toBe("?span=1w");
  // a new usage round does not read a span other than Live again
  const count = reads().length;
  const later = "2026-10-23T10:05:00+00:00";
  snapshot = { ...SNAPSHOT, usage: { collected_at: later, error: null } };
  await pass(MONITOR_POLL_MS);
  await waitFor(() => expect(host.querySelector("time")).toHaveAttribute("datetime", later));
  await pass(0);
  expect(reads()).toHaveLength(count);
});

test("the People table shows what each person's workspaces use together, and Not known for what was not read", async () => {
  api();
  renderApp(PATH);
  expect(await cells(m.monitorPeople, /alice/)).toEqual([
    "alice@example.com",
    "2",
    "12.5%",
    "1.23 GB",
    "40",
    "3 GB",
  ]);
  expect(await cells(m.monitorPeople, /bob/)).toEqual([
    "bob@example.com",
    "0",
    m.monitorNotKnown,
    m.monitorNotKnown,
    m.monitorNotKnown,
    m.monitorNotKnown,
  ]);
});

test("the Containers table shows each workspace's container by its name and owner, with its state, its figures as bars, sorted by memory with swap, largest first, or by a column chosen, and sets its speed", async () => {
  const fake = api(SNAPSHOT, {
    "PUT /api/people/1/workspaces/1/speed": { speed: "0.5", cpu: "0.75" },
  });
  renderApp(PATH);
  const containers = await card(m.monitorContainers);
  const names = () =>
    within(containers)
      .getAllByRole("row")
      .slice(1)
      .map((row) => read(within(row).getAllByRole("cell")[0]));
  const heading = (name: string) => within(containers).getByRole("columnheader", { name });
  // largest memory with swap first, those not known last
  await waitFor(() => expect(names()).toEqual(["delta", "alpha", "beta", "gamma"]));
  expect(heading(m.monitorMemoryWithSwap)).toHaveAttribute("aria-sort", "descending");
  expect(heading(m.monitorCpu)).not.toHaveAttribute("aria-sort");
  // a column chosen sorts by it, largest first
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.click(within(heading(m.monitorCpu)).getByRole("button"));
  expect(names()).toEqual(["alpha", "delta", "beta", "gamma"]);
  expect(heading(m.monitorCpu)).toHaveAttribute("aria-sort", "descending");
  expect(heading(m.monitorMemoryWithSwap)).not.toHaveAttribute("aria-sort");
  // a figure's bar is out of the container's limit, marked, where it has one, and out of the
  // host's otherwise: alpha's memory out of its limit, its CPU out of the host's cores
  const alpha = within(containers).getByRole("row", { name: /alpha/ });
  const memory = within(alpha).getByRole("meter", { name: m.monitorMemoryWithSwap });
  expect(meter(memory)).toEqual(["812000000", "1000000000", "812 MB"]);
  expect(memory).toHaveClass("limited");
  expect(memory.getAttribute("aria-valuetext")?.replace(NBSP, " ")).toBe(
    m.monitorOfLimit("812 MB", "1 GB"),
  );
  const cpu = within(alpha).getByRole("meter", { name: m.monitorCpu });
  expect(meter(cpu)).toEqual(["7.5", "800", "7.5%"]);
  expect(cpu).not.toHaveClass("limited");
  expect(await cells(m.monitorContainers, /alpha/)).toEqual([
    "alpha",
    "alice@example.com",
    m.workspaceStates.ready,
    "7.5%",
    "812 MB",
    "31",
    "1.5 GB",
    "",
  ]);
  expect(await cells(m.monitorContainers, /beta/)).toEqual([
    "beta",
    "alice@example.com",
    m.workspaceStates.failed,
    m.monitorNotKnown,
    m.monitorNotKnown,
    m.monitorNotKnown,
    m.monitorNotKnown,
    "",
  ]);
  // a stopped workspace is shown as stopped, its figures not known
  expect(m.workspaceStates.halted).toBe("Stopped");
  expect(await cells(m.monitorContainers, /gamma/)).toEqual([
    "gamma",
    "alice@example.com",
    m.workspaceStates.halted,
    m.monitorNotKnown,
    m.monitorNotKnown,
    m.monitorNotKnown,
    m.monitorNotKnown,
    "",
  ]);
  // its speed, the last column, set from its own field; what came of it said in the card
  const speed = within(alpha).getByRole("textbox", { name: m.speedOf("alpha") });
  expect(speed).toHaveValue("1");
  await user.clear(speed);
  await user.type(speed, "0.5");
  await user.click(within(alpha).getByRole("button", { name: m.speedSetOf("alpha") }));
  await waitFor(() =>
    expect(fake.made("PUT", "/api/people/1/workspaces/1/speed")).toEqual([
      expect.objectContaining({ body: { speed: "0.5" } }),
    ]),
  );
  const said = await within(containers).findByText(m.speedSet("alpha", "0.5", "0.75"));
  expect(said.closest('[role="status"]')).not.toBeNull();
});

// A reply a test lets go of when it chooses, as a request still out.
function held() {
  let release: (reply: Reply) => void = () => {};
  const reply = new Promise<Reply>((resolve) => {
    release = resolve;
  });
  return { reply, release: (answer: Reply = SNAPSHOT) => release(answer) };
}

// The Refresh button beside the page's title, by the name it keeps while it is busy too.
const refreshButton = () => screen.findByRole("button", { name: m.monitorRefresh });

test("Refresh posts, says Refreshing… and is disabled until the snapshot stops refreshing", async () => {
  let snapshot: Snapshot = SNAPSHOT;
  const posted = held();
  const fake = api(() => snapshot, {
    "POST /api/monitor/refresh": () => posted.reply,
  });
  renderApp(PATH);
  const button = await refreshButton();
  await card(m.monitorHost);
  expect(button).toHaveAttribute("aria-disabled", "false");
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.click(button);
  await waitFor(() => expect(fake.made("POST", "/api/monitor/refresh")).toHaveLength(1));
  // while the request is out: busy
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveTextContent(m.monitorRefreshing);
  // the rounds run: the page reads again at once, and stays busy while they do
  snapshot = { ...SNAPSHOT, refreshing: true };
  const before = fake.made("GET", "/api/monitor").length;
  posted.release({ refreshing: true });
  await waitFor(() => expect(fake.made("GET", "/api/monitor").length).toBe(before + 1));
  await pass(0);
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveTextContent(m.monitorRefreshing);
  await user.click(button); // pressing again does nothing
  expect(fake.made("POST", "/api/monitor/refresh")).toHaveLength(1);
  // the rounds are in: the new figures, and the button is free; Live's history is read again
  // for the new usage round, once
  const history = fake.made("GET", "/api/monitor/history").length;
  snapshot = {
    ...SNAPSHOT,
    usage: { collected_at: "2026-10-23T10:05:00+00:00", error: null },
    host: { ...(SNAPSHOT.host as object), tasks: 999 },
  };
  await pass(MONITOR_POLL_MS);
  await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
  expect(read(fact(await card(m.monitorHost), m.monitorProcesses))).toBe("999");
  await waitFor(() => expect(fake.made("GET", "/api/monitor/history")).toHaveLength(history + 1));
  await pass(0);
  expect(fake.made("GET", "/api/monitor/history")).toHaveLength(history + 1);
});

test("Intervals opens the two intervals filled with the saved ones, with no help under them, and Save sends them with the scopes as they are and closes them", async () => {
  const fake = api(SNAPSHOT, {
    "PUT /api/monitor/settings": (call) => ({ settings: call.body }),
  });
  renderApp(PATH);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const button = await screen.findByRole("button", { name: m.monitorIntervals });
  expect(button).toHaveTextContent(m.monitorIntervals);
  await user.click(button);
  const usage = await screen.findByRole("textbox", { name: m.monitorUsageInterval });
  const disk = screen.getByRole("textbox", { name: m.monitorDiskInterval });
  expect(usage).toHaveFocus();
  expect([usage, disk].map((field) => (field as HTMLInputElement).value)).toEqual(["60", "3600"]);
  expect(usage).toHaveAccessibleDescription("");
  expect(disk).toHaveAccessibleDescription("");
  await user.clear(usage);
  await user.type(usage, "120");
  await user.click(screen.getByRole("button", { name: m.save }));
  await waitFor(() => expect(fake.made("PUT", "/api/monitor/settings")).toHaveLength(1));
  expect(fake.made("PUT", "/api/monitor/settings")[0].body).toEqual({
    ...SETTINGS,
    usage_interval_seconds: 120,
  });
  // saved: the pop-up closes, focus back on its button, and the page's status region says so
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: m.monitorUsageInterval })).toBeNull(),
  );
  expect(button).toHaveFocus();
  expect(screen.getByText(m.saved).closest('[role="status"]')).not.toBeNull();
});
