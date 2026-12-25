// make screenshot (devtools/screenshots.py runs it as `node screenshots/capture.ts <origin>
// <folder> <page> [<state>]`, against the world of devtools/world.py): one page, as the world
// draws it or in one of the states of STATES below, at a phone's and a desktop's width, light
// and dark, into the folder, which is emptied first. A page or state it does not know, or a
// state the page does not have, ends it before it starts the browser, with what it knows. It is
// no test and asserts nothing about how the page looks; what it waits for is only what has to be
// drawn before a screenshot is worth taking. It sets no time limit: Ctrl-C ends a run that hangs.

import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { type Browser, type BrowserContext, chromium, type Page, type Route } from "playwright";

import { m } from "../src/messages.ts";

const [origin, out, target, stateName = ""] = process.argv.slice(2);
if (!origin || !out || target === undefined)
  throw new Error("usage: node screenshots/capture.ts <origin> <folder> <page> [<state>]");

// The people of the world devtools/world.py makes: alice, an administrator whose Claude is
// signed in, and bob, whose is not.
const ALICE = "alice@example.com";
const BOB = "bob@example.com";

const WORKSPACE = "shot-widget";
// Made after the first, so that the list has more than one.
const OTHERS = ["shot-docs-site", "shot-infra"];

// The repository the screenshot workspace shows, planted on it: the world's workspaces are
// plain ones, with no repository and no GitHub to clone one from.
const SOURCE = "https://github.com/octo/widget";
const CLEAN = {
  branch: {
    name: "main",
    commit: "3f9a1c2e7b4d5f60718293a4b5c6d7e8f9012345",
    upstream: "origin/main",
    ahead: 0,
    behind: 0,
  },
  merging: false,
  staged: { files: [], more: 0 },
  not_staged: { files: [], more: 0 },
  author: { name: "Alice", email: ALICE },
  push_has_remote: true,
  push_to_github: false,
  github_token: null,
  push_ahead: 0,
};
const BRANCHES = {
  local: { branches: [{ name: "main", current: true, upstream: "origin/main" }], more: 0 },
  remote: {
    branches: [
      { name: "origin/main", local: "main", taken_by: null },
      { name: "origin/feature", local: null, taken_by: null },
    ],
    more: 0,
  },
};

const REBUILD_STEPS = [
  "Reading .devcontainer/devcontainer.json",
  "Pulling mcr.microsoft.com/devcontainers/typescript-node:22",
  "Making the container again",
].join("\n");

// The pages: the paths the app routes (src/Pages.tsx and src/AdminPages.tsx), a `:name` segment
// standing for any one segment, as `/help/:slug` stands for every help page; and rcman's
// sign-in page, which is not the app's but the backend's (backend/rcman/routers/auth.py).
const SIGN_IN = "/oauth2/start";
const PAGES = [
  ...["Pages.tsx", "AdminPages.tsx"].flatMap((file) =>
    [
      ...readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8").matchAll(
        /\bpath: "(\/[^"]*)"/g,
      ),
    ].map((found) => found[1]),
  ),
  SIGN_IN,
];
if (PAGES.length === 1) throw new Error("no page's path found in src/Pages.tsx");

const routes = (pattern: string, path: string) => {
  const [want, got] = [pattern.split("/"), path.split("/")];
  return want.length === got.length && want.every((part, i) => part === got[i] || /^:./.test(part));
};

type Opens = (page: Page, path: string, id: number) => Promise<void>;

// A state of a page: the pages it is a state of (a page pattern of PAGES, or every page), whose
// it is, whether only a phone has it (the stylesheet shows its button there alone, so a desktop
// view of it is not taken), whether the screenshot is of the whole page or only the window, as
// for an open dialog, and what brings it about, ending once what it shows is drawn.
type State = {
  pages: string[] | "every";
  who?: string;
  phone?: true;
  window?: true;
  opens: Opens;
};

// The page as the world draws it.
const plain: Opens = async (page, path) => {
  await page.goto(path);
  await page.getByRole("main").waitFor();
};

// The screenshot workspace's Terminal tab, connected, with more lines printed than its screen
// holds, so that the prompt is on its last row.
async function filledTerminal(page: Page, id: number) {
  await page.goto(`/?workspace=${id}&tab=terminal`);
  await page.getByText(m.terminalConnected).waitFor();
  await page.locator(".terminal-screen").click();
  await page.keyboard.type("seq 500");
  await page.keyboard.press("Enter");
  await page.locator(".xterm-rows > div", { hasText: /^\s*500\s*$/ }).waitFor();
}

// The screenshot workspace selected on the Workspaces page, once its panel is drawn.
const panel: Opens = async (page, _path, id) => {
  await page.goto(`/?workspace=${id}`);
  await page.getByRole("heading", { name: WORKSPACE, level: 2 }).waitFor();
};

// The screenshot workspace as the listing gives it, with `extra` laid over it, and what the
// server says of its devcontainer.json (`changed`), its panel drawn.
const listedAs =
  (extra: Record<string, unknown>, changed: boolean | null): Opens =>
  async (page, path, id) => {
    await page.route("**/api/workspaces", (route) => listing(route, id, extra));
    await page.route(`**/api/workspaces/${id}/devcontainer`, (route) =>
      route.fulfill({ json: { changed } }),
    );
    await panel(page, path, id);
  };

