import { escapeRegex } from './locate';

export interface OutsideHost {
  host: string;
  count: number;
  sockets?: number;
}

export interface NetworkSummary {
  mode: 'blocked' | 'allowed';
  origin: string;
  outside: OutsideHost[];
  unblocked?: OutsideHost[];
}

export const BLOCKED_BY_DRIVER = /net::ERR_BLOCKED_BY_CLIENT/;

export function outsideMatcher(baseUrl: string): RegExp {
  const origin = new URL(baseUrl).origin;
  return new RegExp(`^(?!${escapeRegex(origin)}(?:[/?#]|$))https?://`);
}

export function outsideSocket(baseUrl: string): (url: URL) => boolean {
  const origin = new URL(baseUrl).origin;
  const httpScheme: Record<string, string> = { 'ws:': 'http:', 'wss:': 'https:' };
  return (url) => `${httpScheme[url.protocol] ?? url.protocol}//${url.host}` !== origin;
}

export const WATCHED = 'the page, its frames and their dedicated workers';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const socketText = (o: OutsideHost) => (o.sockets === undefined ? '' : o.sockets === 1 ? ', a WebSocket' : `, ${o.sockets} of them WebSockets`);

export function networkLine(summary: NetworkSummary): string {
  const total = summary.outside.reduce((sum, o) => sum + o.count, 0);
  const hosts = summary.outside.map((o) => `${o.host} ${o.count}${socketText(o)}`).join('; ');
  if (summary.mode === 'allowed') {
    if (total === 0) return 'no request or WebSocket went to an outside host from the page, its frames or their dedicated workers, though --allow-network would have let them through';
    return `let ${plural(total, 'request')} from ${WATCHED} to ${plural(summary.outside.length, 'outside host')} through (${hosts}), because of --allow-network`;
  }
  const unblocked = summary.unblocked ?? [];
  const leaked = unblocked.reduce((sum, o) => sum + o.count, 0);
  const apart = leaked === 0 ? '' : `apart from ${plural(leaked, 'WebSocket')} the driver could not block (${unblocked.map((o) => `${o.host} ${o.count}`).join('; ')}; a WebSocket a dedicated worker opens is out of its reach), `;
  const guarded = `${apart}only http, https and WebSocket connections to ${summary.origin} were let through from ${WATCHED}`;
  if (total === 0) return `${leaked === 0 ? 'no request or WebSocket went to an outside host' : 'nothing to an outside host was blocked'}; ${guarded}`;
  return `blocked ${plural(total, 'request')} to ${plural(summary.outside.length, 'outside host')} (${hosts}); ${guarded}. Let them through with --allow-network.`;
}
