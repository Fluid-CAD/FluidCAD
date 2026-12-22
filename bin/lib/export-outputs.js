/**
 * `fluidcad export <format> --output <id>`: the engine's outputs from a
 * terminal. An output is a kind of file the engine writes from the model
 * beside its own formats, such as a sheet metal part's flat pattern; the
 * server lists them (`GET /api/outputs`) and runs one (`POST /api/export`
 * with `output`). Here: the flags as that request, the list
 * `--list-outputs` prints, and the older flat pattern body for a server
 * that predates outputs — kept free of I/O so they are testable on their
 * own (`bin/tests/export-outputs.test.ts`).
 */

import { parsePageLength } from './export-drawing.js';

/** The output `--flat` names: `--flat` is `--output flat-pattern`. */
export const FLAT_PATTERN_OUTPUT = 'flat-pattern';

/** The output `--manifest` writes beside the flat patterns: their list, as JSON. */
export const FLAT_MANIFEST_OUTPUT = 'flat-manifest';

/**
 * The flags an output export reads, by option key: where the server is, the
 * file, the output and its options. Any other flag of a format's command is
 * a view, a selection or a mesh setting, and is refused.
 */
const OUTPUT_KEYS = ['project', 'workspace', 'entry', 'out', 'port', 'timeout', 'listOutputs', 'output', 'option', 'input', 'flat', 'layer', 'bendLines', 'manifest', 'slabs'];

/** The longest input an output takes, as JSON in UTF-8 bytes: what the export route takes (`OutputRequests.MAX_INPUT_BYTES`). */
export const MAX_INPUT_BYTES = 1024 * 1024;

/** The outputs `--slabs` goes with: those written from the flat patterns, which take it as their `slabs` argument. */
const SLAB_OUTPUTS = [FLAT_PATTERN_OUTPUT, FLAT_MANIFEST_OUTPUT];

/** The flags that put an SVG on its page: an output with options of these names takes them. */
const PAGE_FLAGS = [['strokeWidth', '--stroke-width'], ['margin', '--margin']];

/**
 * The flags that spell an option of an output by name: `--layer` its layer
 * table, the others the option of their own name. `--list-outputs` names
 * them beside each option they set.
 */
const OPTION_FLAGS = {
  bendLines: '--bend-lines on|off',
  strokeWidth: '--stroke-width <mm>',
  margin: '--margin <mm>',
};

/**
 * What a format's command says about outputs, after its own help: its
 * example is the flat pattern where that is written in `format`.
 */
export function outputsHelp(format) {
  const example = format === 'dxf' || format === 'svg'
    ? `fluidcad export ${format} --output flat-pattern --option bendLines=off`
    : `fluidcad export ${format} --output <id> --option <name>=<value>`;
  return `
Outputs (--output):
  An output is a kind of file the engine writes from the model beside its
  own formats, such as a sheet metal part's flat pattern; installed
  packages add their own. fluidcad export --list-outputs lists them, each
  with its formats and options. --output <id> writes one in this format,
  and --option name=value sets one of its options (repeatable):
    ${example}
  An output that takes input writes from the data a workspace's page
  computed: --input <file.json> hands it that data, as a page would.
  A view's flags (--plane, --shapes, …) do not apply to an output.`;
}

/** The words a boolean option takes on the command line. */
const ON = ['on', 'true', 'yes'];
const OFF = ['off', 'false', 'no'];

/**
 * The flags of an output export, read before anything is spawned: which
 * output (`--output`, or `--flat` for the flat pattern), the `--layer`
 * changes in the order given, and the options set by name — `--bend-lines`,
 * an SVG's `--stroke-width` and `--margin`, and every `--option
 * name=value` — each with the flag it came from. What the names and values
 * mean is the output's to say, and is read against its listing
 * ({@link outputOptions}).
 *
 * `given` lists the flags of the format's command typed on the command line
 * (`{ key, flag }`); one an output has no use for (`--plane`, `--shapes`,
 * `--resolution`, …) is refused. `--manifest` asks for the flat patterns'
 * manifest beside their files (`manifest: true`), and so goes with the
 * flat pattern only. `--slabs` asks for the plain slabs too — flat plates
 * no sheet metal tool built — (`slabs: true`), and goes with the flat
 * pattern and its manifest: it is their argument of that name. `--input
 * <file.json>` names the file of data an output that takes input writes
 * from (`inputPath`), read with {@link readOutputInput}.
 */