// `route`'s answer as the server gives it, `extra` laid over it.
const answered = (route: Route, extra: Record<string, unknown>) =>
  route.fetch({ timeout: 0 }).then(async (got) => ({ ...(await got.json()), ...extra }));

// The page's answer from `api` as the server gives it, with `extra` laid over it.
const answeredWith =
  (api: string, extra: Record<string, unknown>, then: Opens): Opens =>
  async (page, path, id) => {
    await page.route(api, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      await route.fulfill({ json: await answered(route, extra) });
    });
    await then(page, path, id);
  };

// A dialog, opened on the page by the button named as it is.
const dialog =
  (name: string): Opens =>
  async (page, path, id) => {
    await plain(page, path, id);
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("dialog", { name }).waitFor();
  };

// A pop-up, opened on the page `then` brings about by the button named so, drawn once the button
// says it is open.
const popUp =
  (button: string, then: Opens = plain): Opens =>
  async (page, path, id) => {
    await then(page, path, id);
    await page.getByRole("button", { name: button, exact: true }).click();
    await page.getByRole("button", { name: button, exact: true, expanded: true }).waitFor();
  };

// Microsoft sign-in as an administrator turns it on, on the Service settings page: IDs and a
// client secret of no real app registration, which reach no Microsoft.
const MICROSOFT_ON = {
  enabled: true,
  client_id: "0b1c2d3e-4f5a-6b7c-8d9e-0f1a2b3c4d5e",
  tenant_id: "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
};
// The refusals the sign-in page words (backend/rcman/problems.py SIGN_IN_REFUSALS), each a
// state of its own, and one it words as an unfinished sign-in.
const SIGN_IN_ERRORS = [
  "wrong_tenant",
  "guest_account",
  "acct_missing",
  "no_address",
  "not_allowed",
  "token_invalid",
];

// The Service settings page, Microsoft sign-in's settings as the server gives them with `extra`
// laid over them.
const microsoftWith =
  (extra: Record<string, unknown>): Opens =>
  async (page, path, id) => {
    await page.route("**/api/microsoft/settings", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const { settings } = await answered(route, {});
      await route.fulfill({ json: { settings: { ...settings, ...extra } } });
    });
    await plain(page, path, id);
  };

// The sign-in page, with Microsoft sign-in turned on in the world first, as alice saves it, and
// the refusal `error` names, if any.
const signIn =
  (error?: string): Opens =>
  async (page) => {
    const saved = await page.request.put("/api/microsoft/settings", {
      data: { ...MICROSOFT_ON, client_secret: "planted" },
      headers: { origin },
    });
    if (!saved.ok()) throw new Error(`Microsoft sign-in was not turned on: ${saved.status()}`);
    await page.goto(`${SIGN_IN}?rd=%2F${error === undefined ? "" : `&error=${error}`}`);
    await page.getByRole("main").waitFor();
  };

// The screenshot workspace stopped, as the listing gives it: no server read, no ports.
const STOPPED = {
  state: "halted",
  startable: true,
  stoppable: false,
  rebuildable: true,
  server: null,
  server_error: { code: "workspace_stopped", title: "stopped" },
  claude_version: null,
  ports: [],
};

// alice's workspaces on All workspaces, in order: running and stoppable, stopped, and
// being stopped.
const EVERYONE_MIX: Record<string, unknown>[] = [
  {
    stoppable: true,
    server: { state: "ready", session_name: "shot-widget-quiet-otter", exit_code: null },
    claude_version: "2.1.322",
  },
  { state: "halted", stoppable: false, server: null, claude_version: null },
  {
    stoppable: false,
    stopping: true,
    server: null,
    server_error: { code: "workspace_stopping", title: "stopping" },
  },
];

// A folder of the screenshot workspace's files as the server lists it, folders first, its ages
// from the workspace's clock: a folder, a link to one, files, and a link out of reach.
const FILES_NOW = 1_800_000_000;
const SRC = {
  path: "work/src",
  file: null,
  missing: null,
  entries: [
    { name: "components", kind: "folder", size: null, changed: FILES_NOW - 7200, target: null },
    { name: "node_modules", kind: "folder", size: null, changed: FILES_NOW - 86400 * 3 },
    { name: "shared", kind: "link", size: null, changed: FILES_NOW - 86400, target: "folder" },
    { name: "App.tsx", kind: "file", size: 4100, changed: FILES_NOW - 300, target: null },
    { name: "main.tsx", kind: "file", size: 2048, changed: FILES_NOW - 45, target: null },
    {
      name: "a-file-with-a-rather-long-name-that-has-to-wrap-somewhere.generated.d.ts",
      kind: "file",
      size: 1_234_567,
      changed: FILES_NOW - 86400 * 40,
      target: null,
    },
    { name: "secrets", kind: "link", size: null, changed: FILES_NOW - 600, target: null },
  ].map((e) => ({
    target: null,
    deletable: true,
    downloadable: e.name !== "secrets",
    image: false,
    ...e,
  })),
  more: 0,
  now: FILES_NOW,
};
// Where the shared space's files are asked for, and its top.
const SHARED_FILES = "/api/shared/files";
const SHARED_TOP = {
  path: "",
  file: null,
  missing: null,
  entries: [
    { name: "brand-assets", kind: "folder", size: null, changed: FILES_NOW - 86400 * 5 },
    { name: "old-builds", kind: "folder", size: null, changed: FILES_NOW - 86400 * 41 },
    { name: "api-export.json", kind: "file", size: 2_100_000, changed: FILES_NOW - 3600 },
    { name: "meeting-notes.txt", kind: "file", size: 8300, changed: FILES_NOW - 86400 },
    { name: "widget.bundle", kind: "file", size: 14_000_000, changed: FILES_NOW - 1200 },
  ].map((e) => ({ target: null, deletable: true, downloadable: true, image: false, ...e })),
  more: 0,
  now: FILES_NOW,
  reserved: [],
};

