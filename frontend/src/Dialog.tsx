import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { CloseIcon } from "./Icons";
import { m } from "./messages";

// Every dialog of the page: the browser's own modal <dialog>, opened with showModal() as it is
// drawn and closed as it goes, so that focus moves into it and stays there, the page behind it
// cannot be reached, and focus goes back to what had it, the button that opened it, once it
// closes. It is named by its heading. Escape asks its parent to close it (onClose), unless it
// cannot be left now (closable false). Focus starts on its first control, or, with
// focusDialog, on the dialog itself, for one whose first control is not where to begin.
// Its heading is in its head, what it holds in its body, and a cross, which closes it as Escape
// does and waits as Escape does, comes last, so that focus starts on what the dialog asks and
// Tab reaches the cross after it. On a phone it is a sheet from the foot of the screen, and on
// a wider one it sits in the middle; a row of its buttons marked footer keeps to its foot
// (src/styles.css). A bare dialog, the image viewer, has neither head nor cross: it covers the
// whole screen at every width (the viewer class), is named by its title as aria-label, and
// draws what it holds, its own Close among it, itself; a key pressed in any dialog is given to
// onKeyDown first.
// owner is the name of the component that draws it, put on the element as data-component, which
// says what opened; src/test/callSites.ts holds each site to it.
export function Dialog({
  owner,
  title,
  onClose,
  closable = true,
  focusDialog = false,
  large = false,
  bare = false,
  onKeyDown,
  children,
}: {
  owner: string;
  title: string;
  onClose: () => void;
  closable?: boolean;
  focusDialog?: boolean;
  // A dialog that holds several forms side by side, wider on a desktop; on a phone a sheet.
  large?: boolean;
  bare?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLDialogElement>) => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // What had focus before the dialog opened, given it back as the dialog goes.
  const before = useRef<Element | null>(null);
  // Set as the dialog goes, after which a close the browser reports is the dialog's own.
  const leaving = useRef(false);
  const latest = useRef({ onClose, closable });
  latest.current = { onClose, closable };

  // A layout effect, so that the dialog is closed while it is still in the page: the browser
  // gives focus back only to what a dialog closed in the page had.
  useLayoutEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    leaving.current = false;
    before.current = document.activeElement;
    if (!node.open) node.showModal();
    if (focusDialog) node.focus();
    return () => {
      leaving.current = true;
      if (node.open) node.close();
      const back = before.current;
      if (back instanceof HTMLElement && back.isConnected && !node.contains(back)) back.focus();
    };
  }, [focusDialog]);

  let className = "dialog";
  if (bare) className = "dialog viewer";
  else if (large) className = "dialog large";
  return (
    <dialog
      ref={dialog}
      className={className}
      data-component={owner}
      aria-labelledby={bare ? undefined : heading}
      aria-label={bare ? title : undefined}
      tabIndex={focusDialog ? -1 : undefined}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        // Closing is the parent's to do, by no longer drawing the dialog.
        event.preventDefault();
        if (latest.current.closable) latest.current.onClose();
      }}
      onClose={() => {
        // The browser closed it on its own, as it may on a second Escape refused: the page
        // follows, rather than keep a dialog that is no longer shown.
        if (!leaving.current) latest.current.onClose();
      }}
    >
      {bare ? (
        children
      ) : (
        <>
          <div className="dialog-head">
            <h2 id={heading}>{title}</h2>
          </div>
          <div className="dialog-body">{children}</div>
          <button
            type="button"
            className="icon-button subtle dialog-close"
            aria-label={m.closeDialog}
            title={m.closeDialog}
            disabled={!closable}
            onClick={() => onClose()}
          >
            <CloseIcon />
          </button>
        </>
      )}
    </dialog>
  );
}
