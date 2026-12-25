import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

import { downloadUrl, SHARED_FILES } from "./api";
import { browser } from "./browser";
import { formatBytes } from "./format";
import { m } from "./messages";
import { fakeApi, ME, problem, type Routes } from "./test/fakeApi";
import { renderApp } from "./test/render";
import { turn } from "./test/turn";

// A ready workspace, as /api/workspaces lists one.
const ALPHA = {
  id: 1,
  name: "alpha",
  device: "rcman-ws-1",
  state: "ready",
  error: null,
  source: null,
  source_page: null,
  log: null,
  server: null,
  server_error: null,
  claude_version: null,
  rebuild: { state: null, log: null, error: null },
  rebuildable: false,
  ports: [],
  stoppable: false,
  startable: false,
  stopping: false,
  starting: false,
};
const FILES = "/api/workspaces/1/files";
const NOW = 1_800_000_000;

// The folder work, as the server lists it: folders first.
const WORK = {
  path: "work",
  file: null,
  missing: null,
  entries: [
    { name: "node_modules", kind: "folder", size: null, changed: NOW - 7200, target: null },
    { name: "a.txt", kind: "file", size: 2048, changed: NOW - 300, target: null },
  ].map((e) => ({ ...e, deletable: true, downloadable: true })),
  more: 0,
  now: NOW,
};

function filesApi(extra: Routes = {}) {
  return fakeApi({
    "GET /api/me": ME,
    "GET /api/workspaces": { workspaces: [ALPHA], claude_approved: null },
    "GET /api/git/status": problem(409, "not_a_repository", "planted"),
    "GET /api/git/branches": problem(409, "not_a_repository", "planted"),
    [`GET ${FILES}`]: WORK,
    [`PUT ${FILES}`]: (call) => ({ name: call.query.get("name") }),
    ...extra,
  });
}

// The Files tab of alpha, showing work, once its rows are drawn.
async function filesOfWork() {
  const shown = renderApp("/?workspace=1&tab=files&path=work");
  const list = await screen.findByRole("list", { name: m.filesAt("work") });
  await within(list).findByText("a.txt");
  return { ...shown, list };
}

const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
const file = (name: string) => new File([`planted ${name}`], name, { type: "text/plain" });
// What the address says of the Files tab, but for which workspace and tab it is.
const placeIn = (search: string) =>
  Object.fromEntries(
    [...new URLSearchParams(search)].filter(([name]) => !["workspace", "tab"].includes(name)),
  );
const text = (content: string) => new Blob([content], { type: "text/plain;charset=utf-8" });

// Runs with the object URLs of images, which jsdom has not, each numbered as it is made.
async function withImages(run: (made: () => number, revoked: () => unknown[]) => Promise<void>) {
  const { createObjectURL, revokeObjectURL } = URL;
  let made = 0;
  const revoked: unknown[] = [];
  Object.assign(URL, {
    createObjectURL: () => `blob:${++made}`,
    revokeObjectURL: (url: string) => revoked.push(url),
  });
  try {
    await run(
      () => made,
      () => revoked,
    );
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  }
}