// The Files tab on the shared space's top, once its rows are drawn, with `picked` selected.
const sharedTab =
  (picked: string[] = []): Opens =>
  async (page, _path, id) => {
    await page.route(
      (url) => url.pathname === SHARED_FILES,
      (route) => route.fulfill({ json: SHARED_TOP }),
    );
    await page.goto(`/?workspace=${id}&tab=files&space=shared`);
    await page.getByText("widget.bundle", { exact: true }).waitFor();
    for (const name of picked) await page.getByRole("checkbox", { name }).check();
  };
const PICKED = ["old-builds", "api-export.json", "meeting-notes.txt"];

// The screenshot workspace's Files tab at `path`, `listed` its folder's answer, `routes` the
// other answers planted, `more` what else the address says, drawn once its rows (or what stands in
// their place) are.
const filesTab =
  (
    path: string,
    listed: Record<string, unknown>,
    shownBy: string,
    routes: (page: Page, id: number) => Promise<void> = async () => {},
    more: Record<string, string> = {},
  ): Opens =>
  async (page, _path, id) => {
    await page.route(
      (url) => url.pathname === `/api/workspaces/${id}/files`,
      (route) =>
        route.request().method() === "GET" ? route.fulfill({ json: listed }) : route.fallback(),
    );
    await routes(page, id);
    const query = new URLSearchParams({ workspace: String(id), tab: "files", path, ...more });
    await page.goto(`/?${query}`);
    await page.getByText(shownBy, { exact: true }).first().waitFor();
  };

const OPENED_TEXT = [
  'import { useState } from "react";',
  "",
  "// The widget's page: what is chosen is kept here, and asked of the server once it changes, so that nothing is asked twice.",
  "export function App() {",
  "  const [chosen, setChosen] = useState<string | null>(null);",
  '  return <Widgets chosen={chosen} onChoose={setChosen} title="<b>Widgets</b>" />;',
  "}",
  `// ${"0123456789abcdef".repeat(12)}`,
  ...Array.from({ length: 40 }, (_, i) => `export const WIDGET_${i + 1} = ${i + 1};`),
  "",
].join("\n");

// The file `name` of the Files tab's folder opened, its bytes planted as the server sends them,
// beside the `others` the folder lists, each as an image where `image` says so.
const openedFile =
  (name: string, contentType: string, body: string | Buffer, others: string[] = []): Opens =>
  async (page, path, id) => {
    const image = contentType.startsWith("image/");
    const entries = [name, ...others].map((n) => ({ ...SRC.entries[3], name: n, image }));
    await filesTab("work/src", { ...SRC, entries }, name, async (page, id) => {
      await page.route(
        (url) => url.pathname === `/api/workspaces/${id}/files/open`,
        (route) => route.fulfill({ contentType, body }),
      );
    })(page, path, id);
    await page.getByRole("button", { name, exact: true }).click();
    const opened = page.getByRole("dialog", { name });
    await opened.locator("pre, img").waitFor();
    // an image is drawn once it is decoded
    await opened
      .locator("img")
      .evaluateAll((images: HTMLImageElement[]) =>
        Promise.all(images.map((image) => image.decode())),
      );
  };

// Files chosen with the file chooser of the Files tab, as Upload opens it.
async function choose(page: Page, names: string[]) {
  await page
    .locator('input[type="file"]')
    .setInputFiles(
      names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) })),
    );
}

// The host's history as GET /api/monitor/history answers it for a span, planted: `count` points
// `step` seconds apart up to now, a gap of a few points, and peaks above the averages: Live's
// hour a point a minute, or a week a point every half hour.
function plantedHistory(span = "live", step = 60, count = 60): Record<string, unknown> {
  const to = Date.now();
  const from = to - count * step * 1000;
  const points = Array.from({ length: count }, (_, i) => {
    const at = new Date(from + i * step * 1000).toISOString();
    if (i >= 22 && i < 26)
      return {
        at,
        cpu_percent: null,
        cpu_peak_percent: null,
        memory_used_bytes: null,
        memory_peak_bytes: null,
      };
    const cpu = 18 + 10 * Math.sin(i / 5) + (i % 9 === 0 ? 14 : 0);
    const memory = 6_200_000_000 + 900_000_000 * Math.sin(i / 11);
    return {
      at,
      cpu_percent: cpu,
      cpu_peak_percent: cpu + 6 + (i % 4) * 4,
      memory_used_bytes: memory,
      memory_peak_bytes: memory + 350_000_000,
    };
  });
  return {
    span,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    step_seconds: step,
    memory_total_bytes: 16_800_000_000,
    points,
  };
}

