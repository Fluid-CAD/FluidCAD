// The parameters panel's declaration endpoints, end to end through the shared
// apply-feature-edit round trip: the route validates the request shape, the
// preflight refuses an edit the file cannot take, a delivered edit reaches the
// editor host as a `paramEdit` spec, and the label-keyed override bookkeeping
// only moves once the edit actually landed.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { createParamsRouter } from '../../src/routes/params.ts';
import { createApplyFeatureRouter } from '../../src/routes/apply-feature/index.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { ParamKey } from '../../../lib/dist/index.js';

let server: http.Server;
let baseUrl: string;
let relayed: any[];
/** What sendToExtension reports: true = a host process received the message. */
let delivered: boolean;
/** Override bookkeeping the routes drive after a successful edit. */
let bookkeeping: string[];

const FILE = '/ws/m.fluid.js';

const CODE = [
  `import { part, param, extrude } from 'fluidcad/core';`,
  ``,
  `export const plate = part('Plate', () => {`,
  `  const width = param('Width', 100);`,
  ``,
  `  extrude(width);`,
  `});`,
  ``,
].join('\n');

/** A sibling file the host holds a buffer of — never on disk. */
const SHARED_FILE = '/ws/shared.fluid.js';
const SHARED = `import { param } from 'fluidcad/core';\nconst a = param('Anywhere', 1);\n`;

const fakeServer = {
  getCurrentCode: () => CODE,
  getCurrentFileName: () => FILE,
  getLiveBuffer: (filePath: string) => (filePath === SHARED_FILE ? SHARED : null),
  // The declaration a request names, keyed by its part: a stand-in for the
  // last render's definitions, where the call at line 4 is the Plate's.
  paramKeyOf: (_session: string, label: string, filePath: string, line?: number) =>
    ParamKey.of(filePath === FILE && line === 4 ? 'Plate' : null, label),
  renameParam: (_session: string, key: ParamKey, to: string) => {
    bookkeeping.push(`rename ${key.describe()} -> ${to}`);
  },
  forgetParam: (_session: string, key: ParamKey) => {
    bookkeeping.push(`forget ${key.describe()}`);
  },
};

