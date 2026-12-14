// Reading the numeric flags the commands share. Each reader returns undefined
// for a flag that was not given and throws one line naming a value it cannot
// use.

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
