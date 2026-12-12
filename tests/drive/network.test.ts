import { describe, expect, it } from 'vitest';
import { networkLine, outsideMatcher } from '../../scripts/drive/network';

describe('outsideMatcher', () => {
  const outside = outsideMatcher('http://localhost:1822/');

  it('matches every http request that does not go to the dev server itself', () => {
    expect(outside.test('https://query1.finance.yahoo.com/v8/finance/chart/VTI')).toBe(true);
    expect(outside.test('http://localhost:18220/')).toBe(true);
    expect(outside.test('http://127.0.0.1:1822/')).toBe(true);
    expect(outside.test('https://localhost:1822/')).toBe(true);
  });

  it('leaves the dev server and non-network addresses alone', () => {
    expect(outside.test('http://localhost:1822/')).toBe(false);
    expect(outside.test('http://localhost:1822/src/main.tsx')).toBe(false);
    expect(outside.test('http://localhost:1822?x=1')).toBe(false);
    expect(outside.test('data:image/png;base64,AAAA')).toBe(false);
    expect(outside.test('blob:http://localhost:1822/abc')).toBe(false);
  });
});

describe('networkLine', () => {
  it('says what was blocked and that only the dev server was reachable', () => {
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [{ host: 'query1.finance.yahoo.com', count: 6 }, { host: 'fonts.example.com', count: 1 }] })).toBe(
      'blocked 7 requests to 2 outside hosts (query1.finance.yahoo.com 6, fonts.example.com 1); only http://localhost:1822 was reachable. Let them through with --allow-network.',
    );
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [] })).toBe('no request went to an outside host; only http://localhost:1822 was reachable');
  });

  it('says what was let through with --allow-network', () => {
    expect(networkLine({ mode: 'allowed', origin: 'http://localhost:1822', outside: [{ host: 'query1.finance.yahoo.com', count: 2 }] })).toBe(
      'let 2 requests to 1 outside host through (query1.finance.yahoo.com 2), because of --allow-network',
    );
  });
});
