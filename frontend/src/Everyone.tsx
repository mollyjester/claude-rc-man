import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ApiError, api } from "./api";
import { m } from "./messages";
import { asApiError, ProblemView } from "./ProblemView";
import { POWERING, StateBadge, WorkspaceStateBadge } from "./Servers";
import { WorkspacePower } from "./WorkspacePower";

type Workspace = {
  id: number;
  name: string;
  device: string;
  state: string;
  server: { state: string; session_name: string | null; exit_code: number | null } | null;
  server_error: { code: string; title: string } | null;
  claude_version: string | null;
  // Whether an administrator may stop, pause or resume it now, and whether a Stop or a Pause of it
  // is under way.
  stoppable: boolean;
  stopping: boolean;
  pausable: boolean;
  resumable: boolean;
  pausing: boolean;
};

export type Person = { email: string; workspaces: Workspace[] };

// A workspace's state as this page shows it, as a pill: while it is not ready, that; while it is
// being stopped, started or paused, that; once it is ready, its server's state, or that it has
// none; why its server could not be read is said in the row instead.
function StateOf({ workspace }: { workspace: Workspace }) {
  const { state, server, stopping, pausing } = workspace;
  // the entry says whether it is being stopped or paused; that it is being started, its server's
  // code
  const starting = workspace.server_error?.code === "workspace_starting";
  if (state !== "ready" || stopping || starting || pausing)
    return <WorkspaceStateBadge workspace={{ state, stopping, starting, pausing }} />;
  if (workspace.server_error) return null;
  if (server) return <StateBadge state={server.state} />;
  return <span className="badge badge-stopped">{m.everyoneNoServer}</span>;
}

// Everyone's workspaces, for administrators, to look at: an administrator's Pause, Resume and
// Stop of another person's workspace are what this page offers. Once one is done its button goes,
// so focus goes to the person's heading.
function PersonWorkspaces({
  person,
  onDone,
  onChange,
}: {
  person: Person;
  onDone: (workspace: Workspace) => void;
  onChange: () => void;
}) {
  const heading = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <section aria-labelledby={heading} className="card flush person">
      <div className="card-head">
        <h2 id={heading} tabIndex={-1} ref={headingRef}>
          {person.email}
        </h2>
        <span className="muted">{m.workspaceCount(person.workspaces.length)}</span>
      </div>
      {person.workspaces.length === 0 && <p className="card-empty muted">{m.everyoneNone}</p>}
      {person.workspaces.length > 0 && (
        <ul className="person-workspaces">
          {person.workspaces.map((workspace) => {
            const error = workspace.server_error;
            const unread =
              workspace.state === "ready" && error && !POWERING.includes(error.code) ? error : null;
            return (
              <li key={workspace.id} className="list-row">
                <span className="ws-name">{workspace.name}</span>
                <code className="muted" translate="no" title={m.device}>
                  {workspace.device}
                </code>
                <StateOf workspace={workspace} />
                {workspace.server?.session_name && (
                  <code className="muted" title={m.sessionName}>
                    {workspace.server.session_name}
                  </code>
                )}
                {workspace.claude_version && (
                  <span className="ws-version muted">
                    {m.serverClaudeVersion(workspace.claude_version)}
                  </span>
                )}
                <WorkspacePower<Workspace>
                  verb="resume"
                  workspace={workspace}
                  offered={workspace.resumable === true}
                  underway={false}
                  focusAfter={headingRef}
                  onDone={onDone}
                  onFailed={onChange}
                />
                <WorkspacePower<Workspace>
                  verb="pause"
                  workspace={workspace}
                  offered={workspace.pausable === true}
                  underway={workspace.pausing === true}
                  focusAfter={headingRef}
                  onDone={onDone}
                  onFailed={onChange}
                />
                <WorkspacePower<Workspace>
                  verb="stop"
                  workspace={workspace}
                  offered={workspace.stoppable === true}
                  underway={workspace.stopping === true}
                  focusAfter={headingRef}
                  onDone={onDone}
                  onFailed={onChange}
                />
                {unread && (
                  <div className="ws-problem">
                    <ProblemView error={new ApiError(0, unread.code, unread.title)} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function Everyone() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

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

  // A workspace stopped, paused or resumed, as the answer gave it, in its row's place, and
  // everyone read again.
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

  return (
    <section className="cards">
      <div className="page-head">
        <h1>{m.everyoneTitle}</h1>
      </div>
      <p className="page-intro muted">{m.everyoneIntro}</p>
      <ProblemView error={error} />
      {people === null && !error && <p>{m.loading}</p>}
      {people?.map((person) => (
        <PersonWorkspaces key={person.email} person={person} onDone={done} onChange={load} />
      ))}
    </section>
  );
}