export function readOutputFlags(opts, format, given = []) {
  const output = outputIdOf(opts);
  if (opts.input !== undefined && (typeof opts.input !== 'string' || opts.input.trim() === '')) {
    throw new Error('--input needs a JSON file: the data an output that takes input writes from, e.g. --input quote.json.');
  }
  const manifest = opts.manifest === true;
  if (manifest && output !== FLAT_PATTERN_OUTPUT) {
    throw new Error(`--manifest writes the flat patterns' manifest beside their files: it goes with --flat (--output ${FLAT_PATTERN_OUTPUT}). For the manifest alone: fluidcad export json --output ${FLAT_MANIFEST_OUTPUT}.`);
  }
  const slabs = opts.slabs === true;
  if (slabs && !SLAB_OUTPUTS.includes(output)) {
    throw new Error(`--slabs unfolds plain flat plates as well as sheet metal parts: it goes with --flat (--output ${FLAT_PATTERN_OUTPUT}) or --output ${FLAT_MANIFEST_OUTPUT}.`);
  }
  const page = format === 'svg' ? PAGE_FLAGS.map(([key]) => key) : [];
  const stray = given.filter(({ key }) => !OUTPUT_KEYS.includes(key) && !page.includes(key)).map(({ flag }) => flag);
  if (stray.length > 0) {
    const verb = stray.length === 1 ? 'does' : 'do';
    throw new Error(output === FLAT_PATTERN_OUTPUT
      ? `${stray.join(', ')} ${verb} not apply to --flat: a flat pattern is not a view on a plane, and every sheet metal part is written.`
      : `${stray.join(', ')} ${verb} not apply to --output: an output writes what it writes, and takes its options with --option name=value.`);
  }
  const settings = [];
  if (opts.bendLines !== undefined) {
    const word = String(opts.bendLines).trim().toLowerCase();
    if (word !== 'on' && word !== 'off') {
      throw new Error(`Invalid --bend-lines "${opts.bendLines}". Expected on or off.`);
    }
    settings.push({ name: 'bendLines', value: word === 'on', flag: '--bend-lines' });
  }
  if (format === 'svg') {
    const strokeWidth = parsePageLength('--stroke-width', opts.strokeWidth, { allowZero: false });
    const margin = parsePageLength('--margin', opts.margin, { allowZero: true });
    if (strokeWidth !== undefined) {
      settings.push({ name: 'strokeWidth', value: strokeWidth, flag: '--stroke-width' });
    }
    if (margin !== undefined) {
      settings.push({ name: 'margin', value: margin, flag: '--margin' });
    }
  }
  for (const given of opts.option ?? []) {
    const text = String(given);
    const at = text.indexOf('=');
    const name = at < 0 ? '' : text.slice(0, at).trim();
    if (name === '') {
      throw new Error(`--option ${text}: give it as name=value, e.g. --option bendLines=off.`);
    }
    settings.push({ name, text: text.slice(at + 1), flag: `--option ${text}` });
  }
  return {
    output, format, layers: [...(opts.layer ?? [])], settings, manifest, slabs,
    ...(opts.input !== undefined ? { inputPath: opts.input } : {}),
  };
}

/**
 * The input `--input <path>` hands an output, from the file's `text`: any
 * JSON, at most {@link MAX_INPUT_BYTES} once written as JSON, as the
 * export route measures it. Text that is no JSON, or too long, is refused
 * naming the file.
 */
