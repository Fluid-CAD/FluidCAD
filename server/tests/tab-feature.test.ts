// The sheet metal tab — `tab()` / `tab(s)` and its chains — written, read
// back and edited by the server: the statement from its options, where it
// lands and what it imports, the rules it brings into a part that states
// none (one edit, both statements), its parse, an edit of one option with
// everything else as written, the preview request and the refusals. The
// transform is exercised on code alone; the routes on a fake server.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from './fixtures/express.ts';
import http from 'http';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  sheetMetalRulesFromRequest,
  type ApplyFeatureEditSpec,
  type SheetMetalRulesOptions,
  type TabEdit,
  type TabEditOptions,
} from '../src/apply-feature-edit/index.ts';
import { renderTabStatement } from '../src/apply-feature-edit/features/tab.ts';
import { createApplyFeatureRouter } from '../src/routes/apply-feature/index.ts';
import { createFeatureGhostRouter } from '../src/routes/feature-ghost/index.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';

const FILE = '/ws/bracket.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

/** The rules a request's `thickness` stands for. */
function rulesOf(thickness: number | string): SheetMetalRulesOptions {
  const rules = sheetMetalRulesFromRequest({ thickness });
  if ('error' in rules) {
    throw new Error(rules.error);
  }
  return rules;
}

