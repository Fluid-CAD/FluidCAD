import { parseNumberOption } from './options.js';

// `fluidcad interfere`: its flags as the body of `POST /api/interfere`, the
// report as lines for a terminal, and the exit code a report maps to. None
// of it talks to a server.

/** Exit codes of `fluidcad interfere`. */
export const EXIT_CLEAR = 0;
export const EXIT_INTERFERENCE = 1;
export const EXIT_COMMAND_FAILED = 2;

/**
 * The request body and output mode the flags ask for. Throws one line naming
 * a flag it cannot use.
 */
export function parseInterfereOptions(opts) {
  const body = {};

  const tolerance = parseTolerance(opts.tolerance);
  if (tolerance !== undefined) {
    body.tolerance = tolerance;
  }
  const instanceIds = parseIdList(opts.instances, '--instances');
  if (instanceIds) {
    body.instanceIds = instanceIds;
  }
  const shapeIds = parseIdList(opts.shapes, '--shapes');
  if (shapeIds) {
    body.shapeIds = shapeIds;
  }

  return { body, json: opts.json === true };
}

function parseTolerance(value) {
  // Number('') is 0, which would turn an empty flag into "any shared volume".
  if (value !== undefined && String(value).trim() === '') {
    throw new Error('Invalid --tolerance "": expected a number.');
  }
  return parseNumberOption(value, '--tolerance', { min: 0 });
}

/** Ids given space separated, comma separated, or both. */
function parseIdList(value, flag) {
  if (value === undefined) {
    return undefined;
  }
  const ids = (Array.isArray(value) ? value : [value])
    .flatMap((entry) => String(entry).split(','))
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (ids.length === 0) {
    throw new Error(`Invalid ${flag}: expected at least one id.`);
  }
  return [...new Set(ids)];
}

/**
 * The report a 200 reply carries. Anything else in the body means the server
 * on the other end is not answering as `/api/interfere` does.
 */
export function isInterferenceReport(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.ok === 'boolean' &&
    Array.isArray(value.clashes) &&
    Array.isArray(value.intraPart) &&
    Array.isArray(value.failed)
  );
}

/** 0 for a report that passed; 1 for clashes, failed pairs or no verdict. */
export function exitCodeForReport(report) {
  return report.ok === true ? EXIT_CLEAR : EXIT_INTERFERENCE;
}

/**
 * One body of a pair, named for a reader: `Pin (pin-1)` for an assembly
 * instance, `Bracket / Extrude 2` for a body of a part, and the feature with
 * its shape id for a body outside any part.
 */
export function formatBodyLabel(body) {
  if (body.instanceId) {
    return `${body.part ?? body.sceneObjectName} (${body.instanceId})`;
  }
  if (body.part) {
    return body.sceneObjectName && body.sceneObjectName !== body.part
      ? `${body.part} / ${body.sceneObjectName}`
      : body.part;
  }
  return `${body.sceneObjectName} (${body.shapeId})`;
}

/** A volume at six significant digits, without the float noise past them. */
export function formatVolume(volume) {
  return String(Number(volume.toPrecision(6)));
}

/** A `SceneInterferenceReport` as the lines `fluidcad interfere` prints. */
export function formatInterferenceReport(report) {
  const cubed = `${report.unit}³`;
  const scope =
    `${count(report.bodies, 'body', 'bodies')} in ${count(report.units, 'part or instance', 'parts or instances')}, ` +
    `${count(report.checked, 'pair', 'pairs')} checked, tolerance ${formatVolume(report.tolerance)} ${cubed}`;
  const pairLine = (pair) => `  ${formatBodyLabel(pair.a)} <-> ${formatBodyLabel(pair.b)}`;
  const byVolume = (pairs) => [...pairs].sort((a, b) => b.volume - a.volume);
  const lines = [];

  if (report.ok) {
    lines.push(`No interference (${scope}).`);
  }
  if (report.clashes.length > 0) {
    lines.push(`Interference: ${count(report.clashes.length, 'clash', 'clashes')} (${scope}).`);
    for (const pair of byVolume(report.clashes)) {
      lines.push(`${pairLine(pair)}: ${formatVolume(pair.volume)} ${cubed}`);
    }
  }
  if (report.failed.length > 0) {
    lines.push(`Check failed: ${count(report.failed.length, 'pair', 'pairs')} could not be compared.`);
    for (const failure of report.failed) {
      lines.push(`${pairLine(failure)}: ${failure.message}`);
    }
  }
  if (report.inconclusive) {
    lines.push(`Inconclusive: ${report.inconclusive}.`);
  }
  if (lines.length === 0) {
    lines.push(`The check did not pass (${scope}).`);
  }
  if (report.intraPart.length > 0) {
    lines.push(
      `Overlaps inside one part: ${report.intraPart.length} (information, not counted as clashes).`,
    );
    for (const pair of byVolume(report.intraPart)) {
      lines.push(`${pairLine(pair)}: ${formatVolume(pair.volume)} ${cubed}`);
    }
  }

  return lines.join('\n');
}

function count(n, singular, plural) {
  return `${n} ${n === 1 ? singular : plural}`;
}

export const INTERFERE_HELP = `
Exit codes:
  0  no clash: every pair was compared and none shares more than the tolerance
  1  clashes were found, a pair could not be compared, or the check was
     inconclusive (fewer than two parts to compare)
  2  the command failed: a flag it cannot use, a server that did not start,
     a model that did not render, or a check the server refused

Examples:
  fluidcad interfere
  fluidcad interfere -e enclosure.assembly.js --tolerance 0.01
  fluidcad interfere --instances inst-0,inst-1
  fluidcad interfere --json > interference.json`;
