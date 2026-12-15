import { KNOWN_NOISE } from '../../e2e/console-guard';

export type ConsoleLevel = 'error' | 'warning' | 'pageerror';

export interface ConsoleEntry {
  level: ConsoleLevel;
  text: string;
  url: string;
}

export const SHIM_NOISE: readonly RegExp[] = [
  ...KNOWN_NOISE,
  /\[browser-shim\/fs\] .+ is a no-op/,
  /\[browser-shim\/api\/core\] invoke not available/,
];

export function isShimNoise(entry: ConsoleEntry): boolean {
  const withUrl = `${entry.text} ${entry.url}`;
  return SHIM_NOISE.some((pattern) => pattern.test(withUrl));
}

export function appConsole(entries: readonly ConsoleEntry[]): ConsoleEntry[] {
  return entries.filter((entry) => !isShimNoise(entry));
}

export function formatConsole(entries: readonly ConsoleEntry[]): string[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const line = `${entry.level}: ${entry.text}`;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].map(([line, count]) => (count === 1 ? line : line.replace(/^(\w+):/, `$1 (${count} times):`)));
}
