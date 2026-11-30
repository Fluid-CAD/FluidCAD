// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ResultKindControl, ThinControl } from '../src/interactive/create-feature/panel-controls';

// The result kind of a profile dialog, whole: the Solid / Surface row, what
// each kind shows, and the kind as the dialog's values carry it. Extrude has
// it; revolve, sweep and loft take it as it is.

afterEach(() => {
  document.body.innerHTML = '';
});

function host(): HTMLDivElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

/** A dialog's controls around the kind row, and a `syncControls()` in the order the dialogs run it. */
function dialog() {
  const kindHost = host();
  const opTabsHost = host();
  const drill = host();
  const thinHost = host();
  const thin = new ThinControl(thinHost);
  const scope = { visible: true, setVisible(visible: boolean) { this.visible = visible; } };
  const kind = new ResultKindControl(kindHost, { opTabsHost, thin, scope, solidOnly: [drill] });
  /** The dialog's own rule first (New hides the scope), then the kind over it. */
  const sync = (op: 'add' | 'remove' | 'new' = 'add') => {
    scope.setVisible(op !== 'new');
    kind.apply();
  };
  const tab = (label: string) => [...kindHost.querySelectorAll('button')].find(b => b.textContent === label)!;
  const thinCheckbox = thinHost.querySelector<HTMLInputElement>('[data-role="thin"]')!;
  return { kind, kindHost, opTabsHost, drill, thin, thinCheckbox, scope, sync, tab };
}

describe('ResultKindControl', () => {
  it('opens on Solid: every control shows, the operation is the row\'s and the values carry no flag', () => {
    const d = dialog();
    d.sync();
    expect([...d.kindHost.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Solid', 'Surface']);
    expect(d.kind.kind).toBe('solid');
    expect(d.kind.surface).toBe(false);
    expect(d.opTabsHost.style.display).toBe('');
    expect(d.drill.style.display).toBe('');
    expect(d.scope.visible).toBe(true);
    expect(d.thinCheckbox.disabled).toBe(false);
    expect(d.kind.op('add')).toBe('add');
    expect(d.kind.op('remove')).toBe('remove');
    expect(d.kind.flag()).toEqual({});
    expect('surface' in d.kind.flag()).toBe(false);
  });

  it('reports a click on Surface, which hides the operation, the scope and the solid-only controls and blocks thin walls', () => {
    const d = dialog();
    let changes = 0;
    d.kind.onChange = () => {
      changes++;
      d.sync();
    };
    d.thinCheckbox.checked = true;
    d.tab('Surface').click();
    expect(changes).toBe(1);
    expect(d.kind.surface).toBe(true);
    expect(d.opTabsHost.style.display).toBe('none');
    expect(d.drill.style.display).toBe('none');
    expect(d.scope.visible).toBe(false);
    expect(d.thinCheckbox.disabled).toBe(true);
    expect(d.thinCheckbox.checked).toBe(false);
    expect(d.thinCheckbox.closest('label')!.title).toBe('A surface has no walls — thicken it afterwards with Surfaces › Thicken');

    // Back on Solid they return, the dialog's own rules standing.
    d.tab('Solid').click();
    expect(changes).toBe(2);
    expect(d.opTabsHost.style.display).toBe('');
    expect(d.drill.style.display).toBe('');
    expect(d.scope.visible).toBe(true);
    expect(d.thinCheckbox.disabled).toBe(false);
  });

  it('writes a surface as a body of its own whatever the operation row holds, with the flag', () => {
    const d = dialog();
    d.kind.set(true);
    for (const op of ['add', 'remove', 'new'] as const) {
      expect(d.kind.op(op)).toBe('new');
    }
    expect(d.kind.flag()).toEqual({ surface: true });
    // The row's own tab is parked, not changed: it is the solid's again.
    d.kind.set(false);
    expect(d.kind.op('remove')).toBe('remove');
  });

  it('takes the kind of an edited statement, and a fresh arming, without a change event', () => {
    const d = dialog();
    let changes = 0;
    d.kind.onChange = () => changes++;
    d.kind.set(true);
    expect(d.kind.kind).toBe('surface');
    d.kind.reset();
    expect(d.kind.kind).toBe('solid');
    // A scene only a surface can be made from opens on Surface.
    d.kind.reset(true);
    expect(d.kind.kind).toBe('surface');
    d.kind.set(false);
    expect(d.kind.kind).toBe('solid');
    expect(changes).toBe(0);
  });

  it('leaves a scope the dialog\'s own rule hid hidden on Solid', () => {
    const d = dialog();
    d.sync('new');
    expect(d.scope.visible).toBe(false);
    d.kind.set(true);
    d.sync('new');
    d.kind.set(false);
    d.sync('new');
    expect(d.scope.visible).toBe(false);
  });
});