// A window wider than a phone's and narrower than the desktop's, in px.
const MID_WIDTH = 900;

// The states a page has only when asked, by name.
const STATES: Record<string, State> = {
  // the New workspace dialog
  "new-workspace": { pages: ["/"], window: true, opens: dialog(m.newWorkspace) },
  // the screenshot workspace's panel, its repository clean
  workspace: {
    pages: ["/"],
    opens: async (page, path, id) => {
      await panel(page, path, id);
      await page.getByRole("tab", { name: m.tabOverview }).waitFor();
    },
  },
  // the Changes card with files staged and not, and a commit to push
  changes: {
    pages: ["/"],
    opens: async (page, path, id) => {
      await page.route("**/api/git/status*", (route) =>
        route.fulfill({
          json: {
            ...CLEAN,
            staged: {
              files: [
                { path: "src/app.ts", change: "modified" },
                { path: "README.md", change: "added" },
              ],
              more: 0,
            },
            not_staged: {
              files: [
                { path: "notes/todo.txt", change: "untracked" },
                { path: "src/old.ts", change: "deleted" },
              ],
              more: 0,
            },
            push_ahead: 1,
            branch: { ...CLEAN.branch, ahead: 1, behind: 0 },
          },
        }),
      );
      await panel(page, path, id);
      await page
        .getByRole("region", { name: m.changesTitle })
        .getByText("README.md", { exact: false })
        .waitFor();
    },
  },
  // the switcher's sheet over the screenshot workspace's panel
  switcher: {
    pages: ["/"],
    phone: true,
    window: true,
    opens: popUp(m.switchWorkspaceFrom(WORKSPACE), panel),
  },
  // the navigation's drawer, open
  drawer: { pages: "every", phone: true, window: true, opens: popUp(m.navMenu) },
  // the screenshot workspace's Terminal tab, connected, its screen filled to the prompt
  terminal: { pages: ["/"], window: true, opens: (page, _path, id) => filledTerminal(page, id) },
  // the same, its special keys open, Ctrl held
  "terminal-keys": {
    pages: ["/"],
    window: true,
    opens: async (page, _path, id) => {
      await filledTerminal(page, id);
      await page.getByRole("button", { name: m.terminalKeys }).click();
      await page.getByRole("button", { name: m.terminalModifiers.ctrl }).click();
      await page.getByRole("textbox", { name: m.terminalKeysField }).waitFor();
    },
  },
  // the Container card with the devcontainer.json changed
  "container-changed": { pages: ["/"], opens: listedAs({ rebuildable: true }, true) },
  // the Container card with a rebuild under way
  rebuilding: {
    pages: ["/"],
    opens: listedAs(
      { rebuildable: false, rebuild: { state: "preparing", log: REBUILD_STEPS, error: null } },
      null,
    ),
  },
  // the Container card after a rebuild that failed and was rolled back
  "rolled-back": {
    pages: ["/"],
    opens: listedAs(
      {
        rebuildable: true,
        rebuild: {
          state: null,
          log: REBUILD_STEPS,
          error:
            "The rebuild failed, so the workspace was put back as it was: its container was made again from the image it had, and its create commands were run again. What the new commands wrote to the work folder stays. Why it failed is below.\npostCreateCommand failed, exit code 1.",
        },
      },
      true,
    ),
  },
  // a failed workspace, offered a rebuild
  "rebuild-failed": {
    pages: ["/"],
    opens: listedAs(
      {
        state: "failed",
        rebuildable: true,
        server: null,
        error:
          "postCreateCommand failed, exit code 1. What it printed last is below.\nnpm ERR! missing script: setup",
        log: REBUILD_STEPS,
      },
      null,
    ),
  },
  // the question before a rebuild, from the Container card
  rebuild: {
    pages: ["/"],
    window: true,
    opens: async (page, path, id) => {
      await listedAs({ rebuildable: true }, true)(page, path, id);
      await page
        .getByRole("region", { name: m.containerTitle })
        .getByRole("button", { name: m.rebuild })
        .click();
      await page.getByRole("dialog", { name: m.rebuildTitle(WORKSPACE) }).waitFor();
    },
  },
  // a ready workspace that may be stopped, Stop workspace in its Container card
  stoppable: { pages: ["/"], opens: listedAs({ stoppable: true, rebuildable: true }, false) },
  // a stopped workspace, Start workspace leading, its ports none, as the server lists them
  stopped: {
    pages: ["/"],
    opens: async (page, path, id) => {
      await listedAs(STOPPED, null)(page, path, id);
      await page.getByRole("button", { name: m.startWorkspace }).waitFor();
    },
  },
  // a stopped workspace's Terminal tab
  "stopped-terminal": {
    pages: ["/"],
    window: true,
    opens: async (page, path, id) => {
      await listedAs(STOPPED, null)(page, path, id);
      await page.getByRole("tab", { name: m.tabTerminal }).click();
      await page.getByText(m.terminalPower.workspace_stopped).waitFor();
    },
  },
  // the screenshot workspace's Files tab: a folder, its row main.tsx marked, as from Changes
  files: {
    pages: ["/"],
    opens: filesTab("work/src", SRC, "App.tsx", undefined, { file: "main.tsx" }),
  },
  // a link to a file that is not there
  "files-missing": {
    pages: ["/"],
    opens: filesTab(
      "work/src/shot.png",
      { ...SRC, missing: "shot.png" },
      m.filesMissing("shot.png"),
    ),
  },
  // an empty folder
  "files-empty": {
    pages: ["/"],
    opens: filesTab("work/new", { ...SRC, path: "work/new", entries: [] }, m.filesEmpty),
  },
  // a stopped workspace's Files tab
  "files-stopped": {
    pages: ["/"],
    opens: async (page, path, id) => {
      await page.route("**/api/workspaces", (route) => listing(route, id, STOPPED));
      await filesTab("work", SRC, m.filesPower.workspace_stopped)(page, path, id);
    },
  },
  // the shared space with entries selected, and while the workspace is stopped
  "files-shared": { pages: ["/"], opens: sharedTab(PICKED) },
  "files-shared-stopped": {
    pages: ["/"],
    opens: async (page, path, id) => {
      await page.route("**/api/workspaces", (route) => listing(route, id, STOPPED));
      await sharedTab()(page, path, id);
    },
  },
  // the question before they are deleted
  "files-delete": {
    pages: ["/"],
    window: true,
    opens: async (page, path, id) => {
      await sharedTab(PICKED)(page, path, id);
      await page.getByRole("button", { name: m.filesDeleteCount(PICKED.length) }).click();
      await page.getByRole("dialog").waitFor();
    },
  },
  // two of them deleted, and one not
  "files-deleted": {
    pages: ["/"],
    opens: async (page, path, id) => {
      await sharedTab(PICKED)(page, path, id);
      const [failed, ...deleted] = PICKED;
      await page.route(
        (url) => url.pathname === `${SHARED_FILES}/delete`,
        (route) =>
          route.fulfill({
            json: {
              deleted,
              absent: [],
              failed: [
                {
                  name: failed,
                  code: "delete_failed",
                  title: "It could not be removed whole, so some of it may be gone.",
                },
              ],
            },
          }),
      );
      await page.route(
        (url) => url.pathname === SHARED_FILES,
        (route) =>
          route.fulfill({
            json: {
              ...SHARED_TOP,
              entries: SHARED_TOP.entries.filter((e) => !deleted.includes(e.name)),
            },
          }),
      );
      await page.getByRole("button", { name: m.filesDeleteCount(PICKED.length) }).click();
      await page.getByRole("dialog").getByRole("button", { name: m.filesDelete }).click();
      await page.getByRole("alert").waitFor();
    },
  },
  // a folder over the limit, refused under its row
  "files-refused": {
    pages: ["/"],
    opens: async (page, path, id) => {
      await filesTab("work/src", SRC, "App.tsx", async (page, id) => {
        await page.route(
          (url) => url.pathname === `/api/workspaces/${id}/files/download/check`,
          (route) =>
            route.fulfill({
              status: 413,
              json: {
                type: "urn:rcman:problem:folder_too_big",
                title: "The folder is larger than a zip download may be.",
                status: 413,
                code: "folder_too_big",
                size: 1_234_000_000,
                limit_mb: 500,
              },
            }),
        );
      })(page, path, id);
      await page.getByRole("button", { name: m.filesDownloadFolder("node_modules") }).click();
      await page.getByRole("alert").waitFor();
    },
  },
  // a file opened as text, its lines longer than a phone is wide and one with no break in it
  "files-open-text": {
    pages: ["/"],
    window: true,
    opens: openedFile("App.tsx", "text/plain; charset=utf-8", OPENED_TEXT),
  },
  // the same text in a file with a long name, opened by a link at one of its lines
  "files-open-line": {
    pages: ["/"],
    window: true,
    opens: async (page, path, id) => {
      const { name } = SRC.entries[5];
      const listed = { ...SRC, file: { name, image: false } };
      const answered = async (page: Page, id: number) => {
        await page.route(
          (url) => url.pathname === `/api/workspaces/${id}/files/open`,
          (route) => route.fulfill({ contentType: "text/plain; charset=utf-8", body: OPENED_TEXT }),
        );
      };
      const at = { line: "24" };
      await filesTab(`work/src/${name}`, listed, name, answered, at)(page, path, id);
      await page.locator("mark").waitFor();
    },
  },
  // an image opened in the viewer, the first of the folder's two: the app's own icon
  "files-open-image": {
    pages: ["/"],
    window: true,
    opens: openedFile(
      "logo.png",
      "image/png",
      readFileSync(new URL("../public/icons/icon-512.png", import.meta.url)),
      ["logo-maskable.png"],
    ),
  },
  // files dragged over the folder
  "files-drop": {
    pages: ["/"],
    opens: async (page, path, id) => {
      await filesTab("work/src", SRC, "App.tsx")(page, path, id);
      await page.locator(".file-browser").evaluate((card) => {
        const data = new DataTransfer();
        data.items.add(new File(["x"], "x.txt"));
        card.dispatchEvent(new DragEvent("dragenter", { bubbles: true, dataTransfer: data }));
      });
      await page.getByText(m.filesDrop("work/src")).waitFor();
    },
  },
  // the question before files replace those of their names
  "files-replace": {
    pages: ["/"],
    window: true,
    opens: async (page, path, id) => {
      await filesTab("work/src", SRC, "App.tsx")(page, path, id);
      await choose(page, ["main.tsx", "App.tsx", "notes.txt"]);
      await page.getByRole("dialog", { name: m.filesReplaceTitleCount(2) }).waitFor();
    },
  },
  // two files uploaded, one of which the workspace could not take
  "files-uploaded": {
    pages: ["/"],
    opens: async (page, path, id) => {
      await filesTab("work/src", SRC, "App.tsx", async (page, id) => {
        await page.route(
          (url) => url.pathname === `/api/workspaces/${id}/files`,
          (route) => {
            const request = route.request();
            if (request.method() !== "PUT") return route.fallback();
            if (new URL(request.url()).searchParams.get("name") !== "big.iso")
              return route.fulfill({ json: { name: "notes.txt" } });
            return route.fulfill({
              status: 502,
              json: {
                type: "urn:rcman:problem:transfer_failed",
                title: "The file could not be passed on.",
                status: 502,
                code: "transfer_failed",
              },
            });
          },
        );
      })(page, path, id);
      await choose(page, ["notes.txt", "big.iso"]);
      await page.getByText(m.filesUploadedCount(1, 2)).waitFor();
    },
  },
  // a workspace being started
  starting: {
    pages: ["/"],
    opens: async (page, path, id) => {
      await listedAs(
        {
          starting: true,
          stoppable: false,
          server: null,
          server_error: { code: "workspace_starting", title: "starting" },
          ports: [],
        },
        null,
      )(page, path, id);
      await page.getByRole("button", { name: m.startWorkspaceBusy }).waitFor();
    },
  },
  // All workspaces, alice's three as an administrator sees them: one with a running server
  // that may be stopped, one stopped and one being stopped
  "everyone-stop": {
    pages: ["/admin/workspaces"],
    opens: async (page, path, id) => {
      await page.route("**/api/servers/everyone", async (route) => {
        const got = await answered(route, {});
        got.people = got.people.map((person: { workspaces: Record<string, unknown>[] }) => ({
          ...person,
          workspaces: person.workspaces.map((w, at) => ({ ...w, ...EVERYONE_MIX[at] })),
        }));
        await route.fulfill({ json: got });
      });
      await plain(page, path, id);
      await page.getByRole("button", { name: m.stopWorkspaceBusy }).waitFor();
    },
  },
  // the menu of bob's actions on Users
  "person-menu": {
    pages: ["/admin/people"],
    phone: true,
    window: true,
    opens: popUp(m.usersMoreActionsFor(BOB)),
  },
  // the Limits dialog of alice
  limits: {
    pages: ["/admin/people"],
    window: true,
    opens: async (page, path, id) => {
      await plain(page, path, id);
      await personAction(page, ALICE, m.usersLimits);
      await page.getByRole("form", { name: m.limitsPersonScope(ALICE) }).waitFor();
    },
  },
  // the Add person dialog
  "add-person": { pages: ["/admin/people"], window: true, opens: dialog(m.usersAdd) },
  // the question before an upgrade of rcman, the upgrade offered: the world's rcman has the
  // upgrade from the web interface off, which offers no button
  upgrade: {
    pages: ["/admin/rcman"],
    window: true,
    opens: answeredWith(
      "**/api/rcman/upgrade",
      { enabled: true, available: true, reason: null },
      dialog(m.upgradeRcman),
    ),
  },
  // the question that marks a Claude Code version as failed
  "mark-failed": {
    pages: ["/admin/claude"],
    window: true,
    opens: dialog(m.versionsMarkAnyFailed),
  },
  // a sign-out that waits for the last server
  "signing-out": {
    pages: ["/claude"],
    opens: answeredWith("**/api/claude", { signing_out: true }, plain),
  },
  // bob's, whose Claude is not connected
  "not-connected": { pages: ["/claude"], who: BOB, opens: plain },
  // bob's, who has no workspaces
  empty: { pages: ["/"], who: BOB, opens: plain },
  // a GitHub token stored
  "token-stored": {
    pages: ["/settings"],
    opens: async (page, path, id) => {
      await page.route("**/api/github", (route) => route.fulfill({ json: { token: true } }));
      await plain(page, path, id);
    },
  },
  // Refresh pressed, once the rounds are in and the Storage card has its figures
  refreshed: {
    pages: ["/admin/monitor"],
    opens: async (page, path, id) => {
      await plain(page, path, id);
      const storage = page.getByRole("region", { name: m.monitorStorage });
      await storage.getByText(m.monitorStorageLine).waitFor();
      await page.getByRole("button", { name: m.monitorRefresh }).click();
      // the total, which is a figure only once every part is
      await storage.locator(".monitor-total .figure").waitFor();
      await page.locator('.page-head button[aria-disabled="false"]').waitFor();
    },
  },
  // the History card's charts of a planted hour, with a gap and peaks above the averages
  history: {
    pages: ["/admin/monitor"],
    opens: async (page, path, id) => {
      await page.route(
        (url) => url.pathname === "/api/monitor/history",
        (route) => route.fulfill({ json: plantedHistory() }),
      );
      await plain(page, path, id);
      await page.locator(".monitor-charts").waitFor();
    },
  },
  // the History card's charts of a planted week, its axis labelled by the day, the desktop's at
  // a mid width, where the two charts are side by side and narrow
  "history-week": {
    pages: ["/admin/monitor"],
    opens: async (page, path, id) => {
      await page.route(
        (url) => url.pathname === "/api/monitor/history",
        (route) => route.fulfill({ json: plantedHistory("1w", 1800, 336) }),
      );
      if ((page.viewportSize()?.width ?? 0) > MID_WIDTH)
        await page.setViewportSize({ width: MID_WIDTH, height: 800 });
      await plain(page, `${path}?span=1w`, id);
      await page.locator(".monitor-charts").waitFor();
    },
  },
  // Intervals open, beside Refresh
  intervals: {
    pages: ["/admin/monitor"],
    window: true,
    opens: async (page, path, id) => {
      await plain(page, path, id);
      await page.getByRole("button", { name: m.monitorIntervals }).click();
      await page.getByRole("textbox", { name: m.monitorUsageInterval }).waitFor();
    },
  },
  // the Microsoft sign-in card, as the world has it: off, and nothing stored
  "microsoft-off": { pages: ["/admin/settings"], opens: plain },
  // the Microsoft sign-in card on, with both IDs and a client secret stored
  "microsoft-on": {
    pages: ["/admin/settings"],
    opens: microsoftWith({ ...MICROSOFT_ON, secret_set: true }),
  },
  // a save of the Microsoft sign-in card that the server refused, at the tenant ID
  "microsoft-refused": {
    pages: ["/admin/settings"],
    opens: async (page, path, id) => {
      await plain(page, path, id);
      const card = page.getByRole("region", { name: m.microsoftTitle });
      await card.getByLabel(m.microsoftTenantId).fill("contoso.onmicrosoft.com");
      await card.getByRole("button", { name: m.microsoftSave }).click();
      await card.locator('[aria-invalid="true"]').waitFor();
      // Back to the top, which the move of focus to the refused field scrolled from: a whole
      // page's screenshot draws the bar that stays on top where the window is.
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  // the Microsoft sign-in card where rcman has no secret key
  "microsoft-unavailable": {
    pages: ["/admin/settings"],
    opens: microsoftWith({ available: false }),
  },
  // the sign-in page, its two choices
  choice: { pages: [SIGN_IN], opens: signIn() },
  // the sign-in page, with each refusal it words
  ...Object.fromEntries(
    SIGN_IN_ERRORS.map((code) => [`error-${code}`, { pages: [SIGN_IN], opens: signIn(code) }]),
  ),
  // a help page's contents, unfolded
  contents: { pages: ["/help/:slug"], phone: true, window: true, opens: popUp(m.docsContents) },
};

// What a page and a state may be, for a target that is neither.
function allowed(): string {
  const width = Math.max(...Object.keys(STATES).map((name) => name.length));
  return [
    "Pages (PAGE):",
    ...PAGES.map((page) => `  ${page}`),
    "States (STATE), each with the pages it is a state of:",
    ...Object.entries(STATES).map(([name, { pages, phone }]) => {
      const of = pages === "every" ? "every page" : pages.join(", ");
      return `  ${name.padEnd(width)}  ${of}${phone ? " (a phone's only)" : ""}`;
    }),
  ].join("\n");
}

// The page pattern the target is, and its state: the target is refused, with what is allowed,
// before anything starts.
const pattern = PAGES.find((page) => routes(page, target));
const state = stateName === "" ? undefined : STATES[stateName];
const refusal =
  pattern === undefined
    ? `no page ${JSON.stringify(target)}`
    : stateName !== "" && state === undefined
      ? `no state ${JSON.stringify(stateName)}`
      : state !== undefined && state.pages !== "every" && !state.pages.includes(pattern)
        ? `${target} has no state ${stateName}`
        : null;
if (refusal !== null) {
  console.error(`screenshot: ${refusal}.\n${allowed()}`);
  process.exit(2);
}

type Device = { label: string; width: number; height: number; phone: boolean };
const DEVICES: Device[] = [
  { label: "phone", width: 390, height: 844, phone: true },
  { label: "desktop", width: 1280, height: 800, phone: false },
];
const SCHEMES = ["light", "dark"] as const;

// A context of its own for each combination of scheme, size and person, signed in as
// oauth2-proxy signs in a Google account, by the identity header, with no time limit; the
// sign-in page, which reads no identity, looks the same to everyone.
async function opened(
  browser: Browser,
  who: string,
  scheme: (typeof SCHEMES)[number] = "light",
  device: Device = DEVICES[1],
): Promise<[BrowserContext, Page]> {
  const context = await browser.newContext({
    baseURL: origin,
    colorScheme: scheme,
    viewport: { width: device.width, height: device.height },
    ...(device.phone ? { isMobile: true, hasTouch: true } : {}),
    extraHTTPHeaders: { "X-Forwarded-Email": who },
  });
  context.setDefaultTimeout(0);
  context.setDefaultNavigationTimeout(0);
  return [context, await context.newPage()];
}

type Listed = { id: number; name: string; state: string };

async function listed(page: Page): Promise<Listed[]> {
  return page.evaluate(async () => (await (await fetch("/api/workspaces")).json()).workspaces);
}

// alice's workspaces for the screenshots, made once and ready, as the Workspaces page's list
// draws them: the screenshot workspace's id.
async function workspaces(page: Page): Promise<number> {
  const names = [WORKSPACE, ...OTHERS];
  // fetch's paths are the page's: the page is rcman's first.
  await plain(page, "/", 0);
  for (const name of names) {
    if ((await listed(page)).some((w) => w.name === name)) continue;
    await page.evaluate(
      (name) =>
        fetch("/api/workspaces", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name }),
        }),
      name,
    );
  }
  await page.reload();
  // Each one's row, with its badge while it is not ready, until every one is ready or one has
  // failed.
  const drawn = await page.waitForFunction(
    ({ names, failed }) => {
      const rows = [...document.querySelectorAll("li.list-row")];
      const badges = names.map((name) => {
        const row = rows.find((r) => r.querySelector(".name-text")?.textContent === name);
        return row === undefined ? undefined : (row.querySelector(".badge")?.textContent ?? null);
      });
      const at = badges.indexOf(failed);
      if (at >= 0) return { failed: names[at] };
      return badges.every((badge) => badge === null) && { failed: null };
    },
    { names, failed: m.workspaceStates.failed },
  );
  const { failed } = (await drawn.jsonValue()) as { failed: string | null };
  if (failed !== null) throw new Error(`workspace ${failed} failed`);
  return (await listed(page)).find((w) => w.name === WORKSPACE)?.id ?? 0;
}

