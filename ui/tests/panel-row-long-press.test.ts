// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineClient } from '../src/engine-client';
import { longPressMs, type PointerKind } from '../src/input/pointer-kind';
import { ConnectorsPanel } from '../src/ui/connectors-panel';
import { JointsPanel } from '../src/ui/joints-panel';
import { PartsPanel } from '../src/ui/parts-panel';
import { ShapesPanel } from '../src/ui/shapes-panel';
import { TimelinePanel } from '../src/ui/timeline-panel';
import type {
  RenderedInstance, SceneObjectRender, SerializedAssemblyConnector, SerializedAssemblyMate,
  SerializedAssemblyOccurrence, SerializedAssemblyRelation,
} from '../src/types';
import {
  boxOf, distanceTo, insideWindow, installMenuLayout, KEEP_OUT, MENU_PADDING, pointer, ROW_HEIGHT, use,
} from './fixtures/menu-layout';

// The panels' row menus under a finger or a pen. A right click opens them
// for a mouse; a long press opens the very same menu for the others, with or
// without a `contextmenu` from the browser, once. Their rows are then tall
// enough to hit and the menu is not under the finger that is still down. A
// mouse's right click opens what it always did, where it always did.

let restoreLayout: () => void;

beforeAll(() => {
  restoreLayout = installMenuLayout();
});

afterAll(() => {
  restoreLayout();
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  // A mouse press ends whatever press a test left timed, and is the pointer
  // in use again.
  use('mouse');
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const X = 120;
const Y = 300;

/** What is common to the five kinds of row: a row, its panel, and the menu it opens. */
type Rig = {
  /** Where the menu is mounted. */
  root: HTMLElement;
  row: HTMLElement;
};

/** The open menu's box, or null. A panel has one at a time. */
function menuOf(rig: Rig): HTMLElement | null {
  const menus = rig.root.querySelectorAll<HTMLElement>('.menu');
  expect(menus.length).toBeLessThanOrEqual(1);
  return menus[0]?.parentElement ?? null;
}

const actionsOf = (rig: Rig) => Array.from(rig.root.querySelectorAll<HTMLElement>('.menu [data-action]')).map((el) => el.dataset.action!);

function rightClick(rig: Rig, kind: PointerKind = 'mouse'): void {
  // Chromium names the pointer on `contextmenu`; a right click is a mouse's.
  rig.row.dispatchEvent(new PointerEvent('contextmenu', {
    bubbles: true, cancelable: true, pointerType: kind, clientX: X, clientY: Y,
  }));
  // The panels start listening for a click outside one turn later.
  vi.advanceTimersByTime(1);
}

function press(rig: Rig, kind: PointerKind): void {
  rig.row.dispatchEvent(pointer('pointerdown', kind, X, Y));
}

function hold(rig: Rig, kind: PointerKind): void {
  press(rig, kind);
  vi.advanceTimersByTime(longPressMs(kind));
  vi.advanceTimersByTime(1);
}

/** The lift, and the click a browser may send for it. */
function lift(rig: Rig, kind: PointerKind): MouseEvent {
  rig.row.dispatchEvent(pointer('pointerup', kind, X, Y));
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: X, clientY: Y });
  rig.row.dispatchEvent(click);
  return click;
}

