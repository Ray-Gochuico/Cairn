import { describe, expect, it } from 'vitest';
import { appConsole, formatConsole, isShimNoise, type ConsoleEntry } from '../../scripts/drive/console-noise';

const entry = (over: Partial<ConsoleEntry>): ConsoleEntry => ({ level: 'error', text: '', url: '', ...over });

describe('isShimNoise', () => {
  it('drops the Yahoo CORS lines, matching the url as well as the text', () => {
    expect(
      isShimNoise(
        entry({
          text: "Access to fetch at 'https://query1.finance.yahoo.com/v8/finance/chart/VTI' has been blocked by CORS policy",
        }),
      ),
    ).toBe(true);
    expect(
      isShimNoise(
        entry({ text: 'Failed to load resource: net::ERR_FAILED', url: 'https://query2.finance.yahoo.com/v8/finance/chart/BND' }),
      ),
    ).toBe(true);
  });

  it('drops the browser-shim fs no-op and the missing invoke lines', () => {
    expect(
      isShimNoise(
        entry({
          level: 'warning',
          text: '[browser-shim/fs] writeFile is a no-op in browser mode. Statements archive will not write to disk.',
        }),
      ),
    ).toBe(true);
    expect(
      isShimNoise(entry({ level: 'warning', text: '[browser-shim/api/core] invoke not available in browser mode: backup_now {}' })),
    ).toBe(true);
  });

  it('keeps real errors, including other shim lines and failed loads elsewhere', () => {
    expect(isShimNoise(entry({ text: 'Maximum update depth exceeded' }))).toBe(false);
    expect(isShimNoise(entry({ level: 'pageerror', text: 'TypeError: x is undefined' }))).toBe(false);
    expect(isShimNoise(entry({ text: 'Failed to load resource: net::ERR_FAILED', url: 'http://localhost:1822/src/x.ts' }))).toBe(false);
    expect(isShimNoise(entry({ level: 'warning', text: '[browser-shim/sql] IDB persist failed; data will not survive reload' }))).toBe(
      false,
    );
  });
});

describe('appConsole and formatConsole', () => {
  it('keeps the order of what is left and labels each line with its level', () => {
    const left = appConsole([
      entry({ text: 'first problem' }),
      entry({ level: 'warning', text: '[browser-shim/fs] mkdir is a no-op in browser mode.' }),
      entry({ level: 'pageerror', text: 'second problem' }),
    ]);
    expect(left.map((e) => e.text)).toEqual(['first problem', 'second problem']);
    expect(formatConsole(left)).toEqual(['error: first problem', 'pageerror: second problem']);
  });

  it('prints identical lines once, in first-seen order, with how many times they came', () => {
    const recharts = 'The width(-1) and height(-1) of chart should be greater than 0';
    const lines = formatConsole([
      entry({ level: 'warning', text: recharts }),
      entry({ text: 'one problem' }),
      entry({ level: 'warning', text: recharts }),
      entry({ level: 'warning', text: recharts }),
      entry({ level: 'warning', text: recharts }),
      entry({ level: 'error', text: recharts }),
    ]);
    expect(lines).toEqual([`warning (4 times): ${recharts}`, 'error: one problem', `error: ${recharts}`]);
  });
});
