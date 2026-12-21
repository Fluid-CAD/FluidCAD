// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ExtrudePanel } from '../src/interactive/create-feature/extrude-panel';
import type { ExtrudeOptionValues } from '../src/api';
import type { SceneObjectRender } from '../src/types';
import './dom-reset';

// The Extrude dialog's Solid / Surface tabs. Solid is the dialog as it was.
// Surface (`.surface()`) sweeps the profile's curves without filling them
// and leaves a body of its own, so it shows the profile — in the surface's
// own slot — the distance directions and the end offset, and hides or
// blocks what only a solid has: the operation row, the scope, the draft,
// drill holes, through-all, thin walls, the up-to-face directions and the
// sketch slot with its regions. What is hidden is out of the values; what
// it held is parked and comes back with Solid.

const opened: ExtrudePanel[] = [];

function openPanel() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const panel = new ExtrudePanel(container);
  const changes: number[] = [];
  panel.onChange = () => changes.push(changes.length + 1);
  opened.push(panel);
  const role = <T extends HTMLElement = HTMLElement>(name: string) => container.querySelector<T>(`[data-role="${name}"]`)!;
  /** On show: neither hidden by a class nor by the kind's inline style, on itself or a wrapper. */
  const shows = (name: string) => {
    for (let el: HTMLElement | null = role(name); el && el !== container; el = el.parentElement) {
      if (el.classList.contains('hidden') || el.style.display === 'none') {
        return false;
      }
    }
    return true;
  };
  const tab = (host: string, label: string) =>
    [...role(host).querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
  const type = (name: string, value: string) => {
    const input = role<HTMLInputElement>(name);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const check = (name: string, checked: boolean) => {
    const input = role<HTMLInputElement>(name);
    input.checked = checked;
    input.dispatchEvent(new Event('change'));
  };
  const setDirection = (value: string) => {
    const select = role<HTMLSelectElement>('direction');
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  const values = () => panel.values() as ExtrudeOptionValues;
  const armed = (name: string) => role(name).querySelector('.border')!.classList.contains('border-primary');
  return { panel, container, changes, role, shows, tab, type, check, setDirection, values, armed };
}

// An open feature panel stays registered for Escape until it hides.
afterEach(() => {
  for (const panel of opened.splice(0)) {
    panel.hide();
  }
});

/** A scene of one curve of its own, a bridge, and nothing else. */
const CURVE_SCENE = [{
  id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: { filePath: '/ws/vase.part.js', line: 7, column: 11 },
  sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }] }],
}] as unknown as SceneObjectRender[];

/** Everything only a solid has, by its role in the dialog. */
const SOLID_ONLY = ['tabs', 'draft-wrap', 'drill-wrap', 'scope-slot', 'profile-slot'] as const;

