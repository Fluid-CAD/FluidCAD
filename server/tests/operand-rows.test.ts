// The shared pieces of a statement written from rows of curve or surface
// picks, on a fixture tool `join(left, right)` — a curve row and a surface
// row — one written `wrap(gap, along, { onto })`, a value before its rows
// and a row in an options object, one written `chain(...links)` and
// `rail(gap, onto, ...links, { cap })`, an ordered rest row whose picks are
// each an argument of their own, and one written `stack(gap, ...layers)`, a
// rest row that is not ordered: OperandRows (the rows' check, rendering,
// read-back, edit and part ledger), WordOption (a chained one-word option) and the `.direction(…)`
// chain helpers of Directions.

import { describe, it, expect } from 'vitest';
import { findEditableCallAt, getJavaScriptParser, splitLines, type TSNode } from '../src/code-editor/index.ts';
import { decomposeChain, type ChainSegment } from '../src/apply-feature-edit/ast/chain.ts';
import {
  Directions,
  OperandRows,
  WordOption,
  type ApplyFeatureEditSpec,
  type EditRenderSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

const wire = (line: number, nameHint = 'c'): Producer => ({ line, column: 0, featureType: 'wire', nameHint, bind: true });
const surface = (line: number): Producer => ({ line, column: 0, featureType: 'surface', nameHint: 's', bind: true });
const solid = (line: number): Producer => ({ line, column: 0, featureType: 'extrude', nameHint: 'e', bind: true });
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

/** Names by producer index, null for an unnamed one. */
const named = (...names: (string | null)[]) => (producer: number): string | null => names[producer] ?? null;

/** The fixture: a curve row and a surface row. */
const JOIN = new OperandRows<'left' | 'right'>({
  callee: 'join',
  tool: 'join',
  rows: {
    left: { kind: 'curve', label: 'the left side', wants: 'a curve or edges' },
    right: { kind: 'surface', label: 'the right side', wants: 'a surface or faces' },
  },
  shapeError: 'join() takes two rows — edit it in the source',
});

/** A spec over a curve (0), a surface (1) and a solid (2) with an edge part (0) and a face part (1). */
const SPEC: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'> = {
  producers: [wire(3), surface(4), solid(5)],
  parts: [bucket(2, 'sideEdges', 0), bucket(2, 'endFaces')],
};

/** The call on `line` of `code`: its root arguments, its members by name, and where it starts. */
async function callAt(code: string, line: number): Promise<{ args: TSNode[]; members: Map<string, ChainSegment>; start: number }> {
  const tree = (await getJavaScriptParser()).parse(code);
  const call = findEditableCallAt(tree, splitLines(code), line)!;
  const chain = decomposeChain(call)!;
  return { args: chain.root.args, members: new Map(chain.members.map(member => [member.name, member])), start: call.startIndex };
}

const CODE = src(
  `import { join } from 'fluidcad/core'`,
  ``,
  `const rail = sketch('xy', () => {})`,
  `const skin = load('skin.step')`,
  `join(rail, [skin, e.endFaces()]).mode('all').direction('z')`,
  `join(rail)`,
  `join(...rows, skin)`,
);

