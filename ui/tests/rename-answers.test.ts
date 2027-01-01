import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renameFeature, renameMessage, renamePart } from '../src/api/timeline';

// A rename's request and what is made of the server's answer
// (server/src/routes/timeline.ts: `/rename-feature`, `/rename-part`).

const at = { filePath: '/ws/plate.part.js', line: 20, column: 3 };
let sent: { url: string; body: unknown }[] = [];
let answer: { ok: boolean; status: number; body: unknown };

beforeEach(() => {
  sent = [];
  answer = { ok: true, status: 200, body: { success: true } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: answer.ok, status: answer.status, json: async () => answer.body };
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('renameFeature and renamePart', () => {
  it('post the statement and the name, and a plain success says nothing', async () => {
    const result = await renameFeature(at, 'Pillar');
    expect(sent[0].url).toMatch(/api\/rename-feature$/);
    expect(sent[0].body).toEqual({ sourceLocation: at, name: 'Pillar' });
    expect(result).toEqual({ success: true });
    expect(renameMessage(result)).toBeNull();
    expect(await renamePart(at, 'Base plate')).toEqual({ success: true });
    expect(sent[1].url).toMatch(/api\/rename-part$/);
    expect(sent[1].body).toEqual({ sourceLocation: at, name: 'Base plate' });
  });

  it('keep what could not be followed, which is told as the server worded it', async () => {
    const unresolved = [{ filePath: '/ws/sheet.drawing.js', count: 2, lines: [12, 14] }];
    answer.body = { success: true, unresolved, notice: 'Left 2 references to the feature "Boss" as written in sheet.drawing.js (lines 12, 14).' };
    const result = await renameFeature(at, 'Pillar');
    expect(result).toEqual({ success: true, unresolved, notice: 'Left 2 references to the feature "Boss" as written in sheet.drawing.js (lines 12, 14).' });
    expect(renameMessage(result)).toBe('Left 2 references to the feature "Boss" as written in sheet.drawing.js (lines 12, 14).');
  });

  it('a refusal is told with its reason: the server\'s, a malformed request\'s, or the status alone', async () => {
    answer = { ok: false, status: 422, body: { success: false, reason: 'sheet.drawing.js: the code changed since it was read' } };
    const refused = await renameFeature(at, 'Pillar');
    expect(refused).toEqual({ success: false, reason: 'sheet.drawing.js: the code changed since it was read' });
    expect(renameMessage(refused)).toBe('Can\'t rename: sheet.drawing.js: the code changed since it was read');
    answer = { ok: false, status: 504, body: { success: false, reason: 'the editor did not apply the edit within 5000ms — check the editor for errors' } };
    expect(renameMessage(await renamePart(at, 'Base plate'))).toBe('Can\'t rename: the editor did not apply the edit within 5000ms — check the editor for errors');
    answer = { ok: false, status: 400, body: { error: 'Invalid request body' } };
    expect(await renameFeature(at, null)).toEqual({ success: false, reason: 'Invalid request body' });
    answer = { ok: false, status: 500, body: null };
    expect(await renameFeature(at, 'x')).toEqual({ success: false, reason: 'HTTP 500' });
  });

  it('a request that never reached the server is a refusal too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Failed to fetch'); }));
    expect(await renameFeature(at, 'Pillar')).toEqual({ success: false, reason: 'Failed to fetch' });
  });
});