// The listing as the server gives it, the screenshot workspace with its repository's address and
// `extra` laid over it.
async function listing(route: Route, id: number, extra: Record<string, unknown> = {}) {
  if (route.request().method() !== "GET") return route.fallback();
  const answer = await answered(route, {});
  answer.workspaces = answer.workspaces.map((w: { id: number }) =>
    w.id === id ? { ...w, source: SOURCE, source_page: SOURCE, ...extra } : w,
  );
  await route.fulfill({ json: answer });
}

// The screenshot workspace's repository views, for every page of the context: a clean checkout
// of main, and its branches.
async function plantRepository(context: BrowserContext, id: number) {
  const ours = (route: Route) =>
    new URL(route.request().url()).searchParams.get("workspace") === String(id);
  await context.route("**/api/git/status*", (route) =>
    ours(route) ? route.fulfill({ json: CLEAN }) : route.fallback(),
  );
  await context.route("**/api/git/branches*", (route) =>
    ours(route) ? route.fulfill({ json: BRANCHES }) : route.fallback(),
  );
  await context.route("**/api/workspaces", (route) => listing(route, id));
}

// Presses one of a person's actions on the Users page, which it is on: the row's own button
// where it is shown, and on a phone, where a row's actions are behind its More actions button,
// that item of its menu.
async function personAction(page: Page, email: string, action: string) {
  const row = page.getByRole("row", { name: new RegExp(email) });
  const more = row.getByRole("button", { name: m.usersMoreActionsFor(email) });
  await row.waitFor();
  if (await more.isVisible()) await more.click();
  await row.getByRole("button", { name: action, exact: true }).click();
}