/** Close the open menu the way a mouse does: a click on nothing. */
function dismiss(): void {
  use('mouse');
  document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

// ---------------------------------------------------------------------------
// The five kinds of row
// ---------------------------------------------------------------------------

const at = (filePath: string, line: number) => ({ filePath, line, column: 1 });

function historyRow(id = 'boss'): Rig & { timeline: TimelinePanel; rowOf: (id: string) => HTMLElement; setActivePart: ReturnType<typeof vi.fn> } {
  const MODEL = '/ws/bracket.part.js';
  const items = [
    { id: 'body', type: 'part', isContainer: true, sourceLocation: at(MODEL, 1) },
    { id: 'pad', type: 'extrude', parentId: 'body', sourceLocation: at(MODEL, 2) },
    { id: 'boss', type: 'extrude', sourceLocation: at(MODEL, 20) },
    { id: 'plate', type: 'part', isContainer: true, sourceLocation: at('/lib/kit/plate.part.js', 4), package: { name: '@acme/kit', version: '0.1.0' } },
    { id: 'ghost', type: 'extrude' },
  ].map((o) => ({ name: o.id, visible: true, sceneShapes: [], ownShapes: [], ...o })) as unknown as SceneObjectRender[];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const client = {
    savePreference: vi.fn(),
    rollback: vi.fn(),
    editor: { addBreakpoint: vi.fn(), gotoSource: vi.fn(), renameFeature: vi.fn(), removeFeature: vi.fn() },
  } as unknown as EngineClient;
  const timeline = new TimelinePanel(
    container, client,
    () => undefined, () => undefined, () => undefined, () => false, () => undefined, () => 1, () => undefined,
  );
  const setActivePart = vi.fn(() => false);
  timeline.setActivePart = setActivePart;
  timeline.isFeatureEditable = (obj) => obj.type === 'extrude';
  timeline.onFeatureEdit = vi.fn();
  timeline.onMoveToPart = vi.fn();
  timeline.update(items, items.length - 1);
  const rowOf = (rowId: string) => container.querySelector<HTMLElement>(`[data-index="${items.findIndex((o) => o.id === rowId)}"]`)!;
  return { root: container, row: rowOf(id), timeline, rowOf, setActivePart };
}

function instance(id: string, owner = ''): RenderedInstance {
  return {
    instanceId: id, partId: `part-${id}`, partName: id,
    position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 },
    grounded: false, owner, name: id, visible: true,
    sourceLocation: { filePath: '/a.assembly.js', line: 3, column: 0 },
  };
}

function partsPanel(readOnly = false) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const occurrence: SerializedAssemblyOccurrence = {
    occurrenceId: 'asm-0', assemblyName: 'sub', name: 'sub', parentPath: '',
    position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 },
    grounded: false, groundConnected: false,
    sourceLocation: { filePath: '/a.assembly.js', line: 9, column: 0 },
  };
  const onSelect = vi.fn();
  const panel = new PartsPanel(
    container, onSelect, () => {}, () => {}, () => {}, () => {}, () => {},
    { onShowInSource: () => {}, onSetGround: () => {}, onRename: () => {}, onDelete: () => {} },
    undefined,
    { readOnly },
  );
  panel.update([instance('a'), instance('inner', 'asm-0')], [occurrence]);
  return { container, panel, onSelect };
}

function partRow(readOnly = false): Rig & { onSelect: ReturnType<typeof vi.fn> } {
  const { container, onSelect } = partsPanel(readOnly);
  return { root: container, row: container.querySelector<HTMLElement>('[data-instance-id="a"]')!, onSelect };
}

function occurrenceRow(): Rig {
  const { container } = partsPanel();
  return { root: container, row: container.querySelector<HTMLElement>('[data-occurrence-id="asm-0"]')! };
}

function connectorRow(): Rig & { edited: string[] } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const edited: string[] = [];
  const frame = {
    origin: { x: 0, y: 0, z: 0 }, xDirection: { x: 1, y: 0, z: 0 },
    yDirection: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 },
  };
  const panel = new ConnectorsPanel(host, {
    onEdit: (c) => edited.push(c.name),
    onCopy: () => {},
    onShowInSource: () => {},
    onDelete: () => {},
    onToggleVisibility: () => {},
    isHidden: () => false,
  });
  panel.update([{ connectorId: 'w1', name: 'base', owner: '', ...frame } as SerializedAssemblyConnector]);
  return { root: host, row: host.querySelector<HTMLElement>('[data-connector-id="w1"]')!, edited };
}

function mate(mateId: string): SerializedAssemblyMate {
  return {
    mateId, owner: '', type: 'revolute',
    connectorA: { instanceId: 'a', connectorId: 'c0' },
    connectorB: { instanceId: 'b', connectorId: 'c1' },
    status: 'satisfied', options: {},
    sourceLocation: { filePath: '/a.assembly.js', line: 7, column: 0 },
  };
}

