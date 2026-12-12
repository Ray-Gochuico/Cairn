import { parseDriveArgs } from './args';
import { describeByQuery, featureList, featureSearch } from './feature-format';
import { EXIT, usageText } from './help';
import { runCommand } from './run';
import { stopExitCode, stopKept } from './server';
import { driveServersFor } from './server-plan';

async function main(argv: readonly string[]): Promise<number> {
  const command = parseDriveArgs(argv);
  switch (command.kind) {
    case 'help':
      process.stdout.write(`${usageText()}\n`);
      return EXIT.passed;
    case 'usage-error':
      process.stderr.write(`${command.message}\n`);
      return EXIT.usage;
    case 'features':
      process.stdout.write(`${command.query === null ? featureList() : featureSearch(command.query)}\n`);
      return EXIT.passed;
    case 'describe': {
      const described = describeByQuery(command.query);
      if (!described.ok) {
        process.stderr.write(`${described.error}\n`);
        return EXIT.usage;
      }
      process.stdout.write(`${described.text}\n`);
      return EXIT.passed;
    }
    case 'stop': {
      const servers = driveServersFor(process.env);
      if (!servers.ok) {
        process.stderr.write(`${servers.error}\n`);
        return EXIT.usage;
      }
      const results = [];
      for (const server of [servers.seed, servers.empty]) {
        const result = await stopKept(server);
        process.stdout.write(`${result.text}\n`);
        results.push(result);
      }
      return stopExitCode(results);
    }
    case 'run':
      return runCommand(command.options, command.args, argv);
  }
}

let settled = false;
process.exitCode = EXIT.environment;
process.on('exit', (code) => {
  if (!settled && code !== EXIT.interrupted) {
    process.stderr.write(`The driver ended before its run finished, so it exits ${code}; drive-run.json may still say running. Run it again; if this repeats, the driver itself needs a fix in scripts/drive.\n`);
  }
});

main(process.argv.slice(2)).then(
  (code) => {
    settled = true;
    process.exitCode = code;
  },
  (error: unknown) => {
    settled = true;
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`The driver stopped on an unexpected problem:\n${message}\nRun it again; if this repeats, the driver itself needs a fix in scripts/drive.\n`);
    process.exitCode = EXIT.environment;
  },
);
