import { describe, expect, it } from 'vitest';
import { networkLine, outsideMatcher, outsideSocket } from '../../scripts/drive/network';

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

describe('outsideSocket', () => {
  const outside = outsideSocket('http://localhost:1822/');

  it('leaves the dev server socket alone and matches a socket to any other origin', () => {
    expect(outside(new URL('ws://localhost:1822/'))).toBe(false);
    expect(outside(new URL('ws://localhost:1822/?token=abc'))).toBe(false);
    expect(outside(new URL('wss://localhost:1822/'))).toBe(true);
    expect(outside(new URL('ws://localhost:18220/'))).toBe(true);
    expect(outside(new URL('ws://127.0.0.1:1822/'))).toBe(true);
    expect(outside(new URL('wss://stream.example.com/prices'))).toBe(true);
  });
});

describe('networkLine', () => {
  it('says what was blocked and that only the dev server was reachable', () => {
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [{ host: 'query1.finance.yahoo.com', count: 6 }, { host: 'fonts.example.com', count: 1 }] })).toBe(
      'blocked 7 requests to 2 outside hosts (query1.finance.yahoo.com 6; fonts.example.com 1); only http, https and WebSocket connections to http://localhost:1822 were let through from the page, its frames and their dedicated workers. Let them through with --allow-network.',
    );
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [] })).toBe(
      'no request or WebSocket went to an outside host; only http, https and WebSocket connections to http://localhost:1822 were let through from the page, its frames and their dedicated workers',
    );
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [{ host: 'chat.example.com', count: 3, sockets: 2 }] })).toBe(
      'blocked 3 requests to 1 outside host (chat.example.com 3, 2 of them WebSockets); only http, https and WebSocket connections to http://localhost:1822 were let through from the page, its frames and their dedicated workers. Let them through with --allow-network.',
    );
  });

  it('names WebSockets the driver could not block instead of saying only the dev server was reached', () => {
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [], unblocked: [{ host: '127.0.0.1:47611', count: 2, sockets: 2 }] })).toBe(
      'nothing to an outside host was blocked; apart from 2 WebSockets the driver could not block (127.0.0.1:47611 2; a WebSocket a dedicated worker opens is out of its reach), only http, https and WebSocket connections to http://localhost:1822 were let through from the page, its frames and their dedicated workers',
    );
    expect(networkLine({ mode: 'blocked', origin: 'http://localhost:1822', outside: [{ host: 'chat.example.com', count: 1, sockets: 1 }], unblocked: [{ host: 'chat.example.com', count: 1, sockets: 1 }] })).toBe(
      'blocked 1 request to 1 outside host (chat.example.com 1, a WebSocket); apart from 1 WebSocket the driver could not block (chat.example.com 1; a WebSocket a dedicated worker opens is out of its reach), only http, https and WebSocket connections to http://localhost:1822 were let through from the page, its frames and their dedicated workers. Let them through with --allow-network.',
    );
  });

  it('says what was let through with --allow-network', () => {
    expect(networkLine({ mode: 'allowed', origin: 'http://localhost:1822', outside: [] })).toBe(
      'no request or WebSocket went to an outside host from the page, its frames or their dedicated workers, though --allow-network would have let them through',
    );
    expect(networkLine({ mode: 'allowed', origin: 'http://localhost:1822', outside: [{ host: 'query1.finance.yahoo.com', count: 2 }] })).toBe(
      'let 2 requests from the page, its frames and their dedicated workers to 1 outside host through (query1.finance.yahoo.com 2), because of --allow-network',
    );
  });
});
