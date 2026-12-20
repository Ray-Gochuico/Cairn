import { describe, expect, it } from 'vitest';
import { appConsole, firstSeen, formatConsole, isShimNoise, leftOut, leftOutText, type ConsoleEntry } from '../../scripts/drive/console-noise';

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

  it('drops each stub line the browser shim logs where the packaged app opens a dialog, a folder or a path, by its own pattern', () => {
    const lines = [
      '[browser-shim/dialog] directory picker stubbed → /Users/you/Documents/Finance Statements',
      '[browser-shim/dialog] save dialog stubbed → /Users/you/Downloads/cairn-export.csv',
      '[browser-shim/opener] openPath not supported in browser: /Users/you/Documents/Finance Statements',
      '[browser-shim/opener] revealItemInDir not supported in browser: /Users/you/Documents/Finance Statements/2026-11.pdf',
      '[browser-shim/http] passing through to native fetch (CORS will apply): https://example.com/rates.json',
      '[browser-shim/api/path] appDataDir stubbed → /Users/you/Library/Application Support/com.raymondgochuico.cairn',
      '[browser-shim/api/path] appConfigDir stubbed → /Users/you/Library/Application Support/com.raymondgochuico.cairn',
    ];
    for (const text of lines) expect(isShimNoise(entry({ level: 'warning', text })), text).toBe(true);
  });

  it('keeps a stub line that comes as an error or as a page error, since the shim only ever warns with it', () => {
    const lines = [
      '[browser-shim/fs] writeFile is a no-op in browser mode. Statements archive will not write to disk.',
      '[browser-shim/api/core] invoke not available in browser mode: backup_now {}',
      '[browser-shim/dialog] directory picker stubbed → /Users/you/Documents/Finance Statements',
      '[browser-shim/dialog] save dialog stubbed → /Users/you/Downloads/cairn-export.csv',
      '[browser-shim/opener] openPath not supported in browser: /Users/you/Documents/Finance Statements',
      '[browser-shim/opener] revealItemInDir not supported in browser: /Users/you/Documents/Finance Statements/2026-11.pdf',
      '[browser-shim/http] passing through to native fetch (CORS will apply): https://example.com/rates.json',
      '[browser-shim/api/path] appDataDir stubbed → /Users/you/Library/Application Support/com.raymondgochuico.cairn',
      '[browser-shim/api/path] appConfigDir stubbed → /Users/you/Library/Application Support/com.raymondgochuico.cairn',
    ];
    for (const text of lines) {
      expect(isShimNoise(entry({ level: 'warning', text })), text).toBe(true);
      expect(isShimNoise(entry({ level: 'error', text })), text).toBe(false);
      expect(isShimNoise(entry({ level: 'pageerror', text })), text).toBe(false);
    }
    const asError = lines.map((text) => entry({ level: 'error', text }));
    expect(leftOut(asError)).toBe(0);
    expect(formatConsole(appConsole(asError))).toEqual(lines.map((text) => `error: ${text}`));
  });

  it('drops a stub line only where it starts the text, and never the whole browser-shim family', () => {
    expect(isShimNoise(entry({ level: 'warning', text: 'Saving failed after [browser-shim/dialog] directory picker stubbed → /x' }))).toBe(false);
    expect(isShimNoise(entry({ level: 'warning', text: '[browser-shim/dialog] open dialog stubbed → /x' }))).toBe(false);
    expect(isShimNoise(entry({ level: 'warning', text: '[browser-shim/api/path] homeDir stubbed → /x' }))).toBe(false);
    expect(isShimNoise(entry({ level: 'warning', text: '[browser-shim/notification] Saved' }))).toBe(false);
  });

  it('keeps the two lines that say the saved database did not load or will not survive a reload', () => {
    expect(isShimNoise(entry({ level: 'warning', text: '[browser-shim/sql] IDB load failed; starting fresh: QuotaExceededError' }))).toBe(false);
    expect(isShimNoise(entry({ level: 'warning', text: '[browser-shim/sql] IDB persist failed; data will not survive reload: QuotaExceededError' }))).toBe(false);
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

describe('leftOut and firstSeen', () => {
  it('counts the lines left out as known shim noise, warnings and errors alike, and says so in words', () => {
    const entries = [
      entry({ level: 'warning', text: '[browser-shim/api/path] appDataDir stubbed → /x' }),
      entry({ level: 'warning', text: 'a real warning' }),
      entry({ text: 'Failed to load resource: net::ERR_FAILED', url: 'https://query2.finance.yahoo.com/v8/finance/chart/BND' }),
      entry({ level: 'warning', text: '[browser-shim/sql] IDB persist failed; data will not survive reload' }),
    ];
    expect(leftOut(entries)).toBe(2);
    expect(leftOutText(2)).toBe('2 lines of known shim noise left out');
    expect(leftOutText(1)).toBe('1 line of known shim noise left out');
    expect(leftOutText(0)).toBe('0 lines of known shim noise left out');
  });

  it('prints each distinct line once with its count, as console does, and the address where it first came', () => {
    const chart = 'The width(0) and height(0) of chart should be greater than 0';
    const lines = firstSeen([
      entry({ level: 'warning', text: chart, at: '/what-if' }),
      entry({ level: 'warning', text: 'Another warning', at: '/what-if?tab=2' }),
      entry({ level: 'warning', text: chart, at: '/spending' }),
    ]);
    expect(lines).toEqual([`warning (2 times): ${chart} (first at /what-if)`, 'warning: Another warning (first at /what-if?tab=2)']);
    expect(firstSeen([entry({ level: 'warning', text: 'No address' })])).toEqual(['warning: No address']);
  });
});