describe('ExtrudePanel — the Solid / Surface tabs', () => {
  it('stand above the operation row, on Solid, with the dialog as it was', () => {
    const { panel, role, shows, tab, values } = openPanel();
    panel.show([]);
    const kind = role('kind-tabs');
    expect([...kind.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Solid', 'Surface']);
    expect(kind.compareDocumentPosition(role('tabs')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(panel.surface).toBe(false);
    for (const name of SOLID_ONLY) {
      expect(shows(name), name).toBe(true);
    }
    expect(shows('surface-profile-slot')).toBe(false);
    expect(role<HTMLInputElement>('thin').disabled).toBe(false);
    // A solid's values carry no surface field at all.
    expect(values()).toMatchObject({ op: 'add', distance: 25, drill: true, thin: null });
    expect('surface' in values()).toBe(false);
  });

  it('hide and block what only a solid has on Surface, and show the surface\'s own profile slot', () => {
    const { panel, role, shows, tab, changes } = openPanel();
    panel.show([]);
    tab('tabs', 'Remove').click();
    expect(shows('through-wrap')).toBe(true);
    changes.length = 0;

    tab('kind-tabs', 'Surface').click();
    expect(changes).toHaveLength(1);
    expect(panel.surface).toBe(true);
    for (const name of [...SOLID_ONLY, 'through-wrap', 'face-slot']) {
      expect(shows(name), name).toBe(false);
    }
    expect(shows('surface-profile-slot')).toBe(true);
    expect(role('surface-profile-slot').textContent).toContain('Pick a sketch, a curve, or edges of a body');
    // Thin walls stay in sight, blocked, with the reason.
    const thin = role<HTMLInputElement>('thin');
    expect(thin.disabled).toBe(true);
    expect(thin.closest('label')!.title).toBe('A surface has no walls — thicken it afterwards with Surfaces › Thicken');
    // The distance, the direction and the end offset are a surface's too.
    for (const name of ['direction', 'distance-wrap', 'end-offset']) {
      expect(shows(name), name).toBe(true);
    }
    expect(role('distance-label').textContent).toBe('Distance');

    tab('kind-tabs', 'Solid').click();
    for (const name of [...SOLID_ONLY, 'through-wrap']) {
      expect(shows(name), name).toBe(true);
    }
    expect(shows('surface-profile-slot')).toBe(false);
    expect(thin.disabled).toBe(false);
  });

  it('take the up-to-face directions off the list on Surface', () => {
    const { panel, role, tab } = openPanel();
    panel.show([]);
    const offered = () => [...role<HTMLSelectElement>('direction').options].filter(o => !o.disabled && !o.hidden).map(o => o.value);
    expect(offered()).toEqual(['one', 'symmetric', 'two', 'to-face', 'first-face', 'last-face']);
    tab('kind-tabs', 'Surface').click();
    expect(offered()).toEqual(['one', 'symmetric', 'two']);
    tab('kind-tabs', 'Solid').click();
    expect(offered()).toEqual(['one', 'symmetric', 'two', 'to-face', 'first-face', 'last-face']);
  });

  it('open on Surface with a curve selected before the tool was opened in the Profile row, armed, and on Solid again the next time', () => {
    const { panel, shows, role, armed } = openPanel();
    // The service hands the slot the scene before it opens the panel.
    panel.surfaceProfile.setScene(CURVE_SCENE, { dropEntities: true });
    panel.show([], { preselection: [{ shapeId: 'br-wire', sub: { type: 'edge', index: 0 } }] });
    expect(panel.surface).toBe(true);
    expect(shows('surface-profile-slot')).toBe(true);
    expect(shows('profile-slot')).toBe(false);
    expect(role('surface-profile-slot').textContent).toContain('Bridge 1');
    expect(armed('surface-profile-slot')).toBe(true);
    panel.hide();
    // Nothing selected: the scene of curves alone switches nothing.
    panel.show([]);
    expect(panel.surface).toBe(false);
    expect(shows('profile-slot')).toBe(true);
  });

  it('keep the profile slot armed, whichever of the two shows', () => {
    const { panel, tab, armed } = openPanel();
    panel.show([]);
    expect(armed('profile-slot')).toBe(true);
    tab('kind-tabs', 'Surface').click();
    expect(panel.profilePickArmed).toBe(true);
    expect(armed('surface-profile-slot')).toBe(true);
    expect(panel.scopePickArmed).toBe(false);
  });
});

describe('ExtrudePanel — the values of a surface', () => {
  it('are a body of its own with the flag, the distance and nothing a surface refuses', () => {
    const { panel, tab, values } = openPanel();
    panel.show([]);
    tab('kind-tabs', 'Surface').click();
    expect(values()).toEqual({
      op: 'new', distance: 25, distance2: null, symmetric: false, draft: null, endOffset: null, drill: true, thin: null,
      surface: true,
    });
    expect(panel.op).toBe('new');
  });

  it('leave out what the hidden controls hold: the operation, a draft, drill holes off, thin walls', () => {
    const { panel, tab, type, check, values } = openPanel();
    panel.show([]);
    tab('tabs', 'Add').click();
    type('draft', '5');
    check('drill', false);
    check('thin', true);
    expect(values()).toMatchObject({ op: 'add', draft: 5, drill: false, thin: [2] });

    tab('kind-tabs', 'Surface').click();
    expect(values()).toMatchObject({ op: 'new', draft: null, drill: true, thin: null, surface: true });

    // Solid has its operation, draft and drill back; thin walls were unchecked by the block.
    tab('kind-tabs', 'Solid').click();
    expect(values()).toMatchObject({ op: 'add', draft: 5, drill: false, thin: null });
    expect('surface' in values()).toBe(false);
  });

  it('do not read the hidden draft field: a name declared there is not declared by a surface', () => {
    const { panel, tab, type, values } = openPanel();
    panel.show([]);
    type('draft', 'taper = 3');
    expect(values().newVariables).toMatchObject([{ name: 'taper' }]);
    tab('kind-tabs', 'Surface').click();
    expect(values().draft).toBeNull();
    expect(values().newVariables ?? []).toEqual([]);
  });

  it('carry symmetric, two distances, a negative distance and the end offset', () => {
    const { panel, tab, type, setDirection, values } = openPanel();
    panel.show([]);
    tab('kind-tabs', 'Surface').click();
    setDirection('symmetric');
    type('end-offset', '2');
    expect(values()).toMatchObject({ distance: 25, symmetric: true, endOffset: 2, surface: true });
    setDirection('two');
    type('distance', '10');
    type('distance2', '5');
    expect(values()).toMatchObject({ distance: 10, distance2: 5, symmetric: false, surface: true });
    setDirection('one');
    type('distance', '-8');
    expect(values()).toMatchObject({ distance: -8, distance2: null, surface: true });
  });

  it('are never a cut: a through-all Remove is parked, and the distance is read again', () => {
    const { panel, role, tab, check, values, shows } = openPanel();
    panel.show([]);
    tab('tabs', 'Remove').click();
    check('through', true);
    expect(values()).toMatchObject({ op: 'remove', distance: null });
    expect(role<HTMLInputElement>('distance').disabled).toBe(true);

    tab('kind-tabs', 'Surface').click();
    expect(values()).toMatchObject({ op: 'new', distance: 25, surface: true });
    expect(role<HTMLInputElement>('distance').disabled).toBe(false);
    expect(role<HTMLInputElement>('end-offset').disabled).toBe(false);
    expect(shows('through-wrap')).toBe(false);

    // The cut is as it was left.
    tab('kind-tabs', 'Solid').click();
    expect(values()).toMatchObject({ op: 'remove', distance: null });
    expect(tab('tabs', 'Remove').className).toContain('btn-primary');
  });

  it('run a distance: an up-to-face direction goes to "One direction" for Surface and comes back with Solid', () => {
    for (const direction of ['to-face', 'first-face', 'last-face']) {
      const { panel, role, tab, setDirection, values, shows } = openPanel();
      panel.show([]);
      setDirection(direction);
      expect(shows('distance-wrap')).toBe(false);

      tab('kind-tabs', 'Surface').click();
      expect(role<HTMLSelectElement>('direction').value).toBe('one');
      expect(shows('distance-wrap')).toBe(true);
      expect(shows('face-slot')).toBe(false);
      expect(panel.isToFace()).toBe(false);
      expect(panel.faceTarget()).toBeNull();
      expect(panel.profilePickArmed).toBe(true);
      expect(values()).toMatchObject({ distance: 25, surface: true });

      tab('kind-tabs', 'Solid').click();
      expect(role<HTMLSelectElement>('direction').value).toBe(direction);
      panel.hide();
    }
  });

  it('keep a direction chosen on Surface over the parked one', () => {
    const { panel, role, tab, setDirection } = openPanel();
    panel.show([]);
    setDirection('first-face');
    tab('kind-tabs', 'Surface').click();
    setDirection('symmetric');
    tab('kind-tabs', 'Solid').click();
    expect(role<HTMLSelectElement>('direction').value).toBe('symmetric');
  });
});

describe('ExtrudePanel — editing', () => {
  const STATE = {
    op: 'new' as const, distance: 20, distance2: null, symmetric: true, draft: null, endOffset: 1, drill: true, thin: null,
    profileLabel: 'br', toFaceLabel: null, toFaceKind: null,
  };

  it('opens a statement that ends in .surface() on Surface, with its distance, direction and end offset', () => {
    const { panel, role, tab, shows, values } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    expect(panel.surface).toBe(true);
    expect(tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(shows('surface-profile-slot')).toBe(true);
    expect(shows('tabs')).toBe(false);
    expect(role('surface-profile-slot').textContent).toContain('br');
    expect(role('surface-profile-slot').textContent).not.toContain('Current');
    expect(role<HTMLSelectElement>('direction').value).toBe('symmetric');
    expect(values()).toEqual({
      op: 'new', distance: 20, distance2: null, symmetric: true, draft: null, endOffset: 1, drill: true, thin: null,
      surface: true,
    });
  });

  it('shows the operation row of an edited surface on its default, Add, once Solid is chosen', () => {
    const { panel, tab, values } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    tab('kind-tabs', 'Solid').click();
    expect(tab('tabs', 'Add').className).toContain('btn-primary');
    expect(values()).toMatchObject({ op: 'add', distance: 20 });
    expect('surface' in values()).toBe(false);
  });

  it('opens a solid on Solid, and the next one after a surface too', () => {
    const { panel, tab, shows } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    panel.hide();
    panel.showEdit({ ...STATE, op: 'add', profileLabel: 's' });
    expect(panel.surface).toBe(false);
    expect(tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(shows('profile-slot')).toBe(true);
    expect(shows('tabs')).toBe(true);
  });

  it('opens a cut on Solid and Remove with the tabs above it, and writes it new once Surface is chosen', () => {
    const { panel, tab, values, shows } = openPanel();
    panel.showEdit({ ...STATE, op: 'remove', symmetric: false, endOffset: null, profileLabel: 's' });
    expect(shows('kind-tabs')).toBe(true);
    expect(panel.surface).toBe(false);
    expect(values()).toMatchObject({ op: 'remove' });
    expect('surface' in values()).toBe(false);
    tab('kind-tabs', 'Surface').click();
    expect(values()).toMatchObject({ op: 'new', surface: true, distance: 20 });
  });

  it('turns an up-to-face statement into a surface that runs a distance', () => {
    const { panel, role, tab, values } = openPanel();
    panel.showEdit({
      ...STATE, op: 'add', distance: null, symmetric: false, endOffset: null, profileLabel: 's',
      toFaceLabel: 'e.endFaces()', toFaceKind: 'selector',
    });
    expect(role<HTMLSelectElement>('direction').value).toBe('to-face');
    tab('kind-tabs', 'Surface').click();
    expect(role<HTMLSelectElement>('direction').value).toBe('one');
    expect(values()).toMatchObject({ op: 'new', distance: 25, surface: true });
  });

  it('says what the statement\'s own profile is while the slot on show still keeps it', () => {
    const { panel, tab } = openPanel();
    panel.showEdit({ ...STATE, op: 'add', profileLabel: 'e.endFaces()' });
    expect(panel.keptProfileOnShow()).toBeNull();
    panel.setKeptProfile('face');
    expect(panel.keptProfileOnShow()).toBe('face');
    expect(panel.profileIsFace()).toBe(true);
    // The surface's slot keeps the same argument.
    tab('kind-tabs', 'Surface').click();
    expect(panel.keptProfileOnShow()).toBe('face');

    panel.setKeptProfile('curves');
    expect(panel.keptProfileOnShow()).toBe('curves');
    expect(panel.profileIsFace()).toBe(false);
  });
});