function jointsPanel(readOnly = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const panel = new JointsPanel(host, () => {}, () => {}, () => {}, () => {}, () => {}, { readOnly });
  const relation: SerializedAssemblyRelation = {
    relationId: 'r1', owner: '', type: 'gear', mateA: 'm1', mateB: 'm2', ratio: 2, reverse: false,
    sourceLocation: { filePath: '/a.assembly.js', line: 12, column: 0 },
  };
  panel.update([mate('m1'), mate('m2')], [instance('a'), instance('b')], [], [relation]);
  return host;
}

function jointRow(readOnly = false): Rig {
  const host = jointsPanel(readOnly);
  return { root: host, row: host.querySelector<HTMLElement>('[data-mate-id="m1"]')! };
}

function relationRow(): Rig {
  const host = jointsPanel();
  return { root: host, row: host.querySelector<HTMLElement>('[data-relation-id="r1"]')! };
}

const ROWS: [string, () => Rig][] = [
  ['a History row', historyRow],
  ['a History part row', () => historyRow('body')],
  ['a Parts panel instance', partRow],
  ['a Parts panel sub-assembly', occurrenceRow],
  ['an assembly connector', connectorRow],
  ['a joint', jointRow],
  ['a relation', relationRow],
];

describe.each(ROWS)('the row menu of %s', (_name, mount) => {
  it('opens for a finger\'s long press with the items a right click opens', () => {
    const rig = mount();
    rightClick(rig);
    const fromRightClick = actionsOf(rig);
    expect(fromRightClick.length).toBeGreaterThan(0);
    dismiss();
    expect(menuOf(rig)).toBeNull();

    press(rig, 'touch');
    vi.advanceTimersByTime(longPressMs('touch') - 1);
    expect(menuOf(rig)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(actionsOf(rig)).toEqual(fromRightClick);
  });

  it('opens for a pen\'s long press too, and never for a mouse held down', () => {
    const rig = mount();
    hold(rig, 'pen');
    expect(menuOf(rig)).not.toBeNull();
    dismiss();
    rig.row.dispatchEvent(pointer('pointerdown', 'mouse', X, Y));
    vi.advanceTimersByTime(longPressMs('mouse') * 5);
    expect(menuOf(rig)).toBeNull();
  });

  it('stays open through the lift: the lift\'s click neither closes it nor clicks the row', () => {
    const rig = mount();
    hold(rig, 'touch');
    const click = lift(rig, 'touch');
    expect(click.defaultPrevented).toBe(true);
    expect(menuOf(rig)).not.toBeNull();
    // The tap after it does close it, as any click outside the menu does.
    document.body.dispatchEvent(pointer('pointerdown', 'touch', 600, 600));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(menuOf(rig)).toBeNull();
  });

  it('opens once where the browser sends a contextmenu for the same press, before the timer or after it', () => {
    // After (the finger still down, as on Android): dropped.
    const late = mount();
    hold(late, 'touch');
    const first = menuOf(late);
    rightClick(late, 'touch');
    expect(menuOf(late)).toBe(first);
    lift(late, 'touch');
    expect(menuOf(late)).toBe(first);
    document.body.innerHTML = '';

    // Before: the row's own listener opens the menu, and the timer stands down.
    const early = mount();
    press(early, 'touch');
    vi.advanceTimersByTime(longPressMs('touch') - 100);
    rightClick(early, 'touch');
    const opened = menuOf(early);
    expect(opened).not.toBeNull();
    vi.advanceTimersByTime(longPressMs('touch'));
    expect(menuOf(early)).toBe(opened);
    lift(early, 'touch');
    expect(menuOf(early)).toBe(opened);
  });

  it('closes again for a tap whose lift is heard only after it opened, and the click is the row\'s', () => {
    const rig = mount();
    const downAt = Date.now();
    hold(rig, 'touch');
    expect(menuOf(rig)).not.toBeNull();
    const up = pointer('pointerup', 'touch', X, Y);
    Object.defineProperty(up, 'timeStamp', { value: downAt + 73 });
    rig.row.dispatchEvent(up);
    expect(menuOf(rig)).toBeNull();
    const heard = vi.fn();
    rig.row.addEventListener('click', heard);
    rig.row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: X, clientY: Y }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('does not open for a tap, a slide or a scroll', () => {
    const rig = mount();
    press(rig, 'touch');
    vi.advanceTimersByTime(longPressMs('touch') - 50);
    rig.row.dispatchEvent(pointer('pointerup', 'touch', X, Y));
    vi.advanceTimersByTime(longPressMs('touch'));
    expect(menuOf(rig)).toBeNull();

    press(rig, 'touch');
    rig.row.dispatchEvent(pointer('pointermove', 'touch', X, Y + 20));
    vi.advanceTimersByTime(longPressMs('touch'));
    expect(menuOf(rig)).toBeNull();
    rig.row.dispatchEvent(pointer('pointercancel', 'touch', X, Y + 20));

    press(rig, 'touch');
    rig.root.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(longPressMs('touch'));
    expect(menuOf(rig)).toBeNull();
  });

  it.each(['touch', 'pen'] as const)('opens clear of the %s that is still down, inside the window, with 44 px rows', (kind) => {
    const rig = mount();
    hold(rig, kind);
    const menu = menuOf(rig)!;
    expect(menu.getAttribute('data-menu-rows')).toBe('touch');
    const box = boxOf(menu);
    expect(box.height).toBe(MENU_PADDING + actionsOf(rig).length * ROW_HEIGHT.touch);
    expect(distanceTo(box, X, Y)).toBeGreaterThanOrEqual(KEEP_OUT[kind]);
    expect(insideWindow(box)).toBe(true);
  });

  it('opens a mouse\'s right click at the cursor, as before, rows unstamped', () => {
    const rig = mount();
    rightClick(rig);
    const menu = menuOf(rig)!;
    expect(menu.style.left).toBe(`${X}px`);
    expect(menu.style.top).toBe(`${Y}px`);
    expect(menu.hasAttribute('data-menu-rows')).toBe(false);
    // Nor do a finger's classes ride along on it.
    expect(menu.className).not.toContain('data-menu-rows');
  });

  it('places the contextmenu Android sends for a finger as it places the long press', () => {
    const rig = mount();
    use('touch');
    rightClick(rig, 'touch');
    const menu = menuOf(rig)!;
    expect(menu.getAttribute('data-menu-rows')).toBe('touch');
    expect(distanceTo(boxOf(menu), X, Y)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
  });

  it('gives the menu its tall rows when a finger taps the row\'s dots, and leaves it hung from them', () => {
    const rig = mount();
    const dots = rig.row.querySelector<HTMLElement>('[data-row-menu], [data-dots], [data-group-dots], [data-relation-dots]')!;
    expect(dots).not.toBeNull();
    use('mouse');
    dots.click();
    vi.advanceTimersByTime(1);
    const mouseMenu = menuOf(rig)!;
    expect(mouseMenu.hasAttribute('data-menu-rows')).toBe(false);
    const { left, top } = mouseMenu.style;
    dismiss();

    use('touch');
    dots.click();
    const menu = menuOf(rig)!;
    expect(menu.getAttribute('data-menu-rows')).toBe('touch');
    // Hung where the mouse's was, unless the window's edge pushed it in.
    const box = boxOf(menu);
    expect(box.left).toBe(Math.max(8, parseFloat(left)));
    expect(box.top).toBe(Math.max(8, parseFloat(top)));
  });
});

describe('History rows — the long press and the drag', () => {
  /** A drag carries a `dataTransfer` jsdom has no constructor for. */
  function dragStart() {
    const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' };
    const event = Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), { dataTransfer });
    return { event, dataTransfer };
  }

  it('gives the press to the menu: the drag a long press starts on a movable row is cancelled', () => {
    const rig = historyRow();
    expect(rig.row.getAttribute('draggable')).toBe('true');
    hold(rig, 'touch');
    expect(menuOf(rig)).not.toBeNull();
    const { event, dataTransfer } = dragStart();
    rig.row.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    // The row's own dragstart never ran: nothing was put on the drag.
    expect(dataTransfer.setData).not.toHaveBeenCalled();
    expect(menuOf(rig)).not.toBeNull();
    // And the menu carries the drag's job.
    expect(actionsOf(rig)).toContain('move-to-part');
  });

  it('opens the menu in place of a drag the browser starts just before the timer', () => {
    const rig = historyRow();
    press(rig, 'touch');
    vi.advanceTimersByTime(longPressMs('touch') - 30);
    const { event, dataTransfer } = dragStart();
    rig.row.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dataTransfer.setData).not.toHaveBeenCalled();
    expect(menuOf(rig)).not.toBeNull();
  });

  it('leaves a mouse\'s drag of the row alone', () => {
    const rig = historyRow();
    rig.row.dispatchEvent(pointer('pointerdown', 'mouse', X, Y));
    const { event, dataTransfer } = dragStart();
    rig.row.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(dataTransfer.setData).toHaveBeenCalled();
    expect(menuOf(rig)).toBeNull();
  });
});

