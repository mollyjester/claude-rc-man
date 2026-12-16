// What the Terminal tab reads of xterm.js's own buffer and modes, and how a finger moves it
// (src/terminalText.ts, src/touchScroll.ts): a real Terminal, never opened, so that nothing is
// drawn or measured.
import { Terminal } from "@xterm/xterm";

import { contentsOf } from "./terminalText";
import { scrollByTouch } from "./touchScroll";

const printed = (terminal: Terminal, text: string) =>
  new Promise<void>((done) => terminal.write(text, done));

test("the terminal's contents are its history and screen, wrapped lines joined and trailing blanks dropped", async () => {
  const terminal = new Terminal({ cols: 10, rows: 3 });
  // the second line wraps just after a space, which is kept
  await printed(terminal, "first\r\na wrapped line   \r\n\r\nlast\r\n\r\n");
  expect(terminal.buffer.active.baseY).toBeGreaterThan(0); // some of it is history
  expect(contentsOf(terminal)).toEqual({
    text: "first\na wrapped line\n\nlast",
    screenOnly: false,
  });
  terminal.dispose();
});

test("a finger's drag scrolls the shell's history, and turns the wheel for a full-screen program", async () => {
  const terminal = new Terminal({ cols: 10, rows: 10 });
  const element = document.createElement("div");
  Object.defineProperty(element, "clientHeight", { value: 100 }); // a line is 10 pixels high
  scrollByTouch(terminal, element);
  const wheel: number[][] = [];
  element.addEventListener("wheel", (e) => wheel.push([e.deltaY, e.clientX, e.clientY]));
  // A finger put down at `from` and moved to `to`; whether the page was kept from scrolling.
  function drag(from: number, to: number) {
    const touch = (type: string, clientY: number) => {
      const event = new Event(type, { cancelable: true });
      element.dispatchEvent(Object.assign(event, { touches: [{ clientX: 7, clientY }] }));
      return event.defaultPrevented;
    };
    touch("touchstart", from);
    return touch("touchmove", to);
  }

  await printed(terminal, "line\r\n".repeat(30));
  const { active } = terminal.buffer;
  expect(drag(10, 40)).toBe(true);
  expect(active.viewportY).toBe(active.baseY - 3);
  expect(wheel).toEqual([]);

  await printed(terminal, "\x1b[?1049h"); // the alternate screen, as less and vim ask for
  expect(drag(40, 20)).toBe(true);
  expect(wheel).toEqual([
    [1, 7, 20],
    [1, 7, 20],
  ]);
  terminal.dispose();
});
