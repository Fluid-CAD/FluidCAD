import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { createFeatureGhostRouter } from '../../src/routes/feature-ghost/index.ts';

// The repeat and copy arms of the live-geometry endpoint: the contract between
// each dialog's slots and the request the kernel receives. The kernel itself is
// covered by lib's ghost tests — what matters here is that the dialog's body
// arrives as resolved numbers and explicit refs, and that a body no kind
// accepts is refused instead of half-built.
let server: http.Server;
let baseUrl: string;

/** The last request the route handed to the kernel. */
let received: any;
let code: string;

const FILE = '/ws/m.fluid.js';

const fakeServer = {
  getCurrentCode: () => code,
  getCurrentFileName: () => FILE,
  getParamDefinitions: () => [] as unknown[],
  getRenderedInstances: () => [] as unknown[],
  getRenderedParts: () => [] as unknown[],
  featureGhost: async (request: unknown) => {
    received = request;
    return { status: 200, solids: [] };
  },
  sketchRegions: async (request: unknown) => {
    received = request;
    return { status: 200, regions: [{ key: 'circle#1', index: 0, name: 'c1', items: [{ line: 4, callee: 'circle', far: false }], selected: true, meshes: [] }] };
  },
  sketchOffsetPlan: async (request: unknown) => {
    received = request;
    return {
      status: 200,
      chains: [{ closed: false, edges: [{ kind: 'line', source: 0, start: [0, 3], end: [40, 3], joinNext: null }] }],
      solids: [{ meshes: [] }],
    };
  },
};

/** A linear repeat exactly as the dialog sends it. */
function linearBody(overrides: Record<string, unknown> = {}) {
  return {
    feature: 'repeat',
    kind: 'linear',
    targets: [{ filePath: FILE, line: 7 }],
    axes: [{ kind: 'standard', axis: 'x' }],
    plane: null,
    directions: [{ count: 3, offset: 40, length: null }],
    centered: false,
    count: null,
    sweep: null,
    angle: null,
    ...overrides,
  };
}

/** A linear copy exactly as the dialog sends it. */
function copyBody(overrides: Record<string, unknown> = {}) {
  return {
    feature: 'copy',
    kind: 'linear',
    targets: [{ filePath: FILE, line: 7 }],
    axes: [{ kind: 'standard', axis: 'x' }],
    directions: [{ count: 3, offset: 40, length: null }],
    centered: false,
    count: null,
    sweep: null,
    ...overrides,
  };
}