describe('rows with nothing to open', () => {
  it('leaves the tap of a History row without a statement a tap', () => {
    const rig = historyRow('ghost');
    hold(rig, 'touch');
    expect(rig.root.querySelector('.menu')).toBeNull();
    const click = lift(rig, 'touch');
    expect(click.defaultPrevented).toBe(false);
  });

  it('shows a package row\'s note past the finger that asked for it', () => {
    const rig = historyRow('plate');
    hold(rig, 'touch');
    const note = rig.root.querySelector<HTMLElement>('[data-ref="package-row-note"]')!;
    expect(note).not.toBeNull();
    expect(distanceTo(boxOf(note.parentElement!), X, Y)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
  });

  it('leaves the fold toggle of a History row to its tap', () => {
    const rig = historyRow('body');
    const toggle = rig.row.querySelector<HTMLElement>('[data-toggle]');
    expect(toggle).not.toBeNull();
    toggle!.dispatchEvent(pointer('pointerdown', 'touch', X, Y));
    vi.advanceTimersByTime(longPressMs('touch') + 1);
    expect(rig.root.querySelector('.menu')).toBeNull();
  });

  it('leaves a read-only Parts row\'s tap a tap: it selects, and no menu opens', () => {
    const rig = partRow(true);
    hold(rig, 'touch');
    expect(rig.root.querySelector('.menu')).toBeNull();
    const click = lift(rig, 'touch');
    expect(click.defaultPrevented).toBe(false);
    expect(rig.onSelect).toHaveBeenCalledWith('a');
  });

  it('leaves a read-only joint with nothing to animate alone', () => {
    const rig = jointRow(true);
    hold(rig, 'touch');
    expect(rig.root.querySelector('.menu')).toBeNull();
    expect(lift(rig, 'touch').defaultPrevented).toBe(false);
  });
});

describe('the Shapes panel\'s menu', () => {
  it('has tall rows under a finger and a mouse\'s rows under a mouse', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const panel = new ShapesPanel(container, () => {}, () => {}, () => {}, () => false, () => {}, () => 1, () => {});
    panel.mount(container);
    const solid = { shapeId: 's1', shapeType: 'solid', meshes: [] };
    panel.update([
      { id: 'block', type: 'extrude', name: 'Extrude 1', sceneShapes: [solid], sourceLocation: at('/ws/a.part.js', 2) },
    ] as unknown as SceneObjectRender[]);
    const dots = container.querySelector<HTMLElement>('[data-dots]');
    // Rows carry their menu's button; there is no right click to stand in for.
    expect(dots).not.toBeNull();
    use('touch');
    dots!.click();
    expect(container.querySelector<HTMLElement>('.menu')!.parentElement!.getAttribute('data-menu-rows')).toBe('touch');
    dismiss();
    vi.advanceTimersByTime(1);
    use('mouse');
    dots!.click();
    expect(container.querySelector<HTMLElement>('.menu')!.parentElement!.hasAttribute('data-menu-rows')).toBe(false);
  });
});