/** A part that states rules, with a sketch (line 7) and a solid (line 10). */
const PART = src(
  `import { part, sketch, extrude } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  `import { sheetMetal } from 'fluidcad/sheet-metal';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 60);`,
  `  }).name('Sketch 1');`,
  `  extrude(5).name('Extrude 1');`,
  `  sketch('xy', () => {`,
  `    rect(20, 20);`,
  `  }).name('Sketch 2');`,
  `});`,
);
const PART_LOC = { line: 5, column: 23 };

/** A part with a parameter block and a sketch (line 6), stating no rules. */
const NO_RULES = src(
  `import { part, param, sketch } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const width = param('Width', 40);`,
  `  sketch('xy', () => {`,
  `    rect(width, 60);`,
  `  }).name('Sketch 1');`,
  `});`,
);

const sketchAt = (line: number, bind = false): ApplyFeatureEditSpec['producers'][number] =>
  ({ line, column: 2, featureType: 'sketch', nameHint: 's', bind });
const solidAt = (line: number): ApplyFeatureEditSpec['producers'][number] =>
  ({ line, column: 2, featureType: 'feature', nameHint: 'f', bind: true });

function createSpec(
  sketchLine: number,
  fields: Partial<TabEditOptions> = {},
  extra: Partial<ApplyFeatureEditSpec> = {},
): ApplyFeatureEditSpec {
  const tab: TabEditOptions = { op: 'add', side: 'one', profile: 'implicit', ...fields };
  return {
    feature: 'tab',
    filePath: FILE,
    tab,
    producers: [sketchAt(sketchLine, tab.profile === 'bound')],
    parts: [],
    imports: [],
    ...extra,
  };
}

function editSpec(line: number, fields: Partial<TabEdit> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'tab',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line, column: 0, tab: { op: 'add', side: 'one', ...fields } },
    ...extra,
  };
}

describe('writing the tab statement', () => {
  it('writes each chain only when it is set, in canonical order', () => {
    const cases: [Parameters<typeof renderTabStatement>, string][] = [
      [[{ op: 'add', side: 'one' }, null, []], `tab()`],
      [[{ op: 'add', side: 'one' }, 's', []], `tab(s)`],
      [[{ op: 'add', side: 'flip' }, null, []], `tab().flip()`],
      [[{ op: 'add', side: 'symmetric' }, null, []], `tab().symmetric()`],
      [[{ op: 'new', side: 'one' }, null, []], `tab().new()`],
      [[{ op: 'add', side: 'one' }, null, ['b']], `tab().scope(b)`],
      [[{ op: 'add', side: 'one', regions: ['r1', 'r2'] }, 's', []], `tab(s).region('r1', 'r2')`],
      [[{ op: 'add', side: 'flip', regions: ['r1'] }, 's', ['a', 'b'], 'sm'], `tab(s).flip().region('r1').rules(sm).scope(a, b)`],
      // A body of its own fuses with nothing: the scope goes.
      [[{ op: 'new', side: 'symmetric' }, 's', ['a'], 'sm'], `tab(s).symmetric().rules(sm).new()`],
    ];
    for (const [args, statement] of cases) {
      expect(renderTabStatement(...args), statement).toBe(statement);
    }
  });

  it('writes tab() after the active sketch, named, and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, createSpec(11));
    expect(result.error).toBeUndefined();
    const before = PART.split('\n');
    expect(result.newCode.split('\n')).toEqual([
      ...before.slice(0, 2),
      `import { tab, sheetMetal } from 'fluidcad/sheet-metal';`,
      ...before.slice(3, 13),
      `  tab().name('Tab 1');`,
      ...before.slice(13),
    ]);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('binds the sketch for tab(s) and adds the import line to a file that has none', async () => {
    const code = src(
      `import { sketch } from 'fluidcad/core';`,
      `sketch('xy', () => {});`,
    );
    const result = await applyFeatureEdit(code, createSpec(2, { profile: 'bound' }, { producers: [{ ...sketchAt(2, true), column: 0 }] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { sketch } from 'fluidcad/core';`,
      `import { tab } from 'fluidcad/sheet-metal';`,
      `const s = sketch('xy', () => {});`,
      `tab(s).name('Tab 1');`,
    ));
  });

  it('writes each option', async () => {
    const cases: [Partial<TabEditOptions>, ApplyFeatureEditSpec['producers'], string][] = [
      [{ side: 'flip' }, [], `  tab().flip().name('Tab 1');`],
      [{ side: 'symmetric' }, [], `  tab().symmetric().name('Tab 1');`],
      [{ op: 'new' }, [], `  tab().new().name('Tab 1');`],
      [{ scope: [1] }, [solidAt(10)], `  tab().scope(f).name('Tab 1');`],
      [{ regions: ['r1'] }, [], `  tab().region('r1').name('Tab 1');`],
      [{ profile: 'bound', side: 'flip', op: 'new' }, [], `  tab(s).flip().new().name('Tab 1');`],
    ];
    for (const [fields, more, line] of cases) {
      const spec = createSpec(11, fields);
      spec.producers.push(...more);
      const result = await applyFeatureEdit(PART, spec);
      expect(result.error, line).toBeUndefined();
      expect(result.newCode.split('\n'), line).toContain(line);
    }
    const scoped = createSpec(11, { scope: [1] });
    scoped.producers.push(solidAt(10));
    expect((await applyFeatureEdit(PART, scoped)).newCode).toContain(`  const f = extrude(5).name('Extrude 1');`);
  });

  it('declares the picked regions in the profile sketch and names them', async () => {
    const spec = createSpec(11, {
      regionPicks: [{ items: [{ line: 12, callee: 'rect', far: false }] }],
      regionSketch: { line: 11, column: 2 },
    });
    const result = await applyFeatureEdit(PART, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`    region('r1', `);
    expect(result.newCode).toContain(`  tab().region('r1').name('Tab 1');`);
  });

  it('numbers the name past the tabs the file holds', async () => {
    const first = await applyFeatureEdit(PART, createSpec(11));
    const second = await applyFeatureEdit(first.newCode, createSpec(7, { profile: 'bound' }));
    expect(second.error).toBeUndefined();
    expect(second.newCode).toContain(`  tab(s).name('Tab 2');`);
  });

  it('refuses a spec that is no tab\'s', async () => {
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec(11, { op: 'remove' as never }), 'malformed tab edit spec'],
      [createSpec(11, { side: 'both' as never }), 'malformed tab edit spec'],
      [createSpec(11, {}, { producers: [solidAt(10)] }), 'malformed tab edit spec'],
      [createSpec(11, {}, { producers: [] }), 'malformed tab edit spec'],
      [createSpec(11, { op: 'new', scope: [1] }, { producers: [sketchAt(11), solidAt(10)] }), 'malformed tab edit spec: a body of its own (op "new") takes no scope'],
      [
        createSpec(11, { rules: { ...rulesOf(2), thickness: 0 } }),
        'malformed tab edit spec: the thickness must be a number greater than 0, or an expression',
      ],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(PART, spec), error).toEqual({ newCode: PART, error });
    }
  });
});

