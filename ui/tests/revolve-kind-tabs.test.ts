// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { RevolveOptionValues } from '../src/api';
import type { SceneObjectRender } from '../src/types';
import { RevolvePanel } from '../src/interactive/create-feature/revolve-panel';
import './dom-reset';

// The Revolve dialog's Solid / Surface tabs. Solid is the dialog as it was.
// Surface (`.surface()`) turns the profile's curves without filling them
// and leaves a body of its own, so it shows the profile — in the surface's
// own slot — the axis, the angle and symmetric, and hides or blocks what
// only a solid has: the operation row, the scope, thin walls and the sketch
// slot with its regions. What is hidden is out of the values; what it held
// is parked and comes back with Solid.

const opened: RevolvePanel[] = [];

function openPanel() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const panel = new RevolvePanel(container);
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
  const check = (name: string, checked: boolean) => {
    const input = role<HTMLInputElement>(name);
    input.checked = checked;
    input.dispatchEvent(new Event('change'));
  };
  /** The values, without the declarations no field here commits. */
  const values = () => {
    const { newVariables: _declared, ...rest } = panel.values() as RevolveOptionValues;
    return rest as RevolveOptionValues;
  };
  const armed = (name: string) => role(name).querySelector('.border-primary') !== null;
  return { panel, container, changes, role, shows, tab, check, values, armed };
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
const SOLID_ONLY = ['tabs', 'scope-slot', 'profile-slot'] as const;
/** What both kinds have. */
const BOTH = ['axis-slot', 'angle', 'symmetric'] as const;

