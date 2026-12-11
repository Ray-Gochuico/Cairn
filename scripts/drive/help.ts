import { DEFAULT_OPTIONS, MAX_TIMEOUT_SECONDS } from './args';
import { EVIDENCE_FOLDER, RUN_MARKER } from './evidence';
import { DRIVE_PORT_BASE_DEFAULT } from './server-plan';
import { STEP_GUIDE } from './steps';

export const EXIT = { passed: 0, failed: 1, usage: 2, environment: 3 } as const;

export const EXAMPLES: readonly string[] = [
  'npm run drive -- open spending expect-text "Green Basket Market" snapshot screenshot spending.png',
  'npm run drive -- --clock 2026-12-11T09:00 open monthly-check-in snapshot',
  'npm run drive -- --profile empty open /setup snapshot',
  'npm run drive -- open net-worth "db SELECT name, type FROM accounts" console',
  'npm run drive -- --keep --video open what-if resize 390x844 theme dark screenshot what-if-dark.png',
  'npm run drive -- describe import-review',
];

function table(rows: ReadonlyArray<readonly [string, string]>): string[] {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}

export function usageText(): string {
  const steps = table(STEP_GUIDE.map((g) => [g.usage, g.does] as const));
  const flags = table([
    ['--profile seed|empty', 'seed (the default) is the demo household; empty is a first launch.'],
    ['--clock <local time>', 'Fix the browser clock for reproducible evidence: 2026-12-11T09:00, or 2026-12-11 for noon.'],
    ['--out <folder>', `Where the evidence goes. Default: ${EVIDENCE_FOLDER}/<profile>-<first open target> in this tree.`],
    ['--file <path>', 'Read steps from a file, one per line; lines starting with # are skipped. - reads stdin.'],
    [
      '--timeout <seconds>',
      `How long click, fill, select, drop and wait-text wait (default ${DEFAULT_OPTIONS.timeoutSeconds}, at most ${MAX_TIMEOUT_SECONDS}).`,
    ],
    ['--video', 'Record a video of the whole run as run.webm in the evidence folder.'],
    ['--headed', 'Show the browser window while the steps run.'],
    ['--keep', 'Leave the dev server running for the next run. Stop it later with: npm run drive -- stop'],
  ]);
  const commands = table([
    ['features', 'List every feature in the map: id, name and route.'],
    ['describe <feature id>', 'Show one feature: route, how a user reaches it, what working looks like, its source.'],
    ['stop', 'Stop the dev servers an earlier --keep run left running in this tree.'],
    ['help', 'Show this text.'],
  ]);
  return [
    'Cairn drive: run Cairn in the browser shim, step by step, and keep the evidence.',
    '',
    'Usage:',
    '  npm run drive -- [flags] <step> [<step> ...]',
    '  npm run drive -- features | describe <feature id> | stop | help',
    '',
    'Each step starts with its name. Point at things by their accessible names and labels, as',
    'snapshot prints them. A name matches exactly first, then in any case, then by how it starts,',
    'then anywhere inside; an open dialog is searched first, then the main area, then the sidebar.',
    'When several things share a name, #2 picks the second in page order: click "View schedule" #2.',
    'Quote a whole step, or one argument, when it holds spaces that matter or a word that is also',
    'a step name: "click Open console", or fill "Monthly budget" 500.',
    '',
    'Steps:',
    ...steps,
    '',
    'Flags:',
    ...flags,
    '',
    'Commands:',
    ...commands,
    '',
    'Servers:',
    `  The seed profile runs on port ${DRIVE_PORT_BASE_DEFAULT} and the empty profile on ${DRIVE_PORT_BASE_DEFAULT + 1}; set`,
    '  DRIVE_PORT_BASE to move the pair. The driver starts the server it needs, reuses one it',
    '  started earlier in this tree, and refuses a server from another tree or one it did not',
    '  start. Every run opens a fresh browser, so the seed profile starts from the same demo',
    '  household each time.',
    '',
    'Opening:',
    '  open <feature id> starts that feature on a clean app: storage is cleared, the profile is',
    '  seeded again, the map reaches the feature and checks it looks right. open /route moves',
    '  inside the running app and keeps what earlier steps did, so a change made on one page can',
    '  be checked on another. Use the reload step to test what survives a reload.',
    '',
    'Evidence:',
    `  A run empties its folder and refills it: transcript.txt, ${RUN_MARKER}, NN-snapshot.txt,`,
    '  NN-db.json, NN-console.txt, your screenshots, run.webm, and failure-step-NN.png and .txt',
    '  when a step fails. Paths you give are read from where you ran the command.',
    '',
    'Exit codes:',
    `  ${EXIT.passed} every step passed, ${EXIT.failed} a step failed, ${EXIT.usage} the command or a step is written wrongly,`,
    `  ${EXIT.environment} the dev server or the browser could not start.`,
    '',
    'Examples:',
    ...EXAMPLES.map((e) => `  ${e}`),
    '',
    'The driver checks itself end to end with: npm run test:drive (about two minutes, on ports 1832 and 1833).',
  ].join('\n');
}
