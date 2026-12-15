import type { DrawingLayer, LayerStyle } from "./drawing.js";
import { Aci } from "./aci.js";

/** The kinds of line a flat pattern is drawn with, as the export's layer table lists them. */
export type FlatLineKind = 'outer' | 'inner' | 'bend-up' | 'bend-down' | 'bend-extent';

/** The line types a layer of the table can take. */
export type FlatLineType = 'continuous' | 'dashed' | 'chain';

/** One row of a layer table: the layer a kind of line goes on, its style, and whether the kind is exported at all. */
export type LayerRow<K extends DrawingLayer = DrawingLayer> = {
  kind: K;
  name: string;
  /** AutoCAD colour index, 1–255. */
  color: number;
  lineType: FlatLineType;
  export: boolean;
};

/** One row of the flat pattern's table. */
export type FlatLayerRow = LayerRow<FlatLineKind>;

/** A change to one row; what it leaves out keeps the default. */
export type FlatLayerOverride = Partial<Omit<LayerRow, 'kind'>>;

/** Changes to a table by kind — what the project saves and the CLI and MCP take. */
export type LayerOverrides<K extends DrawingLayer = DrawingLayer> = Partial<Record<K, FlatLayerOverride>>;

/** Changes to the flat pattern's table. */
export type FlatLayerOverrides = LayerOverrides<FlatLineKind>;

/**
 * The kinds of line an output's drawing is written with: each kind's
 * default row, in the order the table lists them, and what the table calls
 * each kind (its row's label, and the start of every message about it).
 * The flat pattern's is {@link FlatLayers.TABLE}; another output that
 * writes a drawing passes its own to the same methods.
 */
export type LayerTable<K extends DrawingLayer = DrawingLayer> = {
  readonly defaults: readonly Readonly<LayerRow<K>>[];
  readonly labels: Readonly<Record<K, string>>;
};

/** A layer table that cannot be used, with what is wrong with it. */
export class FlatLayerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlatLayerError';
  }
}

/**
 * The layers a flat pattern's DXF and SVG are written on: one row per kind
 * of line, each with its layer name, colour, line type and whether it is
 * exported. CAM programs sort a drawing by layer and colour, and every
 * workshop has its own convention, so every cell can be changed; the
 * project keeps the changes (`flatExport.layers` in its settings) and the
 * UI, the CLI and MCP all export with them.
 *
 * {@link DEFAULTS} is the one place the default names and styles are
 * written, in the table's order ({@link KINDS}): a kind of line added later
 * (an etch) is one more row.
 *
 * The methods that read a table ({@link check}, {@link resolve},
 * {@link parseOption}, {@link merge} and the helpers they use) work on
 * {@link TABLE}, the flat pattern's, unless given another: an output with
 * kinds of line of its own checks, resolves and parses its table the same
 * way.
 */
export class FlatLayers {
  static readonly KINDS: readonly FlatLineKind[] = ['outer', 'inner', 'bend-up', 'bend-down', 'bend-extent'];

  static readonly LINE_TYPES: readonly FlatLineType[] = ['continuous', 'dashed', 'chain'];

  /** How the table names each kind of line. */
  static readonly LABELS: Readonly<Record<FlatLineKind, string>> = {
    'outer': 'Outer outline',
    'inner': 'Inner cut-outs',
    'bend-up': 'Bend line, up',
    'bend-down': 'Bend line, down',
    'bend-extent': 'Bend extents',
  };

  static readonly DEFAULTS: readonly Readonly<FlatLayerRow>[] = Object.freeze([
    { kind: 'outer', name: 'OUTER', color: 7, lineType: 'continuous', export: true },
    { kind: 'inner', name: 'INNER', color: 7, lineType: 'continuous', export: true },
    { kind: 'bend-up', name: 'BEND_UP', color: 5, lineType: 'dashed', export: true },
    { kind: 'bend-down', name: 'BEND_DOWN', color: 1, lineType: 'dashed', export: true },
    { kind: 'bend-extent', name: 'BEND_EXTENT', color: 8, lineType: 'continuous', export: false },
  ].map(row => Object.freeze(row as FlatLayerRow)));

  /** The flat pattern's layer table: what every method that takes a table uses when given none. */
  static readonly TABLE: LayerTable<FlatLineKind> = Object.freeze({ defaults: FlatLayers.DEFAULTS, labels: FlatLayers.LABELS });

