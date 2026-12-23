// The sheet metal rules — `sheetMetal(thickness)` and its chains — written,
// read back and edited by the server: the statement from its values (each
// rule left out at its default), where it lands (the top of the part, or
// of the file), its import from `fluidcad/sheet-metal`, its parse, an edit
// of one value with everything else as written, and the refusals. The
// transform is exercised on code alone; the routes on a fake server.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from './fixtures/express.ts';
import http from 'http';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  renderSheetMetalRulesStatement,
  type ApplyFeatureEditSpec,
  type SheetMetalRulesOptions,
} from '../src/apply-feature-edit/index.ts';
import { createApplyFeatureRouter } from '../src/routes/apply-feature/index.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';

const FILE = '/ws/bracket.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

const DEFAULTS: SheetMetalRulesOptions = {
  thickness: 2,
  radius: null,
  kFactor: null,
  relief: 'rectangle',
  reliefDepth: null,
  reliefWidth: null,
  cornerRelief: 'square',
  gap: null,
};

const rules = (fields: Partial<SheetMetalRulesOptions> = {}): SheetMetalRulesOptions => ({ ...DEFAULTS, ...fields });

function createSpec(
  fields: Partial<SheetMetalRulesOptions> = {},
  extra: Partial<ApplyFeatureEditSpec> = {},
): ApplyFeatureEditSpec {
  return {
    feature: 'sheet-metal-rules',
    filePath: FILE,
    sheetMetalRules: rules(fields),
    position: 'top',
    producers: [],
    parts: [],
    imports: [],
    ...extra,
  };
}

function editSpec(line: number, fields: Partial<SheetMetalRulesOptions> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'sheet-metal-rules',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line, column: 0, sheetMetalRules: rules(fields) },
    ...extra,
  };
}

/** A part with nothing in it (line 3 is its statement). */
const EMPTY_PART = src(
  `import { part } from 'fluidcad/core';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `});`,
);

/** A part with a parameter block, a plain constant and features. */
const PART = src(
  `import { part, param, sketch, extrude } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const width = param('Width', 40);`,
  `  const depth = 20;`,
  `  // the base plate`,
  `  sketch('xy', () => {`,
  `    rect(width, depth);`,
  `  }).name('Sketch 1');`,
  `  extrude(2).name('Extrude 1');`,
  `});`,
);

const PART_LOC = { line: 4, column: 23 };