describe('a tab in a part that states no rules', () => {
  it('writes the rules at the top of the part and the tab after its sketch, in one edit', async () => {
    const result = await applyFeatureEdit(NO_RULES, createSpec(6, { rules: rulesOf(2) }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part, param, sketch } from 'fluidcad/core';`,
      `import { rect } from 'fluidcad/shapes';`,
      `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `  const width = param('Width', 40);`,
      `  sheetMetal(2);`,
      `  sketch('xy', () => {`,
      `    rect(width, 60);`,
      `  }).name('Sketch 1');`,
      `  tab().name('Tab 1');`,
      `});`,
    ));
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('opens an empty part with the rules when the sketch sits above it', async () => {
    const code = src(
      `import { part, sketch } from 'fluidcad/core';`,
      ``,
      `const s = sketch('xy', () => {});`,
      `export const bracket = part('Bracket', () => {`,
      `});`,
    );
    const spec = createSpec(3, { profile: 'bound', rules: rulesOf(1.5) }, {
      producers: [{ line: 3, column: 10, featureType: 'sketch', nameHint: 's', bind: true }],
      activePart: { line: 4, column: 23 },
    });
    const result = await applyFeatureEdit(code, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part, sketch } from 'fluidcad/core';`,
      `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ``,
      `const s = sketch('xy', () => {});`,
      `export const bracket = part('Bracket', () => {`,
      `  sheetMetal(1.5);`,
      `  tab(s).name('Tab 1');`,
      `});`,
    ));
  });

  it('opens a file without a part with the rules, below its imports', async () => {
    const code = src(
      `import { sketch } from 'fluidcad/core';`,
      ``,
      `sketch('xy', () => {});`,
    );
    const result = await applyFeatureEdit(code, createSpec(3, { rules: rulesOf(2) }, { producers: [{ ...sketchAt(3), column: 0 }] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { sketch } from 'fluidcad/core';`,
      `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      `sheetMetal(2);`,
      ``,
      `sketch('xy', () => {});`,
      `tab().name('Tab 1');`,
    ));
  });

  it('states the rules below a variable the dialog declared for the thickness', async () => {
    const result = await applyFeatureEdit(NO_RULES, createSpec(6, { rules: rulesOf('t') }, {
      newVariables: [{ name: 't', initializer: '2' }],
    }));
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(9, 13)).toEqual([
      `  const t = 2;`,
      `  sheetMetal(t);`,
      `  tab().name('Tab 1');`,
      `});`,
    ]);
  });

  it('writes no second rules statement where the part states rules, bound or bare', async () => {
    const stated = await applyFeatureEdit(PART, createSpec(11, { rules: rulesOf(3) }));
    expect(stated.error).toBeUndefined();
    expect(stated.newCode.match(/sheetMetal\(/g)).toHaveLength(1);
    expect(stated.newCode).toContain(`  sheetMetal(2);`);
    expect(stated.newCode).toContain(`  tab().name('Tab 1');`);

    const bound = PART.replace(`  sheetMetal(2);`, `  const sm = sheetMetal(2).radius(1);`);
    const kept = await applyFeatureEdit(bound, createSpec(11, { rules: rulesOf(3) }));
    expect(kept.newCode.match(/sheetMetal\(/g)).toHaveLength(1);
  });

  it('reads the rules per part: another part\'s, or the file\'s, are not this part\'s', async () => {
    const code = src(
      `import { part, sketch } from 'fluidcad/core';`,
      `import { sheetMetal } from 'fluidcad/sheet-metal';`,
      ``,
      `sheetMetal(1);`,
      `export const lid = part('Lid', () => {`,
      `  sheetMetal(3);`,
      `});`,
      `export const base = part('Base', () => {`,
      `  sketch('xy', () => {});`,
      `});`,
    );
    const result = await applyFeatureEdit(code, createSpec(9, { rules: rulesOf(2) }));
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(7, 12)).toEqual([
      `export const base = part('Base', () => {`,
      `  sheetMetal(2);`,
      `  sketch('xy', () => {});`,
      `  tab().name('Tab 1');`,
      `});`,
    ]);
  });

  it('still writes the tab when no thickness comes with it', async () => {
    const result = await applyFeatureEdit(NO_RULES, createSpec(6));
    expect(result.error).toBeUndefined();
    expect(result.newCode).not.toContain('sheetMetal');
    expect(result.newCode).toContain(`  tab().name('Tab 1');`);
  });
});