describe('OperandRows', () => {
  it('lists its rows in argument order with the kind each takes', () => {
    expect(JOIN.names).toEqual(['left', 'right']);
    expect(JOIN.kinds).toEqual({ left: 'curve', right: 'surface' });
  });

  it('writes the call with each row in its place, one pick bare and several as a list', () => {
    const args = JOIN.arguments({ left: [whole(0)], right: [whole(1), selector(1)] }, SPEC.parts, named('rail', 'skin', 'e'));
    expect(args).toEqual({ left: 'rail', right: '[skin, e.endFaces()]' });
    expect(JOIN.call(args)).toBe('join(rail, [skin, e.endFaces()])');
  });

  it('words a malformed spec as the tool, with what is wrong when given', () => {
    expect(JOIN.malformed()).toBe('malformed join edit spec');
    expect(JOIN.malformed('bad mode')).toBe('malformed join edit spec: bad mode');
  });

  describe('check', () => {
    it('answers the selector parts the rows render', () => {
      expect(JOIN.check({ left: [selector(0)], right: [whole(1), selector(1)] }, SPEC)).toEqual({ parts: [0, 1] });
    });

    it('refuses a pick of the wrong kind as malformed, naming the row', () => {
      expect(JOIN.check({ left: [whole(1)], right: [whole(1)] }, SPEC)).toEqual({
        error: 'malformed join edit spec: the left side takes curves and edges: a pick references a statement that is neither',
      });
      expect(JOIN.check({ left: [whole(0)], right: [selector(0)] }, SPEC)).toEqual({
        error: 'malformed join edit spec: the right side takes surfaces and faces, not an edge',
      });
    });

    it('refuses an empty row in the tool\'s own words, the first row first', () => {
      expect(JOIN.check({ left: [], right: [] }, SPEC)).toEqual({ error: 'join: the left side is empty — pick a curve or edges for it' });
      expect(JOIN.check({ left: [whole(0)], right: [] }, SPEC)).toEqual({ error: 'join: the right side is empty — pick a surface or faces for it' });
    });
  });

  describe('parse and read', () => {
    it('reads each row back with its operands, the statements they name and the argument as written', async () => {
      const { args, start } = await callAt(CODE, 5);
      expect(JOIN.parse(args, start)).toEqual({
        leftTexts: ['rail'],
        leftRefs: [{ line: 3, column: 13 }],
        rightTexts: ['skin', 'e.endFaces()'],
        rightRefs: [{ line: 4, column: 13 }, null],
        leftArg: 'rail',
        rightArg: '[skin, e.endFaces()]',
      });
    });

    it('refuses another count of arguments, or a spread, in the tool\'s words', async () => {
      const short = await callAt(CODE, 6);
      expect(JOIN.parse(short.args, short.start)).toEqual({ error: 'join() takes two rows — edit it in the source' });
      const spread = await callAt(CODE, 7);
      expect(JOIN.parse(spread.args, spread.start)).toEqual({ error: 'join() takes two rows — edit it in the source' });
    });

    it('reads rows given by argument node, wherever they sit in the call', async () => {
      const { args, start } = await callAt(CODE, 5);
      const read = JOIN.read({ left: args[1], right: args[0] }, start);
      expect(read.leftArg).toBe('[skin, e.endFaces()]');
      expect(read.rightTexts).toEqual(['rail']);
    });
  });

  describe('edited', () => {
    const parsed = {
      leftTexts: ['rail'], leftRefs: [null], rightTexts: ['skin'], rightRefs: [null],
      leftArg: 'rail', rightArg: '[skin,  /* kept */ e.endFaces()]',
    };
    const editSpec = (parts: Part[] = []): EditRenderSpec => ({
      feature: 'intersection-curve', producers: [wire(3, 'rail2'), solid(5)], parts,
    });

    it('writes a kept row (absent too) verbatim and a re-picked row from its picks', () => {
      const result = JOIN.edited({ left: { kind: 'keep' } }, parsed, editSpec(), named());
      expect(result).toEqual({ args: { left: 'rail', right: '[skin,  /* kept */ e.endFaces()]' }, parts: [] });

      const repicked = JOIN.edited({ left: { kind: 'picks', picks: [whole(0)] } }, parsed, editSpec(), named());
      expect(repicked).toEqual({ args: { left: 'rail2', right: '[skin,  /* kept */ e.endFaces()]' }, parts: [] });
    });

    it('names a re-picked producer by the binding before its hint, and answers the parts the re-picks render', () => {
      const spec = editSpec([bucket(1, 'endFaces')]);
      const result = JOIN.edited({ right: { kind: 'picks', picks: [selector(0)] } }, parsed, spec, named(null, 'body'));
      expect(result).toEqual({ args: { left: 'rail', right: 'body.endFaces()' }, parts: [0] });
    });

    it('refuses a row neither kept nor picked, and a re-picked row that fails its check', () => {
      const odd = { kind: 'other' } as unknown as { kind: 'keep' };
      expect(JOIN.edited({ right: odd }, parsed, editSpec(), named())).toEqual({
        error: 'malformed join edit spec: the right side is neither kept nor picked',
      });
      expect(JOIN.edited({ left: { kind: 'picks', picks: [] } }, parsed, editSpec(), named())).toEqual({
        error: 'join: the left side is empty — pick a curve or edges for it',
      });
    });
  });

  describe('with a value before the rows and a row in an options object', () => {
    /** The fixture: `wrap(gap, along, { onto })` — a value, a curve row and a surface row written as an option. */
    const WRAP = new OperandRows<'along' | 'onto'>({
      callee: 'wrap',
      tool: 'wrap',
      values: ['gap'],
      rows: {
        along: { kind: 'curve', label: 'the curves', wants: 'a curve or edges' },
        onto: { kind: 'surface', label: '{ onto }', wants: 'faces', option: true },
      },
      shapeError: 'wrap() takes the gap, the curves and { onto } — edit it in the source',
      optionsError: 'wrap: the only option is { onto: faces } — edit it in the source',
    });
    const WRAPPED = src(
      `const rail = sketch('xy', () => {})`,
      `const onto = load('skin.step')`,
      `wrap(2, rail, { onto: [onto, e.endFaces()] })`,
      `wrap(gap * 2, [rail], { onto })`,
      `wrap(2, rail)`,
      `wrap(2, ...rails, { onto })`,
      `wrap(2, rail, onto)`,
      `wrap(2, rail, {})`,
      `wrap(2, rail, { onto, extend: true })`,
      `wrap(2, rail, { [key]: onto })`,
      `wrap(2, rail, { ...options })`,
      `wrap(2, rail, { 'onto': onto, /* kept */ })`,
    );

    it('lists every row, the option among them, with the kind each takes', () => {
      expect(WRAP.names).toEqual(['along', 'onto']);
      expect(WRAP.kinds).toEqual({ along: 'curve', onto: 'surface' });
    });

    it('writes the values first, the argument rows, then the option rows as one object, shorthand for a variable of its own name', () => {
      const args = WRAP.arguments({ along: [whole(0)], onto: [whole(1), selector(1)] }, SPEC.parts, named('rail', 'skin', 'e'));
      expect(args).toEqual({ along: 'rail', onto: '[skin, e.endFaces()]' });
      expect(WRAP.call(args, ['2'])).toBe('wrap(2, rail, { onto: [skin, e.endFaces()] })');
      expect(WRAP.call({ along: 'rail', onto: 'onto' }, ['gap'])).toBe('wrap(gap, rail, { onto })');
    });

    it('reads the rows back past the values, an option by its key and a shorthand as the variable it names', async () => {
      const listed = await callAt(WRAPPED, 3);
      expect(WRAP.parse(listed.args, listed.start)).toEqual({
        alongTexts: ['rail'],
        alongRefs: [{ line: 1, column: 13 }],
        ontoTexts: ['onto', 'e.endFaces()'],
        ontoRefs: [{ line: 2, column: 13 }, null],
        alongArg: 'rail',
        ontoArg: '[onto, e.endFaces()]',
      });
      const shorthand = await callAt(WRAPPED, 4);
      expect(WRAP.parse(shorthand.args, shorthand.start)).toEqual({
        alongTexts: ['rail'],
        alongRefs: [{ line: 1, column: 13 }],
        ontoTexts: ['onto'],
        ontoRefs: [{ line: 2, column: 13 }],
        alongArg: '[rail]',
        ontoArg: 'onto',
      });
      const quoted = await callAt(WRAPPED, 12);
      expect(WRAP.parse(quoted.args, quoted.start)).toMatchObject({ ontoTexts: ['onto'], ontoArg: 'onto' });
    });

    it('refuses another count of arguments, a spread or no options object in the shape\'s words', async () => {
      for (const line of [5, 6, 7]) {
        const { args, start } = await callAt(WRAPPED, line);
        expect(WRAP.parse(args, start), `line ${line}`).toEqual({ error: 'wrap() takes the gap, the curves and { onto } — edit it in the source' });
      }
    });

    it('refuses an options object missing its row, with another key, a computed key or a spread in the options\' words', async () => {
      for (const line of [8, 9, 10, 11]) {
        const { args, start } = await callAt(WRAPPED, line);
        expect(WRAP.parse(args, start), `line ${line}`).toEqual({ error: 'wrap: the only option is { onto: faces } — edit it in the source' });
      }
    });

    it('writes an edit with the rows kept or re-picked in their places', () => {
      const parsed = {
        alongTexts: ['rail'], alongRefs: [null], ontoTexts: ['onto'], ontoRefs: [null], alongArg: 'rail', ontoArg: 'onto',
      };
      const edited = WRAP.edited({ along: { kind: 'picks', picks: [whole(0)] } }, parsed, {
        feature: 'intersection-curve', producers: [wire(3, 'rail2')], parts: [],
      }, named());
      expect(edited).toEqual({ args: { along: 'rail2', onto: 'onto' }, parts: [] });
      expect(WRAP.call((edited as { args: Record<'along' | 'onto', string> }).args, ['2.50'])).toBe('wrap(2.50, rail2, { onto })');
    });
  });

  describe('an edit that keeps operands of the statement by their place', () => {
    const parsed = {
      leftTexts: ['rail', 'e.sideEdges(1)'], leftRefs: [null, null], rightTexts: ['skin'], rightRefs: [null],
      leftArg: '[rail,  /* kept */ e.sideEdges(1)]', rightArg: 'skin',
    };
    const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });
    const editSpec = (parts: Part[] = []): EditRenderSpec => ({
      feature: 'intersection-curve', producers: [wire(3, 'rail2'), solid(5)], parts,
    });

    it('writes a kept operand as the statement has it, among new picks, in the order given', () => {
      const result = JOIN.edited(
        { left: { kind: 'picks', picks: [kept(1), whole(0), kept(0)] } }, parsed, editSpec(), named(),
      );
      expect(result).toEqual({ args: { left: '[e.sideEdges(1), rail2, rail]', right: 'skin' }, parts: [] });
    });

    it('writes one kept operand bare, and answers the parts of the new picks alone', () => {
      expect(JOIN.edited({ left: { kind: 'picks', picks: [kept(1)] } }, parsed, editSpec(), named()))
        .toEqual({ args: { left: 'e.sideEdges(1)', right: 'skin' }, parts: [] });
      const spec = editSpec([bucket(1, 'sideEdges', 4)]);
      expect(JOIN.edited({ left: { kind: 'picks', picks: [kept(0), selector(0)] } }, parsed, spec, named(null, 'body')))
        .toEqual({ args: { left: '[rail, body.sideEdges(4)]', right: 'skin' }, parts: [0] });
    });

    it('writes a row given back exactly as the statement has it as written, comment and spacing included', () => {
      expect(JOIN.edited({ left: { kind: 'picks', picks: [kept(0), kept(1)] } }, parsed, editSpec(), named()))
        .toEqual({ args: { left: '[rail,  /* kept */ e.sideEdges(1)]', right: 'skin' }, parts: [] });
    });

    it('refuses to keep an operand the statement does not have', () => {
      for (const sourceIndex of [2, -1, 0.5]) {
        expect(JOIN.edited({ left: { kind: 'picks', picks: [kept(sourceIndex)] } }, parsed, editSpec(), named()), `${sourceIndex}`)
          .toEqual({ error: 'malformed join edit spec: the left side keeps an operand the statement does not have' });
      }
    });

    it('still checks the new picks beside a kept operand', () => {
      expect(JOIN.edited({ left: { kind: 'picks', picks: [kept(0), whole(1)] } }, parsed, editSpec(), named())).toEqual({
        error: 'malformed join edit spec: the left side takes curves and edges: a pick references a statement that is neither',
      });
    });
  });

  describe('with an ordered rest row, each pick an argument of its own', () => {
    const REFUSALS = {
      ordered: true,
      spread: 'chain() spreads its links — edit it in the source',
      list: 'chain() lists its links — edit it in the source',
      none: 'chain() has no link — edit it in the source',
    };
    /** The fixture: `chain(...links)` — one ordered rest row of curve picks. */
    const CHAIN = new OperandRows<'links'>({
      callee: 'chain',
      tool: 'chain',
      rows: { links: { kind: 'curve', label: 'the links', wants: 'curves or edges', rest: REFUSALS } },
      shapeError: 'chain() takes its links — edit it in the source',
    });
    /** The fixture: `rail(gap, onto, ...links, { cap })` — a value, a row, the rest row, an option row. */
    const RAIL = new OperandRows<'onto' | 'links' | 'cap'>({
      callee: 'rail',
      tool: 'rail',
      values: ['gap'],
      rows: {
        onto: { kind: 'surface', label: 'the face', wants: 'a surface or faces' },
        links: { kind: 'curve', label: 'the links', wants: 'curves or edges', rest: REFUSALS },
        cap: { kind: 'surface', label: '{ cap }', wants: 'faces', option: true },
      },
      shapeError: 'rail() takes the gap, the face, its links and { cap } — edit it in the source',
    });
    const CHAINED = src(
      `const rail = sketch('xy', () => {})`,
      `const tail = sketch('xz', () => {})`,
      `chain(e.sideEdges(0), rail, tail)`,
      `chain(rail)`,
      `chain(e.sideEdges(0),  /* then */ rail,`,
      `  tail)`,
      `chain(...links)`,
      `chain(rail, ...links)`,
      `chain([rail, tail])`,
      `chain(rail, [tail])`,
      `chain()`,
      `rail(2, skin, rail, tail, { cap })`,
      `rail(2, skin, { cap })`,
      `rail(2, skin, rail, tail)`,
      `rail(2, { cap })`,
      `rail(...all, skin, rail, { cap })`,
    );
    const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });
    /** A spec over two curves (0, 1) and a solid (2) with two edge parts (0, 1). */
    const CHAIN_SPEC: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'> = {
      producers: [wire(1, 'a'), wire(2, 'b'), solid(5)],
      parts: [bucket(2, 'sideEdges', 0), bucket(2, 'sideEdges', 1)],
    };
    const chainEdit = (parts: Part[] = CHAIN_SPEC.parts): EditRenderSpec => ({
      feature: 'intersection-curve', producers: CHAIN_SPEC.producers, parts,
    });
    const parsed = {
      linksTexts: ['e.sideEdges(0)', 'rail', 'tail'], linksRefs: [null, null, null],
      linksArg: 'e.sideEdges(0),  /* then */ rail,\n  tail',
    };

    it('names its ordered row, and refuses a second rest row or a row after it', () => {
      expect(CHAIN.ordered).toEqual(['links']);
      expect(RAIL.ordered).toEqual(['links']);
      expect(JOIN.ordered).toEqual([]);
      const row = { kind: 'curve' as const, label: 'a row', wants: 'curves', rest: REFUSALS };
      const plain = { kind: 'curve' as const, label: 'a row', wants: 'curves' };
      const refusal = 'bad: a rest row is the one such row, after every other argument row';
      expect(() => new OperandRows({ callee: 'bad', tool: 'bad', rows: { a: row, b: row }, shapeError: '' })).toThrow(refusal);
      expect(() => new OperandRows({ callee: 'bad', tool: 'bad', rows: { a: row, b: plain }, shapeError: '' })).toThrow(refusal);
    });

    it('writes each pick as its own argument, in pick order, one pick too', () => {
      const names = named('a', 'b', 'e');
      const args = CHAIN.arguments({ links: [selector(1), whole(1), whole(0), selector(0)] }, CHAIN_SPEC.parts, names);
      expect(args).toEqual({ links: 'e.sideEdges(1), b, a, e.sideEdges(0)' });
      expect(CHAIN.call(args)).toBe('chain(e.sideEdges(1), b, a, e.sideEdges(0))');
      expect(CHAIN.call(CHAIN.arguments({ links: [whole(0)] }, CHAIN_SPEC.parts, names))).toBe('chain(a)');
    });

    it('writes the other order as the other statement', () => {
      const names = named('a', 'b', 'e');
      expect(CHAIN.call(CHAIN.arguments({ links: [whole(0), whole(1)] }, CHAIN_SPEC.parts, names))).toBe('chain(a, b)');
      expect(CHAIN.call(CHAIN.arguments({ links: [whole(1), whole(0)] }, CHAIN_SPEC.parts, names))).toBe('chain(b, a)');
    });

    it('writes a pick given twice once, where it is first given, and counts its part once', () => {
      const picks = [whole(1), selector(0), whole(0), whole(1), selector(0)];
      expect(CHAIN.arguments({ links: picks }, CHAIN_SPEC.parts, named('a', 'b', 'e'))).toEqual({ links: 'b, e.sideEdges(0), a' });
      const checked = CHAIN.check({ links: picks }, { ...CHAIN_SPEC, parts: [CHAIN_SPEC.parts[0]] });
      expect(checked).toEqual({ parts: [0] });
      expect(CHAIN.partsError((checked as { parts: number[] }).parts, { parts: [CHAIN_SPEC.parts[0]] })).toBeNull();
    });

    it('leaves a pick given twice in a row that is not a rest row as it was', () => {
      const args = JOIN.arguments({ left: [whole(0), whole(0)], right: [whole(1)] }, SPEC.parts, named('rail', 'skin'));
      expect(args).toEqual({ left: '[rail, rail]', right: 'skin' });
    });

    it('writes the values and the rows before it first, and the options object after it', () => {
      const args = RAIL.arguments(
        { onto: [whole(1)], links: [whole(0), selector(0)], cap: [selector(1)] },
        [bucket(2, 'sideEdges', 0), bucket(2, 'endFaces')],
        named('a', 'skin', 'e'),
      );
      expect(args).toEqual({ onto: 'skin', links: 'a, e.sideEdges(0)', cap: 'e.endFaces()' });
      expect(RAIL.call(args, ['2'])).toBe('rail(2, skin, a, e.sideEdges(0), { cap: e.endFaces() })');
    });

    it('refuses an empty rest row and a pick of the wrong kind as any other row does', () => {
      expect(CHAIN.check({ links: [] }, CHAIN_SPEC)).toEqual({ error: 'chain: the links is empty — pick curves or edges for it' });
      expect(CHAIN.check({ links: [selector(0)] }, { producers: [solid(5)], parts: [bucket(0, 'endFaces')] })).toEqual({
        error: 'malformed chain edit spec: the links takes curves and edges, not a face',
      });
    });

    it('reads each argument back as one operand, with the statement it names and the argument list as written', async () => {
      const three = await callAt(CHAINED, 3);
      expect(CHAIN.parse(three.args, three.start)).toEqual({
        linksTexts: ['e.sideEdges(0)', 'rail', 'tail'],
        linksRefs: [null, { line: 1, column: 13 }, { line: 2, column: 13 }],
        linksArg: 'e.sideEdges(0), rail, tail',
      });
      const one = await callAt(CHAINED, 4);
      expect(CHAIN.parse(one.args, one.start)).toEqual({
        linksTexts: ['rail'], linksRefs: [{ line: 1, column: 13 }], linksArg: 'rail',
      });
      const spaced = await callAt(CHAINED, 5);
      expect(CHAIN.parse(spaced.args, spaced.start)).toMatchObject({
        linksTexts: ['e.sideEdges(0)', 'rail', 'tail'],
        linksArg: 'e.sideEdges(0),  /* then */ rail,\n  tail',
      });
    });

    it('refuses a spread, a list and no argument, each in its own words', async () => {
      for (const [line, error] of [
        [7, REFUSALS.spread], [8, REFUSALS.spread], [9, REFUSALS.list], [10, REFUSALS.list], [11, REFUSALS.none],
      ] as const) {
        const { args, start } = await callAt(CHAINED, line);
        expect(CHAIN.parse(args, start), `line ${line}`).toEqual({ error });
      }
    });

    it('reads the rest row between the rows before it and the options object', async () => {
      const full = await callAt(CHAINED, 12);
      expect(RAIL.parse(full.args, full.start)).toEqual({
        ontoTexts: ['skin'], ontoRefs: [null], ontoArg: 'skin',
        capTexts: ['cap'], capRefs: [null], capArg: 'cap',
        linksTexts: ['rail', 'tail'],
        linksRefs: [{ line: 1, column: 13 }, { line: 2, column: 13 }],
        linksArg: 'rail, tail',
      });
      const none = await callAt(CHAINED, 13);
      expect(RAIL.parse(none.args, none.start)).toEqual({ error: REFUSALS.none });
      const shape = { error: 'rail() takes the gap, the face, its links and { cap } — edit it in the source' };
      for (const line of [14, 15, 16]) {
        const { args, start } = await callAt(CHAINED, line);
        expect(RAIL.parse(args, start), `line ${line}`).toEqual(shape);
      }
    });

    it('edits by the whole new list: kept operands as written, new picks between them, in the order given', () => {
      const added = CHAIN.edited({ links: { kind: 'picks', picks: [kept(0), kept(1), kept(2), whole(0)] } }, parsed, chainEdit([]), named());
      expect(added).toEqual({ args: { links: 'e.sideEdges(0), rail, tail, a' }, parts: [] });

      const removed = CHAIN.edited({ links: { kind: 'picks', picks: [kept(0), kept(2)] } }, parsed, chainEdit([]), named());
      expect(removed).toEqual({ args: { links: 'e.sideEdges(0), tail' }, parts: [] });

      const moved = CHAIN.edited({ links: { kind: 'picks', picks: [kept(2), kept(0), kept(1)] } }, parsed, chainEdit([]), named());
      expect(moved).toEqual({ args: { links: 'tail, e.sideEdges(0), rail' }, parts: [] });

      const between = CHAIN.edited(
        { links: { kind: 'picks', picks: [kept(0), selector(1), kept(2)] } }, parsed, chainEdit(), named(null, null, 'body'),
      );
      expect(between).toEqual({ args: { links: 'e.sideEdges(0), body.sideEdges(1), tail' }, parts: [1] });
    });

    it('writes a list given back unchanged, a kept row and an absent one as the statement has them', () => {
      const same = { args: { links: 'e.sideEdges(0),  /* then */ rail,\n  tail' }, parts: [] };
      expect(CHAIN.edited({ links: { kind: 'picks', picks: [kept(0), kept(1), kept(2)] } }, parsed, chainEdit([]), named())).toEqual(same);
      expect(CHAIN.edited({ links: { kind: 'keep' } }, parsed, chainEdit([]), named())).toEqual(same);
      expect(CHAIN.edited({}, parsed, chainEdit([]), named())).toEqual(same);
    });

    it('writes an element of an edit given twice once: a kept operand, a new pick', () => {
      const result = CHAIN.edited(
        { links: { kind: 'picks', picks: [kept(1), whole(0), kept(1), whole(0), kept(0)] } }, parsed, chainEdit([]), named(),
      );
      expect(result).toEqual({ args: { links: 'rail, a, e.sideEdges(0)' }, parts: [] });
    });

    it('refuses an edit to an empty list, and a kept operand the statement does not have', () => {
      expect(CHAIN.edited({ links: { kind: 'picks', picks: [] } }, parsed, chainEdit([]), named())).toEqual({
        error: 'chain: the links is empty — pick curves or edges for it',
      });
      expect(CHAIN.edited({ links: { kind: 'picks', picks: [kept(0), kept(3)] } }, parsed, chainEdit([]), named())).toEqual({
        error: 'malformed chain edit spec: the links keeps an operand the statement does not have',
      });
    });
  });

  describe('with a rest row that is not ordered, lists read as their elements and none as empty', () => {
    const SPREAD = 'stack() spreads its layers — edit it in the source';
    /** The fixture: `stack(gap, ...layers)` — a value, then a rest row of surface picks that takes lists and none. */
    const STACK = new OperandRows<'layers'>({
      callee: 'stack',
      tool: 'stack',
      values: ['gap'],
      rows: { layers: { kind: 'surface', label: 'the layers', wants: 'surfaces or faces', rest: { ordered: false, spread: SPREAD } } },
      shapeError: 'stack() takes the gap and its layers — edit it in the source',
    });
    const STACKED = src(
      `const skin = load('skin.step')`,
      `stack(2, [skin, e.endFaces()], top)`,
      `stack(2)`,
      `stack(2, ...layers)`,
      `stack(2, [skin, ...layers])`,
      `stack(2, [], skin)`,
      `stack()`,
    );
    const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });
    const stackEdit: EditRenderSpec = { feature: 'intersection-curve', producers: SPEC.producers, parts: SPEC.parts };
    const listed = { layersTexts: ['skin', 'e.endFaces()', 'top'], layersRefs: [null, null, null], layersArg: '[skin, e.endFaces()], top' };
    const none = { layersTexts: [], layersRefs: [], layersArg: '' };

    it('is resolved together, not pick by pick, and writes each pick as its own argument after the values', () => {
      expect(STACK.ordered).toEqual([]);
      const args = STACK.arguments({ layers: [whole(1), selector(1), whole(1)] }, SPEC.parts, named(null, 'skin', 'e'));
      expect(args).toEqual({ layers: 'skin, e.endFaces()' });
      expect(STACK.call(args, ['2'])).toBe('stack(2, skin, e.endFaces())');
    });

    it("reads a list's elements as operands beside the bare ones, the arguments as written", async () => {
      const read = await callAt(STACKED, 2);
      expect(STACK.parse(read.args, read.start)).toEqual({ ...listed, layersRefs: [{ line: 1, column: 13 }, null, null] });
    });

    it('reads no operand as an empty row, which a kept edit writes as no argument', async () => {
      const read = await callAt(STACKED, 3);
      expect(STACK.parse(read.args, read.start)).toEqual(none);
      const edited = STACK.edited({}, none, stackEdit, named());
      expect(edited).toEqual({ args: { layers: '' }, parts: [] });
      expect(STACK.call((edited as { args: Record<'layers', string> }).args, ['2'])).toBe('stack(2)');
    });

    it('fills an empty row with new picks, and refuses an edit that leaves it empty', () => {
      expect(STACK.edited({ layers: { kind: 'picks', picks: [selector(1)] } }, none, stackEdit, named(null, null, 'e')))
        .toEqual({ args: { layers: 'e.endFaces()' }, parts: [1] });
      expect(STACK.edited({ layers: { kind: 'picks', picks: [] } }, none, stackEdit, named())).toEqual({
        error: 'stack: the layers is empty — pick surfaces or faces for it',
      });
    });

    it("keeps a list as written, and once edited writes the elements it keeps each as an argument", () => {
      expect(STACK.edited({ layers: { kind: 'picks', picks: [kept(0), kept(1), kept(2)] } }, listed, stackEdit, named()))
        .toEqual({ args: { layers: '[skin, e.endFaces()], top' }, parts: [] });
      expect(STACK.edited({ layers: { kind: 'picks', picks: [kept(0), kept(2)] } }, listed, stackEdit, named()))
        .toEqual({ args: { layers: 'skin, top' }, parts: [] });
    });

    it('refuses a spread, in a list too, a list holding nothing and a missing value', async () => {
      for (const [line, error] of [
        [4, SPREAD], [5, SPREAD],
        [6, 'stack() takes the gap and its layers — edit it in the source'],
        [7, 'stack() takes the gap and its layers — edit it in the source'],
      ] as const) {
        const { args, start } = await callAt(STACKED, line);
        expect(STACK.parse(args, start), `line ${line}`).toEqual({ error });
      }
    });
  });

  describe('with chained rows, one of them a guide row that takes points', () => {
    const SPREAD = '.through() spreads its guides — edit it in the source';
    /** The fixture: `patch(...rim).beside(...faces).through(...guides)` — a rest row, then two chained rows, the last of guides. */
    const PATCH = new OperandRows<'rim' | 'beside' | 'through', 'through'>({
      callee: 'patch',
      tool: 'patch',
      rows: {
        rim: { kind: 'curve', label: 'the rim', wants: 'edges', rest: { ordered: false, spread: 'patch() spreads its rim — edit it in the source' } },
        beside: { kind: 'surface', label: 'the faces beside', wants: 'faces', chain: true, rest: { ordered: false, spread: '.beside() spreads its faces — edit it in the source' } },
        through: { kind: 'guide', label: 'the guides', wants: 'points or curves', chain: true, rest: { ordered: true, spread: SPREAD } },
      },
      shapeError: 'patch() is given an empty list — edit it in the source',
    });
    const PATCHED = src(
      `const rail = sketch('xy', () => {})`,
      `patch(rail).through([rail, e.sideEdges(0).start()], tip).beside(e.endFaces()).name('Patch 1')`,
      `patch(rail)`,
      `patch(rail).through(...tips)`,
      `patch(rail).beside([])`,
    );
    const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });
    const point = (part: number) => ({ kind: 'point' as const, point: { kind: 'edge' as const, part, end: 'start' as const } });
    const patchEdit: EditRenderSpec = { feature: 'intersection-curve', producers: SPEC.producers, parts: SPEC.parts };
    const bare = {
      rimTexts: ['rail'], rimRefs: [{ line: 1, column: 13 }], rimArg: 'rail',
      besideTexts: [], besideRefs: [], besideArg: '',
      throughTexts: [], throughRefs: [], throughArg: '',
    };
    const chained = {
      ...bare,
      besideTexts: ['e.endFaces()'], besideRefs: [null], besideArg: 'e.endFaces()',
      throughTexts: ['rail', 'e.sideEdges(0).start()', 'tip'], throughRefs: [{ line: 1, column: 13 }, null, null],
      throughArg: '[rail, e.sideEdges(0).start()], tip',
    };

    it('lists the chained rows after the arguments, as the ones that may be empty, an ordered one resolved pick by pick', () => {
      expect(PATCH.names).toEqual(['rim', 'beside', 'through']);
      expect(PATCH.kinds).toEqual({ rim: 'curve', beside: 'surface', through: 'guide' });
      expect(PATCH.optional).toEqual(['beside', 'through']);
      expect(PATCH.ordered).toEqual(['through']);
      expect(() => new OperandRows<'a' | 'b'>({
        callee: 'f', tool: 'f', shapeError: '',
        rows: { a: { kind: 'curve', label: 'a', wants: 'a' }, b: { kind: 'surface', label: 'b', wants: 'b', chain: true } },
      })).toThrow('f: a chained row says how its arguments are read, as a rest row does');
    });

    it('writes a chained row as its chain, each pick an argument, a point as the end of its edge, and no chain for an empty row', () => {
      const args = PATCH.arguments(
        { rim: [whole(0)], beside: [], through: [point(0), whole(0), point(0)] }, SPEC.parts, named('rail', null, 'e'),
      );
      expect(args).toEqual({ rim: 'rail', beside: '', through: 'e.sideEdges(0).start(), rail' });
      expect(PATCH.call(args) + PATCH.chain('beside', args) + PATCH.chain('through', args))
        .toBe('patch(rail).through(e.sideEdges(0).start(), rail)');
    });

    it('checks a chained row as its kind, empty or not, a point by the part it names, and counts the part a point renders', () => {
      expect(PATCH.check({ rim: [whole(0)], beside: [], through: [] }, SPEC)).toEqual({ parts: [] });
      expect(PATCH.check({ rim: [whole(0)], beside: [selector(1)], through: [point(0)] }, SPEC)).toEqual({ parts: [1, 0] });
      expect(PATCH.check({ rim: [], beside: [], through: [] }, SPEC)).toEqual({ error: 'patch: the rim is empty — pick edges for it' });
      expect(PATCH.check({ rim: [whole(0)], beside: [point(0)], through: [] }, SPEC))
        .toEqual({ error: 'malformed patch edit spec: the faces beside holds a pick of an unknown kind' });
      expect(PATCH.check({ rim: [whole(0)], beside: [], through: [point(7)] }, SPEC))
        .toEqual({ error: 'malformed patch edit spec: a point of the guides references no selector part' });
      expect(PATCH.check({ rim: [whole(0)], beside: [], through: [selector(1)] }, SPEC))
        .toEqual({ error: 'malformed patch edit spec: the guides takes curves and edges, not a face' });
      const unstaged = { kind: 'point', point: { kind: 'sketch', producer: 0, target: { line: 2 } } };
      expect(PATCH.check({ rim: [whole(0)], beside: [], through: [unstaged] }, { ...SPEC, producers: [{ ...wire(3), featureType: 'sketch' }] }))
        .toEqual({ error: 'malformed patch edit spec: the guides names a sketch point whose export was not staged' });
    });

    it('reads each chained row off its chain, in any order, a list as its elements, and empty where the statement has no such chain', async () => {
      const read = await callAt(PATCHED, 2);
      expect(PATCH.parse(read.args, read.start, read.members)).toEqual(chained);
      const plain = await callAt(PATCHED, 3);
      expect(PATCH.parse(plain.args, plain.start, plain.members)).toEqual(bare);
      expect(PATCH.parse(plain.args, plain.start)).toEqual(bare);
    });

    it("refuses a spread in a chain in the row's words and a list of nothing in the statement's", async () => {
      for (const [line, error] of [[4, SPREAD], [5, 'patch() is given an empty list — edit it in the source']] as const) {
        const { args, members, start } = await callAt(PATCHED, line);
        expect(PATCH.parse(args, start, members), `line ${line}`).toEqual({ error });
      }
    });

    it('edits a chained row by its whole new list, a point among the kept, and empties it with none', () => {
      expect(PATCH.edited({}, chained, patchEdit, named())).toEqual({
        args: { rim: 'rail', beside: 'e.endFaces()', through: '[rail, e.sideEdges(0).start()], tip' }, parts: [],
      });
      expect(PATCH.edited({ through: { kind: 'picks', picks: [kept(2), point(0)] } }, chained, patchEdit, named(null, null, 'e'))).toEqual({
        args: { rim: 'rail', beside: 'e.endFaces()', through: 'tip, e.sideEdges(0).start()' }, parts: [0],
      });
      const emptied = PATCH.edited({ beside: { kind: 'picks', picks: [] }, through: { kind: 'picks', picks: [] } }, chained, patchEdit, named());
      expect(emptied).toEqual({ args: { rim: 'rail', beside: '', through: '' }, parts: [] });
      expect(PATCH.edited({ rim: { kind: 'picks', picks: [] } }, chained, patchEdit, named()))
        .toEqual({ error: 'patch: the rim is empty — pick edges for it' });
    });
  });

  describe('partsError', () => {
    it('passes when every part is rendered exactly once', () => {
      expect(JOIN.partsError([1, 0], SPEC)).toBeNull();
    });

    it('refuses a part rendered twice or not at all, naming what may own one', () => {
      expect(JOIN.partsError([0], SPEC)).toBe('malformed join edit spec: every selector part belongs to exactly one pick');
      expect(JOIN.partsError([0, 0], SPEC, 'one pick or the direction')).toBe(
        'malformed join edit spec: every selector part belongs to exactly one pick or the direction',
      );
    });
  });
});