describe('RevolvePanel — the Solid / Surface tabs', () => {
  it('stand above the operation row, on Solid, with the dialog as it was', () => {
    const { panel, role, shows, tab, values } = openPanel();
    panel.show([], []);
    const tabs = role('kind-tabs');
    expect(tabs.nextElementSibling).toBe(role('tabs'));
    expect(tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(panel.surface).toBe(false);
    for (const name of [...SOLID_ONLY, ...BOTH]) {
      expect(shows(name), name).toBe(true);
    }
    expect(shows('surface-profile-slot')).toBe(false);
    expect(role<HTMLInputElement>('thin').disabled).toBe(false);
    expect(values()).toEqual({ op: 'add', angle: 360, symmetric: false, thin: null });
    expect('surface' in values()).toBe(false);
  });

  it('hide and block what only a solid has on Surface, and show the surface\'s own profile slot', () => {
    const { panel, role, shows, tab, changes } = openPanel();
    panel.show([], []);
    tab('kind-tabs', 'Surface').click();
    expect(changes).toHaveLength(1);
    expect(panel.surface).toBe(true);
    for (const name of SOLID_ONLY) {
      expect(shows(name), name).toBe(false);
    }
    for (const name of BOTH) {
      expect(shows(name), name).toBe(true);
    }
    expect(shows('surface-profile-slot')).toBe(true);
    expect(role('surface-profile-slot').textContent).toContain('Pick a sketch, a curve, or edges of a body');
    const thin = role<HTMLInputElement>('thin');
    expect(thin.disabled).toBe(true);
    expect(thin.closest('label')!.title).toBe('A surface has no walls — thicken it afterwards with Surfaces › Thicken');
  });

  it('keep the axis slot armed on Surface, and arm the surface\'s profile slot when it is clicked', () => {
    const { panel, role, tab, armed } = openPanel();
    panel.show([], []);
    tab('kind-tabs', 'Surface').click();
    expect(panel.armedSlot).toBe('axis');
    expect(armed('axis-slot')).toBe(true);
    expect(armed('surface-profile-slot')).toBe(false);
    role('surface-profile-slot').querySelector<HTMLElement>('[role="button"], button, .border')!.click();
    expect(panel.armedSlot).toBe('profile');
    expect(armed('surface-profile-slot')).toBe(true);
    expect(armed('axis-slot')).toBe(false);
  });

  it('open on Surface with a curve selected before the tool was opened in the Profile row and the axis armed, and on Solid again the next time', () => {
    const { panel, tab, role, armed } = openPanel();
    // The service hands the slot the scene before it opens the panel.
    panel.surfaceProfile.setScene(CURVE_SCENE, { dropEntities: true });
    panel.show([], [], { preselection: [{ shapeId: 'br-wire', sub: { type: 'edge', index: 0 } }] });
    expect(tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(role('surface-profile-slot').textContent).toContain('Bridge 1');
    expect(panel.armedSlot).toBe('axis');
    expect(armed('axis-slot')).toBe(true);
    panel.hide();
    // Nothing selected: the scene of curves alone switches nothing.
    panel.show([], []);
    expect(tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(panel.armedSlot).toBe('axis');
  });

  it('open on Solid over one edge of a body selected alone, which may be meant as the axis', () => {
    const { panel, tab, role } = openPanel();
    panel.surfaceProfile.setScene(CURVE_SCENE, { dropEntities: true });
    panel.show([], [], { preselection: [{ shapeId: 'box-solid', sub: { type: 'edge', index: 4 } }] });
    expect(tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(role('surface-profile-slot').textContent).not.toContain('Picked edge');
    expect(panel.armedSlot).toBe('axis');
  });
});

describe('RevolvePanel — the values of a surface', () => {
  it('are a body of its own with the flag, the angle, symmetric and no thin walls', () => {
    const { panel, role, tab, check, values } = openPanel();
    panel.show([], []);
    tab('kind-tabs', 'Surface').click();
    const angle = role<HTMLInputElement>('angle');
    angle.value = '180';
    angle.dispatchEvent(new Event('input'));
    check('symmetric', true);
    expect(values()).toEqual({ op: 'new', angle: 180, symmetric: true, thin: null, surface: true });
  });

  it('leave out what the hidden controls hold, and give it back with Solid — but thin walls, which the block unchecks', () => {
    const { panel, tab, check, values } = openPanel();
    panel.show([], []);
    tab('tabs', 'Remove').click();
    check('thin', true);
    expect(values()).toMatchObject({ op: 'remove', thin: [2] });

    tab('kind-tabs', 'Surface').click();
    expect(values()).toMatchObject({ op: 'new', thin: null, surface: true });

    tab('kind-tabs', 'Solid').click();
    expect(values()).toMatchObject({ op: 'remove', thin: null });
    expect('surface' in values()).toBe(false);
  });

  it('refuse an angle of zero under both kinds', () => {
    const { panel, role, tab, values } = openPanel();
    panel.show([], []);
    tab('kind-tabs', 'Surface').click();
    const angle = role<HTMLInputElement>('angle');
    angle.value = '0';
    angle.dispatchEvent(new Event('input'));
    expect(values()).toEqual({ error: 'Enter a nonzero sweep angle in degrees.' });
  });
});

describe('RevolvePanel — editing', () => {
  const STATE = {
    op: 'new' as const, angle: 180, symmetric: true, thin: null, axisLabel: 'a', profileLabel: 'br',
  };

  it('opens a statement that ends in .surface() on Surface, with its angle, symmetric and axis', () => {
    const { panel, role, tab, shows, values } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    expect(panel.surface).toBe(true);
    expect(tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(shows('surface-profile-slot')).toBe(true);
    expect(shows('tabs')).toBe(false);
    expect(role('surface-profile-slot').textContent).toContain('br');
    expect(role('axis-slot').textContent).toContain('a');
    expect(role('surface-profile-slot').textContent! + role('axis-slot').textContent!).not.toContain('Current');
    expect(role<HTMLInputElement>('angle').value).toBe('180');
    expect(role<HTMLInputElement>('symmetric').checked).toBe(true);
    expect(values()).toEqual({ op: 'new', angle: 180, symmetric: true, thin: null, surface: true });
  });

  it('shows the operation row of an edited surface on its default, Add, once Solid is chosen', () => {
    const { panel, tab, values } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    tab('kind-tabs', 'Solid').click();
    expect(tab('tabs', 'Add').className).toContain('btn-primary');
    expect(values()).toMatchObject({ op: 'add', angle: 180 });
    expect('surface' in values()).toBe(false);
  });

  it('opens a solid on Solid with its own operation, and the next one after a surface too', () => {
    const { panel, tab, shows, values } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    panel.hide();
    panel.showEdit({ ...STATE, op: 'remove', profileLabel: 's' });
    expect(panel.surface).toBe(false);
    expect(tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(shows('profile-slot')).toBe(true);
    expect(values()).toMatchObject({ op: 'remove' });
  });

  it('says what the statement\'s own profile is while the slot on show still keeps it', () => {
    const { panel, tab } = openPanel();
    panel.showEdit({ ...STATE, surface: true });
    panel.setKeptProfile('curves');
    expect(panel.profileKind.keptOnShow()).toBe('curves');
    expect(panel.profileKind.keptRefusal()).toBeNull();
    tab('kind-tabs', 'Solid').click();
    expect(panel.profileKind.keptRefusal()).toContain('this profile is a curve');
  });
});