async function postGhost(body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/feature-ghost`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** The route on a throwaway port, fresh per block — every dialog shares it. */
function useGhostRoute(): void {
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', createFeatureGhostRouter(fakeServer as never));

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  beforeEach(() => {
    received = undefined;
    code = '';
  });
}

describe('feature-ghost route — repeat', () => {
  useGhostRoute();

  it('passes a linear repeat through as resolved numbers', async () => {
    const { status, body } = await postGhost(linearBody());

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toMatchObject({
      feature: 'repeat',
      kind: 'linear',
      targets: [{ filePath: FILE, line: 7 }],
      axes: [{ kind: 'standard', axis: 'x' }],
      directions: [{ count: 3, offset: 40, length: null }],
      centered: false,
    });
  });

  it('carries the total-span spacing form as it stands', async () => {
    await postGhost(linearBody({
      directions: [{ count: 4, offset: null, length: 120 }],
      centered: true,
    }));

    // The kernel divides the span across the gaps — the route only resolves.
    expect(received.directions).toEqual([{ count: 4, offset: null, length: 120 }]);
    expect(received.centered).toBe(true);
  });

  it('pairs each direction with its own axis', async () => {
    await postGhost(linearBody({
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'edge', shapeId: 's1', index: 4 }],
      directions: [
        { count: 2, offset: 40, length: null },
        { count: 3, offset: 10, length: null },
      ],
    }));

    expect(received.axes).toEqual([
      { kind: 'standard', axis: 'x' },
      { kind: 'edge', shapeId: 's1', index: 4 },
    ]);
    expect(received.directions).toHaveLength(2);
  });

  it('resolves a spacing bound to a top-level parameter', async () => {
    code = ['const spacing = 25', 'sketch("xy", () => {})'].join('\n');

    await postGhost(linearBody({
      directions: [{ count: 3, offset: 'spacing', length: null }],
    }));

    expect(received.directions[0].offset).toBe(25);
  });

  /**
   * How a parametric model is actually written — `{ count: sides, offset: 360
   * / sides }`. The names come from the file's top-level params; the sum is
   * worked out here so the dialog gets a ghost instead of nothing.
   */
  it('works out arithmetic over the file\'s parameters', async () => {
    code = ['const sides = param("Sides", 6)', 'sketch("xy", () => {})'].join('\n');

    await postGhost(linearBody({
      kind: 'circular',
      directions: [],
      count: 'sides',
      sweep: { mode: 'offset', value: '360 / sides' },
    }));

    expect(received.count).toBe(6);
    expect(received.sweep).toEqual({ mode: 'offset', value: 60 });
  });

  it('handles the rest of the arithmetic a dimension is written with', async () => {
    code = ['const width = 40', 'const gap = 10'].join('\n');

    const cases: [string, number][] = [
      ['width + gap', 50],
      ['width - gap * 2', 20],
      ['(width + gap) / 2', 25],
      ['-gap', -10],
      ['width % 30', 10],
      ['2 ** 5', 32],
    ];
    for (const [expression, expected] of cases) {
      await postGhost(linearBody({
        directions: [{ count: 3, offset: expression, length: null }],
      }));
      expect(received?.directions?.[0]?.offset, expression).toBe(expected);
      received = undefined;
    }
  });

  /**
   * A real model derives its dimensions — `const holeX = plateW / 2 -
   * edgeOff` — and then repeats over `2 * holeX`. Only the literals reach the
   * extracted params; the derived chain (arithmetic, references to earlier
   * constants, `Math.*` calls) is folded in on top, in file order.
   */
  it('resolves derived top-level constants, chains and Math included', async () => {
    code = [
      'const plateW = 2.94',
      'const edgeOff = 0.49',
      'const holeX = plateW / 2 - edgeOff',
      'const diag = Math.hypot(3, 4)',
      'const spacing = diag - holeX',
      'sketch("xy", () => {})',
    ].join('\n');

    await postGhost(linearBody({
      directions: [{ count: 2, offset: '2 * holeX', length: null }],
    }));
    expect(received.directions[0].offset).toBeCloseTo(1.96);

    await postGhost(linearBody({
      directions: [{ count: 2, offset: 'spacing', length: null }],
    }));
    expect(received.directions[0].offset).toBeCloseTo(5 - 0.98);
  });

  /** Dialog-typed `Math.*` is the same whitelist — constants and calls. */
  it('works out Math constants and calls typed into the dialog', async () => {
    code = 'const r = 10';

    await postGhost(linearBody({
      directions: [{ count: 3, offset: 'Math.PI * r', length: null }],
    }));
    expect(received.directions[0].offset).toBeCloseTo(Math.PI * 10);

    await postGhost(linearBody({
      directions: [{ count: 3, offset: 'Math.max(r, 25)', length: null }],
    }));
    expect(received.directions[0].offset).toBe(25);
  });

  /**
   * A derived constant built on a `param()` uses the registry's current,
   * override-aware value — the scene was built with that, not the source
   * default.
   */
  it('derives constants from the registry\'s current param values', async () => {
    code = ['const w = param("W", 10)', 'const half = w / 2'].join('\n');
    const previous = fakeServer.getParamDefinitions;
    fakeServer.getParamDefinitions = () => [{ label: 'W', currentValue: 30 }] as never;
    try {
      await postGhost(linearBody({
        directions: [{ count: 2, offset: 'half', length: null }],
      }));
      expect(received.directions[0].offset).toBe(15);
    } finally {
      fakeServer.getParamDefinitions = previous;
    }
  });

  it('refuses an expression whose names it cannot resolve', async () => {
    const { status, body } = await postGhost(linearBody({
      directions: [{ count: 3, offset: 'spacing * 2', length: null }],
    }));

    // Not an error — the statement preview still works, the ghost just clears.
    // Nor a notice: an unresolvable dimension is a limitation of the preview,
    // not something to tell the user about per keystroke.
    expect(status).toBe(200);
    expect(body.success).toBe(false);
    expect(body.surface).toBeFalsy();
    expect(received).toBeUndefined();
  });

  /**
   * The evaluator reads text a dialog typed. It must work sums out and
   * nothing else — no call or member access beyond `Math`'s own, no division
   * by zero.
   */
  it('refuses anything that is not arithmetic', async () => {
    code = 'const width = 40';

    for (const expression of [
      'width.toFixed(0)',
      'Math.constructor(1)',
      'width = 1',
      'width / 0',
      '[1][0]',
      'width > 10',
      "'40'",
    ]) {
      const { status, body } = await postGhost(linearBody({
        directions: [{ count: 3, offset: expression, length: null }],
      }));
      expect(status, expression).toBe(200);
      expect(body.success, expression).toBe(false);
      expect(received, expression).toBeUndefined();
    }
    // A conditional over the names is arithmetic, as every dialog's value scope reads it: the number it comes to.
    await postGhost(linearBody({ directions: [{ count: 3, offset: 'width > 10 ? width / 2 : 2', length: null }] }));
    expect(received.directions[0].offset).toBe(20);
  });

  it('marks the kernel refusals worth reading out loud', async () => {
    const capped = {
      status: 422,
      reason: '299 instances is more than the preview draws.',
      surface: true,
    };
    const previous = fakeServer.featureGhost;
    fakeServer.featureGhost = async () => capped as never;
    try {
      const { status, body } = await postGhost(linearBody());
      expect(status).toBe(422);
      expect(body).toMatchObject({ success: false, reason: capped.reason, surface: true });
    } finally {
      fakeServer.featureGhost = previous;
    }
  });

  it('passes a connector axis through — a copy of one with its slot', async () => {
    await postGhost(linearBody({
      axes: [{ kind: 'connector', filePath: FILE, line: 5 }, { kind: 'connector', filePath: FILE, line: 5, slot: 2 }],
      directions: [
        { count: 3, offset: 10, length: null },
        { count: 2, offset: 5, length: null },
      ],
    }));
    expect(received).toMatchObject({
      axes: [{ kind: 'connector', filePath: FILE, line: 5 }, { kind: 'connector', filePath: FILE, line: 5, slot: 2 }],
    });
  });

  it('passes a circular repeat with its count and sweep', async () => {
    await postGhost(linearBody({
      kind: 'circular',
      axes: [{ kind: 'axis', filePath: FILE, line: 3 }],
      directions: [],
      count: 6,
      sweep: { mode: 'angle', value: 360 },
    }));

    expect(received).toMatchObject({
      kind: 'circular',
      count: 6,
      sweep: { mode: 'angle', value: 360 },
      axes: [{ kind: 'axis', filePath: FILE, line: 3 }],
    });
  });

  it('passes a mirror repeat with its plane and no axis', async () => {
    await postGhost(linearBody({
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'face', shapeId: 's1', index: 2 },
    }));

    expect(received).toMatchObject({
      kind: 'mirror',
      axes: [],
      plane: { kind: 'face', shapeId: 's1', index: 2 },
    });
  });

  it('passes a rotate repeat with its angle', async () => {
    await postGhost(linearBody({
      kind: 'rotate',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      angle: 45,
    }));

    expect(received).toMatchObject({ kind: 'rotate', angle: 45 });
  });

  it('refuses a body no kind accepts', async () => {
    const bodies: Record<string, unknown>[] = [
      // An unknown kind.
      linearBody({ kind: 'spiral' }),
      // Nothing to repeat.
      linearBody({ targets: [] }),
      // A direction with no axis to walk along.
      linearBody({ axes: [] }),
      // Two spacings for one direction, and none at all.
      linearBody({ directions: [{ count: 3, offset: 40, length: 120 }] }),
      linearBody({ directions: [{ count: 3, offset: null, length: null }] }),
      // A circular repeat missing the angle it distributes.
      linearBody({ kind: 'circular', directions: [], count: 6, sweep: null }),
      // A rotate with no angle to turn by.
      linearBody({ kind: 'rotate', directions: [], angle: null }),
      // A mirror with no plane to reflect across.
      linearBody({ kind: 'mirror', axes: [], directions: [] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — copy', () => {
  useGhostRoute();

  it('passes a linear copy through as resolved numbers', async () => {
    const { status, body } = await postGhost(copyBody());

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toMatchObject({
      feature: 'copy',
      kind: 'linear',
      targets: [{ filePath: FILE, line: 7 }],
      axes: [{ kind: 'standard', axis: 'x' }],
      directions: [{ count: 3, offset: 40, length: null }],
      centered: false,
    });
  });

  it('carries the total-span spacing form as it stands', async () => {
    await postGhost(copyBody({
      directions: [{ count: 4, offset: null, length: 120 }],
      centered: true,
    }));

    // The kernel divides the span across the gaps — the route only resolves.
    expect(received.directions).toEqual([{ count: 4, offset: null, length: 120 }]);
    expect(received.centered).toBe(true);
  });

  it('pairs each direction with its own axis', async () => {
    await postGhost(copyBody({
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'edge', shapeId: 's1', index: 4 }],
      directions: [
        { count: 2, offset: 40, length: null },
        { count: 3, offset: 10, length: null },
      ],
    }));

    expect(received.axes).toEqual([
      { kind: 'standard', axis: 'x' },
      { kind: 'edge', shapeId: 's1', index: 4 },
    ]);
    expect(received.directions).toHaveLength(2);
  });

  it('passes a circular copy with its count and sweep', async () => {
    await postGhost(copyBody({
      kind: 'circular',
      axes: [{ kind: 'axis', filePath: FILE, line: 3 }],
      directions: [],
      count: 6,
      sweep: { mode: 'angle', value: 360 },
    }));

    expect(received).toMatchObject({
      kind: 'circular',
      count: 6,
      sweep: { mode: 'angle', value: 360 },
      axes: [{ kind: 'axis', filePath: FILE, line: 3 }],
    });
  });

  /**
   * A skip list names literal positions, so it crosses as it stands — nothing
   * here goes near the expression resolver.
   */
  it('carries the skip list through untouched', async () => {
    await postGhost(copyBody({
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'standard', axis: 'y' }],
      directions: [
        { count: 3, offset: 40, length: null },
        { count: 2, offset: 30, length: null },
      ],
      skip: [[1, 0], [2]],
    }));

    expect(received.skip).toEqual([[1, 0], [2]]);
  });

  it('reads an absent skip list as skipping nothing', async () => {
    await postGhost(copyBody());

    expect(received.skip).toEqual([]);
  });

  it('refuses a skip list that is not whole index tuples', async () => {
    const bodies: Record<string, unknown>[] = [
      copyBody({ skip: [[1.5]] }),
      copyBody({ skip: [[-1]] }),
      copyBody({ skip: [[]] }),
      // One direction, so no cell has a second index.
      copyBody({ skip: [[1, 0]] }),
      // The tuple form is the wire's, for both kinds.
      copyBody({ skip: [1] }),
      copyBody({ kind: 'circular', directions: [], count: 6, sweep: { mode: 'angle', value: 360 }, skip: [[1, 0]] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.reason).toContain('skip');
    }
    expect(received).toBeUndefined();
  });

  it('resolves a copy\'s dimensions against the file\'s parameters', async () => {
    code = ['const sides = param("Sides", 6)', 'sketch("xy", () => {})'].join('\n');

    await postGhost(copyBody({
      kind: 'circular',
      directions: [],
      count: 'sides',
      sweep: { mode: 'offset', value: '360 / sides' },
    }));

    expect(received.count).toBe(6);
    expect(received.sweep).toEqual({ mode: 'offset', value: 60 });
  });

  /**
   * Connector copies: a connector target is a call site like any other, and
   * a connector axis — with a copy's slot — crosses as it stands; the frames
   * the kernel places ride back beside the solids.
   */
  it('passes a connector axis through and answers with the frames the kernel placed', async () => {
    const frame = {
      origin: { x: 0, y: 30, z: 10 },
      xDirection: { x: 0, y: 1, z: 0 },
      yDirection: { x: -1, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 1 },
    };
    const previous = fakeServer.featureGhost;
    fakeServer.featureGhost = async (request: unknown) => {
      received = request;
      return { status: 200, solids: [], frames: [frame] } as never;
    };
    try {
      const { status, body } = await postGhost(copyBody({
        kind: 'circular',
        axes: [{ kind: 'connector', filePath: FILE, line: 5, slot: 2 }],
        directions: [],
        count: 4,
        sweep: { mode: 'angle', value: 360 },
      }));
      expect(status).toBe(200);
      expect(body).toEqual({ success: true, solids: [], frames: [frame] });
      expect(received.axes).toEqual([{ kind: 'connector', filePath: FILE, line: 5, slot: 2 }]);

      await postGhost(copyBody({ axes: [{ kind: 'connector', filePath: FILE, line: 5 }] }));
      expect(received.axes).toEqual([{ kind: 'connector', filePath: FILE, line: 5 }]);
    } finally {
      fakeServer.featureGhost = previous;
    }
  });

  it('refuses a connector axis with no call site or a slot that is not a whole index', async () => {
    for (const axis of [
      { kind: 'connector', line: 5 },
      { kind: 'connector', filePath: FILE, line: 5, slot: -1 },
      { kind: 'connector', filePath: FILE, line: 5, slot: 1.5 },
    ]) {
      const result = await postGhost(copyBody({ axes: [axis] }));
      expect(result.status, JSON.stringify(axis)).toBe(400);
    }
    expect(received).toBeUndefined();
  });

  /**
   * The follow form, "Along a repeat": the connectors and the repeat they
   * follow cross by call site, and nothing else rides — the kernel reads the
   * instances off the repeat.
   */
  it('passes a copy along a repeat through as the repeat it follows', async () => {
    const { status } = await postGhost({
      feature: 'copy', kind: 'pattern',
      targets: [{ filePath: FILE, line: 9 }],
      pattern: { filePath: FILE, line: 8 },
    });

    expect(status).toBe(200);
    expect(received).toEqual({
      feature: 'copy', kind: 'pattern',
      targets: [{ filePath: FILE, line: 9 }],
      axes: [], directions: [], centered: false, count: null, sweep: null, skip: [],
      pattern: { filePath: FILE, line: 8 },
    });
  });

  it("refuses a copy along a repeat with no repeat, or with the other kinds' fields", async () => {
    const base = { feature: 'copy', kind: 'pattern', targets: [{ filePath: FILE, line: 9 }], pattern: { filePath: FILE, line: 8 } };
    for (const body of [
      { ...base, pattern: undefined },
      { ...base, pattern: { line: 8 } },
      { ...base, targets: [] },
      { ...base, axes: [{ kind: 'standard', axis: 'z' }] },
      { ...base, count: 6 },
      { ...base, centered: true },
    ]) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
    }
    expect(received).toBeUndefined();
  });

  it('refuses a body no kind accepts', async () => {
    const bodies: Record<string, unknown>[] = [
      // A repeat kind the copy doesn't have — copy walks or spins, nothing else.
      copyBody({ kind: 'mirror', axes: [], directions: [] }),
      copyBody({ kind: 'rotate', directions: [], angle: 45 }),
      // Nothing to copy.
      copyBody({ targets: [] }),
      // A direction with no axis to walk along.
      copyBody({ axes: [] }),
      // Two spacings for one direction, and none at all.
      copyBody({ directions: [{ count: 3, offset: 40, length: 120 }] }),
      copyBody({ directions: [{ count: 3, offset: null, length: null }] }),
      // A circular copy missing the angle it divides, and its count.
      copyBody({ kind: 'circular', directions: [], count: 6, sweep: null }),
      copyBody({
        kind: 'circular', directions: [], count: null, sweep: { mode: 'angle', value: 360 },
      }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — offset', () => {
  useGhostRoute();

  it('passes the offset dialog through as a resolved number and explicit picks', async () => {
    code = 'const wall = 3';
    const { status, body } = await postGhost({
      feature: 'offset',
      distance: 'wall',
      close: true,
      entities: [{ shapeId: 'e1' }, { shapeId: 'e2' }],
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'offset',
      distance: 3,
      close: true,
      entities: [{ shapeId: 'e1' }, { shapeId: 'e2' }],
    });
  });

  it('carries the whole-sketch form as an empty pick list', async () => {
    await postGhost({ feature: 'offset', distance: -2, close: false, entities: [] });

    expect(received).toEqual({
      feature: 'offset',
      distance: -2,
      close: false,
      entities: [],
    });
  });

  it('refuses a missing, zero, or unresolvable-pick body', async () => {
    const bodies = [
      // No distance at all, and one the sign check refuses.
      { feature: 'offset', entities: [{ shapeId: 'e1' }] },
      { feature: 'offset', distance: 0, entities: [{ shapeId: 'e1' }] },
      // Malformed picks: not a list, and an entry without a shapeId.
      { feature: 'offset', distance: 2 },
      { feature: 'offset', distance: 2, entities: [{ index: 1 }] },
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });

  it('clears the ghost on an expression the file cannot resolve', async () => {
    code = '';
    const { status, body } = await postGhost({
      feature: 'offset',
      distance: 'wall',
      close: false,
      entities: [{ shapeId: 'e1' }],
    });

    // A 200 refusal: the dialog silently clears rather than erroring.
    expect(status).toBe(200);
    expect(body.success).toBe(false);
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — fillet2d', () => {
  useGhostRoute();

  it('passes the fillet dialog through as a resolved number and explicit picks', async () => {
    code = 'const r = 3';
    const { status, body } = await postGhost({
      feature: 'fillet2d',
      radius: 'r',
      entities: [{ shapeId: 'e1' }, { shapeId: 'e2' }],
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'fillet2d',
      radius: 3,
      entities: [{ shapeId: 'e1' }, { shapeId: 'e2' }],
    });
  });

  it('carries the whole-sketch form as an empty pick list', async () => {
    await postGhost({ feature: 'fillet2d', radius: 4, entities: [] });

    expect(received).toEqual({
      feature: 'fillet2d',
      radius: 4,
      entities: [],
    });
  });

  it('refuses a missing, non-positive, or unresolvable-pick body', async () => {
    const bodies = [
      // No radius at all, and two the sign check refuses.
      { feature: 'fillet2d', entities: [{ shapeId: 'e1' }] },
      { feature: 'fillet2d', radius: 0, entities: [{ shapeId: 'e1' }] },
      { feature: 'fillet2d', radius: -2, entities: [{ shapeId: 'e1' }] },
      // Malformed picks: not a list, and an entry without a shapeId.
      { feature: 'fillet2d', radius: 2 },
      { feature: 'fillet2d', radius: 2, entities: [{ index: 1 }] },
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });

  it('clears the ghost on an expression the file cannot resolve', async () => {
    code = '';
    const { status, body } = await postGhost({
      feature: 'fillet2d',
      radius: 'r',
      entities: [{ shapeId: 'e1' }],
    });

    // A 200 refusal: the dialog silently clears rather than erroring.
    expect(status).toBe(200);
    expect(body.success).toBe(false);
    expect(received).toBeUndefined();
  });
});

/** A linear in-sketch copy exactly as the dialog sends it. */
function copy2dBody(overrides: Record<string, unknown> = {}) {
  return {
    feature: 'copy2d',
    kind: 'linear',
    entities: [{ shapeId: 'e1' }],
    axes: [{ kind: 'local', axis: 'x' }],
    directions: [{ count: 3, offset: 40, length: null }],
    centered: false,
    center: null,
    count: null,
    sweep: null,
    ...overrides,
  };
}

describe('feature-ghost route — copy2d', () => {
  useGhostRoute();

  it('passes a linear in-sketch copy through as resolved numbers', async () => {
    code = 'const spacing = 25';
    const { status, body } = await postGhost(copy2dBody({
      axes: [{ kind: 'local', axis: 'x' }, { kind: 'edge', shapeId: 'line1' }],
      directions: [
        { count: 3, offset: 'spacing', length: null },
        { count: 2, offset: null, length: 90 },
      ],
      centered: true,
      skip: [[1, 0]],
    }));

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'copy2d',
      kind: 'linear',
      entities: [{ shapeId: 'e1' }],
      axes: [{ kind: 'local', axis: 'x' }, { kind: 'edge', shapeId: 'line1' }],
      directions: [
        { count: 3, offset: 25, length: null },
        { count: 2, offset: null, length: 90 },
      ],
      centered: true,
      center: null,
      count: null,
      sweep: null,
      skip: [[1, 0]],
    });
  });

  it('passes a circular copy with its center resolved, empty picks allowed', async () => {
    code = 'const cx = 15';
    const { status, body } = await postGhost(copy2dBody({
      kind: 'circular',
      // The whole-sketch (target-less) statement form the edit dialog sends.
      entities: [],
      axes: [],
      directions: [],
      center: ['cx', '-cx / 3'],
      count: 6,
      sweep: { mode: 'angle', value: 360 },
      skip: [[2]],
    }));

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'copy2d',
      kind: 'circular',
      entities: [],
      axes: [],
      directions: [],
      centered: false,
      center: [15, -5],
      count: 6,
      sweep: { mode: 'angle', value: 360 },
      skip: [[2]],
    });
  });

  it('refuses a body no kind accepts', async () => {
    const bodies = [
      // Kinds the in-sketch copy doesn't have.
      copy2dBody({ kind: 'mirror', axes: [], directions: [] }),
      // Malformed picks: not a list, and an entry without a shapeId.
      copy2dBody({ entities: undefined }),
      copy2dBody({ entities: [{ index: 1 }] }),
      // Axis forms only the 3D family carries, and an axis/direction mismatch.
      copy2dBody({ axes: [{ kind: 'standard', axis: 'x' }] }),
      copy2dBody({ axes: [{ kind: 'axis', filePath: FILE, line: 3 }] }),
      copy2dBody({ axes: [] }),
      // Two spacings for one direction, and none at all.
      copy2dBody({ directions: [{ count: 3, offset: 40, length: 120 }] }),
      copy2dBody({ directions: [{ count: 3, offset: null, length: null }] }),
      // A circular copy missing its center, its count, and its sweep.
      copy2dBody({
        kind: 'circular', axes: [], directions: [],
        count: 6, sweep: { mode: 'angle', value: 360 },
      }),
      copy2dBody({
        kind: 'circular', axes: [], directions: [],
        center: [0, 0], sweep: { mode: 'angle', value: 360 },
      }),
      copy2dBody({
        kind: 'circular', axes: [], directions: [], center: [0, 0], count: 6,
      }),
      // A circular copy spins about a center, never an axis.
      copy2dBody({
        kind: 'circular', axes: [{ kind: 'local', axis: 'x' }], directions: [],
        center: [0, 0], count: 6, sweep: { mode: 'angle', value: 360 },
      }),
      // A skip tuple wider than the directions it names.
      copy2dBody({ skip: [[1, 0]] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });

  it('clears the ghost on an expression the file cannot resolve', async () => {
    code = '';
    const { status, body } = await postGhost(copy2dBody({
      directions: [{ count: 3, offset: 'spacing', length: null }],
    }));

    // A 200 refusal: the dialog silently clears rather than erroring.
    expect(status).toBe(200);
    expect(body.success).toBe(false);
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — mirror', () => {
  useGhostRoute();

  /** A mirror exactly as the dialog sends it. */
  function mirrorBody(overrides: Record<string, unknown> = {}) {
    return {
      feature: 'mirror',
      op: 'add',
      targets: [{ filePath: FILE, line: 7 }],
      plane: { kind: 'standard', plane: 'yz' },
      ...overrides,
    };
  }

  it('passes a mirror through with its plane, targets and op', async () => {
    const { status, body } = await postGhost(mirrorBody());

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'mirror',
      op: 'add',
      targets: [{ filePath: FILE, line: 7 }],
      plane: { kind: 'standard', plane: 'yz' },
    });
  });

  it('passes the plane forms the slot resolves', async () => {
    await postGhost(mirrorBody({ plane: { kind: 'plane', filePath: FILE, line: 3 } }));
    expect(received).toMatchObject({ plane: { kind: 'plane', filePath: FILE, line: 3 } });

    await postGhost(mirrorBody({ plane: { kind: 'face', shapeId: 's1', index: 2 }, op: 'remove' }));
    expect(received).toMatchObject({
      op: 'remove',
      plane: { kind: 'face', shapeId: 's1', index: 2 },
    });
  });

  it('refuses a body the mirror does not accept', async () => {
    const bodies: Record<string, unknown>[] = [
      // Nothing to mirror.
      mirrorBody({ targets: [] }),
      // No plane to reflect across, and a keep chip that never resolved.
      mirrorBody({ plane: null }),
      mirrorBody({ plane: { kind: 'keep' } }),
      // A mirror declares how its bodies land — a missing op is malformed.
      mirrorBody({ op: undefined }),
      mirrorBody({ op: 'cut' }),
      // A malformed target entry.
      mirrorBody({ targets: [{ filePath: FILE }] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — split', () => {
  useGhostRoute();

  /** A split exactly as the dialog sends it. */
  function splitBody(overrides: Record<string, unknown> = {}) {
    return {
      feature: 'split',
      keep: 'both',
      targets: [{ filePath: FILE, line: 7 }],
      plane: { kind: 'standard', plane: 'yz' },
      ...overrides,
    };
  }

  it('passes a split through with its plane, targets and keep', async () => {
    const { status, body } = await postGhost(splitBody({ keep: 'front' }));

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'split',
      keep: 'front',
      targets: [{ filePath: FILE, line: 7 }],
      plane: { kind: 'standard', plane: 'yz' },
    });
  });

  it('passes an implicit split of every solid, and the seed line form', async () => {
    await postGhost(splitBody({ targets: [], plane: { kind: 'sketchEdge', filePath: FILE, line: 5, column: 2 } }));
    expect(received).toMatchObject({
      targets: [],
      plane: { kind: 'sketchEdge', filePath: FILE, line: 5, column: 2 },
    });

    await postGhost(splitBody({ plane: { kind: 'face', shapeId: 's1', index: 2 }, exclude: { filePath: FILE, line: 9 } }));
    expect(received).toMatchObject({
      plane: { kind: 'face', shapeId: 's1', index: 2 },
      exclude: { filePath: FILE, line: 9 },
    });
  });

  it('refuses a body the split does not accept', async () => {
    const bodies: Record<string, unknown>[] = [
      splitBody({ plane: null }),
      splitBody({ plane: { kind: 'keep' } }),
      splitBody({ keep: 'left' }),
      splitBody({ targets: [{ filePath: FILE }] }),
      splitBody({ plane: { kind: 'sketchEdge', filePath: FILE } }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — rotate', () => {
  useGhostRoute();

  /** A rotate exactly as the dialog sends it. */
  function rotateBody(overrides: Record<string, unknown> = {}) {
    return {
      feature: 'rotate',
      targets: [{ filePath: FILE, line: 7 }],
      axis: { kind: 'standard', axis: 'z' },
      angle: 45,
      ...overrides,
    };
  }

  it('passes a rotate through with its axis, angle and targets — no op involved', async () => {
    const { status, body } = await postGhost(rotateBody());

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'rotate',
      targets: [{ filePath: FILE, line: 7 }],
      axis: { kind: 'standard', axis: 'z' },
      angle: 45,
    });
  });

  it('passes the axis forms the slot resolves', async () => {
    await postGhost(rotateBody({ axis: { kind: 'axis', filePath: FILE, line: 3 } }));
    expect(received).toMatchObject({ axis: { kind: 'axis', filePath: FILE, line: 3 } });

    await postGhost(rotateBody({ axis: { kind: 'connector', filePath: FILE, line: 5, slot: 1 } }));
    expect(received).toMatchObject({ axis: { kind: 'connector', filePath: FILE, line: 5, slot: 1 } });

    await postGhost(rotateBody({ axis: { kind: 'edge', shapeId: 's1', index: 2 }, angle: -30 }));
    expect(received).toMatchObject({
      axis: { kind: 'edge', shapeId: 's1', index: 2 },
      angle: -30,
    });
  });

  it('refuses a body the rotate does not accept', async () => {
    const bodies: Record<string, unknown>[] = [
      // Nothing to rotate.
      rotateBody({ targets: [] }),
      // No axis to turn around, and a keep chip that never resolved.
      rotateBody({ axis: null }),
      rotateBody({ axis: { kind: 'keep' } }),
      // No angle to turn by.
      rotateBody({ angle: undefined }),
      rotateBody({ angle: '' }),
      // A malformed target entry.
      rotateBody({ targets: [{ filePath: FILE }] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — translate', () => {
  useGhostRoute();

  /** A translate exactly as the dialog sends it. */
  function translateBody(overrides: Record<string, unknown> = {}) {
    return {
      feature: 'translate',
      targets: [{ filePath: FILE, line: 7 }],
      translation: [30, 0, 5],
      ...overrides,
    };
  }

  it('passes a translate through with its distances and targets — no op involved', async () => {
    const { status, body } = await postGhost(translateBody());

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'translate',
      targets: [{ filePath: FILE, line: 7 }],
      translation: [30, 0, 5],
    });
  });

  /**
   * The dialog stands its gizmo on the distances the statement will read, an
   * expression it cannot evaluate itself included — so the answer carries
   * them back, resolved where the statement sits.
   */
  it('resolves expression distances and echoes them with the bodies', async () => {
    code = ['const gap = 12', 'const lift = param("Lift", 4)'].join('\n');

    const { body } = await postGhost(translateBody({ translation: ['gap * 2', 0, 'lift'] }));

    expect(received.translation).toEqual([24, 0, 4]);
    expect(body).toMatchObject({ success: true, translation: [24, 0, 4] });
  });

  it('carries the edit exclusion and stamps a zero translation', async () => {
    await postGhost(translateBody({ translation: [0, 0, 0], exclude: { filePath: FILE, line: 9 } }));

    expect(received).toEqual({
      feature: 'translate',
      targets: [{ filePath: FILE, line: 7 }],
      translation: [0, 0, 0],
      exclude: { filePath: FILE, line: 9 },
    });
  });

  it('answers an unresolvable distance with no ghost instead of a guess', async () => {
    const { status, body } = await postGhost(translateBody({ translation: ['unknownName', 0, 0] }));

    expect(status).toBe(200);
    expect(body.success).toBe(false);
    expect(received).toBeUndefined();
  });

  it('refuses a body the translate does not accept', async () => {
    const bodies: Record<string, unknown>[] = [
      // Nothing to move.
      translateBody({ targets: [] }),
      // Distances that are not exactly x, y and z.
      translateBody({ translation: undefined }),
      translateBody({ translation: [10, 0] }),
      translateBody({ translation: [10, 0, ''] }),
      translateBody({ translation: 10 }),
      // A malformed target entry.
      translateBody({ targets: [{ filePath: FILE }] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

/** An in-sketch mirror exactly as the dialog sends it. */
function mirror2dBody(overrides: Record<string, unknown> = {}) {
  return {
    feature: 'mirror2d',
    entities: [{ shapeId: 'e1' }],
    axis: { kind: 'local', axis: 'y' },
    ...overrides,
  };
}

describe('feature-ghost route — mirror2d', () => {
  useGhostRoute();

  it('passes an in-sketch mirror through with its axis slot', async () => {
    const { status, body } = await postGhost(mirror2dBody());
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'mirror2d',
      entities: [{ shapeId: 'e1' }],
      axis: { kind: 'local', axis: 'y' },
    });

    await postGhost(mirror2dBody({ entities: [], axis: { kind: 'edge', shapeId: 'line1' } }));
    expect(received).toEqual({
      feature: 'mirror2d',
      entities: [],
      axis: { kind: 'edge', shapeId: 'line1' },
    });
  });

  it('refuses a body the mirror does not accept', async () => {
    const bodies: Record<string, unknown>[] = [
      // Malformed targets.
      mirror2dBody({ entities: undefined }),
      mirror2dBody({ entities: [{ index: 1 }] }),
      // The 3D family's axis forms, and no axis at all.
      mirror2dBody({ axis: { kind: 'standard', axis: 'x' } }),
      mirror2dBody({ axis: { kind: 'axis', filePath: FILE, line: 3 } }),
      mirror2dBody({ axis: { kind: 'keep' } }),
      mirror2dBody({ axis: undefined }),
      mirror2dBody({ axis: null }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});


describe('feature-ghost route — loft connections', () => {
  useGhostRoute();

  const body = () => ({ feature: 'loft', op: 'add', thin: null,
    profiles: [{ kind: 'sketch', filePath: FILE, line: 1 }, { kind: 'sketch', filePath: FILE, line: 7 }],
    guides: [], startCondition: null, endCondition: null });

  it('passes finite world point rows to the loft kernel', async () => {
    const connections = [[[0, 0, 0], [0, 0, 40]], [[20, 0, 0], [20, 0, 40]]];
    const result = await postGhost({ ...body(), connections });
    expect(result.status).toBe(200);
    expect(received.connections).toEqual(connections);
  });

  it.each([null, {}, [[0, 0, 0]], [[[0, 0, 0]]], [[[0, 0, 0], [0, 0, 'z']]],
    [[[0, 0, 0], [0, null, 40]]], [[[0, 0, 0], [0, 0, 40, 1]]]].map(connections => ({ connections })))('rejects malformed point rows %j', async ({ connections }) => {
    const result = await postGhost({ ...body(), connections });
    expect(result.status).toBe(400);
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — up to face', () => {
  useGhostRoute();

  // The dialog's face-bounded directions send no distance; the target rides
  // as its own field, in exactly the three forms the kernel resolves.
  const toFaceBody = {
    feature: 'extrude', op: 'add', distance: null, distance2: null, symmetric: false, draft: null,
    endOffset: null, drill: true, thin: null, profile: { filePath: FILE, line: 3 },
  };

  it.each([
    { kind: 'first-face' },
    { kind: 'last-face' },
    { kind: 'face', shapeId: 's1', index: 4 },
  ])('passes the target %j through to the extrude ghost', async (toFace) => {
    const { status } = await postGhost({ ...toFaceBody, toFace });
    expect(status).toBe(200);
    expect(received.toFace).toEqual(toFace);
    expect(received.distance).toBeNull();
  });

  it('leaves the target absent for the distance form', async () => {
    const { status } = await postGhost({ ...toFaceBody, distance: 10 });
    expect(status).toBe(200);
    expect(received.toFace).toBeUndefined();
    const { status: nullStatus } = await postGhost({ ...toFaceBody, distance: 10, toFace: null });
    expect(nullStatus).toBe(200);
    expect(received.toFace).toBeUndefined();
  });

  it.each([
    'first-face',
    { kind: 'keep' },
    { kind: 'face' },
    { kind: 'face', shapeId: 's1' },
    { kind: 'face', shapeId: 's1', index: -1 },
    { kind: 'face', shapeId: 's1', index: 1.5 },
    { kind: 'face', shapeId: 7, index: 0 },
  ])('refuses a malformed target %j', async (toFace) => {
    const { status, body } = await postGhost({ ...toFaceBody, toFace });
    expect(status).toBe(400);
    expect(body.reason).toBe('Invalid face target');
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — a face as the extrude profile', () => {
  useGhostRoute();

  // `extrude(d, <face>)`: the profile is a picked face, by its viewport address.
  const faceBody = {
    feature: 'extrude', op: 'add', distance: 10, distance2: null, symmetric: false, draft: null,
    endOffset: null, drill: true, thin: null, profile: { kind: 'face', shapeId: 's1', index: 4 },
  };

  it('passes the picked face through as the profile, with a target beside it', async () => {
    const { status } = await postGhost(faceBody);
    expect(status).toBe(200);
    expect(received.profile).toEqual({ kind: 'face', shapeId: 's1', index: 4 });
    expect(received.regions).toBeUndefined();

    const toFace = { kind: 'face', shapeId: 's1', index: 2 };
    const targeted = await postGhost({ ...faceBody, distance: null, toFace });
    expect(targeted.status).toBe(200);
    expect(received).toMatchObject({ profile: { kind: 'face', shapeId: 's1', index: 4 }, toFace });
  });

  it.each([
    { kind: 'face' },
    { kind: 'face', shapeId: 's1' },
    { kind: 'face', shapeId: '', index: 0 },
    { kind: 'face', shapeId: 's1', index: -1 },
    { kind: 'face', shapeId: 's1', index: 1.5 },
  ])('refuses a malformed face profile %j', async (profile) => {
    const { status, body } = await postGhost({ ...faceBody, profile });
    expect(status).toBe(400);
    expect(body.reason).toBe('Invalid profile reference');
    expect(received).toBeUndefined();
  });

  it('refuses the regions and thin offsets a face cannot carry', async () => {
    expect((await postGhost({ ...faceBody, regions: [{ name: 'outer' }] })).status).toBe(400);
    expect((await postGhost({ ...faceBody, thin: [2] })).status).toBe(400);
    expect(received).toBeUndefined();
  });

  it('keeps the face form to extrude — a revolve profile is a sketch', async () => {
    const { status } = await postGhost({
      feature: 'revolve', op: 'add', angle: 360, symmetric: false, thin: null,
      profile: faceBody.profile, axis: { kind: 'standard', axis: 'y' },
    });
    expect(status).toBe(400);
  });
});

describe('feature-ghost route — region picks', () => {
  useGhostRoute();

  const extrudeBody = {
    feature: 'extrude', op: 'add', distance: 10, distance2: null, symmetric: false, draft: null,
    endOffset: null, drill: true, thin: null, profile: { filePath: FILE, line: 3 },
  };

  const picks = [{ name: 'outer' }, { items: [{ line: 4, callee: 'circle', far: true }] }];

  it('passes the dialog\'s region picks through to the extrude ghost', async () => {
    const { status } = await postGhost({ ...extrudeBody, regions: picks });
    expect(status).toBe(200);
    expect(received.regions).toEqual(picks);
  });

  it('leaves the picks absent when the dialog picked nothing', async () => {
    const { status } = await postGhost(extrudeBody);
    expect(status).toBe(200);
    expect(received.regions).toBeUndefined();
  });

  it('refuses a pick that names neither a region nor a boundary', async () => {
    expect((await postGhost({ ...extrudeBody, regions: ['outer'] })).status).toBe(400);
    expect((await postGhost({ ...extrudeBody, regions: [{ key: 'c1' }] })).status).toBe(400);
    expect((await postGhost({ ...extrudeBody, regions: [{ items: [{ line: 0, callee: 'circle', far: false }] }] })).status).toBe(400);
  });

  it('passes a pick\'s corner through with its boundary, without the fields it does not know', async () => {
    const l1 = { line: 4, callee: 'line' };
    const sp1 = { line: 5, callee: 'spline', edge: 'e2' };
    const cornered = { items: [{ ...l1, far: false }, { ...sp1, far: true }], crossing: { a: l1, b: sp1, n: 5 } };
    const { status } = await postGhost({
      ...extrudeBody,
      regions: [{ ...cornered, crossing: { a: { ...l1, far: true, stray: 1 }, b: sp1, n: 5 } }, { name: 'outer', crossing: cornered.crossing }],
    });
    expect(status).toBe(200);
    // A corner beside a bare name says nothing and is dropped.
    expect(received.regions).toEqual([cornered, { name: 'outer' }]);

    const res = await fetch(`${baseUrl}/api/sketch-regions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: { filePath: FILE, line: 3 }, picks: [cornered] }),
    });
    expect(res.status).toBe(200);
    expect(received).toEqual({ profile: { filePath: FILE, line: 3 }, picks: [cornered] });
  });

  it('refuses a malformed corner', async () => {
    const items = [{ line: 4, callee: 'line', far: false }];
    const a = { line: 4, callee: 'line' };
    const b = { line: 5, callee: 'spline' };
    for (const crossing of [
      { a, b, n: 0 }, { a, b, n: 1.5 }, { a, b, n: '2' }, { a, b }, { a, n: 1 },
      { a: { line: 0, callee: 'line' }, b, n: 1 }, { a, b: { line: 5, callee: 'sp line' }, n: 1 }, 'l1',
    ]) {
      expect((await postGhost({ ...extrudeBody, regions: [{ items, crossing }] })).status, JSON.stringify(crossing)).toBe(400);
    }
  });

  it('serves the region picker its faces for a profile', async () => {
    const res = await fetch(`${baseUrl}/api/sketch-regions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: { filePath: FILE, line: 3 }, picks: [{ name: 'c1' }] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      regions: [{ key: 'circle#1', index: 0, name: 'c1', items: [{ line: 4, callee: 'circle', far: false }], selected: true, meshes: [] }],
    });
    expect(received).toEqual({ profile: { filePath: FILE, line: 3 }, picks: [{ name: 'c1' }] });
  });

  it('refuses a region request without a profile', async () => {
    const res = await fetch(`${baseUrl}/api/sketch-regions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ picks: [] }),
    });
    expect(res.status).toBe(400);
  });

  it('plans the constrained offset for the picked edges as the dialog sends them', async () => {
    const res = await fetch(`${baseUrl}/api/sketch-offset-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entities: [{ shapeId: 'e1' }], distance: -3, close: true }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      chains: [{ closed: false, edges: [{ kind: 'line', source: 0, start: [0, 3], end: [40, 3], joinNext: null }] }],
      solids: [{ meshes: [] }],
    });
    expect(received).toEqual({ entities: [{ shapeId: 'e1' }], distance: -3, close: true });
  });

  it('refuses an offset plan without edges or with a zero distance', async () => {
    for (const body of [{ entities: [], distance: 3 }, { entities: [{ shapeId: 'e1' }], distance: 0 }, { entities: [{ shapeId: 'e1' }], distance: '3' }]) {
      const res = await fetch(`${baseUrl}/api/sketch-offset-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });
});

