import { m } from "./messages";

// Figures in the page's language, which is the message catalogue's (index.html's lang): the
// words around a number and its punctuation are of one language.
const LANGUAGE = "en";
// Between a number and its unit, so that a line never breaks between them.
const NBSP = "\u00a0";
// Decimal SI: a step of a thousand, as Podman gives sizes.
const SI_STEP = 1000;

const SIZE = new Intl.NumberFormat(LANGUAGE, { maximumSignificantDigits: 3 });
const PERCENT = new Intl.NumberFormat(LANGUAGE, { maximumFractionDigits: 1 });
const COUNT = new Intl.NumberFormat(LANGUAGE, { maximumFractionDigits: 0 });

// A size in bytes, in decimal SI units, as Podman's are; the page rounds to three significant
// digits, where Podman gives up to four.
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // A value that rounds up to a thousand of its unit is said in the next.
  while (unit < m.byteUnits.length - 1 && Number(value.toPrecision(3)) >= SI_STEP) {
    value /= SI_STEP;
    unit += 1;
  }
  return `${SIZE.format(value)}${NBSP}${m.byteUnits[unit]}`;
}

// A percent as the server gives one, of one core for CPU, written the English way, with no
// space before the sign.
export const formatPercent = (percent: number) => `${PERCENT.format(percent)}%`;

export const formatCount = (count: number) => COUNT.format(count);

// How long ago something changed, in the largest unit of which it is a whole one or more,
// rounded down: 5 min, 2 h, 3 d; under a minute, in seconds, and none below 0, as a clock that
// differs a little could give.
export function formatAge(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const units: [number, string][] = [
    [86400, m.timeUnits.day],
    [3600, m.timeUnits.hour],
    [60, m.timeUnits.minute],
  ];
  for (const [size, unit] of units)
    if (whole >= size) return `${COUNT.format(Math.floor(whole / size))}${NBSP}${unit}`;
  return `${COUNT.format(whole)}${NBSP}${m.timeUnits.second}`;
}

// A moment as a date and a time in UTC, as the audit trail shows one, the same for everyone;
// what cannot be read as one is shown as it is.
export function utcMoment(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toISOString().slice(0, 19).replace("T", " ");
}

// A moment as the time of day in the browser's own time zone, on a 24-hour clock with seconds
// (19:00:00), with no date or zone; what cannot be read as one is shown as it is. The zone is read
// at each call, so the format is made then too.
export function localTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat(LANGUAGE, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

// A time on a chart's axis, in the browser's own time zone: the hour and minute (19:05) for a
// span of a day or less, the month and the day (Oct 19) for a longer one (`days`). The zone is
// read at each call, as localTime's is.
export function chartTime(at: Date, days: boolean): string {
  return new Intl.DateTimeFormat(
    LANGUAGE,
    days
      ? { month: "short", day: "numeric" }
      : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  ).format(at);
}