describe('WordOption', () => {
  const mode = new WordOption<'direction' | 'normal'>('mode', ['direction', 'normal']);

  it('knows its words', () => {
    expect(mode.has('normal')).toBe(true);
    expect(mode.has('sideways')).toBe(false);
    expect(mode.has(undefined)).toBe(false);
  });

  it('writes no chain for the default and the chain for any other word', () => {
    expect(mode.chain('direction')).toBe('');
    expect(mode.chain('normal')).toBe(`.mode('normal')`);
  });

  it('reads the chain back: the default when absent, the word, and refuses anything else', async () => {
    const code = src(
      `join(a, b)`,
      `join(a, b).mode('normal')`,
      `join(a, b).mode(m)`,
      `join(a, b).mode('sideways')`,
      `join(a, b).mode()`,
    );
    const read = async (line: number) => mode.read((await callAt(code, line)).members.get('mode'));
    expect(await read(1)).toEqual({ value: 'direction' });
    expect(await read(2)).toEqual({ value: 'normal' });
    const refusal = { error: `the .mode() argument is not 'direction' or 'normal' — edit it in the source` };
    expect(await read(3)).toEqual(refusal);
    expect(await read(4)).toEqual(refusal);
    expect(await read(5)).toEqual(refusal);
  });

  it('reads a create request\'s field, absent as the default, and an edit\'s, absent as kept', () => {
    expect(mode.fromRequest(undefined)).toEqual({ value: 'direction' });
    expect(mode.fromRequest(null)).toEqual({ value: 'direction' });
    expect(mode.fromRequest('normal')).toEqual({ value: 'normal' });
    expect(mode.editFromRequest(undefined)).toEqual({ value: undefined });
    expect(mode.editFromRequest('normal')).toEqual({ value: 'normal' });
    expect(mode.fromRequest('sideways')).toEqual({ error: 'mode must be "direction" or "normal"' });
    expect(mode.editFromRequest(3)).toEqual({ error: 'mode must be "direction" or "normal"' });
  });
});

