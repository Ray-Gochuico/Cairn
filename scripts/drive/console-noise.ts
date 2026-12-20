import { KNOWN_NOISE } from '../../e2e/console-guard';

export type ConsoleLevel = 'error' | 'warning' | 'pageerror';

export interface ConsoleEntry {
  level: ConsoleLevel;
  text: string;
  url: string;
  at?: string;
}

export const SHIM_WARNINGS: readonly RegExp[] = [
  /\[browser-shim\/fs\] .+ is a no-op/,
  /\[browser-shim\/api\/core\] invoke not available/,
  /^\[browser-shim\/dialog\] directory picker stubbed/,
  /^\[browser-shim\/dialog\] save dialog stubbed/,
  /^\[browser-shim\/opener\] openPath not supported in browser/,
  /^\[browser-shim\/opener\] revealItemInDir not supported in browser/,
  /^\[browser-shim\/http\] passing through to native fetch/,
  /^\[browser-shim\/api\/path\] appDataDir stubbed/,
  /^\[browser-shim\/api\/path\] appConfigDir stubbed/,
];

export function isShimNoise(entry: ConsoleEntry): boolean {
  const withUrl = `${entry.text} ${entry.url}`;
  const patterns = entry.level === 'warning' ? [...KNOWN_NOISE, ...SHIM_WARNINGS] : KNOWN_NOISE;
  return patterns.some((pattern) => pattern.test(withUrl));
}

export function appConsole(entries: readonly ConsoleEntry[]): ConsoleEntry[] {
  return entries.filter((entry) => !isShimNoise(entry));
}

export function leftOut(entries: readonly ConsoleEntry[]): number {
  return entries.filter(isShimNoise).length;
}

export function leftOutText(count: number): string {
  return `${count} ${count === 1 ? 'line' : 'lines'} of known shim noise left out`;
}

export function formatConsole(entries: readonly ConsoleEntry[]): string[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const line = `${entry.level}: ${entry.text}`;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].map(([line, count]) => (count === 1 ? line : line.replace(/^(\w+):/, `$1 (${count} times):`)));
}

export function firstSeen(entries: readonly ConsoleEntry[]): string[] {
  const first = new Map<string, string | undefined>();
  for (const entry of entries) {
    const line = `${entry.level}: ${entry.text}`;
    if (!first.has(line)) first.set(line, entry.at);
  }
  const at = [...first.values()];
  return formatConsole(entries).map((line, i) => (at[i] === undefined ? line : `${line} (first at ${at[i]})`));
}
