import { DEFAULT_OPTIONS, MAX_TIMEOUT_SECONDS } from './args';
import { COMMAND_FILE, EVIDENCE_FOLDER, FILES_FOLDER, REPLAY_FILE, REPORT_FILE, RUN_MARKER } from './evidence';
import { DRIVE_PORT_BASE_DEFAULT } from './server-plan';
import { STEP_GUIDE } from './steps';

export const EXIT = { passed: 0, failed: 1, usage: 2, environment: 3 } as const;

export const EXAMPLES: readonly string[] = [
  'npm run drive -- open spending expect-text "Green Basket Market" snapshot screenshot spending.png',
  'npm run drive -- --clock 2026-12-11T09:00 open "Monthly check-in" clear "balance for Joint Checking" click "Save Joint Checking balance" expect-text "Enter a number" in "Joint Checking"',
  'npm run drive -- open statement-review click Save x2 expect-no-text "Review transactions" "db SELECT count(*) FROM transactions"',
  'npm run drive -- --keep-going open monthly-check-in resize 1024x700 theme dark expect-no-sideways-scroll expect-contrast "Enter last month\'s balances" screenshot monthly.png full',
  'npm run drive -- --file setup.steps --file check.steps --claim "A balance-only account is asked for at the close"',
  'npm run drive -- --profile empty open /setup snapshot',
  'npm run drive -- features statement',
  'npm run drive -- describe "Monthly check-in"',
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
    ['--out <folder>', `Where the evidence goes. Default: ${EVIDENCE_FOLDER}/<profile>-<last steps file or first open target> in this tree.`],
    ['--file <path>', 'Read steps from a file, one per line; lines starting with # are skipped. Give it more than once to run'],
    ['', 'several files in order as one run (a setup file, then the check). - reads stdin.'],
    ['--claim <sentence>', 'Say what the run sets out to show; it heads the transcript and the evidence page.'],
    ['--keep-going', 'When an expect- step fails, note it and carry on; the run still exits 1 and lists every failed'],
    ['', 'expectation at the end. A step that acts (open, click, fill, type, clear, select, drop) still stops it.'],
    ['--quiet', 'Print only the saved file for snapshot, db and console, not their contents.'],
    [
      '--timeout <seconds>',
      `How long click, fill, type, select, drop and wait-text wait (default ${DEFAULT_OPTIONS.timeoutSeconds}, at most ${MAX_TIMEOUT_SECONDS}).`,
    ],
    ['--video', 'Record a video of the whole run as run.webm in the evidence folder.'],
    ['--headed', 'Show the browser window while the steps run.'],
    ['--keep', 'Leave the dev server running for the next run. Stop it later with: npm run drive -- stop'],
  ]);
  const commands = table([
    ['features [word]', 'List every feature in the map (id, name, route), or the ones whose id, name, route or sidebar label has the word.'],
    ['describe <feature>', 'Show one feature by id, name or sidebar label: route, how a user reaches it, what working looks like, its source.'],
    ['stop', 'Stop the dev servers an earlier --keep run left running in this tree.'],
    ['help', 'Show this text.'],
  ]);
  return [
    'Cairn drive: run Cairn in the browser shim, step by step, and keep the evidence.',
    '',
    'Usage:',
    '  npm run drive -- [flags] <step> [<step> ...]',
    '  npm run drive -- features [word] | describe <feature> | stop | help',
    '',
    'Each step starts with its name. Point at things by their accessible names and labels, as',
    'snapshot prints them. A name matches exactly first, then in any case, then by how it starts,',
    'then anywhere inside; an open dialog is searched first, then the main area, then the sidebar.',
    'When several things share a name, #2 picks the second in page order: click "View schedule" #2.',
    'Quote a whole step, or one argument, when it holds spaces that matter or a word that is also',
    'a step name: "click Open console", or fill "Monthly budget" 500. A word one letter away from a',
    'step name (clik) is refused as a misspelt step; quote the whole step if it is meant as text.',
    '',
    'Regions:',
    '  A step that points at something can end with in and a region name in quotes:',
    '  expect-text "Enter a number" in "Joint Checking", click Save in "Sample Home", snapshot in "Partner Savings".',
    '  On the command line the word in and the argument after it work the same way.',
    '  The rule: a region is a dialog, table row, list item, section, navigation, form, group,',
    '  details, table, list or alert, or a card (any other box with a border on all four sides). It',
    '  is named by its accessible name, by one of its first three lines of text, or by those lines',
    '  read together: exactly, then in any case, then by how they start. When named boxes nest, a',
    '  section or dialog keeps the card that heads it; otherwise the inner box wins, unless the outer',
    '  one is named by its first line and the inner one matches only more loosely. If two separate',
    '  boxes are left, the step fails and lists them. While a modal dialog is open, only it is',
    '  searched. The result names the region it used.',
    '  Text checks match visible text, accessible labels and any one line snapshot prints, so text',
    '  that crosses elements on one printed line can be checked.',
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
    '  household each time. Waits double when the machine is above the e2e load guard\'s soft',
    '  line (e2e/load-guard.ts); the driver never refuses to run because of load.',
    '',
    'Opening:',
    '  open <feature> starts that feature on a clean app: storage is cleared, the profile is',
    '  seeded again, the map reaches the feature and checks it looks right. It takes the id, the',
    '  name the list prints, or the sidebar label. open /route moves inside the running app and',
    '  keeps what earlier steps did, so a change made on one page can be checked on another.',
    '  Use the reload step to test what survives a reload.',
    '',
    'Evidence:',
    `  A run empties its folder and refills it: ${REPORT_FILE} (one page to review the run: the claim,`,
    `  each step with what it did and saw, screenshots inline, failures marked), transcript.txt,`,
    `  ${RUN_MARKER}, ${COMMAND_FILE} (the full command), ${REPLAY_FILE} (the steps, ready to replay),`,
    `  ${FILES_FOLDER}/ (a copy of every file handed to drop), NN-snapshot.txt, NN-db.json, NN-console.txt,`,
    '  your screenshots, run.webm, and failure-step-NN.png and .txt when a step fails.',
    '  Paths on the command line are read from where you ran the command; paths in a steps file',
    '  are read from that file\'s own folder.',
    '',
    'Exit codes:',
    `  ${EXIT.passed} every step passed, ${EXIT.failed} a step failed, ${EXIT.usage} the command or a step is written wrongly,`,
    `  ${EXIT.environment} the dev server or the browser could not start.`,
    '',
    'Examples:',
    ...EXAMPLES.map((e) => `  ${e}`),
    '',
    'The driver checks itself with: npm run test:drive (about 12 minutes, on ports 1832 and 1833; nothing is left running).',
  ].join('\n');
}