export function readOutputInput(text, path) {
  let input;
  try {
    input = JSON.parse(text);
  } catch (err) {
    throw new Error(`--input ${path} is not JSON: ${err?.message ?? err}`);
  }
  const bytes = Buffer.byteLength(JSON.stringify(input), 'utf8');
  if (bytes > MAX_INPUT_BYTES) {
    throw new Error(`--input ${path} is ${bytes} bytes as JSON: an output's input is at most ${MAX_INPUT_BYTES} bytes (1 MiB).`);
  }
  return input;
}

/** The output the flags name: `--output`, or `--flat` for the flat pattern; the two together name the same one or are refused. */
function outputIdOf(opts) {
  const named = typeof opts.output === 'string' ? opts.output.trim() : opts.output;
  if (opts.flat === true) {
    if (named !== undefined && named !== FLAT_PATTERN_OUTPUT) {
      throw new Error(`--flat is --output ${FLAT_PATTERN_OUTPUT}: give one of them, not --output ${named} as well.`);
    }
    return FLAT_PATTERN_OUTPUT;
  }
  if (typeof named !== 'string' || named === '') {
    throw new Error('--output needs the id of an output: fluidcad export --list-outputs lists them.');
  }
  return named;
}

/**
 * The options of a request for `output` (as `GET /api/outputs` lists it),
 * from the flags {@link readOutputFlags} read: the `--layer` changes as its
 * layer table option, merged by kind of line, and each option set by name
 * as the value its type takes. In the order the output declares them.
 * `parseLayer(text, rows)` reads one `--layer` against a table's rows
 * (the engine's `FlatLayers.parseOption` over `FlatLayers.tableOf(rows)`)
 * and throws, worded, on one it cannot. An option the output does not have,
 * or one set twice, is refused.
 */
export function outputOptions(flags, output, parseLayer) {
  const declared = output.options ?? {};
  const names = Object.keys(declared);
  const options = {};
  /** The flag each option was set by, to refuse a second. */
  const setBy = {};
  if (flags.layers.length > 0) {
    const name = layerTableOf(output);
    const layers = {};
    for (const text of flags.layers) {
      const { kind, change } = parseLayer(text, declared[name].rows);
      layers[kind] = { ...(layers[kind] ?? {}), ...change };
    }
    options[name] = layers;
    setBy[name] = '--layer';
  }
  for (const setting of flags.settings) {
    const name = optionNameOf(output, setting.name);
    if (name === null) {
      throw new Error(names.length > 0
        ? `${output.id} has no option "${setting.name}" (${setting.flag}): its options are ${names.join(', ')}.`
        : `${output.id} has no option "${setting.name}" (${setting.flag}): it takes none.`);
    }
    if (setBy[name] !== undefined) {
      throw new Error(`${name} is set twice: by ${setBy[name]} and by ${setting.flag}.`);
    }
    options[name] = setting.text !== undefined ? optionValue(name, declared[name], setting.text, setting.flag) : setting.value;
    setBy[name] = setting.flag;
  }
  return Object.fromEntries(names.filter((name) => Object.hasOwn(options, name)).map((name) => [name, options[name]]));
}

/** The layer table option `--layer` changes: the one named `layers`, else the output's only one. */
function layerTableOf(output) {
  const tables = Object.entries(output.options ?? {}).filter(([, option]) => option?.type === 'layer-table').map(([name]) => name);
  if (tables.includes('layers')) {
    return 'layers';
  }
  if (tables.length === 1) {
    return tables[0];
  }
  throw new Error(tables.length === 0
    ? `${output.id} has no layer table: --layer does not apply to it.`
    : `${output.id} has several layer tables (${tables.join(', ')}): --layer cannot tell which.`);
}

/** The option `name` stands for: its own name, or that name in other case or with dashes (`bend-lines`); null for none. */
function optionNameOf(output, name) {
  const names = Object.keys(output.options ?? {});
  if (names.includes(name)) {
    return name;
  }
  const folded = (text) => text.toLowerCase().replace(/[-_]/g, '');
  return names.find((candidate) => folded(candidate) === folded(name)) ?? null;
}

