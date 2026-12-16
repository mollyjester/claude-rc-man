// What the Terminal tab copies: the text xterm.js holds.
import type { Terminal } from "@xterm/xterm";

export type Contents = {
  text: string;
  // Whether it is the screen alone: a full-screen program's, which keeps no history.
  screenOnly: boolean;
};

// The history and the screen of a shell, or the screen of a full-screen program, as text: a line
// wrapped over several rows is one line, and the spaces at a line's end and the blank lines at
// the text's end are dropped.
export function contentsOf(terminal: Terminal): Contents {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  for (let at = 0; at < buffer.length; at++) {
    const row = buffer.getLine(at);
    if (!row) continue;
    // without the cells nothing was written to, as the one left before a wide character that
    // wrapped; a space that was written, as one where a line wraps, is kept
    const text = row.translateToString(true);
    if (row.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  const text = lines.map((line) => line.trimEnd()).join("\n");
  return { text: text.trimEnd(), screenOnly: buffer.type === "alternate" };
}
