import { describe, expect, it } from 'vitest';
import { parseLocalClock } from '../../scripts/drive/clock';

describe('parseLocalClock', () => {
  it('reads a local date and time to the minute or second', () => {
    const minute = parseLocalClock('2026-12-11T09:30');
    expect(minute.ok && minute.date.getTime()).toBe(new Date(2026, 11, 11, 9, 30, 0).getTime());
    const second = parseLocalClock('2026-03-01T23:59:58');
    expect(second.ok && second.date.getTime()).toBe(new Date(2026, 2, 1, 23, 59, 58).getTime());
  });

  it('reads a bare date as local noon, so a time zone cannot move it to another day', () => {
    const day = parseLocalClock('2026-12-01');
    expect(day.ok && day.date.getTime()).toBe(new Date(2026, 11, 1, 12, 0, 0).getTime());
  });

  it('refuses a zone or offset and says how to write a local time', () => {
    for (const text of ['2026-12-11T09:00Z', '2026-12-11T09:00:00+05:00', '2026-12-11T09:00:00.000Z']) {
      const parsed = parseLocalClock(text);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toMatch(/local time[\s\S]*2026-12-11T09:00/);
    }
  });

  it('refuses dates that do not exist and text that is not a date', () => {
    for (const text of ['2026-02-30', '2026-13-01T10:00', '2026-12-11T25:00', 'tomorrow', '12/11/2026']) {
      const parsed = parseLocalClock(text);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toMatch(/--clock/);
    }
  });
});