/**
 * Since `param()` went part-only, a model's dimensions live in part bodies.
 * The request's `valueScope` says where the dialog's statement sits, and
 * every value resolves its names there — before it, only the file's top
 * level was read, and a dialog naming a part's `depth` drew no ghost.
 */
describe('feature-ghost route — value scope', () => {
  useGhostRoute();

  const PART = [
    `import { part, param, sketch, extrude, offset } from 'fluidcad/core';`,
    `const depth = 30;`,
    `export const drawer = part('Drawer', () => {`,
    `  const depth = param('depth', 500);`,
    `  const thickness = param('Thickness', 18);`,
    `  const s = sketch('xz', () => {`,
    `    const wall = depth / 100;`,
    `    offset(wall);`,
    `  });`,
    `  extrude(-depth + thickness, s);`,
    `});`,
  ].join('\n');

  const extrudeBody = (distance: unknown, valueScope?: unknown) => ({
    feature: 'extrude', op: 'add', distance, distance2: null, symmetric: false, draft: null,
    endOffset: null, drill: true, thin: null, profile: { filePath: FILE, line: 6 }, valueScope,
  });

  it("resolves a part body's param at the edited statement", async () => {
    code = PART;
    const { status } = await postGhost(extrudeBody('-depth + thickness', {
      kind: 'statement', filePath: FILE, line: 10, column: 3,
    }));
    expect(status).toBe(200);
    expect(received.distance).toBe(-482);
  });

  // The drill flag is a typed-in slot like a custom feature's boolean: a
  // literal passes as it is, an expression (`{ expr }`) resolves where the
  // statement sits and must come to true or false, and one the scope can't
  // work out draws no ghost but says why — the dialog stays open on it.
  it('resolves a drill expression at the statement, and says why one draws nothing', async () => {
    code = PART;
    const at = { kind: 'statement', filePath: FILE, line: 10, column: 3 };
    await postGhost({ ...extrudeBody(10, at), drill: { expr: 'thickness > 12 && depth > 100' } });
    expect(received.drill).toBe(true);
    await postGhost({ ...extrudeBody(10, at), drill: { expr: 'thickness > 20' } });
    expect(received.drill).toBe(false);
    await postGhost({ ...extrudeBody(10, at), drill: false });
    expect(received.drill).toBe(false);

    received = undefined;
    const unknown = await postGhost({ ...extrudeBody(10, at), drill: { expr: 'solid' } });
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ success: false, reason: 'Drill holes is solid, which the preview cannot work out here' });
    expect(received).toBeUndefined();
    const number = await postGhost({ ...extrudeBody(10, at), drill: { expr: 'thickness' } });
    expect(number.body).toEqual({ success: false, reason: 'Drill holes is thickness, which comes to 18 — not true or false' });
    // A shape no slot has is malformed, not unresolvable.
    expect((await postGhost({ ...extrudeBody(10, at), drill: 'yes' })).status).toBe(400);
    expect((await postGhost({ ...extrudeBody(10, at), drill: { expr: '  ' } })).status).toBe(400);
  });

  it('resolves where a created statement lands in the active part', async () => {
    code = PART;
    await postGhost(extrudeBody('depth', { kind: 'append', filePath: FILE, line: 3, column: 22 }));
    expect(received.distance).toBe(500);
  });

  it("resolves a created sketch op's names in the sketch it lands in", async () => {
    code = PART;
    await postGhost({
      feature: 'offset', distance: 'wall', close: false, entities: [{ shapeId: 'e1' }],
      valueScope: { kind: 'append', filePath: FILE, line: 6, column: 13 },
    });
    expect(received.distance).toBe(5);
  });

  it("reads the value the last render gave the param's own call site", async () => {
    code = PART;
    const previous = fakeServer.getParamDefinitions;
    fakeServer.getParamDefinitions = () => [
      { label: 'depth', currentValue: 600, sourceLocation: { filePath: FILE, line: 4, column: 17 } },
    ];
    try {
      await postGhost(extrudeBody('depth', { kind: 'statement', filePath: FILE, line: 10, column: 3 }));
      expect(received.distance).toBe(600);
    } finally {
      fakeServer.getParamDefinitions = previous;
    }
  });

  it('keeps reading the top level for a request without a scope', async () => {
    code = PART;
    await postGhost(extrudeBody('depth'));
    expect(received.distance).toBe(30);
  });

  it('refuses a malformed scope rather than guessing one', async () => {
    code = PART;
    for (const valueScope of ['line 10', { kind: 'here', filePath: FILE, line: 10, column: 3 }, { kind: 'statement', filePath: FILE, line: 0, column: 3 }]) {
      const { status, body } = await postGhost(extrudeBody('depth', valueScope));
      expect(status, JSON.stringify(valueScope)).toBe(400);
      expect(body).toEqual({ success: false, reason: 'Invalid value scope' });
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — shell', () => {
  useGhostRoute();

  /** A shell exactly as the dialog sends it. */
  function shellBody(overrides: Record<string, unknown> = {}) {
    return {
      feature: 'shell',
      thickness: -2,
      joinType: 'arc',
      faces: [{ shapeId: 's1', index: 3 }],
      ...overrides,
    };
  }

  it('passes the shell dialog through as a resolved thickness, its join and explicit picks', async () => {
    const { status, body } = await postGhost(shellBody({ joinType: 'tangent', faces: [{ shapeId: 's1', index: 3 }, { shapeId: 's2', index: 0 }] }));

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(received).toEqual({
      feature: 'shell',
      thickness: -2,
      joinType: 'tangent',
      faces: [{ shapeId: 's1', index: 3 }, { shapeId: 's2', index: 0 }],
    });
  });

  it('needs no op, and reads an omitted join as the kernel default', async () => {
    await postGhost(shellBody({ joinType: undefined, thickness: 3 }));
    expect(received).toEqual({
      feature: 'shell',
      thickness: 3,
      joinType: 'arc',
      faces: [{ shapeId: 's1', index: 3 }],
    });
  });

  it('resolves a thickness expression against the file', async () => {
    code = 'const wall = 1.5;\n';
    await postGhost(shellBody({ thickness: 'wall * 2' }));
    expect(received).toMatchObject({ thickness: 3 });
  });

  it('refuses a body the shell does not accept', async () => {
    const bodies: Record<string, unknown>[] = [
      shellBody({ thickness: null }),
      shellBody({ thickness: 0 }),
      shellBody({ joinType: 'round' }),
      shellBody({ faces: [] }),
      shellBody({ faces: null }),
      shellBody({ faces: [{ shapeId: 's1' }] }),
      shellBody({ faces: [{ shapeId: 's1', index: -1 }] }),
      shellBody({ faces: [{ shapeId: 's1', index: 1.5 }] }),
      shellBody({ faces: [{ index: 1 }] }),
    ];

    for (const body of bodies) {
      const result = await postGhost(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(result.body.success).toBe(false);
    }
    expect(received).toBeUndefined();
  });
});

describe('feature-ghost route — hole', () => {
  useGhostRoute();

  const frames = [{ origin: [0, 0, 10], normal: [0, 0, 1] }];

  it('passes frames and resolved numbers through, with no op', async () => {
    code = `const depth = 12;\n`;
    const { status } = await postGhost({
      feature: 'hole', frames, diameter: 6.4, depth: 'depth', tipAngle: 118,
      counterbore: { diameter: 11, depth: 6.8 }, countersink: null, scope: [{ filePath: FILE, line: 5 }],
      exclude: { filePath: FILE, line: 9 },
    });
    expect(status).toBe(200);
    expect(received).toEqual({
      feature: 'hole', frames, diameter: 6.4, depth: 12, tipAngle: 118,
      counterbore: { diameter: 11, depth: 6.8 }, countersink: null,
      scope: [{ filePath: FILE, line: 5 }], exclude: { filePath: FILE, line: 9 },
      fasten: null,
    });
  });

  it('passes the fasten tap-drill diameter through, and refuses a bad one', async () => {
    const base = { feature: 'hole', frames, diameter: 6.6, depth: null, tipAngle: null, counterbore: null, countersink: null, scope: [] };
    const { status } = await postGhost({ ...base, fasten: { diameter: 5 } });
    expect(status).toBe(200);
    expect(received).toMatchObject({ fasten: { diameter: 5, depth: null } });
    expect((received as { fasten: object }).fasten).not.toHaveProperty('target');
    await postGhost({ ...base, fasten: { diameter: 5, depth: 12 } });
    expect(received).toMatchObject({ fasten: { diameter: 5, depth: 12, tipAngle: null } });
    await postGhost({ ...base, fasten: { diameter: 5, depth: 12, tipAngle: 118 } });
    expect(received).toMatchObject({ fasten: { depth: 12, tipAngle: 118 } });
    // A through tapped hole has no drill point.
    await postGhost({ ...base, fasten: { diameter: 5, depth: null, tipAngle: 118 } });
    expect(received).toMatchObject({ fasten: { depth: null, tipAngle: null } });
    expect((await postGhost({ ...base, fasten: { diameter: 0 } })).status).toBe(400);
    expect((await postGhost({ ...base, fasten: { diameter: 5, depth: -1 } })).status).toBe(400);
  });

  it('drops the tip angle of a through hole and refuses bad frames or a bad diameter', async () => {
    const through = await postGhost({ feature: 'hole', frames, diameter: 5, depth: null, tipAngle: 118, counterbore: null, countersink: null, scope: [] });
    expect(through.status).toBe(200);
    expect(received).toMatchObject({ depth: null, tipAngle: null });
    const badFrame = await postGhost({ feature: 'hole', frames: [{ origin: [0, 0], normal: [0, 0, 1] }], diameter: 5, depth: null, tipAngle: null, counterbore: null, countersink: null, scope: [] });
    expect(badFrame.status).toBe(400);
    const badDiameter = await postGhost({ feature: 'hole', frames, diameter: 0, depth: null, tipAngle: null, counterbore: null, countersink: null, scope: [] });
    expect(badDiameter.status).toBe(400);
  });
});

/**
 * Every axis slot takes a connector — its Z axis through its origin: the
 * revolve's axis and the helix's source pass one through by its
 * `connector()` call site, a copy of one with its slot, and refuse one
 * with no call site or a slot that is no whole index.
 */
describe('feature-ghost route — connector axes', () => {
  useGhostRoute();

  function revolveBody(axis: unknown) {
    return {
      feature: 'revolve', op: 'new', angle: 360, symmetric: false, thin: null,
      profile: { filePath: FILE, line: 6 }, axis,
    };
  }

  function helixBody(source: unknown) {
    return { feature: 'helix', source, radius: 5, endRadius: null, pitch: 2, turns: null, height: 10, startOffset: null, endOffset: null };
  }

  it('passes a connector, and a copy of one with its slot, as the revolve axis and the helix source', async () => {
    for (const ref of [
      { kind: 'connector', filePath: FILE, line: 5 },
      { kind: 'connector', filePath: FILE, line: 5, slot: 2 },
    ]) {
      let result = await postGhost(revolveBody(ref));
      expect(result.status, JSON.stringify(ref)).toBe(200);
      expect(received).toMatchObject({ feature: 'revolve', axis: ref });
      result = await postGhost(helixBody(ref));
      expect(result.status, JSON.stringify(ref)).toBe(200);
      expect(received).toMatchObject({ feature: 'helix', source: ref });
    }
  });

  it('refuses a connector with no call site or a slot that is not a whole index', async () => {
    for (const ref of [
      { kind: 'connector', line: 5 },
      { kind: 'connector', filePath: FILE, line: 5, slot: -1 },
      { kind: 'connector', filePath: FILE, line: 5, slot: 1.5 },
    ]) {
      expect((await postGhost(revolveBody(ref))).status, JSON.stringify(ref)).toBe(400);
      expect((await postGhost(helixBody(ref))).status, JSON.stringify(ref)).toBe(400);
    }
    expect(received).toBeUndefined();
  });
});

// The Centered box, the split's Keep and the shell's join are typed-in slots
// like the extrude's drill: a literal passes as it is, an expression
// (`{ expr }`) or a name (`{ ref }`) resolves against the file and must come
// to the slot's kind, and one the scope can't work out draws no ghost but
// says why (a 200) — the dialog stays open on it. A shape no slot has is
// malformed (a 400).
describe('feature-ghost route — centered, keep and join expressions', () => {
  useGhostRoute();

  const VALUES = ['const flag = true;', "const side = 'back';", "const join = 'tangent';", 'const n = 4;'].join('\n');

  it('resolves a repeat and a copy centered expression, and says why one draws nothing', async () => {
    code = VALUES;
    await postGhost(linearBody({ centered: { expr: '!flag' } }));
    expect(received.centered).toBe(false);
    await postGhost(copyBody({ centered: { expr: 'flag && n > 2' } }));
    expect(received.centered).toBe(true);
    await postGhost(copyBody({ centered: true }));
    expect(received.centered).toBe(true);

    received = undefined;
    const unknown = await postGhost(linearBody({ centered: { expr: 'wide' } }));
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ success: false, reason: 'Centered is wide, which the preview cannot work out here' });
    const number = await postGhost(copyBody({ centered: { expr: 'n' } }));
    expect(number.body).toEqual({ success: false, reason: 'Centered is n, which comes to 4 — not true or false' });
    expect(received).toBeUndefined();
    expect((await postGhost(linearBody({ centered: 'yes' }))).status).toBe(400);
    expect((await postGhost(copyBody({ centered: { expr: ' ' } }))).status).toBe(400);
  });

  it('resolves a split keep expression or name, and says why one draws nothing', async () => {
    code = VALUES;
    const splitBody = (keep: unknown) => ({
      feature: 'split', keep, targets: [{ filePath: FILE, line: 7 }], plane: { kind: 'standard', plane: 'yz' },
    });
    await postGhost(splitBody({ expr: "flag ? 'front' : 'back'" }));
    expect(received.keep).toBe('front');
    await postGhost(splitBody({ ref: 'side' }));
    expect(received.keep).toBe('back');

    received = undefined;
    const unknown = await postGhost(splitBody({ ref: 'edge' }));
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ success: false, reason: 'Keep names edge, which has no value here' });
    const other = await postGhost(splitBody({ expr: "'top'" }));
    expect(other.body).toEqual({ success: false, reason: `Keep is 'top', which comes to "top" — not one of "both", "front", "back"` });
    expect(received).toBeUndefined();
    expect((await postGhost(splitBody('top'))).status).toBe(400);
    expect((await postGhost(splitBody({ expr: '' }))).status).toBe(400);
  });

  it('resolves a shell join expression or name, and says why one draws nothing', async () => {
    code = VALUES;
    const shellBody = (joinType: unknown) => ({ feature: 'shell', thickness: -2, joinType, faces: [{ shapeId: 's1', index: 3 }] });
    await postGhost(shellBody({ ref: 'join' }));
    expect(received.joinType).toBe('tangent');
    await postGhost(shellBody({ expr: "flag ? 'intersection' : 'arc'" }));
    expect(received.joinType).toBe('intersection');

    received = undefined;
    const unknown = await postGhost(shellBody({ expr: 'corner' }));
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ success: false, reason: 'Join type is corner, which the preview cannot work out here' });
    const number = await postGhost(shellBody({ ref: 'n' }));
    expect(number.body).toEqual({ success: false, reason: 'Join type names n, which comes to 4 — not one of "arc", "intersection", "tangent"' });
    expect(received).toBeUndefined();
    expect((await postGhost(shellBody('round'))).status).toBe(400);
    expect((await postGhost(shellBody({ expr: '  ' }))).status).toBe(400);
  });
});
