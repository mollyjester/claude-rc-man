import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api } from "./api";
import { MessageBar } from "./MessageBar";
import { m } from "./messages";
import { asApiError, ProblemView } from "./ProblemView";
import { POWERING, StateBadge, WorkspaceStateBadge } from "./Servers";
import { Speed } from "./Speed";
import { ROLE, TableScroll } from "./TableScroll";
import { WorkspacePower } from "./WorkspacePower";

type Workspace = {
  id: number;
  name: string;
  device: string;
  state: string;
  server: { state: string; session_name: string | null; exit_code: number | null } | null;
  server_error: { code: string; title: string } | null;
  claude_version: string | null;
  // Whether an administrator may stop it now, and whether a Stop of it is under way.
  stoppable: boolean;
  stopping: boolean;
  // Its speed, and the CPU its slice is given, in cores, both as text.
  speed: string;
  cpu: string;
};

export type Person = { id: number; email: string; workspaces: Workspace[] };

// A workspace as a row of the grid: with its owner's address and id.
type Row = Workspace & { owner: string; person: number };

// Every workspace, by its owner's address, then its name; a person with none has no row.
const rowsOf = (people: Person[]): Row[] =>
  people
    .flatMap((p) => p.workspaces.map((w) => ({ ...w, owner: p.email, person: p.id })))
    .sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));

// A workspace's state as this page shows it, as a pill: while it is not ready, that; while it is
// being stopped or started, that; once it is ready, its server's state, or that it has none. Why
// its server could not be read is said in its place.
function StateOf({ workspace }: { workspace: Workspace }) {
  const { state, server, stopping } = workspace;
  // the entry says whether it is being stopped; that it is being started, its server's code
  const starting = workspace.server_error?.code === "workspace_starting";
  if (state !== "ready" || stopping || starting)
    return <WorkspaceStateBadge workspace={{ state, stopping, starting }} />;
  const error = workspace.server_error;
  if (error && !POWERING.includes(error.code))
    return <ProblemView error={new ApiError(0, error.code, error.title)} />;
  if (error) return null;
  if (server) return <StateBadge state={server.state} />;
  return <span className="badge badge-stopped">{m.everyoneNoServer}</span>;
}

// A value of the row that may be missing, named by its column for the line a phone draws it in;
// an empty one takes no room there.
function Value({ label, value }: { label: string; value: string | null }) {
  return value === null ? (
    <td className="meta unset" {...ROLE.cell} />
  ) : (
    <td className="meta named" data-label={label} {...ROLE.cell}>
      <code translate="no">{value}</code>
    </td>
  );
}

// One workspace's row: its name, which takes focus once a Stop of it is done, since the button
// goes; its owner, device, state, session and version; its speed; and Stop workspace.
function WorkspaceRow({
  row,
  onDone,
  onChange,
  onSaid,
}: {
  row: Row;
  onDone: (workspace: Workspace) => void;
  onChange: () => void;
  onSaid: (said: string) => void;
}) {
  const name = useRef<HTMLTableCellElement>(null);
  return (
    <tr {...ROLE.row}>
      <td className="strong lead" tabIndex={-1} ref={name} {...ROLE.cell}>
        {row.name}
      </td>
      <td className="meta" {...ROLE.cell}>
        {row.owner}
      </td>
      <td className="meta" {...ROLE.cell}>
        <code translate="no">{row.device}</code>
      </td>
      <td className="result" {...ROLE.cell}>
        <StateOf workspace={row} />
      </td>
      <Value label={m.sessionName} value={row.server?.session_name ?? null} />
      <Value label={m.everyoneClaudeVersion} value={row.claude_version} />
      <td className="tools" {...ROLE.cell}>
        {/* the server refuses the speed of a workspace being deleted */}
        {row.state !== "deleting" && (
          <Speed person={row.person} workspace={row} speed={row.speed} onSaid={onSaid} />
        )}
      </td>
      <td className="row-actions" {...ROLE.cell}>
        <WorkspacePower<Workspace>
          workspace={row}
          offered={row.stoppable === true}
          underway={row.stopping === true}
          focusAfter={name}
          onDone={onDone}
          onFailed={onChange}
        />
      </td>
    </tr>
  );
}

// All workspaces, for administrators: every person's workspaces as one grid, to stop one or set
// its speed; what came of a speed set is said in the page's status line.
export function Everyone() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [said, setSaid] = useState("");

  const load = useCallback(() => {
    api.get<{ people: Person[] }>("/api/servers/everyone").then(
      (r) => {
        setPeople(r.people);
        setError(null);
      },
      (e) => setError(asApiError(e)),
    );
  }, []);
  useEffect(load, [load]);

  // A workspace stopped, as the answer gave it, in its row's place, and everyone read again.
  function done(workspace: Workspace) {
    setPeople(
      (current) =>
        current?.map((person) => ({
          ...person,
          workspaces: person.workspaces.map((w) => (w.id === workspace.id ? workspace : w)),
        })) ?? null,
    );
    load();
  }

  // What a speed set came to, emptied as one starts; once set, everyone is read again, since
  // this page does not read by itself.
  function speedSaid(text: string) {
    setSaid(text);
    if (text) load();
  }

  const rows = people === null ? null : rowsOf(people);
  return (
    <section>
      <div className="page-head">
        <h1>{m.everyoneTitle}</h1>
      </div>
      <p className="page-intro muted">{m.everyoneIntro}</p>
      {/* there before it says anything, so that what it says is announced */}
      <div role="status">
        {said && (
          <MessageBar kind="success">
            <p>{said}</p>
          </MessageBar>
        )}
      </div>
      <ProblemView error={error} />
      {rows === null && !error && <p>{m.loading}</p>}
      {rows !== null && (
        <div className="card flush">
          {rows.length === 0 ? (
            <p className="card-empty muted">{m.everyoneNone}</p>
          ) : (
            <TableScroll label={m.tableTitle}>
              {/* on a phone a list of rows: the name with its state at the right, then the
                  owner and the rest in a line, then its speed and Stop */}
              <table className="stacked everyone" {...ROLE.table}>
                <thead {...ROLE.rowgroup}>
                  <tr {...ROLE.row}>
                    <th {...ROLE.columnheader}>{m.everyoneWorkspace}</th>
                    <th {...ROLE.columnheader}>{m.versionsOwner}</th>
                    <th {...ROLE.columnheader}>{m.device}</th>
                    <th {...ROLE.columnheader}>{m.monitorState}</th>
                    <th {...ROLE.columnheader}>{m.sessionName}</th>
                    <th {...ROLE.columnheader}>{m.everyoneClaudeVersion}</th>
                    <th {...ROLE.columnheader}>{m.speed}</th>
                    <th {...ROLE.columnheader}>
                      <span className="visually-hidden">{m.usersActions}</span>
                    </th>
                  </tr>
                </thead>
                <tbody {...ROLE.rowgroup}>
                  {rows.map((row) => (
                    <WorkspaceRow
                      key={row.id}
                      row={row}
                      onDone={done}
                      onChange={load}
                      onSaid={speedSaid}
                    />
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
        </div>
      )}
    </section>
  );
}