async function post(path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** The host's round-trip: run the relayed spec through /code/apply-feature. */
function roundTrip(spec: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/code/apply-feature`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: CODE, spec }),
  });
}

/** Answer the next dispatch the way a live editor would, and hand back its code. */
async function actAsEditor(): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const msg = relayed.find((m) => m.type === 'apply-feature-edit');
    if (msg) {
      const res = await roundTrip(msg.spec);
      return (await res.json()).newCode;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('nothing was relayed to the extension');
}

describe('parameter declaration routes', () => {
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    const send = (msg: any) => {
      relayed.push(msg);
      return delivered;
    };
    // The two routers must share one dispatcher, or the ack the host posts to
    // /code/apply-feature never reaches the request waiting on it.
    const dispatcher = new FeatureEditDispatcher(fakeServer as any, send, { ackTimeoutMs: 500 });
    app.use('/api', createParamsRouter(fakeServer as any, send, () => {}, dispatcher));
    app.use('/api', createApplyFeatureRouter(fakeServer as any, send, { dispatcher }));

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    relayed = [];
    delivered = true;
    bookkeeping = [];
  });

  it('reports the variable a parameter binds and what reads it', async () => {
    const res = await fetch(`${baseUrl}/api/params/usage?label=Width&line=4`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      variable: 'width',
      references: 1,
      referenceLines: [6],
      editable: true,
    });
  });

  it('adds a declaration to the named part, naming its variable from the label', async () => {
    const pending = post('/params/add', {
      param: { label: 'Depth', defaultValue: 25, type: 'slider', min: 0, max: 50 },
      part: { filePath: FILE, line: 3, column: 0 },
    });
    const newCode = await actAsEditor();
    const { status, body } = await pending;

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(newCode).toContain(
      `  const width = param('Width', 100);\n  const depth = param('Depth', 25, 'slider', { min: 0, max: 50 });`,
    );
  });

  it('exposes the new parameter as a property when asked', async () => {
    const pending = post('/params/add', {
      param: { label: 'Depth', defaultValue: 25, type: 'number' },
      part: { filePath: FILE, line: 3, column: 0 },
      exposeAsProperty: true,
    });
    const newCode = await actAsEditor();
    const { status, body } = await pending;

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(newCode).toContain(`  const depth = param('Depth', 25);`);
    expect(newCode).toContain(`  property('Depth', 'depth', depth);\n});`);
  });

  it('refuses an add that names no part, before it reaches the editor', async () => {
    const { status, body } = await post('/params/add', {
      param: { label: 'Depth', defaultValue: 25, type: 'number' },
    });
    expect(status).toBe(400);
    expect(body.error).toContain('part must be');
    expect(relayed).toEqual([]);
  });

  it('sends a new declaration into the chosen part, in the file that declares it', async () => {
    const other = '/ws/bracket.fluid.js';
    const pending = post('/params/add', {
      param: { label: 'Depth', defaultValue: 25, type: 'number' },
      part: { filePath: other, line: 3, column: 0 },
    });
    const msg = await (async () => {
      for (let i = 0; i < 200; i++) {
        const found = relayed.find((m) => m.type === 'apply-feature-edit');
        if (found) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error('nothing was relayed');
    })();
    expect(msg.spec.filePath).toBe(other);
    expect(msg.spec.paramEdit).toEqual({
      kind: 'add',
      param: { label: 'Depth', defaultValue: 25, type: 'number' },
      part: { line: 3, column: 0 },
    });

    const res = await fetch(`${baseUrl}/api/code/apply-feature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: `import { part, extrude } from 'fluidcad/core';\n\nexport const b = part('B', () => {\n  extrude(1);\n});\n`,
        spec: msg.spec,
      }),
    });
    expect((await res.json()).newCode).toContain(`part('B', () => {\n  const depth = param('Depth', 25);\n  extrude(1);\n});`);
    expect((await pending).body.success).toBe(true);
  });

  it('refuses a part that is not a statement location', async () => {
    const { status, body } = await post('/params/add', {
      param: { label: 'Depth', defaultValue: 25, type: 'number' },
      part: { line: 3 },
    });
    expect(status).toBe(400);
    expect(body.error).toContain('part must be');
    expect(relayed).toEqual([]);
  });

  it('renames the label and the variable after it, following its reads, and moves the override', async () => {
    const pending = post('/params/update', {
      label: 'Width',
      line: 4,
      param: { label: 'Overall width', defaultValue: 100, type: 'number' },
    });
    const newCode = await actAsEditor();
    const { body } = await pending;

    expect(body.success).toBe(true);
    expect(newCode).toContain(`const overallWidth = param('Overall width', 100);`);
    expect(newCode).toContain('extrude(overallWidth);');
    expect(bookkeeping).toEqual(["rename 'Width' of 'Plate' -> Overall width"]);
  });

  it('keeps the variable when the new label reduces to the same name', async () => {
    const pending = post('/params/update', {
      label: 'Width',
      line: 4,
      param: { label: 'width', defaultValue: 100, type: 'number' },
    });
    const newCode = await actAsEditor();
    await pending;
    expect(newCode).toContain(`const width = param('width', 100);`);
    expect(newCode).toContain('extrude(width);');
  });

  it('leaves the override alone when only the control changed', async () => {
    const pending = post('/params/update', {
      label: 'Width',
      line: 4,
      param: { label: 'Width', defaultValue: 100, type: 'slider', min: 0, max: 500 },
    });
    const newCode = await actAsEditor();
    await pending;

    expect(newCode).toContain(`param('Width', 100, 'slider', { min: 0, max: 500 })`);
    expect(bookkeeping).toEqual([]);
  });

  it('removes a declaration and forgets its override', async () => {
    const pending = post('/params/remove', { label: 'Width', line: 4 });
    const newCode = await actAsEditor();
    const { body } = await pending;

    expect(body.success).toBe(true);
    expect(newCode).not.toContain('param(');
    expect(bookkeeping).toEqual(["forget 'Width' of 'Plate'"]);
  });

  it('sends the edit to the file that declares the param, not the one on screen', async () => {
    const other = SHARED_FILE;
    const pending = post('/params/remove', { label: 'Anywhere', line: 2, filePath: other });
    // The plan reads the sibling through the host's buffer of it; the edit
    // itself goes to the host that owns that buffer.
    const msg = await (async () => {
      for (let i = 0; i < 200; i++) {
        const found = relayed.find((m) => m.type === 'apply-feature-edit');
        if (found) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error('nothing was relayed');
    })();
    expect(msg.spec.filePath).toBe(other);
    expect(msg.spec.paramEdit).toMatchObject({ kind: 'remove', expectedLabel: 'Anywhere', line: 2 });

    await fetch(`${baseUrl}/api/code/apply-feature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: SHARED, spec: msg.spec }),
    });
    expect((await pending).body.success).toBe(true);
  });

  it('describes a param declared in a sibling file from the host\'s buffer of it', async () => {
    const res = await fetch(
      `${baseUrl}/api/params/usage?label=Anywhere&filePath=${encodeURIComponent(SHARED_FILE)}`,
    );
    expect(await res.json()).toMatchObject({ variable: 'a', references: 0, editable: true, value: '1', portable: true });
  });

  it('cannot describe, or edit, a declaring file nobody holds', async () => {
    const res = await fetch(
      `${baseUrl}/api/params/usage?label=Anywhere&filePath=${encodeURIComponent('/ws/missing.fluid.js')}`,
    );
    expect(res.status).toBe(404);
    const { status } = await post('/params/remove', { label: 'Anywhere', filePath: '/ws/missing.fluid.js' });
    expect(status).toBe(404);
    expect(relayed).toEqual([]);
  });

  it('refuses an edit the file cannot take, before it reaches the editor', async () => {
    const { status, body } = await post('/params/update', {
      label: 'Gone',
      param: { label: 'Gone', defaultValue: 1, type: 'number' },
    });
    expect(status).toBe(422);
    expect(body.reason).toContain('is the file in sync');
    expect(relayed).toEqual([]);
    expect(bookkeeping).toEqual([]);
  });

  it('leaves the bookkeeping untouched when the editor refuses the edit', async () => {
    // The preflight passes (the label exists) but the host's buffer has moved
    // on, so the round trip is where the refusal comes from.
    const pending = post('/params/remove', { label: 'Width', line: 4 });
    const msg = await (async () => {
      for (let i = 0; i < 200; i++) {
        const found = relayed.find((m) => m.type === 'apply-feature-edit');
        if (found) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error('nothing was relayed');
    })();
    await fetch(`${baseUrl}/api/code/apply-feature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: `import { extrude } from 'fluidcad/core';\n`, spec: msg.spec }),
    });
    const { status, body } = await pending;

    expect(status).toBe(422);
    expect(body.reason).toContain('is the file in sync');
    expect(bookkeeping).toEqual([]);
  });

  it.each([
    ['/params/add', {}],
    ['/params/add', { param: { label: 'A', defaultValue: 1, type: 'nope' } }],
    ['/params/add', { param: { label: '', defaultValue: 1, type: 'number' } }],
    ['/params/add', { param: { label: 'A', defaultValue: { bad: true }, type: 'number' } }],
    ['/params/update', { param: { label: 'A', defaultValue: 1, type: 'number' } }],
    ['/params/remove', {}],
  ])('rejects a malformed %s body without dispatching', async (path, body) => {
    const result = await post(path, body);
    expect(result.status).toBe(400);
    expect(relayed).toEqual([]);
  });
});
