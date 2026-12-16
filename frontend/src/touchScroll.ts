// Scrolling the Terminal tab's screen with a finger, which xterm.js does not do: it scrolls on
// wheel events and by its own scrollbar.
import type { Terminal } from "@xterm/xterm";

// How far a finger moves, in CSS pixels, before its drag is a scroll and not a tap. It is less
// than browsers allow a tap, so that the drag is taken before the browser scrolls the page.
const SLOP = 5;

// The mouse reports in which a program is told of the wheel; the one left out, x10, tells it of
// presses alone.
const WHEEL_MODES: readonly string[] = ["vt200", "drag", "any"];

// A finger's drag up or down on `element`, the terminal's own, scrolls by whole lines: through
// the history in a shell, and as one step of the mouse wheel for each line, at the finger, where
// a program fills the screen or asked for the mouse. Whether the drag is the terminal's or the
// page's is settled once, as it leaves the slop, and holds until the finger lifts. The
// terminal's are all those of such a program while what is typed is taken; and, where there is
// history, every drag down, even at its start, since the page's own pull-to-refresh would end
// the shell, and a drag up but at the newest line. A tap, a drag sideways, a second finger and
// one on xterm.js's scrollbar are left to the browser.
export function scrollByTouch(terminal: Terminal, element: HTMLElement): void {
  // The finger's drag while it may still be the terminal's: where it was last, whether it is
  // taken, and how far it has gone since the last whole line.
  let drag: { x: number; y: number; taken: boolean; rest: number } | null = null;

  const turnsWheel = () =>
    !terminal.options.disableStdin &&
    (terminal.buffer.active.type === "alternate" ||
      WHEEL_MODES.includes(terminal.modes.mouseTrackingMode));

  function takes(down: boolean): boolean {
    if (turnsWheel()) return true;
    const { baseY, viewportY } = terminal.buffer.active;
    return baseY > 0 && (down || viewportY < baseY);
  }

  const forget = () => {
    drag = null;
  };

  element.addEventListener(
    "touchstart",
    (event) => {
      const onScrollbar = event.target instanceof Element && event.target.closest(".scrollbar");
      const [touch] = event.touches;
      drag =
        event.touches.length === 1 && !onScrollbar
          ? { x: touch.clientX, y: touch.clientY, taken: false, rest: 0 }
          : null;
    },
    { passive: true },
  );

  // not passive: only a touchmove prevented keeps the browser from scrolling the page
  element.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length > 1) forget();
      if (!drag) return;
      const [touch] = event.touches;
      const moved = touch.clientY - drag.y;
      if (!drag.taken) {
        const across = Math.abs(touch.clientX - drag.x);
        if (Math.max(across, Math.abs(moved)) < SLOP) return;
        if (across > Math.abs(moved) || !takes(moved > 0)) return forget();
        drag.taken = true;
      }
      event.preventDefault();
      const lineHeight = element.clientHeight / terminal.rows;
      const gone = drag.rest + moved;
      const lines = Math.trunc(gone / lineHeight);
      drag.y = touch.clientY;
      drag.rest = gone - lines * lineHeight;
      if (lines === 0) return;
      if (!turnsWheel()) return terminal.scrollLines(-lines);
      for (let step = 0; step < Math.abs(lines); step++) {
        element.dispatchEvent(
          new WheelEvent("wheel", {
            deltaMode: WheelEvent.DOM_DELTA_LINE,
            deltaY: -Math.sign(lines),
            clientX: touch.clientX,
            clientY: touch.clientY,
            cancelable: true,
          }),
        );
      }
    },
    { passive: false },
  );

  element.addEventListener("touchend", forget);
  element.addEventListener("touchcancel", forget);
}