/** Tabs written by hand in several shapes (lines 9 to 18). */
const WRITTEN = src(
  `import { part, sketch, extrude } from 'fluidcad/core';`,
  `import { sheetMetal, tab } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const sm = sheetMetal(2);`,
  `  const s = sketch('xy', () => {}).name('Sketch 1');`,
  `  const b = extrude(5, s).name('Extrude 1');`,
  `  const s2 = sketch('xy', () => {}).name('Sketch 2');`,
  `  tab();`,
  `  const tb = tab(s).flip().region('r1').rules(sm).scope(b).name('Base'); // the base`,
  `  tab(s).symmetric().flip().new();`,
  `  tab(s)`,
  `    .add()`,
  `    .flip();`,
  `  tab(s, s2);`,
  `  tab(s).name('Ear').flip();`,
  `  tab(s).flip(true);`,
  `  tab(s).rules();`,
  `});`,
);

const parsedTab = (fields: Record<string, unknown> = {}) => ({
  feature: 'tab', op: 'add', side: 'one', profileText: null, rulesText: null,
  scopeTexts: [], scopeRefs: [], regions: [], ...fields,
});

describe('reading the tab statement', () => {
  it('reads the profile and every chain, in any order', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({ ok: true, parsed: parsedTab(), statement: `tab()` });
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: parsedTab({
        side: 'flip', profileText: 's', rulesText: 'sm', regions: ['r1'],
        scopeTexts: ['b'], scopeRefs: [{ line: 7, column: 12 }],
      }),
      statement: `tab(s).flip().region('r1').rules(sm).scope(b)`,
    });
    // Half to each side leaves nothing to flip.
    const both = await parseFeatureStatement(WRITTEN, 11);
    expect(both.ok && both.parsed).toEqual(parsedTab({ op: 'new', side: 'symmetric', profileText: 's' }));
    const multiline = await parseFeatureStatement(WRITTEN, 12);
    expect(multiline.ok && multiline.parsed).toEqual(parsedTab({ side: 'flip', profileText: 's' }));
  });

  it('reads back what it writes', async () => {
    const cases: [Parameters<typeof renderTabStatement>, Record<string, unknown>][] = [
      [[{ op: 'add', side: 'one' }, null, []], {}],
      [[{ op: 'add', side: 'flip' }, 's', []], { side: 'flip', profileText: 's' }],
      [[{ op: 'add', side: 'symmetric' }, null, []], { side: 'symmetric' }],
      [[{ op: 'new', side: 'one' }, 's', []], { op: 'new', profileText: 's' }],
      [[{ op: 'add', side: 'one', regions: ['r1', 'r2'] }, null, []], { regions: ['r1', 'r2'] }],
      [[{ op: 'add', side: 'one' }, null, ['a', 'b']], { scopeTexts: ['a', 'b'], scopeRefs: [null, null] }],
      [[{ op: 'add', side: 'one' }, null, [], 'sm'], { rulesText: 'sm' }],
    ];
    for (const [args, fields] of cases) {
      const code = src(renderTabStatement(...args));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedTab(fields));
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [15, 'the tab has more arguments than the dialog understands — edit it in the source'],
      [16, 'a .flip() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
      [17, 'the .flip() chain has arguments the dialog cannot edit'],
      [18, 'the .rules() chain takes the one rules statement — edit it in the source'],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });
});