/**
 * The text of `--option name=text` as the value option `spec` takes, by its
 * type as the listing sends it: a number, a whole number, on or off, one of
 * a choice's values (or labels; a list for a select of several), or the
 * text as typed. A layer table is changed with `--layer`. A value the type
 * cannot take is refused; its range is the engine's to check.
 */
export function optionValue(name, spec, text, flag = `--option ${name}=${String(text)}`) {
  const raw = String(text).trim();
  switch (spec?.type) {
    case 'number':
    case 'length':
    case 'angle':
    case 'integer': {
      const value = raw === '' ? NaN : Number(raw);
      const whole = spec.type === 'integer';
      if (!Number.isFinite(value) || (whole && !Number.isInteger(value))) {
        throw new Error(`Invalid ${flag}: ${name} is ${whole ? 'a whole number' : 'a number'}${spec.suffix ? ` of ${spec.suffix}` : ''}.`);
      }
      return value;
    }
    case 'boolean': {
      const word = raw.toLowerCase();
      if (!ON.includes(word) && !OFF.includes(word)) {
        throw new Error(`Invalid ${flag}: ${name} is on or off.`);
      }
      return ON.includes(word);
    }
    case 'select':
    case 'radio': {
      const choices = spec.options ?? [];
      const pick = (word) => {
        const choice = choices.find((option) => String(option.value) === word)
          ?? choices.find((option) => typeof option.label === 'string' && option.label.toLowerCase() === word.toLowerCase());
        if (!choice) {
          throw new Error(`Invalid ${flag}: ${name} is one of ${choices.map((option) => String(option.value)).join(', ')}.`);
        }
        return choice.value;
      };
      return spec.multiple === true ? raw.split(',').map((word) => word.trim()).filter((word) => word !== '').map(pick) : pick(raw);
    }
    case 'layer-table':
      throw new Error(`${flag}: ${name} is a layer table: change its rows with --layer kind=changes.`);
    default:
      return text;
  }
}

/**
 * The request `POST /api/export` takes for one run of an output:
 * `{ output, format, args, options, input }`, `args` and `options` left out
 * when empty, `input` when none was given.
 */
export function outputExportBody(output, format, options = {}, args = undefined, input = undefined) {
  return {
    output,
    format,
    ...(args !== undefined && Object.keys(args).length > 0 ? { args } : {}),
    ...(Object.keys(options).length > 0 ? { options } : {}),
    ...(input !== undefined ? { input } : {}),
  };
}

/**
 * The flat pattern as an output, as the CLI knows it without asking: what
 * a server that predates outputs writes alone, through the older body. Its
 * options read the flags the same way the listed output's do. `rows` are
 * the engine's default layer table, each with its label (`FlatLayers`).
 */
export function flatPatternListing(rows, lineTypes) {
  return {
    id: FLAT_PATTERN_OUTPUT,
    title: 'Flat pattern',
    formats: ['dxf', 'svg'],
    from: 'flat-patterns',
    scenes: ['part'],
    options: {
      layers: { type: 'layer-table', label: 'Layers', rows, lineTypes },
      bendLines: { type: 'boolean', default: true, label: 'Bend lines' },
      strokeWidth: { type: 'number', min: 0, suffix: 'mm', label: 'Stroke width', formats: ['svg'] },
      margin: { type: 'number', min: 0, suffix: 'mm', label: 'Margin', formats: ['svg'] },
    },
  };
}

/**
 * The flat pattern's older body, `{ format, flat: true, layers, strokeWidth,
 * margin }`, for a server that predates outputs: what the CLI sent before
 * them, byte for byte the same file. `bendLines` is folded into the layer
 * table, as that body has no field of its own for it.
 */