// The requests a page has made that are not answered yet, and a wait for there to be none.
function requests(page: Page) {
  let open = 0;
  let waiting: (() => void)[] = [];
  page.on("request", () => {
    open += 1;
  });
  const settle = () => {
    open -= 1;
    if (open > 0) return;
    for (const done of waiting) done();
    waiting = [];
  };
  page.on("requestfinished", settle);
  page.on("requestfailed", settle);
  return {
    open: () => open,
    none: () => (open === 0 ? Promise.resolve() : new Promise<void>((done) => waiting.push(done))),
  };
}

// Two frames pass, and every animation that ends has ended, a dialog's or a pop-up's opening
// among them (one that repeats without end, a spinner's, is left out).
async function drawn(page: Page) {
  await page.evaluate(async () => {
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    const ending = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
  });
}

// Lets a page settle once what it shows is there: its fonts load, and every request it made is
// answered and what the answers drew is drawn, until a page drawn so has made no request since.
async function settled(page: Page, made: ReturnType<typeof requests>) {
  await page.evaluate(() => document.fonts.ready);
  do {
    await made.none();
    await drawn(page);
  } while (made.open() > 0);
}

// A screenshot's file name: the page, the state, then the width's and the scheme's name.
const named = (path: string, scheme: string, device: Device) =>
  [
    path === "/" ? "workspaces" : path.replace(/^\//, "").replace(/\//g, "-"),
    ...(stateName === "" ? [] : [stateName]),
    device.label,
    scheme,
  ].join("-");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// /dev/shm is small in a container, a workspace's among them.
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"], timeout: 0 });
try {
  const [context, page] = await opened(browser, ALICE);
  const id = await workspaces(page);
  await context.close();
  const who = state?.who ?? ALICE;
  for (const device of DEVICES) {
    if (state?.phone && !device.phone) continue;
    for (const scheme of SCHEMES) {
      const [context, page] = await opened(browser, who, scheme, device);
      const made = requests(page);
      if (who === ALICE) await plantRepository(context, id);
      await (state?.opens ?? plain)(page, target, id);
      await settled(page, made);
      await page.screenshot({
        path: join(out, `${named(target, scheme, device)}.png`),
        fullPage: !state?.window,
      });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