describe('editing the tab statement', () => {
  /** The lines of `after` that differ from `before`'s, by index. */
  const changed = (before: string, after: string): number[] => {
    const a = before.split('\n');
    const b = after.split('\n');
    expect(b.length).toBe(a.length);
    return a.flatMap((line, i) => (line === b[i] ? [] : [i + 1]));
  };

  it('changes one option and keeps the rules, the name, the binding, the comment and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, { side: 'symmetric' }));
    expect(result.error).toBeUndefined();
    expect(changed(WRITTEN, result.newCode)).toEqual([10]);
    expect(result.newCode.split('\n')[9])
      .toBe(`  const tb = tab(s).symmetric().region('r1').rules(sm).scope(b).name('Base'); // the base`);
  });

  it('edits the operation: a body of its own drops the scope, and comes back without one', async () => {
    const own = await applyFeatureEdit(WRITTEN, editSpec(10, { op: 'new', side: 'flip' }));
    expect(own.newCode.split('\n')[9])
      .toBe(`  const tb = tab(s).flip().region('r1').rules(sm).new().name('Base'); // the base`);
    const back = await applyFeatureEdit(own.newCode, editSpec(10, { op: 'add', side: 'one' }));
    expect(back.newCode.split('\n')[9])
      .toBe(`  const tb = tab(s).region('r1').rules(sm).name('Base'); // the base`);
  });

  it('adds a chain to a bare tab() and takes it away again', async () => {
    const flipped = await applyFeatureEdit(WRITTEN, editSpec(9, { side: 'flip' }));
    expect(changed(WRITTEN, flipped.newCode)).toEqual([9]);
    expect(flipped.newCode.split('\n')[8]).toBe(`  tab().flip();`);
    const plain = await applyFeatureEdit(flipped.newCode, editSpec(9));
    expect(plain.newCode).toBe(WRITTEN);
  });

  it('replaces the regions and the scope, or drops them when emptied', async () => {
    const replaced = await applyFeatureEdit(WRITTEN, editSpec(10, { side: 'flip', regions: ['r2'], scope: [{ kind: 'verbatim', sourceIndex: 0 }] }));
    expect(replaced.newCode.split('\n')[9])
      .toBe(`  const tb = tab(s).flip().region('r2').rules(sm).scope(b).name('Base'); // the base`);
    const emptied = await applyFeatureEdit(WRITTEN, editSpec(10, { side: 'flip', regions: [], scope: [] }));
    expect(emptied.newCode.split('\n')[9]).toBe(`  const tb = tab(s).flip().rules(sm).name('Base'); // the base`);
  });

  it('re-sources the profile to another sketch and the scope to another solid', async () => {
    const spec = editSpec(10, { side: 'flip', profile: { kind: 'sketch', producer: 0 } }, {
      producers: [{ line: 8, column: 13, featureType: 'sketch', nameHint: 's', bind: true }],
    });
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n')[9])
      .toBe(`  const tb = tab(s2).flip().region('r1').rules(sm).scope(b).name('Base'); // the base`);
  });

  it('rewrites a statement written over several lines as one, .add() left out', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(12, { side: 'symmetric' }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  tab(s).symmetric();\n  tab(s, s2);`);
  });

  it('refuses a stale statement, another kind of statement, a bad option and a statement it cannot read', async () => {
    const stale = await applyFeatureEdit(WRITTEN, editSpec(9, {}, {
      edit: { line: 9, column: 0, tab: { op: 'add', side: 'one' }, expectedStatement: 'tab(s)' },
    }));
    expect(stale).toEqual({ newCode: WRITTEN, error: 'the statement changed since the dialog opened — re-open it to edit the current code' });
    const other = await applyFeatureEdit(WRITTEN, editSpec(7));
    expect(other.error).toMatch(/the statement at line 7 is a extrude, expected a tab/);
    for (const fields of [{ op: 'remove' }, { side: 'both' }]) {
      expect(await applyFeatureEdit(WRITTEN, editSpec(9, fields as never)), JSON.stringify(fields))
        .toEqual({ newCode: WRITTEN, error: 'malformed tab edit spec' });
    }
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(15));
    expect(unreadable.error).toBe('the tab has more arguments than the dialog understands — edit it in the source');
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

let relayed: any[];
let ghosted: any;
let ghostAnswer: any;
let currentCode: string;
let server: http.Server | null = null;

const fakeServer = {
  getCurrentCode: () => currentCode,
  getCurrentFileName: () => FILE,
  getParamDefinitions: () => [] as unknown[],
  getRenderedInstances: () => [] as unknown[],
  getRenderedParts: () => [] as unknown[],
  synthesizeApplyFeature: () => {
    throw new Error('a tab synthesizes no pick');
  },
  featureGhost: async (request: unknown) => {
    ghosted = request;
    return ghostAnswer;
  },
};

async function serve(): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use('/api', createApplyFeatureRouter(fakeServer as never, (msg: any) => {
    relayed.push(msg);
  }));
  app.use('/api', createFeatureGhostRouter(fakeServer as never));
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
  ghosted = undefined;
  ghostAnswer = { status: 200, solids: [] };
  currentCode = PART;
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
});

describe('the create route', () => {
  const active = { mode: 'active', filePath: FILE, line: 11, column: 2 };
  const bound = { mode: 'bound', filePath: FILE, line: 7, column: 2 };

  it('previews the statement, then writes it after the sketch', async () => {
    const base = await serve();
    const request = { feature: 'tab', op: 'add', side: 'one', profile: active };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `tab()` } });
    expect(relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(relayed[0].spec).toMatchObject({
      feature: 'tab',
      tab: { op: 'add', side: 'one', profile: 'implicit', scope: [], regions: [] },
      producers: [{ line: 11, column: 2, featureType: 'sketch', bind: false }],
      parts: [],
    });
    expect(relayed[0].spec.tab.rules).toBeUndefined();
    expect((await written(base, PART)).split('\n')[13]).toBe(`  tab().name('Tab 1');`);
  });

  it('takes a bound sketch, each side, a body of its own and a scope', async () => {
    const base = await serve();
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'add', side: 'one', profile: bound }, `tab(s)`],
      [{ op: 'add', side: 'flip', profile: active }, `tab().flip()`],
      [{ op: 'add', side: 'symmetric', profile: bound }, `tab(s).symmetric()`],
      [{ op: 'new', side: 'flip', profile: active }, `tab().flip().new()`],
      [{ op: 'add', side: 'one', profile: active, scope: [{ filePath: FILE, line: 10, column: 2 }] }, `tab().scope(f)`],
      [{ op: 'add', side: 'one', profile: active, regions: [{ name: 'r1' }] }, `tab().region('r1')`],
    ];
    for (const [fields, statement] of cases) {
      const preview = await post(`${base}/apply-feature`, { feature: 'tab', ...fields, preview: true });
      expect(preview.body, statement).toEqual({ success: true, preview: statement });
    }
  });

  it('with a thickness and no rules in the part, previews and writes both statements in one edit', async () => {
    currentCode = NO_RULES;
    const base = await serve();
    const request = {
      feature: 'tab', op: 'add', side: 'one', thickness: '2',
      profile: { mode: 'active', filePath: FILE, line: 6, column: 2 },
    };
    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `sheetMetal(2)\ntab()` } });
    expect(relayed).toEqual([]);

    const applied = await post(`${base}/apply-feature`, request);
    expect(applied.status).toBe(200);
    expect(relayed).toHaveLength(1);
    expect(relayed[0].spec.tab.rules).toEqual(rulesOf('2'));
    expect(await written(base, NO_RULES)).toBe(src(
      `import { part, param, sketch } from 'fluidcad/core';`,
      `import { rect } from 'fluidcad/shapes';`,
      `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `  const width = param('Width', 40);`,
      `  sheetMetal(2);`,
      `  sketch('xy', () => {`,
      `    rect(width, 60);`,
      `  }).name('Sketch 1');`,
      `  tab().name('Tab 1');`,
      `});`,
    ));
  });

  it('with a thickness where the part states rules, ignores it: one statement, previewed and written', async () => {
    const base = await serve();
    const request = { feature: 'tab', op: 'add', side: 'flip', thickness: 3, profile: active };
    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview.body).toEqual({ success: true, preview: `tab().flip()` });
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await written(base, PART);
    expect(newCode.match(/sheetMetal\(/g)).toHaveLength(1);
    expect(newCode).toContain(`  tab().flip().name('Tab 1');`);
  });

  it('refuses what no tab is made from', async () => {
    const base = await serve();
    const ok = { feature: 'tab', op: 'add', side: 'one', profile: active };
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'remove' }, 'a tab adds material: op must be "add" or "new" — cut a sheet metal part with cut() or extrude().remove()'],
      [{ op: 'fuse' }, 'op must be "add" or "new"'],
      [{ side: 'both' }, 'side must be "one", "flip" or "symmetric"'],
      [{ side: undefined }, 'side must be "one", "flip" or "symmetric"'],
      [
        { profile: { mode: 'face', entity: { shapeId: 'a', sub: { type: 'face', index: 0 } } } },
        'a tab is made from a sketch, not from a face: profile must be {mode: "active"|"bound", filePath, line} of the sketch — draw the sketch on the face instead',
      ],
      [{ profile: { mode: 'curves', picks: [] } }, 'profile must be {mode: "active"|"bound", filePath, line} of the sketch'],
      [{ profile: undefined }, 'profile must be {mode: "active"|"bound", filePath, line} of the sketch'],
      [{ thickness: 0 }, 'the thickness must be a number greater than 0, or an expression'],
      [{ thickness: -1 }, 'the thickness must be a number greater than 0, or an expression'],
      [{ thickness: '' }, 'the thickness must be a number greater than 0, or an expression'],
      [{ op: 'new', scope: [{ filePath: FILE, line: 10 }] }, 'a separate body (op "new") takes no scope — the scope narrows the boolean operation'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, { ...ok, ...fields }), JSON.stringify(fields))
        .toEqual({ status: 400, body: { error } });
    }
    expect(relayed).toEqual([]);
  });
});

