import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { m } from "./messages";
import { ADMIN_USER, fakeApi, NOTHING_TO_ATTEND } from "./test/fakeApi";
import { renderApp } from "./test/render";

const server = (state: string, session_name: string | null = null) => ({
  state,
  session_name,
  exit_code: null,
});

const workspace = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  device: `rcman-ws-${id}`,
  state: "ready",
  server: null,
  server_error: null,
  claude_version: null,
  stoppable: false,
  stopping: false,
  speed: "1",
  cpu: "8",
  ...extra,
});

const PEOPLE = {
  people: [
    {
      id: 1,
      email: "alice@example.com",
      workspaces: [
        workspace(5, "epsilon", {
          server_error: {
            code: "workspace_failed",
            title: "planted: the server could not be read",
          },
        }),
        workspace(1, "alpha", {
          server: server("ready", "alpha-quiet-otter"),
          claude_version: "2.1.0",
          stoppable: true,
        }),
        workspace(2, "beta", { server: server("stopped"), speed: "0.5", cpu: "4" }),
        workspace(4, "delta", { state: "creating" }),
      ],
    },
    { id: 2, email: "bob@example.com", workspaces: [] },
    { id: 3, email: "carol@example.com", workspaces: [workspace(6, "aardvark")] },
  ],
};

function api() {
  return fakeApi({
    "GET /api/me": ADMIN_USER,
    "GET /api/attention": NOTHING_TO_ATTEND,
    "GET /api/servers/everyone": PEOPLE,
  });
}

const grid = async () => {
  await screen.findByRole("cell", { name: "alpha" });
  return screen.getByRole("table");
};
// A workspace's row, by its name.
const row = (name: string) => screen.getByRole("row", { name: new RegExp(`^${name} `) });
const cells = (name: string) =>
  within(row(name))
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

test("every workspace is a row of the grid, by owner then name, with its owner, device, state, session, version and speed; a person with none is not listed", async () => {
  api();
  renderApp("/admin/workspaces");
  const table = await grid();
  const names = within(table)
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[0].textContent);
  expect(names).toEqual(["alpha", "beta", "delta", "epsilon", "aardvark"]);
  expect(within(table).queryByText("bob@example.com")).toBeNull();
  expect(cells("alpha").slice(0, 6)).toEqual([
    "alpha",
    "alice@example.com",
    "rcman-ws-1",
    m.states.ready,
    "alpha-quiet-otter",
    "2.1.0",
  ]);
  expect(within(row("beta")).getByRole("textbox", { name: m.speedOf("beta") })).toHaveValue("0.5");
  expect(within(row("delta")).getByText(m.workspaceStates.creating)).toBeInTheDocument();
  expect(within(row("epsilon")).getByText("planted: the server could not be read")).toHaveClass(
    "badge-problem",
  );
});

test("an administrator stops a workspace from its row, focus going to its name, and sets its speed, which the page's status line says", async () => {
  const fake = api();
  const [alice, ...others] = PEOPLE.people;
  const alpha = alice.workspaces[1];
  const halted = { ...alpha, state: "halted", stoppable: false, server: null };
  fake.routes["POST /api/workspaces/1/stop"] = () => {
    fake.routes["GET /api/servers/everyone"] = {
      people: [
        { ...alice, workspaces: alice.workspaces.map((w) => (w.id === 1 ? halted : w)) },
        ...others,
      ],
    };
    return { workspace: halted };
  };
  fake.routes["PUT /api/people/1/workspaces/1/speed"] = { speed: "0.5", cpu: "0.75" };
  renderApp("/admin/workspaces");
  await grid();

  await userEvent.click(
    within(row("alpha")).getByRole("button", { name: m.stopWorkspaceOf("alpha") }),
  );
  await waitFor(() => expect(fake.made("POST", "/api/workspaces/1/stop")).toHaveLength(1));
  expect(await within(row("alpha")).findByText(m.workspaceStates.halted)).toBeInTheDocument();
  await waitFor(() => expect(within(row("alpha")).getAllByRole("cell")[0]).toHaveFocus());

  const speed = within(row("alpha")).getByRole("textbox", { name: m.speedOf("alpha") });
  await userEvent.clear(speed);
  await userEvent.type(speed, "0.5");
  await userEvent.click(within(row("alpha")).getByRole("button", { name: m.speedSetOf("alpha") }));
  await waitFor(() =>
    expect(fake.made("PUT", "/api/people/1/workspaces/1/speed")).toEqual([
      expect.objectContaining({ body: { speed: "0.5" } }),
    ]),
  );
  const said = await screen.findByText(m.speedSet("alpha", "0.5", "0.75"));
  expect(said.closest('[role="status"]')).not.toBeNull();
});