export function olderFlatBody(format, options) {
  const layers = { ...(options.layers ?? {}) };
  if (options.bendLines !== undefined) {
    for (const kind of ['bend-up', 'bend-down']) {
      layers[kind] = { ...(layers[kind] ?? {}), export: options.bendLines };
    }
  }
  return {
    format,
    flat: true,
    ...(Object.keys(layers).length > 0 ? { layers } : {}),
    ...(options.strokeWidth !== undefined ? { strokeWidth: options.strokeWidth } : {}),
    ...(options.margin !== undefined ? { margin: options.margin } : {}),
  };
}

/** `DXF or SVG`. */
export function formatList(formats) {
  const upper = formats.map((format) => format.toUpperCase());
  return upper.length < 2 ? upper.join('') : `${upper.slice(0, -1).join(', ')} or ${upper[upper.length - 1]}`;
}

/**
 * `--list-outputs`: every output the engine lists (`GET /api/outputs`), or
 * those that write `format`, each with its formats, the scenes it writes
 * from and its options, and how to run one.
 */
export function formatOutputList(outputs, format = null) {
  const shown = format ? outputs.filter((output) => output.formats.includes(format)) : outputs;
  if (shown.length === 0) {
    return format ? `No output writes ${format.toUpperCase()}.` : 'The engine lists no outputs.';
  }
  const lines = [`${shown.length} output${shown.length === 1 ? '' : 's'}${format ? ` that write${shown.length === 1 ? 's' : ''} ${format.toUpperCase()}` : ''}:`];
  for (const output of shown) {
    lines.push('', `  ${output.id}  ${output.title}`);
    if (output.description) {
      lines.push(`    ${output.description}`);
    }
    lines.push(`    Formats: ${output.formats.join(', ')}. Written from ${scenesOf(output.scenes)}.`);
    if (output.input === true) {
      lines.push(output.from === undefined
        ? '    Takes input, all it writes from: --input <file.json>, the data a workspace\'s page hands it.'
        : '    Takes input: --input <file.json>, the data a workspace\'s page hands it.');
    }
    const names = Object.keys(output.options ?? {});
    if (names.length > 0) {
      lines.push('    Options:');
      const width = Math.max(...names.map((name) => name.length));
      for (const name of names) {
        lines.push(`      ${name.padEnd(width)}  ${describeOption(name, output.options[name])}`);
      }
    }
  }
  lines.push('', 'Write one with: fluidcad export <format> --output <id> [--option name=value ...] [--input <file.json>]');
  return lines.join('\n');
}

/** `a part`, `an assembly`, or both. */
function scenesOf(scenes) {
  const named = (scenes ?? ['part', 'assembly']).map((scene) => (scene === 'assembly' ? 'an assembly' : 'a part'));
  return named.join(' or ');
}

/** One line on an option: its label, what it takes, its default, the formats it applies to, and the flag that also sets it. */
function describeOption(name, option) {
  const parts = [];
  if (option.type === 'layer-table') {
    parts.push(`a layer table of ${(option.rows ?? []).map((row) => row.kind).join(', ')}`);
  } else if (option.type === 'boolean') {
    parts.push('on or off');
  } else if (['number', 'length', 'angle', 'integer'].includes(option.type)) {
    parts.push(`${option.type === 'integer' ? 'a whole number' : 'a number'}${option.suffix ? ` in ${option.suffix}` : ''}`);
  } else if (option.type === 'select' || option.type === 'radio') {
    parts.push(`${option.multiple ? 'some of' : 'one of'} ${(option.options ?? []).map((choice) => String(choice.value)).join(', ')}`);
  } else {
    parts.push('text');
  }
  if (option.default !== undefined) {
    parts.push(`default ${option.type === 'boolean' ? (option.default ? 'on' : 'off') : String(option.default)}`);
  }
  if (Array.isArray(option.formats)) {
    parts.push(`${formatList(option.formats)} only`);
  }
  const flag = option.type === 'layer-table' ? '--layer kind=changes' : OPTION_FLAGS[name];
  return `${option.label ?? name}: ${parts.join(', ')}.${flag ? ` Also ${flag}.` : ''}`;
}