describe('the edit route', () => {
  it('reads a written statement back and edits one option, the rest as written', async () => {
    currentCode = WRITTEN;
    const base = await serve();
    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: parsedTab({
        side: 'flip', profileText: 's', rulesText: 'sm', regions: ['r1'],
        scopeTexts: ['b'], scopeRefs: [{ line: 7, column: 12 }],
      }),
      statement: `tab(s).flip().region('r1').rules(sm).scope(b)`,
    });

    const edit = {
      feature: 'tab',
      edit: { filePath: FILE, line: 10, column: 13 },
      expectedStatement: parsed.body.statement,
      op: 'add', side: 'symmetric',
    };
    const preview = await post(`${base}/apply-feature`, { ...edit, preview: true });
    expect(preview.body).toMatchObject({ success: true, preview: `tab(s).symmetric().region('r1').rules(sm).scope(b)` });

    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    const newCode = await written(base, WRITTEN);
    expect(newCode.split('\n')[9])
      .toBe(`  const tb = tab(s).symmetric().region('r1').rules(sm).scope(b).name('Base'); // the base`);
    expect(newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('re-sources the profile, and replaces the scope and the regions', async () => {
    currentCode = WRITTEN;
    const base = await serve();
    const edit = {
      feature: 'tab',
      edit: { filePath: FILE, line: 10, column: 13 },
      op: 'add', side: 'flip',
      profile: { mode: 'bound', filePath: FILE, line: 8, column: 13 },
      scope: [],
      regions: [],
    };
    // The emptied region list is the transform's to drop: it prunes the declarations with the chain.
    expect((await post(`${base}/apply-feature`, { ...edit, preview: true })).body)
      .toMatchObject({ success: true, preview: `tab(s2).flip().region('r1').rules(sm)` });
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    expect(relayed[0].spec.edit.tab).toEqual({
      op: 'add', side: 'flip', scope: [], regionPicks: [],
      profile: { kind: 'sketch', producer: 0 }, regionSketch: { line: 8, column: 13 },
    });
    expect((await written(base, WRITTEN)).split('\n')[9]).toBe(`  const tb = tab(s2).flip().rules(sm).name('Base'); // the base`);
    const kept = await post(`${base}/apply-feature`, { ...edit, preview: true, profile: undefined, scope: [{ kind: 'verbatim', sourceIndex: 0 }], regions: undefined });
    expect(kept.body).toMatchObject({ success: true, preview: `tab(s).flip().region('r1').rules(sm).scope(b)` });
  });

  it('refuses a bad operation, a bad side, a face as the profile and a statement that changed', async () => {
    currentCode = WRITTEN;
    const base = await serve();
    const target = { filePath: FILE, line: 10, column: 13 };
    const ok = { feature: 'tab', edit: target, op: 'add', side: 'flip' };
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'remove' }, 'a tab adds material: op must be "add" or "new" — cut a sheet metal part with cut() or extrude().remove()'],
      [{ side: 'up' }, 'side must be "one", "flip" or "symmetric"'],
      [{ profile: { mode: 'face', entity: { shapeId: 'a', sub: { type: 'face', index: 0 } } } }, 'an edited tab profile must be {mode: "bound", filePath, line} of the sketch'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, { ...ok, ...fields }), JSON.stringify(fields)).toEqual({ status: 400, body: { error } });
    }
    const stale = await post(`${base}/apply-feature`, { ...ok, expectedStatement: 'tab(s)' });
    expect(stale.status).toBe(422);
    expect(stale.body.reason).toBe('the statement changed since the dialog opened — re-open it to edit the current code');
  });
});