describe('Directions, as a .direction(…) chain', () => {
  const spec = {
    producers: [{ line: 7, column: 0, featureType: 'axis', nameHint: 'a', bind: true }, solid(5)],
    parts: [bucket(1, 'sideEdges', 2)],
  } satisfies Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>;

  it('writes the chain for a text and nothing for none', () => {
    expect(Directions.chain(`'z'`)).toBe(`.direction('z')`);
    expect(Directions.chain(null)).toBe('');
  });

  it('answers the selector part a picked edge or face renders, and none for the other forms', () => {
    expect(Directions.parts({ kind: 'edge' })).toEqual([0]);
    expect(Directions.parts({ kind: 'face', part: 3 })).toEqual([3]);
    expect(Directions.parts({ kind: 'standard', axis: 'z' })).toEqual([]);
    expect(Directions.parts({ kind: 'axis', producer: 0 })).toEqual([]);
  });

  it('reads the chain back verbatim, null when absent, and refuses another argument shape', async () => {
    const code = src(
      `join(a, b)`,
      `join(a, b).direction(e.sideEdges(2))`,
      `join(a, b).direction('z', 'x')`,
      `join(a, b).direction(...d)`,
    );
    const read = async (line: number) => Directions.readChain((await callAt(code, line)).members.get('direction'));
    expect(await read(1)).toEqual({ text: null });
    expect(await read(2)).toEqual({ text: 'e.sideEdges(2)' });
    const refusal = { error: 'the .direction() chain has an argument shape the dialog cannot edit — edit it in the source' };
    expect(await read(3)).toEqual(refusal);
    expect(await read(4)).toEqual(refusal);
  });

  it('edits the argument: kept as written (absent too), cleared, or a new direction with its part', () => {
    expect(Directions.edited(undefined, `'x'`, spec, named())).toEqual({ text: `'x'`, parts: [] });
    expect(Directions.edited({ kind: 'keep' }, null, spec, named())).toEqual({ text: null, parts: [] });
    expect(Directions.edited({ kind: 'cleared' }, `'x'`, spec, named())).toEqual({ text: null, parts: [] });
    expect(Directions.edited({ kind: 'axis', producer: 0 }, `'x'`, spec, named())).toEqual({ text: 'a', parts: [] });
    expect(Directions.edited({ kind: 'edge', part: 0 }, null, spec, named(null, 'body'))).toEqual({ text: 'body.sideEdges(2)', parts: [0] });
  });

  it('refuses a new direction the spec does not hold, in the check\'s own words', () => {
    expect(Directions.edited({ kind: 'axis', producer: 1 }, null, spec, named())).toEqual({
      error: 'the direction references a non-axis producer',
    });
  });
});
