import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { WORKSPACE_API_SINCE, WORKSPACE_API_VERSION, SDK_SINCE } from '../../lib/sdk/version.ts';
import { PackageContributions } from '../src/packages/package-contributions.ts';
import { Semver } from '../src/packages/semver.ts';
import { FRAME_API_VERSION, WORKSPACE_PERMISSIONS } from '../../ui/src/workspace/frame-bridge.ts';
import { PackageText } from '../../ui/src/ui/packages/packages-state.ts';
import { PackageApi, WorkspaceAccess } from '../../mcp/src/tools/hub.ts';

// What the engine and the page each keep of a package's workspaces
// (workspace-panels-plan WP 5.4): the workspace API version, which the page does
// not import from lib, and the sentences that say what a workspace's page may
// do, which the page does not import from the server. Each side keeps its
// own copy; this fails when they part.

describe('the workspace API version, kept in three places', () => {
  it('is one number in the engine (WORKSPACE_API_VERSION), the page (FRAME_API_VERSION) and the frame\'s client (its hello)', () => {
    expect(FRAME_API_VERSION).toBe(WORKSPACE_API_VERSION);
    const client = fs.readFileSync(path.resolve(import.meta.dirname, '../src/html-view/workspace-client.js'), 'utf8');
    const said = /\bvar API = (\d+);/.exec(client);
    expect(said, 'workspace-client.js no longer declares `var API = <n>;`').not.toBeNull();
    expect(Number(said![1])).toBe(WORKSPACE_API_VERSION);
  });

  it('is a whole number above zero, first shipped by a FluidCAD no older than the SDK\'s', () => {
    expect(Number.isSafeInteger(WORKSPACE_API_VERSION) && WORKSPACE_API_VERSION > 0).toBe(true);
    const since = Semver.parse(WORKSPACE_API_SINCE);
    expect(since).not.toBeNull();
    expect(Semver.compare(since!, Semver.parse(SDK_SINCE)!)).toBeGreaterThanOrEqual(0);
  });
});

describe('what a workspace\'s page may do, in one set of words', () => {
  it('grants the same permissions on both sides', () => {
    expect([...WORKSPACE_PERMISSIONS]).toEqual([...PackageContributions.PERMISSIONS]);
  });

  it('words every permission, a name neither knows and no permission the same on both sides, for one workspace and for several', () => {
    for (const workspaces of [1, 2]) {
      for (const name of [...PackageContributions.PERMISSIONS, 'network']) {
        expect(PackageText.permission(name, workspaces), `${name}, ${workspaces}`).toBe(PackageContributions.permissionSentence(name, workspaces));
        for (const packageName of ['@acme/nest', null, '@acme/../nest']) {
          expect(PackageText.permission(name, workspaces, packageName), `${name}, ${workspaces}, ${packageName}`)
            .toBe(PackageContributions.permissionSentence(name, workspaces, packageName));
        }
      }
      expect(PackageText.noPermission(workspaces)).toBe(PackageContributions.noPermissionSentence(workspaces));
    }
  });

  it('reads a manifest\'s workspaces into the same lines on both sides', () => {
    const manifests = [
      { workspaces: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html' }], permissions: ['selection', 'scene:read'] },
      { workspaces: [{ id: 'a', title: 'A', entry: 'ui/a.html' }, { id: 'b', title: 'B', entry: 'ui/b.html' }] },
      { workspaces: [{ id: 'a', title: 'A', entry: 'ui/a.html' }], permissions: ['files', 'selection', 'files', 'network'] },
      { name: '@acme/nest', workspaces: [{ id: 'a', title: 'A', entry: 'ui/a.html' }], permissions: ['files'] },
      { name: 'Not a name', workspaces: [{ id: 'a', title: 'A', entry: 'ui/a.html' }], permissions: ['files'] },
    ];
    for (const manifest of manifests) {
      expect(PackageText.workspaceAccess(manifest)).toEqual(PackageContributions.accessOf(manifest)!.lines);
    }
  });
});

describe('what a package with providers or outputs runs, in one set of words', () => {
  it('says the same sentence on the page, in the engine and in the MCP server, for a manifest that lists either', () => {
    const sentence = PackageContributions.providerCodeSentence();
    for (const manifest of [{ providers: [{ id: 'sheets' }] }, { outputs: [{ id: 'sheets-csv' }] }]) {
      expect(PackageText.providerCode(manifest)).toBe(sentence);
      expect(PackageContributions.providerCodeOf(manifest)).toBe(sentence);
      expect(PackageApi.of('@acme/nest', manifest).engineCode).toBe(sentence);
    }
    expect(WorkspaceAccess.providerCode()).toBe(sentence);
    for (const manifest of [{ providers: [], outputs: [] }, { workspaces: [{ id: 'a', title: 'A' }] }, null]) {
      expect(PackageText.providerCode(manifest as any)).toBeNull();
      expect(PackageContributions.providerCodeOf(manifest)).toBeNull();
      expect(PackageApi.of('@acme/nest', manifest)).not.toHaveProperty('engineCode');
    }
  });
});
