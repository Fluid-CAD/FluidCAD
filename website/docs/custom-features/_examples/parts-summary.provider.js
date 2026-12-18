// @screenshot skip
// A parts summary: each part of the rendered model with how many the model
// holds, its solids and the box round them, asked by id, and that list
// written as a table from the Export dialog. Built on fluidcad/sdk,
// fluidcad/sdk/kernel and fluidcad/units alone.
import { defineProvider, defineOutput, ProviderArgsError, OutputRefusal } from 'fluidcad/sdk';
import { ShapeOps } from 'fluidcad/sdk/kernel';
import { convertLength } from 'fluidcad/units';

/** The name of the row of the solids no part() holds. */
const MODEL = 'Model';

/** A length read off the kernel, in the unit asked for, without the last digits of float noise. */
function length(value, from, to) {
  return Math.round(convertLength(value, from, to) * 1e6) / 1e6;
}

/** One row: a name, how many the model holds, how many solids it has, and the box round them in `unit`. */
function row(name, count, solids, modelUnit, unit) {
  const box = ShapeOps.unionBoundingBoxes(solids.map((solid) => ShapeOps.getExactBoundingBox(solid)));
  const min = [box.minX, box.minY, box.minZ].map((value) => length(value, modelUnit, unit));
  const max = [box.maxX, box.maxY, box.maxZ].map((value) => length(value, modelUnit, unit));
  return { name, count, solids: solids.length, min, max, size: max.map((value, axis) => Math.round((value - min[axis]) * 1e6) / 1e6) };
}

/**
 * What a row calls `part`: its name, with the configuration an assembly
 * inserted it in (`Shelf (Long)`), and numbered when a row has that already
 * (`Shelf 2`, the same part inserted with other values).
 */
function nameOf(part, taken) {
  const wanted = part.configuration === null ? part.name : `${part.name} (${part.configuration})`;
  let name = wanted;
  for (let n = 2; taken.has(name); n++) {
    name = `${wanted} ${n}`;
  }
  taken.add(name);
  return name;
}

/**
 * The parts of the rendered model (`context.model`), in the order it
 * declares or inserts them: one row per part that holds a solid, with how
 * many the model holds (one of each in a part file, its instances in an
 * assembly), then one row, "Model", for the solids outside every part. An
 * assembly's part is measured once, in its own frame. Lengths are in
 * `unit`, the unit the query asked for; the model's geometry is in its own
 * (`model.unit`).
 */
export const parts = defineProvider({
  id: 'parts',

  /** Nothing for every part, or `{ part }` for the one of that name. */
  args(raw) {
    if (raw === undefined || raw === null) {
      return {};
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ProviderArgsError('parts takes { part }: the name of one part, or nothing for every part.');
    }
    const { part, ...rest } = raw;
    const extra = Object.keys(rest);
    if (extra.length > 0) {
      throw new ProviderArgsError(`parts takes only part, the name of one part; ${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not one of its arguments.`);
    }
    if (part !== undefined && typeof part !== 'string') {
      throw new ProviderArgsError('part must be the name of one part, such as "Plate".');
    }
    return part === undefined ? {} : { part };
  },

  compute({ model, unit }, args) {
    const counts = new Map();
    for (const instance of model.instances()) {
      counts.set(instance.part, (counts.get(instance.part) ?? 0) + 1);
    }
    const rows = [];
    const taken = new Set();
    for (const part of model.parts()) {
      if (part.solids.length > 0) {
        rows.push(row(nameOf(part, taken), counts.get(part) ?? 1, part.solids, model.unit, unit));
      }
    }
    if (model.solids().length > 0) {
      rows.push(row(MODEL, 1, model.solids(), model.unit, unit));
    }
    if (args.part === undefined) {
      return rows;
    }
    const found = rows.filter((candidate) => candidate.name === args.part);
    if (found.length === 0) {
      throw new ProviderArgsError(rows.length > 0
        ? `No part "${args.part}" holds a solid. The parts are: ${rows.map((candidate) => candidate.name).join(', ')}.`
        : `No part "${args.part}": this model holds no solid.`);
    }
    return found;
  },

  /** Whether the model holds a solid: told after every render, so it only looks. */
  fact(scene, model) {
    return model.solids().length > 0 || model.parts().some((part) => part.solids.length > 0);
  },
});

/** A value of the CSV, quoted when it holds a comma, a quote or a line break. */
function cell(value) {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The parts table: the rows of `parts`, as CSV (one line a part) or JSON. */
export const partsTable = defineOutput({
  id: 'parts-table',
  title: 'Parts table',
  description: 'Each part with how many the model holds and the size of the box round it, one row a part',
  formats: ['csv', 'json'],
  from: parts,
  options: {
    decimals: {
      type: 'integer', default: 2, min: 0, max: 6, label: 'Decimals',
      description: 'How many digits the sizes keep after the point', formats: ['csv'],
    },
  },

  write(rows, options, format, { unit, baseName }) {
    if (rows.length === 0) {
      throw new OutputRefusal('This model holds no solid, so the parts table would be empty.', 422);
    }
    if (format === 'json') {
      return {
        files: [{ fileName: `${baseName}-parts.json`, data: `${JSON.stringify({ unit, parts: rows }, null, 2)}\n`, mime: 'application/json' }],
        info: { parts: rows.length },
      };
    }
    const decimals = options.decimals ?? 2;
    const lines = [
      ['part', 'count', 'solids', `x (${unit})`, `y (${unit})`, `z (${unit})`].join(','),
      ...rows.map((entry) => [cell(entry.name), entry.count, entry.solids, ...entry.size.map((value) => value.toFixed(decimals))].join(',')),
    ];
    return {
      files: [{ fileName: `${baseName}-parts.csv`, data: `${lines.join('\n')}\n`, mime: 'text/csv' }],
      info: { parts: rows.length },
    };
  },
});
