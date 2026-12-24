import { describe, expect, it, vi } from 'vitest';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { applyFeatureEdit } from '../../src/apply-feature-edit/index.ts';
import type { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import type { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { postToRouter } from '../fixtures/post-to-router.ts';

const CODE = "import { extrude, fillet, breakpoint } from 'fluidcad/core';\nextrude(5);\nbreakpoint();\nfillet(2);\n";
const FILE = '/model.part.js';

function harness() {
  const server = { getCurrentCode: () => CODE, getCurrentFileName: () => FILE, getActiveBreakpoint: () => ({ line: 3, column: 1 }) } as unknown as FluidCadServer;
  const dispatch = vi.fn(async (res, spec, success) => {
    const result = await applyFeatureEdit(CODE, spec);
    if (result.error) res.status(422).json({ success: false, reason: result.error });
    else res.json(success);
  });
  const router = createTimelineRouter(server, vi.fn(), vi.fn(), { dispatcher: { dispatch } as unknown as FeatureEditDispatcher });
  const post = (body: unknown) => postToRouter(router, '/timeline-breakpoint', body);
  return { post, dispatch };
}

describe('timeline breakpoint route', () => {
  it('hands an atomic move to the existing acknowledged dispatcher', async () => {
    const h = harness();
    const response = await h.post({ filePath: FILE, before: { line: 4, column: 1 } });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
    const spec = h.dispatch.mock.calls[0][1];
    expect(spec.filePath).toBe(FILE);
    expect(spec.timelineBreakpoint.before).toEqual({ line: 4, column: 1 });
    expect(spec.timelineBreakpoint.remove).toBe('all');
    expect(spec.timelineBreakpoint.sourceHash).toHaveLength(64);
  });

  it('continues from the paused stop with no file named, lifting only that stop', async () => {
    const h = harness();
    expect((await h.post({ before: null, remove: 'active' })).body).toEqual({ success: true });
    const spec = h.dispatch.mock.calls[0][1];
    expect(spec.filePath).toBe(FILE);
    expect(spec.timelineBreakpoint).toMatchObject({ before: null, remove: 'active', active: { line: 3, column: 1 } });
    const code = `${CODE}breakpoint();\n`;
    expect((await applyFeatureEdit(code, spec)).newCode).toBe("import { extrude, fillet, breakpoint } from 'fluidcad/core';\nextrude(5);\nfillet(2);\nbreakpoint();\n");
  });

  it('uses the same edit for continue-to-end', async () => {
    const h = harness();
    expect((await h.post({ filePath: FILE, before: null })).body).toEqual({ success: true });
    const spec = h.dispatch.mock.calls[0][1];
    expect((await applyFeatureEdit(CODE, spec)).newCode).not.toContain('breakpoint();');
  });

  it.each([undefined, {}, { filePath: FILE }, { before: null, remove: 'later' },
    { filePath: FILE, before: { line: -1, column: 1 } },
    { filePath: FILE, before: { line: 1.5, column: 1 } },
    { filePath: FILE, before: { line: 1, column: 0 } }])('rejects malformed targets %j', async body => {
    const h = harness();
    expect((await h.post(body)).status).toBe(400);
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('refuses another document and reports a failed transform', async () => {
    const h = harness();
    expect((await h.post({ filePath: '/other.part.js', before: null })).status).toBe(422);
    expect(h.dispatch).not.toHaveBeenCalled();
    const failed = await h.post({ filePath: FILE, before: { line: 1, column: 1 } });
    expect(failed.status).toBe(422);
    expect(failed.body.success).toBe(false);
  });
});
