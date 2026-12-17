import { Option } from 'commander';
import { resolve } from 'path';

// The project flag the commands share, and the numeric flags they read.

/**
 * `--project <path>`: the project a command works on. Its description says
 * what it defaults to, which is the current directory for every command.
 */
export function projectOption(description = 'Project directory (defaults to cwd)') {
  return new Option('--project <path>', description);
}

/**
 * `-w, --workspace <path>`, the name `--project` had through 0.1.0. Scripts
 * written against it keep working, but help no longer lists it.
 */
export function workspaceOption() {
  return new Option('-w, --workspace <path>').hideHelp();
}

/** The project the flags name, absolute: `--project`, else the old `--workspace`, else the current directory. */
export function projectDirectory(opts) {
  return resolve(opts.project ?? opts.workspace ?? process.cwd());
}

// Reading the numeric flags: each reader returns undefined for a flag that
// was not given and throws one line naming a value it cannot use.

/** `--timeout <sec>` in milliseconds; 60 seconds when the flag is absent. */
export function parseTimeout(value) {
  const seconds = parseNumberOption(value, '--timeout', { min: 0, exclusive: true }) ?? 60;
  return seconds * 1000;
}

export function parseNumberOption(value, flag, { min, exclusive = false } = {}) {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${flag} "${value}": expected a number.`);
  }
  if (min !== undefined && (exclusive ? parsed <= min : parsed < min)) {
    throw new Error(`Invalid ${flag} "${value}": expected a number ${exclusive ? 'greater than' : 'of at least'} ${min}.`);
  }
  return parsed;
}

export function parseIntegerOption(value, flag, { min, max } = {}) {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    throw new Error(`Invalid ${flag} "${value}": expected a whole number.`);
  }
  if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
    throw new Error(`Invalid ${flag} "${value}": expected a whole number between ${min} and ${max}.`);
  }
  return parsed;
}
