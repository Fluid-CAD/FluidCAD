// What the location fixtures call: each call notes its own stack. A plain
// `.js` file, so the first script frame of that stack is the call's.
export const sites = [];

export function at(label, ...rest) {
  // As the engine's `StackFrames.capture` does; only V8 and WebKit have the limit.
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50;
  sites.push([label, new Error().stack]);
  Error.stackTraceLimit = limit;
  return { at: (next, ...more) => at(next, ...more), rest };
}

export class Probe {
  constructor(label) {
    at(label);
  }
}

export function tag(parts) {
  return at(parts[0]);
}

export const alias = { at };

/** Calls `at` through `depth` frames of this file, as nested helpers do. */
export function through(depth, label) {
  return depth === 0 ? at(label) : [through(depth - 1, label)][0];
}