describe('the preview route', () => {
  const body = (fields: Record<string, unknown> = {}) => ({
    feature: 'tab', op: 'add', side: 'one', profile: { filePath: FILE, line: 6 }, ...fields,
  });

  it('hands the kernel the side as its two flags, and no thickness when the rules give it', async () => {
    const base = await serve();
    const sides: [string, boolean, boolean][] = [['one', false, false], ['flip', true, false], ['symmetric', false, true]];
    for (const [side, flip, symmetric] of sides) {
      expect((await post(`${base}/feature-ghost`, body({ side }))).body, side).toEqual({ success: true, solids: [] });
      expect(ghosted, side).toEqual({
        feature: 'tab', op: 'add', flip, symmetric, profile: { filePath: FILE, line: 6 }, thickness: null,
      });
    }
    await post(`${base}/feature-ghost`, body({ op: 'new', thickness: null }));
    expect(ghosted).toMatchObject({ op: 'new', thickness: null });
  });

  it('resolves the thickness the dialog asks for where the statement will sit', async () => {
    currentCode = NO_RULES;
    const base = await serve();
    await post(`${base}/feature-ghost`, body({ thickness: 1.5 }));
    expect(ghosted.thickness).toBe(1.5);
    await post(`${base}/feature-ghost`, body({
      thickness: 'width / 20', valueScope: { kind: 'append', filePath: FILE, line: 4, column: 23 },
    }));
    expect(ghosted.thickness).toBe(2);
  });

  it('passes the region picks and the edited statement\'s own call site', async () => {
    const base = await serve();
    await post(`${base}/feature-ghost`, body({ regions: [{ name: 'r1' }], exclude: { filePath: FILE, line: 10 } }));
    expect(ghosted).toMatchObject({ regions: [{ name: 'r1' }], exclude: { filePath: FILE, line: 10 } });
  });

  it('passes the kernel\'s refusal through', async () => {
    const base = await serve();
    ghostAnswer = { status: 200, reason: 'tab() needs a closed profile.', surface: true };
    expect(await post(`${base}/feature-ghost`, body())).toEqual({
      status: 200, body: { success: false, reason: 'tab() needs a closed profile.', surface: true },
    });
  });

  it('refuses a request no tab preview is built from', async () => {
    const base = await serve();
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'remove' }, 'Invalid op'],
      [{ op: undefined }, 'Invalid op'],
      [{ side: 'both' }, 'Invalid side'],
      [{ side: undefined }, 'Invalid side'],
      [{ profile: { kind: 'face', shapeId: 'a', index: 0 } }, 'Invalid profile reference'],
      [{ profile: undefined }, 'Invalid profile reference'],
      [{ thickness: 0 }, 'Invalid thickness'],
      [{ thickness: -2 }, 'Invalid thickness'],
      [{ thickness: {} }, 'Invalid dimension'],
      [{ exclude: { line: 3 } }, 'Invalid exclude reference'],
      [{ regions: 'all' }, 'regions must be 0-64 region picks'],
    ];
    for (const [fields, reason] of cases) {
      ghosted = undefined;
      const answer = await post(`${base}/feature-ghost`, body(fields));
      expect(answer, JSON.stringify(fields)).toEqual({ status: 400, body: { success: false, reason } });
      expect(ghosted, JSON.stringify(fields)).toBeUndefined();
    }
    // An expression the server cannot evaluate draws nothing and refuses nothing.
    const unknown = await post(`${base}/feature-ghost`, body({ thickness: 'nope' }));
    expect(unknown).toEqual({ status: 200, body: { success: false, reason: 'That value is not a number the preview can resolve.' } });
    expect(ghosted).toBeUndefined();
  });
});
