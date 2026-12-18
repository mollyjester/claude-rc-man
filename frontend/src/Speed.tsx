import { type FormEvent, useState } from "react";

import { type ApiError, api } from "./api";
import { CheckIcon } from "./Icons";
import { m } from "./messages";
import { asApiError, ProblemView, useFieldErrors } from "./ProblemView";

// What PUT /api/people/{person}/workspaces/{workspace}/speed answers (backend/rcman/routers/
// people.py): the speed set and the CPU the workspace's slice is given, in cores, both as text.
export type SpeedSet = { speed: string; cpu: string };

// A workspace's speed, for an administrator, on All workspaces and in Monitor's Containers, in a
// column headed as a multiple (m.speed): a field filled with its speed and a check-mark icon
// button that sets it, sent as typed for the server to judge; Enter sets it too. While it is sent
// the button says so through `aria-disabled` and a guard, its icon turning, so that it keeps
// focus. What came of it goes to `onSaid`, for the status line of the card or the page that shows
// it, which is emptied as a set starts; a refusal is shown under the field. What is typed is kept
// here, by the workspace this form is keyed by, so that a new answer from the server, as Monitor
// reads every few seconds, never takes it away; once set, the field shows the speed answered.
// Once the page reads a speed other than the one read when it was typed or set, the field follows
// the page's. Its button is subtle, as every icon-only button is, the one form whose submit is
// not primary (src/forms.test.tsx).
export function Speed({
  person,
  workspace,
  speed,
  onSaid,
}: {
  person: number;
  workspace: { id: number; name: string };
  speed: string;
  onSaid: (said: string) => void;
}) {
  // What is typed, or the speed answered, with the speed the page read when it was: once the page
  // reads another, as after a set or a change made elsewhere, the field follows that instead.
  const [draft, setDraft] = useState<{ text: string; against: string } | null>(null);
  if (draft !== null && draft.against !== speed) setDraft(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const fields = useFieldErrors(error);
  const value = draft !== null && draft.against === speed ? draft.text : speed;

  async function set(event: FormEvent) {
    event.preventDefault();
    if (busy) return; // shown disabled, while keeping its focus
    setBusy(true);
    setError(null);
    onSaid(""); // so that what this set comes to is announced, even where it is said again
    try {
      const answer = await api.put<SpeedSet>(
        `/api/people/${person}/workspaces/${workspace.id}/speed`,
        { speed: value },
      );
      setDraft({ text: answer.speed, against: speed });
      onSaid(m.speedSet(workspace.name, answer.speed, answer.cpu));
    } catch (e) {
      setError(asApiError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form noValidate className="speed" onSubmit={set} ref={fields.form} aria-busy={busy}>
        <input
          type="text"
          name="speed"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-label={m.speedOf(workspace.name)}
          value={value}
          onChange={(event) => setDraft({ text: event.target.value, against: speed })}
          {...fields.input("speed")}
        />
        <button
          type="submit"
          className={busy ? "subtle icon-button spinning" : "subtle icon-button"}
          aria-label={m.speedSetOf(workspace.name)}
          title={m.speedSetOf(workspace.name)}
          aria-disabled={busy}
        >
          <CheckIcon />
        </button>
      </form>
      {fields.message("speed")}
      <ProblemView error={error} labels={{ speed: m.speedOf(workspace.name) }} inline />
    </>
  );
}
