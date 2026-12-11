export type ClockParse = { ok: true; date: Date } | { ok: false; error: string };

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/;

const EXAMPLE = 'such as --clock 2026-12-11T09:00 or --clock 2026-12-11';

export function parseLocalClock(text: string): ClockParse {
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(text) && text.includes('T')) {
    return {
      ok: false,
      error: `--clock takes a local time without a zone or offset, ${EXAMPLE} (got "${text}"). The browser uses this machine's time zone.`,
    };
  }
  const match = text.match(LOCAL);
  if (!match) {
    return { ok: false, error: `--clock takes a local date or date and time, ${EXAMPLE} (got "${text}").` };
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const timed = match[4] !== undefined;
  const hour = timed ? Number(match[4]) : 12;
  const minute = timed ? Number(match[5]) : 0;
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const date = new Date(year, month - 1, day, hour, minute, second);
  const real =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute &&
    date.getSeconds() === second;
  if (!real) {
    return { ok: false, error: `--clock names a date or time that does not exist: "${text}". Give a real one, ${EXAMPLE}.` };
  }
  return { ok: true, date };
}
