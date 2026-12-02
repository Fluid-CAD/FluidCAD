// What counts as a blank document (`Viewer.sceneIsEmpty`, which keeps the
// Curves menu's Helix cell live with nothing modelled), and the rule that no
// part tool leaves the toolbar for what the scene holds.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { isSceneEmpty } from '../src/helpers/scene-utils';
import type { SceneObjectPart, SceneObjectRender } from '../src/types';

function row(type: string, shapes: Partial<SceneObjectPart>[] = []): SceneObjectRender {
  return { id: `${type}-1`, name: type, type, sceneShapes: shapes, ownShapes: shapes } as SceneObjectRender;
}

const SOLID: Partial<SceneObjectPart> = { shapeType: 'solid' };

describe('isSceneEmpty', () => {
  it('treats a scene with no objects at all as empty', () => {
    expect(isSceneEmpty([])).toBe(true);
  });

  it('treats construction-only documents as empty', () => {
    // Declaring a plane or an axis models nothing.
    expect(isSceneEmpty([row('plane'), row('axis'), row('select')])).toBe(true);
  });

  it('treats a helix as construction geometry', () => {
    // A helix is a wire: you sweep a profile along it, so on its own there is
    // still nothing to build from.
    expect(isSceneEmpty([row('helix', [{ shapeType: 'edge' }])])).toBe(true);
    expect(isSceneEmpty([row('axis'), row('helix', [{ shapeType: 'edge' }])])).toBe(true);
  });

  it('treats a sketch as an input, not modelled material', () => {
    // A finished sketch with nothing built on it is a profile to build from,
    // as blank a document as before it was drawn.
    expect(isSceneEmpty([row('plane'), row('sketch', [{ shapeType: 'wire' }])])).toBe(true);
  });

  it('is not empty once a solid is modelled', () => {
    expect(isSceneEmpty([row('extrude', [SOLID])])).toBe(false);
    expect(isSceneEmpty([row('helix', [{ shapeType: 'edge' }]), row('pipe', [SOLID])])).toBe(false);
  });

  it('is not empty once a surface is modelled', () => {
    // A surface is material too: thicken, offset and split work on it.
    expect(isSceneEmpty([row('load', [{ shapeType: 'surface' }])])).toBe(false);
    expect(isSceneEmpty([row('load', [{ shapeType: 'surface', isMetaShape: true }])])).toBe(true);
  });

  it('ignores meta and guide shapes', () => {
    // Trim regions and preview guides are overlays, not modelled material.
    expect(isSceneEmpty([row('box', [{ shapeType: 'solid', isMetaShape: true }])])).toBe(true);
    expect(isSceneEmpty([row('box', [{ shapeType: 'solid', isGuide: true }])])).toBe(true);
  });
});

describe('the toolbar never gates on the scene', () => {
  const SRC = resolve(import.meta.dirname, '../src');

  // The only owners that take a toolbar group off the bar, none for what the
  // scene holds: a tool works out in its own dialog what it is missing.
  const OWNERS: Record<string, string> = {
    'ui/history-toolbar.ts': 'undo/redo availability, not a feature tool',
    'interactive/sketch-toolbar-service.ts': 'the sketch tools follow sketch mode',
    'interactive/modify-pick/modify-pick-service.ts': 'the modify group leaves the bar while a sketch is edited',
    'interactive/create-feature/tool-menu.ts': 'a toolbar dropdown follows sketch mode; its tools grey on the scene themselves',
    'interactive/create-feature/schema/custom-features-menu.ts': 'pinned package groups follow the Custom dropdown',
  };

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(path);
      }
      return path.endsWith('.ts') ? [path] : [];
    });
  }

  it('leaves showing and hiding toolbar groups to sketch mode, the history and the custom features', () => {
    // A tool added later that hides its group until the scene holds a solid
    // would bring back the rule the toolbar dropped.
    const owners = sourceFiles(SRC)
      .filter((file) => readFileSync(file, 'utf8').includes('navbar.setGroupVisible('))
      .map((file) => relative(SRC, file))
      .sort();
    expect(owners).toEqual(Object.keys(OWNERS).sort());
  });
});
