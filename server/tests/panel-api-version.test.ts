import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { PANEL_API_SINCE, PANEL_API_VERSION, SDK_SINCE } from '../../lib/sdk/version.ts';
import { PackageContributions } from '../src/packages/package-contributions.ts';
import { Semver } from '../src/packages/semver.ts';
import { FRAME_API_VERSION, PANEL_PERMISSIONS } from '../../ui/src/workspace/frame-bridge.ts';
import { PackageText } from '../../ui/src/ui/packages/packages-state.ts';
import { PackageApi, PanelAccess } from '../../mcp/src/tools/hub.ts';

// What the engine and the page each keep of a package's panels
// (workspace-panels-plan WP 5.4): the panel API version, which the page does
// not import from lib, and the sentences that say what a panel's page may
// do, which the page does not import from the server. Each side keeps its
// own copy; this fails when they part.

describe('the panel API version, kept in three places', () => {
  it('is one number in the engine (PANEL_API_VERSION), the page (FRAME_API_VERSION) and the frame\'s client (its hello)', () => {
    expect(FRAME_API_VERSION).toBe(PANEL_API_VERSION);
    const client = fs.readFileSync(path.resolve(import.meta.dirname, '../src/html-view/panel-client.js'), 'utf8');
    const said = /\bvar API = (\d+);/.exec(client);
    expect(said, 'panel-client.js no longer declares `var API = <n>;`').not.toBeNull();
    expect(Number(said![1])).toBe(PANEL_API_VERSION);
  });

  it('is a whole number above zero, first shipped by a FluidCAD no older than the SDK\'s', () => {
    expect(Number.isSafeInteger(PANEL_API_VERSION) && PANEL_API_VERSION > 0).toBe(true);
    const since = Semver.parse(PANEL_API_SINCE);
    expect(since).not.toBeNull();
    expect(Semver.compare(since!, Semver.parse(SDK_SINCE)!)).toBeGreaterThanOrEqual(0);
  });
});

describe('what a panel\'s page may do, in one set of words', () => {
  it('grants the same permissions on both sides', () => {
    expect([...PANEL_PERMISSIONS]).toEqual([...PackageContributions.PERMISSIONS]);
  });

  it('words every permission, a name neither knows and no permission the same on both sides, for one panel and for several', () => {
    for (const panels of [1, 2]) {
      for (const name of [...PackageContributions.PERMISSIONS, 'files']) {
        expect(PackageText.permission(name, panels), `${name}, ${panels}`).toBe(PackageContributions.permissionSentence(name, panels));
      }
      expect(PackageText.noPermission(panels)).toBe(PackageContributions.noPermissionSentence(panels));
    }
  });

  it('reads a manifest\'s panels into the same lines on both sides', () => {
    const manifests = [
      { panels: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html' }], permissions: ['selection', 'scene:read'] },
      { panels: [{ id: 'a', title: 'A', entry: 'ui/a.html' }, { id: 'b', title: 'B', entry: 'ui/b.html' }] },
      { panels: [{ id: 'a', title: 'A', entry: 'ui/a.html' }], permissions: ['files', 'selection', 'files'] },
    ];
    for (const manifest of manifests) {
      expect(PackageText.panelAccess(manifest)).toEqual(PackageContributions.accessOf(manifest)!.lines);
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
    expect(PanelAccess.providerCode()).toBe(sentence);
    for (const manifest of [{ providers: [], outputs: [] }, { panels: [{ id: 'a', title: 'A' }] }, null]) {
      expect(PackageText.providerCode(manifest as any)).toBeNull();
      expect(PackageContributions.providerCodeOf(manifest)).toBeNull();
      expect(PackageApi.of('@acme/nest', manifest)).not.toHaveProperty('engineCode');
    }
  });
});
