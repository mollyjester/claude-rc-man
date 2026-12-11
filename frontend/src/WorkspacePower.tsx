import { type RefObject, useEffect, useRef, useState } from "react";

import { type ApiError, api } from "./api";
import { m } from "./messages";
import { asApiError, ProblemView } from "./ProblemView";

// What a workspace's power can be asked to do, each by its route, and its words at rest and busy.
export type Verb = "stop" | "pause" | "resume";
const WORDS: Record<Verb, [string, string]> = {
  stop: [m.stopWorkspace, m.stopWorkspaceBusy],
  pause: [m.pauseWorkspace, m.pauseWorkspaceBusy],
  resume: [m.resumeWorkspace, m.resumeWorkspaceBusy],
};

// Stop workspace, Pause workspace or Resume workspace (`verb`): a button, offered where the server
// says the workspace may be stopped, paused or resumed now (`offered`), and shown waiting,
// Stopping…, Pausing… or Resuming…, while one is under way (`underway`, or this request), through
// `aria-disabled` and a guard, so that it keeps focus and a second press sends nothing. It acts at
// once, without asking; a refusal, or a container that did not do it, is shown beside it until the
// workspace's state changes after it, and the list read again (`onFailed`). Its owner's panel and
// an administrator's row on Everyone's workspaces show it, each given the answer as it shows a
// workspace (T). Once it is done the button goes, so focus goes to `focusAfter`; where the button
// itself goes with what holds it, whether it held focus is kept in `focused`, for its holder to
// move focus.
export function WorkspacePower<T>({
  verb,
  workspace,
  offered,
  underway,
  primary = false,
  focusAfter,
  focused,
  onDone,
  onFailed,
}: {
  verb: Verb;
  workspace: { id: number; name: string; state: string };
  offered: boolean;
  underway: boolean;
  primary?: boolean;
  focusAfter: RefObject<HTMLElement | null>;
  focused?: RefObject<boolean>;
  onDone: (workspace: T) => void;
  onFailed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  // A refusal is about the state it left the workspace in: once the state changes after that, as
  // another action of it or a later poll changes it, the refusal goes. The first answer read after
  // a failure (`settling`, the workspace as it was given when the failure came) is that state, not
  // a change: a Stop of a paused workspace can resume it and then fail, leaving it ready.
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
      const answer = await api.post<{ workspace: T }>(`/api/workspaces/${workspace.id}/${verb}`);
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
  const [rest, busyWords] = WORDS[verb];
  return (
    <>
      {(offered || waiting) && (
        <button
          type="button"
          className={primary ? "primary" : undefined}
          aria-disabled={waiting}
          onClick={act}
          onFocus={() => {
            if (focused) focused.current = true;
          }}
          onBlur={() => {
            if (focused) focused.current = false;
          }}
        >
          {waiting ? busyWords : rest}
        </button>
      )}
      <ProblemView error={error} />
    </>
  );
}
