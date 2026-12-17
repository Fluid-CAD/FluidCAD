import {
  EXIT_COMMAND_FAILED,
  INTERFERE_HELP,
  exitCodeForReport,
  formatInterferenceReport,
  isInterferenceReport,
  parseInterfereOptions,
} from '../lib/interfere.js';
import { postJson, withServer } from '../lib/server-client.js';
import { projectOption, workspaceOption } from '../lib/options.js';

/**
 * `fluidcad interfere` — the interference check of `POST /api/interfere` from
 * a terminal. Against a running server the scene it already serves is the one
 * checked; with nothing running the CLI forks a server, renders the entry
 * file, checks, and reaps it.
 *
 * The exit code is the verdict, so a script can tell a clash (1) from a
 * command that never reached one (2).
 */

/** How the shared server resolution words its messages for this command. */
const INTERFERE_TASK = { verb: 'check', doing: 'checking' };

export function registerInterfereCommand(program) {
  program
    .command('interfere')
    .description('Check the model for parts or assembly instances that occupy the same space')
    .addOption(projectOption('project directory (defaults to cwd)'))
    .addOption(workspaceOption())
    .option('-e, --entry <file>', 'entry model file: .part.js, .assembly.js or .fluid.js (auto-detected if only one exists)')
    .option('-p, --port <port>', 'check the scene of the running server on this port instead of discovering one')
    .option('--timeout <sec>', 'seconds to wait for the server to come up', '60')
    .option('--tolerance <volume>', 'smallest shared volume that counts as a clash, in document units cubed (default: 1 mm³)')
    .option('--instances <ids...>', 'assembly instances to check: one against every other instance, several among themselves')
    .option('--shapes <ids...>', 'shape ids to check among themselves')
    .option('--json', 'print the report as JSON on stdout')
    .addHelpText('after', INTERFERE_HELP)
    // A flag commander itself refuses is a failed command, not a clash.
    .exitOverride((err) => process.exit(err.exitCode === 0 ? 0 : EXIT_COMMAND_FAILED))
    .action(runner(runInterfere));
}

/**
 * Every failure reaches the user as one line on stderr, never a stack trace.
 * The `await` matters: flag validation throws before the command returns a
 * promise.
 */
function runner(fn) {
  return async (opts) => {
    try {
      await fn(opts);
    } catch (err) {
      console.error(err?.message ?? err);
      process.exit(EXIT_COMMAND_FAILED);
    }
  };
}

async function runInterfere(opts) {
  // The flags are settled before anything is spawned.
  const { body, json } = parseInterfereOptions(opts);

  await withServer(opts, INTERFERE_TASK, async (ctx) => {
    const result = await postJson(ctx.port, '/api/interfere', body);
    if (!result.ok) {
      throw new Error(`Interference check refused: ${refusal(result)}`);
    }
    const report = result.body;
    if (!isInterferenceReport(report)) {
      throw new Error('Interference check failed: the server did not answer with a report.');
    }

    console.log(json ? JSON.stringify(report, null, 2) : formatInterferenceReport(report));
    process.exitCode = exitCodeForReport(report);
  });
}

/** The server's `{ error }` message, or what it sent in its place. */
function refusal(result) {
  if (typeof result.body?.error === 'string') {
    return result.body.error;
  }
  return result.text.slice(0, 300) || `HTTP ${result.status}`;
}