test("Download asks first, then starts the browser's download", async () => {
  const download = vi.spyOn(browser, "download").mockImplementation(() => {});
  try {
    const fake = filesApi({
      [`GET ${FILES}/download/check`]: { kind: "file", name: "a.txt", size: 2048 },
    });
    const { list } = await filesOfWork();
    await userEvent.click(within(list).getByRole("button", { name: m.filesDownload("a.txt") }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(fake.made("GET", `${FILES}/download/check`)[0].query.get("path")).toBe("work/a.txt");
    expect(download).toHaveBeenCalledWith(downloadUrl(FILES, { path: "work/a.txt" }));
  } finally {
    download.mockRestore();
  }
});

test("a file's name opens it as text, which the address names while it is open", async () => {
  const download = vi.spyOn(browser, "download").mockImplementation(() => {});
  try {
    const fake = filesApi({
      [`GET ${FILES}/open`]: text("<b>not bold</b>\n"),
      [`GET ${FILES}/download/check`]: { kind: "file", name: "a.txt", size: 2048 },
    });
    const { list, location } = await filesOfWork();
    const name = within(list).getByRole("button", { name: "a.txt" });
    await userEvent.click(name);
    const dialog = await screen.findByRole("dialog", { name: "a.txt" });
    expect(await within(dialog).findByText("<b>not bold</b>")).toBeInTheDocument();
    expect(placeIn(location().search)).toEqual({ path: "work/a.txt" });
    expect(fake.made("GET", `${FILES}/open`)[0].query.get("path")).toBe("work/a.txt");
    await userEvent.click(within(dialog).getByRole("button", { name: m.filesOpenDownload }));
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith(downloadUrl(FILES, { path: "work/a.txt" })),
    );
    expect(dialog).not.toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(placeIn(location().search)).toEqual({ path: "work" });
    expect(fake.made("GET", FILES)).toHaveLength(1); // the folder, listed once
  } finally {
    download.mockRestore();
  }
});

test("a link to a text file opens it at its line, and closing it leaves its folder", async () => {
  // jsdom scrolls nothing and has no such method
  const scrolled = vi.fn();
  Object.assign(Element.prototype, { scrollIntoView: scrolled });
  try {
    const fake = filesApi({
      [`GET ${FILES}`]: { ...WORK, file: { name: "a.txt", image: false } },
      [`GET ${FILES}/open`]: text("one\ntwo\nthree\n"),
    });
    const { location } = renderApp("/?workspace=1&tab=files&path=%2Frcman%2Fwork%2Fa.txt&line=2");
    const dialog = await screen.findByRole("dialog", { name: "a.txt" });
    const line = await within(dialog).findByText("two");
    expect(line.tagName).toBe("MARK");
    expect(line.parentElement!.textContent).toBe("one\ntwo\nthree\n");
    expect(scrolled.mock.contexts).toEqual([line]);
    expect(fake.made("GET", `${FILES}/open`)[0].query.get("path")).toBe("work/a.txt");
    await userEvent.click(within(dialog).getByRole("button", { name: m.closeDialog }));
    expect(dialog).not.toBeInTheDocument();
    expect(placeIn(location().search)).toEqual({ path: "work" });
    const list = screen.getByRole("list", { name: m.filesAt("work") });
    expect(within(list).getByRole("button", { name: "a.txt" })).toHaveFocus();
    expect(fake.made("GET", FILES)).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});

test("a link to an image its folder does not list opens it in the viewer", () =>
  withImages(async () => {
    const fake = filesApi({
      [`GET ${FILES}`]: { ...WORK, more: 1, file: { name: "far.png", image: true } },
      [`GET ${FILES}/open`]: new Blob(["planted"], { type: "image/png" }),
    });
    renderApp("/?workspace=1&tab=files&path=work/far.png");
    const viewer = await screen.findByRole("dialog", { name: "far.png" });
    expect(await within(viewer).findByRole("img", { name: "far.png" })).toBeInTheDocument();
    expect(viewer).toHaveTextContent(m.viewerCount(1, 1));
    expect(fake.made("GET", FILES)).toHaveLength(1);
  }));

test("a link to a file that is not there shows its folder and says so", async () => {
  filesApi({ [`GET ${FILES}`]: { ...WORK, missing: "gone.txt" } });
  renderApp("/?workspace=1&tab=files&path=work/gone.txt");
  expect(await screen.findByText(m.filesMissing("gone.txt"))).toBeInTheDocument();
  const list = screen.getByRole("list", { name: m.filesAt("work") });
  expect(within(list).getByText("a.txt")).toBeInTheDocument();
});

test("an image opens in a viewer that moves between the folder's images, zooms and hides its controls", () =>
  withImages(async (made, revoked) => {
    const entry = (name: string, image: boolean) => ({
      ...{ name, kind: "file", size: 1, changed: NOW, target: null },
      ...{ deletable: true, downloadable: true, image },
    });
    const listed = [entry("a.txt", false), entry("b.png", true), entry("c.png", true)];
    const fake = filesApi({
      [`GET ${FILES}`]: { ...WORK, entries: listed },
      [`GET ${FILES}/open`]: new Blob(["planted"], { type: "image/png" }),
    });
    const { list, location } = await filesOfWork();
    await userEvent.click(within(list).getByRole("button", { name: "b.png" }));
    const viewer = await screen.findByRole("dialog", { name: "b.png" });
    const shown = (name: string) => within(viewer).findByRole("img", { name });
    expect(await shown("b.png")).toHaveAttribute("src", "blob:1");
    expect(viewer).toHaveTextContent(m.viewerCount(1, 2));
    // Next
    await userEvent.click(within(viewer).getByRole("button", { name: m.viewerNext }));
    await shown("c.png");
    expect(viewer).toHaveAccessibleName("c.png");
    expect(fake.made("GET", `${FILES}/open`).at(-1)?.query.get("path")).toBe("work/c.png");
    await waitFor(() => expect(placeIn(location().search)).toEqual({ path: "work/c.png" }));
    expect(revoked()).toContain("blob:1");
    // a swipe to the right goes back
    const image = await shown("c.png");
    fireEvent.touchStart(image, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(image, { touches: [], changedTouches: [{ clientX: 220, clientY: 110 }] });
    await shown("b.png");
    // the arrow key goes on
    await userEvent.keyboard("{ArrowRight}");
    await shown("c.png");
    // zoom in and out
    await userEvent.click(within(viewer).getByRole("button", { name: m.viewerZoomIn }));
    expect(viewer).toHaveTextContent(m.viewerZoom(150));
    await userEvent.click(within(viewer).getByRole("button", { name: m.viewerZoomOut }));
    expect(viewer).toHaveTextContent(m.viewerFit);
    // a click on the image hides the controls, another shows them again
    await userEvent.click(await shown("c.png"));
    expect(within(viewer).queryByRole("button", { name: m.viewerPrevious })).toBeNull();
    await userEvent.click(await shown("c.png"));
    await userEvent.click(within(viewer).getByRole("button", { name: m.closeDialog }));
    expect(viewer).not.toBeInTheDocument();
    expect(revoked().at(-1)).toBe(`blob:${made()}`);
    expect(placeIn(location().search)).toEqual({ path: "work" });
    expect(fake.made("GET", FILES)).toHaveLength(1);
  }));

test("a folder over the limit is refused beside its row, and nothing downloads", async () => {
  const download = vi.spyOn(browser, "download").mockImplementation(() => {});
  try {
    filesApi({
      [`GET ${FILES}/download/check`]: problem(413, "folder_too_big", "planted: too big", {
        size: 1_200_000_000,
        limit_mb: 500,
      }),
    });
    const { list } = await filesOfWork();
    const button = within(list).getByRole("button", {
      name: m.filesDownloadFolder("node_modules"),
    });
    await userEvent.click(button);
    const row = button.closest("li")!;
    const said = m.filesTooBig("node_modules", formatBytes(1_200_000_000), formatBytes(500e6));
    // as said, its sizes' non-breaking spaces among it
    expect((await within(row).findByRole("alert")).textContent).toBe(said);
    expect(button).toHaveFocus();
    expect(download).not.toHaveBeenCalled();
  } finally {
    download.mockRestore();
  }
});

test("a name already there is asked about first; Replace sends it with overwrite, the rest without, into the folder shown, and the folder is listed again", async () => {
  const fake = filesApi();
  await filesOfWork();
  const upload = screen.getByRole("button", { name: m.filesUpload });
  await userEvent.click(upload);
  await userEvent.upload(fileInput(), [file("a.txt"), file("b.txt")]);
  const dialog = await screen.findByRole("dialog", { name: m.filesReplaceTitle("a.txt") });
  expect(dialog).toHaveTextContent(m.filesReplaceBody("a.txt", "work"));
  expect(fake.made("PUT", FILES)).toHaveLength(0); // nothing is sent before the answer
  const listed = fake.made("GET", FILES).length;
  await userEvent.click(within(dialog).getByRole("button", { name: m.filesReplace }));
  await waitFor(() => expect(fake.made("PUT", FILES)).toHaveLength(2));
  const sent = fake
    .made("PUT", FILES)
    .map((c) => [
      c.query.get("path"),
      c.query.get("name"),
      c.query.get("overwrite"),
      (c.body as File).name,
    ]);
  expect(sent).toEqual([
    ["work", "a.txt", "true", "a.txt"],
    ["work", "b.txt", "false", "b.txt"],
  ]);
  expect(await screen.findByText(m.filesUploadedCount(2, 2))).toBeInTheDocument();
  await waitFor(() => expect(fake.made("GET", FILES).length).toBeGreaterThan(listed));
  expect(upload).toHaveFocus();
});

test("dropping files on the list uploads them", async () => {
  const fake = filesApi();
  const { list } = await filesOfWork();
  const dropped = { files: [file("c.txt")], types: ["Files"] };
  fireEvent.dragEnter(list, { dataTransfer: dropped });
  expect(await screen.findByText(m.filesDrop("work"))).toBeInTheDocument();
  fireEvent.drop(list, { dataTransfer: dropped });
  await waitFor(() => expect(fake.made("PUT", FILES)).toHaveLength(1));
  expect(fake.made("PUT", FILES)[0].query.get("name")).toBe("c.txt");
  expect(await screen.findByText(m.filesUploaded("c.txt"))).toBeInTheDocument();
});

test("a name the listing did not show that is already there is asked about after the others, and Replace sends it again with overwrite", async () => {
  const fake = filesApi({
    // b.txt fails, and so does unlisted.txt once it is sent to replace the one there
    [`PUT ${FILES}`]: (call) =>
      call.query.get("name") === "unlisted.txt" && call.query.get("overwrite") === "false"
        ? problem(409, "file_exists", "planted: there")
        : problem(502, "transfer_failed", "planted: not passed"),
  });
  await filesOfWork();
  await userEvent.upload(fileInput(), [file("unlisted.txt"), file("b.txt")]);
  const dialog = await screen.findByRole("dialog", { name: m.filesReplaceTitle("unlisted.txt") });
  const said = () => screen.queryAllByRole("alert").map((bar) => bar.textContent);
  expect(said()).toEqual([expect.stringContaining("b.txt")]); // unlisted.txt asked, not refused
  await userEvent.click(within(dialog).getByRole("button", { name: m.filesReplace }));
  await waitFor(() => expect(fake.made("PUT", FILES)).toHaveLength(3));
  expect(
    fake.made("PUT", FILES).map((c) => [c.query.get("name"), c.query.get("overwrite")]),
  ).toEqual([
    ["unlisted.txt", "false"],
    ["b.txt", "false"],
    ["unlisted.txt", "true"],
  ]);
  // the second round's failure is told beside the first's
  await waitFor(() =>
    expect(said()).toEqual([
      expect.stringContaining(m.filesUploadFailed("b.txt")),
      expect.stringContaining(m.filesUploadFailed("unlisted.txt")),
    ]),
  );
});

const pick = (list: HTMLElement, name: string) =>
  userEvent.click(within(list).getByRole("checkbox", { name }));

test("several entries are selected and deleted after one question", async () => {
  const left = { ...WORK, entries: [] };
  let gone = false;
  const fake = filesApi({
    [`GET ${FILES}`]: () => (gone ? left : WORK),
    [`POST ${FILES}/delete`]: () => {
      gone = true;
      return { deleted: ["node_modules", "a.txt"], absent: [], failed: [] };
    },
  });
  const { list } = await filesOfWork();
  expect(screen.getByRole("button", { name: m.filesDelete })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await pick(list, "node_modules");
  await pick(list, "a.txt");
  expect(screen.getByText(m.filesSelected(2))).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: m.filesDeleteCount(2) }));
  const dialog = await screen.findByRole("dialog", { name: m.filesDeleteTitleCount(2) });
  for (const name of ["node_modules", "a.txt"]) expect(dialog).toHaveTextContent(name);
  expect(fake.made("POST", `${FILES}/delete`)).toHaveLength(0); // nothing before the answer
  await userEvent.click(within(dialog).getByRole("button", { name: m.filesDelete }));
  expect(await screen.findByText(m.filesDeletedCount(2, 2))).toBeInTheDocument();
  expect(fake.made("POST", `${FILES}/delete`)[0].body).toEqual({
    path: "work",
    names: ["node_modules", "a.txt"],
  });
  expect(await screen.findByText(m.filesEmpty)).toBeInTheDocument(); // listed again
  expect(screen.getByRole("button", { name: m.filesDelete })).toHaveFocus();
});

test("several selected entries download as one zip", async () => {
  const download = vi.spyOn(browser, "download").mockImplementation(() => {});
  try {
    const fake = filesApi({
      [`POST ${FILES}/download/check`]: {
        selection: "planted",
        name: "work-selection.zip",
        size: null,
      },
    });
    await filesOfWork();
    await userEvent.click(screen.getByRole("checkbox", { name: m.selectAll }));
    await userEvent.click(screen.getByRole("button", { name: m.filesDownloadCount(2) }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(fake.made("POST", `${FILES}/download/check`)[0].body).toEqual({
      path: "work",
      names: ["node_modules", "a.txt"],
    });
    expect(download).toHaveBeenCalledWith(downloadUrl(FILES, { selection: "planted" }));
  } finally {
    download.mockRestore();
  }
});

test("the shared space is shown from its own address while the workspace is stopped", async () => {
  const stopped = { code: "workspace_stopped", title: "planted: stopped" };
  const halted = { ...ALPHA, state: "halted", startable: true, server_error: stopped };
  const fake = filesApi({
    "GET /api/workspaces": { workspaces: [halted], claude_approved: null },
    [`GET ${SHARED_FILES}`]: { ...WORK, path: "" },
  });
  renderApp("/?workspace=1&tab=files&space=shared");
  const list = await screen.findByRole("list", { name: m.filesAt("", m.filesShared) });
  expect(await within(list).findByText("a.txt")).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: m.filesShared })).toBeChecked();
  expect(fake.made("GET", FILES)).toHaveLength(0);
});

test("an upload that ends after another folder is opened leaves that folder shown", async () => {
  let finish = () => {};
  const TOP = { ...WORK, path: "", entries: [], reserved: [] };
  filesApi({
    [`GET ${FILES}`]: (call) => (call.query.get("path") === "" ? TOP : WORK),
    [`PUT ${FILES}`]: (call) =>
      new Promise((resolve) => {
        finish = () => resolve({ name: call.query.get("name") });
      }),
  });
  await filesOfWork();
  await userEvent.upload(fileInput(), [file("c.txt")]);
  const upload = screen.getByRole("button", { name: m.filesUpload });
  await waitFor(() => expect(upload).toHaveAttribute("aria-disabled", "true"));
  const crumbs = screen.getByRole("navigation", { name: m.filesPath });
  await userEvent.click(within(crumbs).getByRole("link", { name: m.filesTop }));
  await screen.findByRole("list", { name: m.filesAt("") });
  finish();
  await waitFor(() => expect(upload).toHaveAttribute("aria-disabled", "false"));
  await turn();
  expect(screen.getByRole("list", { name: m.filesAt("") })).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: m.filesAt("work") })).toBeNull();
  expect(screen.queryByText(m.filesUploaded("c.txt"))).toBeNull();
});
