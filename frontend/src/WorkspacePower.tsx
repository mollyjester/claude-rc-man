import { type RefObject, useEffect, useRef, useState } from "react";

import { type ApiError, api } from "./api";
import { m } from "./messages";
import { asApiError, ProblemView } from "./ProblemView";

// Stop workspace: a button, named with the workspace's name, offered where the server says the
// workspace may be stopped now (`offered`), and shown waiting, Stopping…, while a Stop is under
// way (`underway`, or this request), through `aria-disabled` and a guard, so that it keeps focus
// and a second press sends nothing. It acts at once, without asking; a refusal, or a container
// that did not stop, is shown beside it until the workspace's state changes after it, and the
// list read again (`onFailed`). Its owner's panel and an administrator's row on All workspaces
// show it, each given the answer as it shows a workspace (T). Once it is done the button goes,
// so focus goes to `focusAfter`.
export function WorkspacePower<T>({
  workspace,
  offered,
  underway,
  focusAfter,
  onDone,
  onFailed,
}: {
  workspace: { id: number; name: string; state: string };
  offered: boolean;
  underway: boolean;
  focusAfter: RefObject<HTMLElement | null>;
  onDone: (workspace: T) => void;
  onFailed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  // A refusal is about the state it left the workspace in: once the state changes after that, as
  // another action of it or a later poll changes it, the refusal goes. The first answer read after
  // a failure (`settling`, the workspace as it was given when the failure came) is that state, not
  // a change.
  type Shown = typeof workspace;
  const latest = useRef<Shown>(workspace);
  latest.current = workspace;
  const [seenState, setSeenState] = useState(workspace.state);
  const [settling, setSettling] = useState<Shown | null>(null);
  if (settling !== null && settling !== workspace) {
    setSettling(null);
    setSeenState(workspace.state);
  } else if (settling === null && seenState !== workspace.state) {
    setSeenState(workspace.state);
    setError(null);
  }
  const waiting = underway || busy;
  // Set once it is done: focus moves once the button has gone.
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    focusAfter.current?.focus();
  });

  async function act() {
    if (waiting) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await api.post<{ workspace: T }>(`/api/workspaces/${workspace.id}/stop`);
      refocus.current = true;
      setBusy(false);
      onDone(answer.workspace);
    } catch (e) {
      setError(asApiError(e));
      setSettling(latest.current);
      setBusy(false);
      onFailed();
    }
  }

  if (!offered && !waiting && error === null) return null;
  return (
    <>
      {(offered || waiting) && (
        <button
          type="button"
          aria-label={waiting ? undefined : m.stopWorkspaceOf(workspace.name)}
          aria-disabled={waiting}
          onClick={act}
        >
          {waiting ? m.stopWorkspaceBusy : m.stopWorkspace}
        </button>
      )}
      <ProblemView error={error} />
    </>
  );
}
