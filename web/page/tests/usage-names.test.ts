import { describe, expect, it } from 'vitest';
import { TOOL_SYNONYMS } from '../../../ui/src/ui/quick-find/tool-index';
import { deedOfRequest, toolName, type Deed } from '../../usage/usage-names.ts';

const SECRET = 'top secret bracket';

const wordOf = (deed: Deed | null) => deed && (deed.kind === 'tool' ? deed.tool : deed.kind === 'action' ? deed.action : deed.feature);
const post = (route: string, body: unknown) => deedOfRequest('POST', `api/${route}`, JSON.stringify(body));

describe('the names the use of the app is reported with', () => {
  it('has one for every tool Quick Find knows', () => {
    expect(Object.keys(TOOL_SYNONYMS).filter((id) => toolName(id) !== id)).toEqual([]);
  });

  it('tells no tool of a package from another, and knows of nothing else', () => {
    expect(toolName(`custom:@me/${SECRET}`)).toBe('custom feature');
    expect(toolName(`part:feature:${SECRET}`)).toBe('custom feature');
    expect(toolName(`part:${SECRET}`)).toBeNull();
    expect(wordOf(post('apply-feature', { feature: 'custom', value: { name: SECRET } }))).toBe('custom feature');
  });

  it('are of what the user did, not of what the page asks for itself', () => {
    expect(post('apply-feature', { feature: 'extrude', value: 12 })).toEqual({ kind: 'open tool', feature: 'extrude' });
    expect(post('apply-feature', { feature: 'extrude', value: 12, preview: true })).toBeNull();
    expect(post('feature-ghost', { feature: 'extrude' })).toBeNull();
    expect(deedOfRequest('GET', 'api/files/tree', undefined)).toBeNull();
    expect(deedOfRequest('GET', '/api/hub/search?q=secret', undefined)).toEqual({ kind: 'action', action: 'browse packages' });
  });

  it('say which mate, constraint and format it was', () => {
    expect(wordOf(post('assembly-mate', { filePath: SECRET, create: { type: 'revolute' } }))).toBe('assembly:revolute');
    expect(wordOf(post('assembly-relation', { create: { type: 'rack-and-pinion' } }))).toBe('assembly:rack');
    expect(wordOf(post('sketch/add-constraint', { kind: 'tangent' }))).toBe('constraint:tangent');
    expect(wordOf(post('sketch/add-constraint', { kind: 'radius', valueExpr: SECRET }))).toBe('constraint:dimension');
    expect(wordOf(post('sketch/insert-solved', { geometry: [], constraints: [{ kind: 'vertical' }] }))).toBe('constraint:vertical');
    expect(wordOf(post('sketch/insert-solved', { geometry: [], constraints: [], removals: [{ line: 3 }] }))).toBe('delete in sketch');
    expect(wordOf(post('export', { format: 'step', name: SECRET }))).toBe('export step');
  });

  it('never are a word of a request that is in none of the lists', () => {
    for (const route of ['export', 'assembly-mate', 'sketch/add-constraint', 'sketch/insert-solved', 'files/write', 'files/create', 'rename-part']) {
      const deed = post(route, { format: SECRET, kind: SECRET, create: { type: SECRET }, constraints: [{ kind: SECRET }], path: SECRET, text: SECRET, name: SECRET });
      expect(JSON.stringify(deed)).not.toContain(SECRET);
    }
    expect(deedOfRequest('POST', 'api/export', `not json ${SECRET}`)).toBeNull();
    expect(deedOfRequest('POST', 'api/constructor', '{}')).toBeNull();
  });
});
