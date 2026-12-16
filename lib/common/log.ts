/**
 * Trace output for the per-object and per-shape steps of a render — one line
 * per scene object, per vertex, per face split. A large scene prints tens of
 * thousands of them per render, each formatted and piped to the editor host,
 * so they are off unless the process runs with FLUIDCAD_DEBUG set. Messages a
 * user should see (warnings, one-per-render milestones) go through {@link info}
 * or stay on `console`.
 */
const enabled = typeof process !== 'undefined' && Boolean(process.env?.FLUIDCAD_DEBUG);

export function debug(...args: unknown[]): void {
  if (enabled) {
    info(...args);
  }
}

/**
 * Where the engine's progress lines go, as `FLUIDCAD_LOG` says: `stderr`,
 * `silent` for nowhere, anything else for standard output. Read on every
 * call, so a script may set it after its imports have run and before the
 * engine loads.
 */
function destination(): 'stdout' | 'stderr' | 'silent' {
  const wanted = typeof process !== 'undefined' ? process.env?.FLUIDCAD_LOG : undefined;
  return wanted === 'stderr' || wanted === 'silent' ? wanted : 'stdout';
}

/**
 * A progress line of the engine: a render starting, a file read, what the
 * kernel says while it writes a file. Never a warning or an error, which
 * stay on `console.warn` and `console.error` wherever these go.
 */
export function info(...args: unknown[]): void {
  const to = destination();
  if (to === 'stdout') {
    console.log(...args);
  } else if (to === 'stderr') {
    console.error(...args);
  }
}