  /** Characters a DXF layer name cannot hold. */
  private static readonly ILLEGAL = /[<>/\\":;?*|,=`]/;

  /** The longest layer name a DXF reader takes. */
  private static readonly MAX_NAME = 255;

  /** The kinds of a table, in its order. */
  static kindsOf<K extends DrawingLayer>(table: LayerTable<K>): K[] {
    return table.defaults.map(row => row.kind);
  }

  /** Whether `kind` names a row of the table. */
  static isKind<K extends DrawingLayer = FlatLineKind>(kind: unknown, table: LayerTable<K> = FlatLayers.flat()): kind is K {
    return table.defaults.some(row => row.kind === kind);
  }

  /** The default row of a kind. */
  static defaultOf<K extends DrawingLayer = FlatLineKind>(kind: NoInfer<K>, table: LayerTable<K> = FlatLayers.flat()): LayerRow<K> {
    return { ...table.defaults.find(row => row.kind === kind)! };
  }

  /**
   * The table with `overrides` applied to the defaults, every row checked.
   * Throws a {@link FlatLayerError} that names the row and the cell.
   */
  static resolve<K extends DrawingLayer = FlatLineKind>(
    overrides: LayerOverrides<NoInfer<K>> | null | undefined = {},
    table: LayerTable<K> = FlatLayers.flat(),
  ): LayerRow<K>[] {
    const problem = FlatLayers.check(overrides, table);
    if (problem) {
      throw new FlatLayerError(problem);
    }
    return FlatLayers.kindsOf(table).map(kind => {
      const change = FlatLayers.own(overrides, kind) ?? {};
      const row = FlatLayers.defaultOf(kind, table);
      return {
        kind,
        name: change.name !== undefined ? change.name.trim() : row.name,
        color: change.color ?? row.color,
        lineType: change.lineType ?? row.lineType,
        export: change.export ?? row.export,
      };
    });
  }

  /** What is wrong with `overrides` as changes to `table`, or null when nothing is. */
  static check(overrides: unknown, table: LayerTable = FlatLayers.TABLE): string | null {
    if (overrides === undefined || overrides === null) {
      return null;
    }
    if (typeof overrides !== 'object' || Array.isArray(overrides)) {
      return `The layer table is an object of rows by kind of line, e.g. { "${FlatLayers.example(table)}": { "color": 5 } }.`;
    }
    for (const [kind, change] of Object.entries(overrides as Record<string, unknown>)) {
      if (!FlatLayers.isKind(kind, table)) {
        return `Unknown kind of line "${kind}": the rows are ${FlatLayers.kindsOf(table).join(', ')}.`;
      }
      const label = table.labels[kind];
      if (change === null || typeof change !== 'object' || Array.isArray(change)) {
        return `${label}: a row is an object of name, color, lineType and export.`;
      }
      for (const [cell, value] of Object.entries(change as Record<string, unknown>)) {
        if (value === undefined) {
          continue;
        }
        const problem = cell === 'name' ? FlatLayers.nameProblem(value)
          : cell === 'color' ? FlatLayers.colorProblem(value)
            : cell === 'lineType' ? FlatLayers.lineTypeProblem(value)
              : cell === 'export' ? (typeof value === 'boolean' ? null : 'export is true or false.')
                : `unknown cell "${cell}": a row has name, color, lineType and export.`;
        if (problem) {
          return `${label}: ${problem}`;
        }
      }
    }
    return null;
  }

  /** What is wrong with a layer name, or null. */
  static nameProblem(name: unknown): string | null {
    if (typeof name !== 'string' || name.trim() === '') {
      return 'the layer name cannot be empty.';
    }
    if (name.trim().length > FlatLayers.MAX_NAME) {
      return `the layer name is longer than ${FlatLayers.MAX_NAME} characters.`;
    }
    if (FlatLayers.ILLEGAL.test(name) || /[\u0000-\u001f]/.test(name)) {
      return `the layer name "${name}" holds a character a DXF layer name cannot: < > / \\ " : ; ? * | , = \`.`;
    }
    return null;
  }

  /** What is wrong with a colour index, or null. */
  static colorProblem(color: unknown): string | null {
    return Aci.isIndex(color) ? null : `the colour is an AutoCAD colour index, a whole number from 1 to 255; got ${String(color)}.`;
  }

  /** What is wrong with a line type, or null. */
  static lineTypeProblem(lineType: unknown): string | null {
    return FlatLayers.LINE_TYPES.includes(lineType as FlatLineType)
      ? null
      : `the line type is one of ${FlatLayers.LINE_TYPES.join(', ')}; got ${String(lineType)}.`;
  }

  /** The style of each exported kind, for the drawing (`Drawing2D.styles`). */
  static styles(rows: readonly LayerRow[]): Partial<Record<DrawingLayer, LayerStyle>> {
    const styles: Partial<Record<DrawingLayer, LayerStyle>> = {};
    for (const row of rows) {
      if (row.export) {
        styles[row.kind] = { name: row.name, color: row.color, lineType: row.lineType };
      }
    }
    return styles;
  }

  /**
   * Rows that share a layer name (case aside, as in DXF) after the first:
   * they take the first row's colour and line type, which the dialog says.
   */
  static sharing<R extends LayerRow>(rows: readonly R[]): R[] {
    const seen = new Set<string>();
    const out: R[] = [];
    for (const row of rows.filter(r => r.export)) {
      const key = row.name.toUpperCase();
      if (seen.has(key)) {
        out.push(row);
      }
      seen.add(key);
    }
    return out;
  }

  /**
   * One `--layer` option of the CLI — `bend-up=color:5,linetype:dashed`,
   * `outer=name:CUT,color:6`, `bend-extent=export:on` — as the kind of
   * `table` (case aside) and the change it asks for. Throws a
   * {@link FlatLayerError} for one that cannot be read.
   */
  static parseOption<K extends DrawingLayer = FlatLineKind>(
    text: string,
    table: LayerTable<K> = FlatLayers.flat(),
  ): { kind: K; change: FlatLayerOverride } {
    const at = text.indexOf('=');
    const asked = (at < 0 ? text : text.slice(0, at)).trim().toLowerCase();
    const kind = FlatLayers.kindsOf(table).find(k => k.toLowerCase() === asked);
    if (kind === undefined) {
      throw new FlatLayerError(`--layer ${text}: unknown kind of line "${asked}"; use one of ${FlatLayers.kindsOf(table).join(', ')}.`);
    }
    const change: FlatLayerOverride = {};
    const cells = at < 0 ? [] : text.slice(at + 1).split(',').filter(cell => cell.trim() !== '');
    if (cells.length === 0) {
      throw new FlatLayerError(`--layer ${text}: say what to change, e.g. --layer ${kind}=color:6,linetype:dashed.`);
    }
    for (const cell of cells) {
      const colon = cell.indexOf(':');
      const key = (colon < 0 ? cell : cell.slice(0, colon)).trim().toLowerCase();
      const value = colon < 0 ? '' : cell.slice(colon + 1).trim();
      if (key === 'name') {
        change.name = value;
      } else if (key === 'color' || key === 'colour') {
        change.color = /^\d+$/.test(value) ? Number(value) : NaN;
      } else if (key === 'linetype' || key === 'line') {
        change.lineType = value.toLowerCase() as FlatLineType;
      } else if (key === 'export') {
        const word = value.toLowerCase();
        if (!['on', 'off', 'true', 'false', 'yes', 'no'].includes(word)) {
          throw new FlatLayerError(`--layer ${text}: export is on or off.`);
        }
        change.export = word === 'on' || word === 'true' || word === 'yes';
      } else {
        throw new FlatLayerError(`--layer ${text}: unknown cell "${key}"; use name, color, linetype or export.`);
      }
    }
    const problem = FlatLayers.check({ [kind]: change }, table);
    if (problem) {
      throw new FlatLayerError(`--layer ${text}: ${problem}`);
    }
    return { kind, change };
  }

  /** `base` with `extra` applied on top, row by row and cell by cell; kinds `table` has not are left out. */
  static merge<K extends DrawingLayer = FlatLineKind>(
    base: LayerOverrides<NoInfer<K>> | null | undefined,
    extra: LayerOverrides<NoInfer<K>> | null | undefined,
    table: LayerTable<K> = FlatLayers.flat(),
  ): LayerOverrides<K> {
    const out: LayerOverrides<K> = {};
    for (const kind of FlatLayers.kindsOf(table)) {
      const merged = { ...(FlatLayers.own(base, kind) ?? {}), ...(FlatLayers.own(extra, kind) ?? {}) };
      if (Object.keys(merged).length > 0) {
        out[kind] = merged;
      }
    }
    return out;
  }

  /**
   * `layers` with both bend lines of the flat pattern written (`on`) or
   * left out, whatever the rows said: what the flat pattern output's
   * `bendLines` option and the CLI's `--bend-lines` do.
   */
  static withBendLines(layers: FlatLayerOverrides | null | undefined, on: boolean): FlatLayerOverrides {
    return FlatLayers.merge(layers, { 'bend-up': { export: on }, 'bend-down': { export: on } });
  }

  /**
   * The table a listing describes (`GET /api/outputs` lists a layer table
   * option as its default rows, each with its label): what `check`,
   * `parseOption` and `merge` take for that output's table.
   */
  static tableOf(rows: readonly (LayerRow & { label: string })[]): LayerTable {
    return {
      defaults: rows.map(({ label: _label, ...row }) => row),
      labels: Object.fromEntries(rows.map(row => [row.kind, row.label])),
    };
  }

  /**
   * The flat pattern's table, as the default of a method generic in its
   * kinds: a caller that passes no table gets the default kinds too
   * (`FlatLineKind`), so the cast holds.
   */
  private static flat<K extends DrawingLayer>(): LayerTable<K> {
    return FlatLayers.TABLE as unknown as LayerTable<K>;
  }

  /** The change `overrides` holds for `kind`, read as its own key only: a kind is any name. */
  private static own(overrides: LayerOverrides | null | undefined, kind: DrawingLayer): FlatLayerOverride | undefined {
    return overrides && Object.hasOwn(overrides, kind) ? overrides[kind] : undefined;
  }

  /** A kind of the table for a message's example: `bend-up` in the flat pattern's, else its first. */
  private static example(table: LayerTable): string {
    return FlatLayers.isKind('bend-up', table) ? 'bend-up' : (table.defaults[0]?.kind ?? 'kind');
  }
}