describe('writing the rules statement', () => {
  it('writes each rule only when it is given, in canonical order', () => {
    const cases: [Partial<SheetMetalRulesOptions>, string][] = [
      [{}, `sheetMetal(2)`],
      [{ thickness: 1.5 }, `sheetMetal(1.5)`],
      [{ thickness: 't' }, `sheetMetal(t)`],
      [{ radius: 2 }, `sheetMetal(2).radius(2)`],
      [{ kFactor: 0.3 }, `sheetMetal(2).kFactor(0.3)`],
      [{ relief: 'obround' }, `sheetMetal(2).relief('obround')`],
      [{ relief: 'tear' }, `sheetMetal(2).relief('tear')`],
      [{ reliefDepth: 0.5 }, `sheetMetal(2).reliefSize({ depth: 0.5 })`],
      [{ reliefWidth: 1.5 }, `sheetMetal(2).reliefSize({ width: 1.5 })`],
      [{ reliefDepth: 0, reliefWidth: 'w / 2' }, `sheetMetal(2).reliefSize({ depth: 0, width: w / 2 })`],
      [{ cornerRelief: 'round' }, `sheetMetal(2).cornerRelief('round')`],
      [{ cornerRelief: 'closed' }, `sheetMetal(2).cornerRelief('closed')`],
      [{ gap: 0.2 }, `sheetMetal(2).gap(0.2)`],
      [
        { thickness: 1.5, radius: 1.5, kFactor: 0.45, relief: 'obround', reliefDepth: 0.5, reliefWidth: 1.5, cornerRelief: 'round', gap: 0.1 },
        `sheetMetal(1.5).radius(1.5).kFactor(0.45).relief('obround').reliefSize({ depth: 0.5, width: 1.5 }).cornerRelief('round').gap(0.1)`,
      ],
    ];
    for (const [fields, statement] of cases) {
      expect(renderSheetMetalRulesStatement(rules(fields)), JSON.stringify(fields)).toBe(statement);
    }
  });

  it('opens an empty part with the statement and imports it from fluidcad/sheet-metal', async () => {
    const result = await applyFeatureEdit(EMPTY_PART, createSpec({}, { activePart: { line: 3, column: 23 } }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part } from 'fluidcad/core';`,
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `  sheetMetal(2);`,
      `});`,
    ));
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('lands at the top of a part with features: below its parameters, above everything else, the rest untouched', async () => {
    const result = await applyFeatureEdit(PART, createSpec({ radius: 2 }, { activePart: PART_LOC }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part, param, sketch, extrude } from 'fluidcad/core';`,
      `import { rect } from 'fluidcad/shapes';`,
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `  const width = param('Width', 40);`,
      `  sheetMetal(2).radius(2);`,
      `  const depth = 20;`,
      `  // the base plate`,
      `  sketch('xy', () => {`,
      `    rect(width, depth);`,
      `  }).name('Sketch 1');`,
      `  extrude(2).name('Extrude 1');`,
      `});`,
    ));
  });

  it('is the first statement of a part that declares nothing first', async () => {
    const code = src(
      `import { part, sketch } from 'fluidcad/core'`,
      ``,
      `export const lid = part('Lid', () => {`,
      `  sketch('xy', () => {})`,
      `})`,
    );
    const result = await applyFeatureEdit(code, createSpec({}, { activePart: { line: 3, column: 19 } }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part, sketch } from 'fluidcad/core'`,
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      ``,
      `export const lid = part('Lid', () => {`,
      `  sheetMetal(2)`,
      `  sketch('xy', () => {})`,
      `})`,
    ));
  });

  it('goes below the declaration of a name it reads, never above it', async () => {
    const result = await applyFeatureEdit(PART, createSpec({ thickness: 'depth / 10' }, { activePart: PART_LOC }));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    expect(lines[6]).toBe(`  const depth = 20;`);
    expect(lines[7]).toBe(`  sheetMetal(depth / 10);`);
    expect(lines[8]).toBe(`  // the base plate`);
  });

  it('writes a variable the dialog declared directly above it, and a parameter into the block', async () => {
    const local = await applyFeatureEdit(PART, createSpec({ thickness: 't' }, {
      activePart: PART_LOC, newVariables: [{ name: 't', initializer: '2' }],
    }));
    expect(local.error).toBeUndefined();
    expect(local.newCode.split('\n').slice(5, 8)).toEqual([
      `  const width = param('Width', 40);`,
      `  const t = 2;`,
      `  sheetMetal(t);`,
    ]);

    const declared = await applyFeatureEdit(PART, createSpec({ thickness: 't' }, {
      activePart: PART_LOC, newVariables: [{ name: 't', initializer: `param('Thickness', 2)` }],
    }));
    expect(declared.error).toBeUndefined();
    expect(declared.newCode.split('\n').slice(5, 8)).toEqual([
      `  const width = param('Width', 40);`,
      `  const t = param('Thickness', 2);`,
      `  sheetMetal(t);`,
    ]);
  });

  it('opens a file without a part below its imports and its unit()', async () => {
    const code = src(
      `import { unit, sketch, extrude } from 'fluidcad/core';`,
      ``,
      `unit('in');`,
      ``,
      `sketch('xy', () => {});`,
      `extrude(1);`,
    );
    const result = await applyFeatureEdit(code, createSpec({ thickness: 0.06 }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { unit, sketch, extrude } from 'fluidcad/core';`,
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      ``,
      `unit('in');`,
      `sheetMetal(0.06);`,
      ``,
      `sketch('xy', () => {});`,
      `extrude(1);`,
    ));
  });

  it('is the first statement of a file that has only statements, and the whole of an empty one', async () => {
    const bare = await applyFeatureEdit(src(`sketch('xy', () => {});`), createSpec());
    expect(bare.newCode).toBe(src(
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      `sheetMetal(2);`,
      `sketch('xy', () => {});`,
    ));
    const empty = await applyFeatureEdit('', createSpec());
    expect(empty.newCode).toBe(src(`import { sheetMetal } from 'fluidcad/sheet-metal';`, `sheetMetal(2);`));
  });

  it('adds to an existing fluidcad/sheet-metal import, and never to the core one', async () => {
    const code = src(
      `import { part } from 'fluidcad/core';`,
      `import { tab } from 'fluidcad/sheet-metal';`,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `});`,
    );
    const result = await applyFeatureEdit(code, createSpec({}, { activePart: { line: 4, column: 23 } }));
    expect(result.newCode.split('\n').slice(0, 2)).toEqual([
      `import { part } from 'fluidcad/core';`,
      `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
    ]);
  });

  it('lands at the end of the part when the spec asks for no position', async () => {
    const result = await applyFeatureEdit(PART, createSpec({}, { activePart: PART_LOC, position: undefined }));
    expect(result.newCode.split('\n').slice(11, 14)).toEqual([
      `  extrude(2).name('Extrude 1');`,
      `  sheetMetal(2);`,
      `});`,
    ]);
  });

  it('refuses values no sheet has, a part line that holds no part, and a spec with picks', async () => {
    const cases: [Partial<SheetMetalRulesOptions>, string][] = [
      [{ thickness: 0 }, 'the thickness must be a number greater than 0, or an expression'],
      [{ thickness: -1 }, 'the thickness must be a number greater than 0, or an expression'],
      [{ radius: 0 }, 'the bend radius must be a number greater than 0, or an expression'],
      [{ gap: -0.1 }, 'the minimal gap must be a number greater than 0, or an expression'],
      [{ reliefWidth: 0 }, 'the relief width must be a number greater than 0, or an expression'],
      [{ kFactor: 1.2 }, 'the K-factor must be a number from 0 to 1, or an expression'],
      [{ kFactor: -0.1 }, 'the K-factor must be a number from 0 to 1, or an expression'],
      [{ reliefDepth: -1 }, 'the relief depth must be a number that is 0 or more, or an expression'],
      [{ relief: 'oval' as never }, 'relief must be "rectangle" or "obround" or "tear"'],
      [{ cornerRelief: 'sharp' as never }, 'cornerRelief must be "square" or "round" or "closed"'],
    ];
    for (const [fields, reason] of cases) {
      const result = await applyFeatureEdit(PART, createSpec(fields, { activePart: PART_LOC }));
      expect(result, JSON.stringify(fields)).toEqual({ newCode: PART, error: `malformed sheet metal rules edit spec: ${reason}` });
    }
    const noPart = await applyFeatureEdit(PART, createSpec({}, { activePart: { line: 8, column: 2 } }));
    expect(noPart.newCode).toBe(PART);
    expect(noPart.error).toMatch(/no part\(\) call found at line 8/);
    const picks = await applyFeatureEdit(PART, createSpec({}, {
      producers: [{ line: 11, column: 2, featureType: 'extrude', nameHint: 'e', bind: true }],
    }));
    expect(picks.error).toBe('malformed sheet metal rules edit spec');
  });

  it('accepts an expression where a literal would be refused: the build checks it', async () => {
    const result = await applyFeatureEdit(PART, createSpec({ thickness: 'width / 20', kFactor: 'k' }, { activePart: PART_LOC }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  sheetMetal(width / 20).kFactor(k);`);
  });
});

/** {@link PART} with rules written by hand in several shapes (lines 6, 13 and 14). */
const WRITTEN = src(
  `import { part, param, sketch, extrude } from 'fluidcad/core';`,
  `import { sheetMetal } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const t = param('Thickness', 2);`,
  `  const sm = sheetMetal(t).gap(0.2).radius(t * 1.5).name('Steel');`,
  `  // the base plate`,
  `  sketch('xy', () => {`,
  `  }).name('Sketch 1');`,
  `  extrude(2).name('Extrude 1');`,
  `  sheetMetal(1)`,
  `    .relief("obround")`,
  `    .reliefSize({ width: 3, depth: 0.5 });`,
  `  sheetMetal(1, 2);`,
  `  sheetMetal(1).name('Thin').kFactor(0.3);`,
  `  sheetMetal(1).reliefSize(sizes);`,
  `  sheetMetal(1).relief(kind);`,
  `});`,
);

describe('reading the rules statement', () => {
  it('reads the thickness and every chain, in any order', async () => {
    expect(await parseFeatureStatement(WRITTEN, 6)).toEqual({
      ok: true,
      parsed: {
        feature: 'sheet-metal-rules',
        thickness: 't',
        radius: 't * 1.5',
        kFactor: null,
        relief: 'rectangle',
        reliefDepth: null,
        reliefWidth: null,
        cornerRelief: 'square',
        gap: 0.2,
      },
      statement: `sheetMetal(t).gap(0.2).radius(t * 1.5)`,
    });
    const multiline = await parseFeatureStatement(WRITTEN, 11);
    expect(multiline.ok && multiline.parsed).toMatchObject({
      thickness: 1, relief: 'obround', reliefDepth: 0.5, reliefWidth: 3, cornerRelief: 'square', gap: null,
    });
  });

  it('reads back what it writes', async () => {
    const all: SheetMetalRulesOptions = {
      thickness: 1.5, radius: 't', kFactor: 0.45, relief: 'tear', reliefDepth: 0.5, reliefWidth: 1.5, cornerRelief: 'closed', gap: 0.1,
    };
    for (const options of [DEFAULTS, all, rules({ reliefDepth: 0 }), rules({ reliefWidth: 'w' })]) {
      const code = src(renderSheetMetalRulesStatement(options));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual({ feature: 'sheet-metal-rules', ...options });
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [14, 'sheetMetal() takes the thickness as a plain number or expression — edit it in the source'],
      [15, 'a .kFactor() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
      [16, 'the .reliefSize() argument is not an object of a depth and a width — edit it in the source'],
      [17, `the .relief() argument is not 'rectangle' or 'obround' or 'tear' — edit it in the source`],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });
});

describe('editing the rules statement', () => {
  it('changes one value and keeps the binding, the name and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(6, { thickness: 't', radius: 't * 1.5', gap: 0.2, relief: 'obround' }));
    expect(result.error).toBeUndefined();
    const before = WRITTEN.split('\n');
    const after = result.newCode.split('\n');
    expect(after[5]).toBe(`  const sm = sheetMetal(t).radius(t * 1.5).relief('obround').gap(0.2).name('Steel');`);
    expect([...after.slice(0, 5), ...after.slice(6)]).toEqual([...before.slice(0, 5), ...before.slice(6)]);
  });

  it('appends .relief(\'obround\') to a bare statement and drops a chain cleared back to its default', async () => {
    const bare = src(`import { sheetMetal } from 'fluidcad/sheet-metal';`, `sheetMetal(2);`);
    const appended = await applyFeatureEdit(bare, editSpec(2, { relief: 'obround' }));
    expect(appended.newCode).toBe(src(`import { sheetMetal } from 'fluidcad/sheet-metal';`, `sheetMetal(2).relief('obround');`));
    const cleared = await applyFeatureEdit(appended.newCode, editSpec(2, { thickness: 3 }));
    expect(cleared.newCode).toBe(src(`import { sheetMetal } from 'fluidcad/sheet-metal';`, `sheetMetal(3);`));
  });

  it('rewrites a statement written over several lines as one', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, { thickness: 1, relief: 'obround', reliefDepth: 0.5, reliefWidth: 4 }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  sheetMetal(1).relief('obround').reliefSize({ depth: 0.5, width: 4 });\n  sheetMetal(1, 2);`);
  });

  it('adds the import when the statement was written without one', async () => {
    const code = src(`import { sketch } from 'fluidcad/core';`, `sheetMetal(2);`);
    const result = await applyFeatureEdit(code, editSpec(2, { kFactor: 0.4 }));
    expect(result.newCode).toBe(src(
      `import { sketch } from 'fluidcad/core';`,
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      `sheetMetal(2).kFactor(0.4);`,
    ));
  });

  it('refuses a stale statement, another kind of statement, a bad value and a statement it cannot read', async () => {
    const stale = await applyFeatureEdit(WRITTEN, editSpec(6, {}, {
      edit: { line: 6, column: 0, sheetMetalRules: rules(), expectedStatement: 'sheetMetal(9)' },
    }));
    expect(stale).toEqual({ newCode: WRITTEN, error: 'the statement changed since the dialog opened — re-open it to edit the current code' });
    const other = await applyFeatureEdit(WRITTEN, editSpec(10));
    expect(other.error).toMatch(/the statement at line 10 is a extrude, expected a sheet-metal-rules/);
    const bad = await applyFeatureEdit(WRITTEN, editSpec(6, { kFactor: 2 }));
    expect(bad).toEqual({
      newCode: WRITTEN,
      error: 'malformed sheet metal rules edit spec: the K-factor must be a number from 0 to 1, or an expression',
    });
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(14));
    expect(unreadable.error).toBe('sheetMetal() takes the thickness as a plain number or expression — edit it in the source');
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

let relayed: any[];
let currentCode: string;
let server: http.Server | null = null;

const fakeServer = {
  getCurrentCode: () => currentCode,
  getCurrentFileName: () => FILE,
  getParamDefinitions: () => [] as unknown[],
  getRenderedInstances: () => [] as unknown[],
  getRenderedParts: () => [] as unknown[],
  synthesizeApplyFeature: () => {
    throw new Error('the rules synthesize no pick');
  },
};

async function serve(host: unknown): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use('/api', createApplyFeatureRouter(host as never, (msg: any) => {
    relayed.push(msg);
  }));
  server = http.createServer(app);
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  return `http://127.0.0.1:${address.port}/api`;
}

async function post(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** Apply the last relayed spec to `code` through the transform endpoint; answers the new code. */
async function written(base: string, code: string): Promise<string> {
  const result = await post(`${base}/code/apply-feature`, { code, spec: relayed[relayed.length - 1].spec });
  expect(result.body.error).toBeUndefined();
  return result.body.newCode;
}

beforeEach(() => {
  relayed = [];
  currentCode = PART;
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
});

describe('the routes', () => {
  const activePart = { filePath: FILE, ...PART_LOC };

  it('previews the statement, then writes it at the top of the active part with its import', async () => {
    const base = await serve(fakeServer);
    const request = { feature: 'sheet-metal-rules', thickness: 2, radius: 2, activePart };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `sheetMetal(2).radius(2)` } });
    expect(relayed).toEqual([]);

    const applied = await post(`${base}/apply-feature`, request);
    expect(applied.status).toBe(200);
    expect(relayed[0].spec).toMatchObject({
      feature: 'sheet-metal-rules',
      position: 'top',
      activePart: PART_LOC,
      producers: [],
      parts: [],
      sheetMetalRules: rules({ radius: 2 }),
    });
    const newCode = await written(base, PART);
    expect(newCode.split('\n').slice(2, 7)).toEqual([
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `  const width = param('Width', 40);`,
      `  sheetMetal(2).radius(2);`,
    ]);
  });

  it('takes every rule, and leaves out the ones sent blank', async () => {
    const base = await serve(fakeServer);
    const all = await post(`${base}/apply-feature`, {
      feature: 'sheet-metal-rules', thickness: 't', radius: 3, kFactor: 0.4, relief: 'tear',
      reliefDepth: 0, reliefWidth: 1, cornerRelief: 'round', gap: 0.2, preview: true,
    });
    expect(all.body.preview).toBe(`sheetMetal(t).radius(3).kFactor(0.4).relief('tear').reliefSize({ depth: 0, width: 1 }).cornerRelief('round').gap(0.2)`);
    const blank = await post(`${base}/apply-feature`, {
      feature: 'sheet-metal-rules', thickness: 2, radius: null, kFactor: null, relief: 'rectangle',
      reliefDepth: null, reliefWidth: null, cornerRelief: 'square', gap: null, preview: true,
    });
    expect(blank.body.preview).toBe(`sheetMetal(2)`);
  });

  it('refuses a request no sheet has, naming the rule', async () => {
    const base = await serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [{}, 'the thickness must be a number greater than 0, or an expression'],
      [{ thickness: -1 }, 'the thickness must be a number greater than 0, or an expression'],
      [{ thickness: 2, radius: 0 }, 'the bend radius must be a number greater than 0, or an expression'],
      [{ thickness: 2, kFactor: 1.5 }, 'the K-factor must be a number from 0 to 1, or an expression'],
      [{ thickness: 2, reliefDepth: -1 }, 'the relief depth must be a number that is 0 or more, or an expression'],
      [{ thickness: 2, gap: 0 }, 'the minimal gap must be a number greater than 0, or an expression'],
      [{ thickness: 2, relief: 'oval' }, 'relief must be "rectangle" or "obround" or "tear"'],
      [{ thickness: 2, cornerRelief: 'sharp' }, 'cornerRelief must be "square" or "round" or "closed"'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, { feature: 'sheet-metal-rules', ...fields }), JSON.stringify(fields))
        .toEqual({ status: 400, body: { error } });
    }
    expect(relayed).toEqual([]);
  });

  it('reads a written statement back and edits one value, the rest as written', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);
    const parsed = await post(`${base}/feature/parse`, { line: 6, filePath: FILE });
    expect(parsed.body).toMatchObject({
      ok: true,
      parsed: { feature: 'sheet-metal-rules', thickness: 't', radius: 't * 1.5', gap: 0.2, relief: 'rectangle' },
      statement: `sheetMetal(t).gap(0.2).radius(t * 1.5)`,
    });

    const edit = {
      feature: 'sheet-metal-rules',
      edit: { filePath: FILE, line: 6, column: 13 },
      expectedStatement: parsed.body.statement,
      thickness: 't', radius: 't * 1.5', gap: 0.2, relief: 'obround',
    };
    const preview = await post(`${base}/apply-feature`, { ...edit, preview: true });
    expect(preview.body).toMatchObject({ success: true, preview: `sheetMetal(t).radius(t * 1.5).relief('obround').gap(0.2)` });

    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    const newCode = await written(base, WRITTEN);
    expect(newCode.split('\n')[5]).toBe(`  const sm = sheetMetal(t).radius(t * 1.5).relief('obround').gap(0.2).name('Steel');`);
    expect(newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('refuses an edit with a value no sheet has, and one of a statement that changed', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);
    const target = { filePath: FILE, line: 6, column: 13 };
    expect(await post(`${base}/apply-feature`, { feature: 'sheet-metal-rules', edit: target, thickness: 0 }))
      .toEqual({ status: 400, body: { error: 'the thickness must be a number greater than 0, or an expression' } });
    const stale = await post(`${base}/apply-feature`, {
      feature: 'sheet-metal-rules', edit: target, thickness: 2, expectedStatement: 'sheetMetal(9)',
    });
    expect(stale.status).toBe(422);
    expect(stale.body.reason).toBe('the statement changed since the dialog opened — re-open it to edit the current code');
  });
});
