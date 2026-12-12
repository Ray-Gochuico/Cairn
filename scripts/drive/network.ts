import { escapeRegex } from './locate';

export interface OutsideHost {
  host: string;
  count: number;
}

export interface NetworkSummary {
  mode: 'blocked' | 'allowed';
  origin: string;
  outside: OutsideHost[];
}

export const BLOCKED_BY_DRIVER = /net::ERR_BLOCKED_BY_CLIENT/;

export function outsideMatcher(baseUrl: string): RegExp {
  const origin = new URL(baseUrl).origin;
  return new RegExp(`^(?!${escapeRegex(origin)}(?:[/?#]|$))https?://`);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function networkLine(summary: NetworkSummary): string {
  const total = summary.outside.reduce((sum, o) => sum + o.count, 0);
  const hosts = summary.outside.map((o) => `${o.host} ${o.count}`).join(', ');
  if (summary.mode === 'allowed') {
    if (total === 0) return 'no request went to an outside host, though --allow-network would have let them through';
    return `let ${plural(total, 'request')} to ${plural(summary.outside.length, 'outside host')} through (${hosts}), because of --allow-network`;
  }
  if (total === 0) return `no request went to an outside host; only ${summary.origin} was reachable`;
  return `blocked ${plural(total, 'request')} to ${plural(summary.outside.length, 'outside host')} (${hosts}); only ${summary.origin} was reachable. Let them through with --allow-network.`;
}
