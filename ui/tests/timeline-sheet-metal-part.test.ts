// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimelinePanel } from '../src/ui/timeline-panel';
import { ActivePartTracker } from '../src/interactive/active-part-tracker';
import { setActivePartLocationProvider } from '../src/helpers/scene-utils';
import type { EngineClient } from '../src/engine-client';
import type { SceneObjectRender } from '../src/types';

// A part that states sheet metal rules wears the sheet metal colour in the
// History panel where an ordinary part wears the primary blue: its cube
// always, and — while it is the active part — the row's tint, its name and
// its dot. An ordinary part beside it looks as it always did.

Element.prototype.scrollIntoView = vi.fn();

const FILE = 'a.fluid.js';
const at = (line: number) => ({ filePath: FILE, line, column: 1 });

const part = (id: string, line: number) => ({
  id, name: id, type: 'part', isContainer: true, sceneShapes: [], ownShapes: [], visible: true, sourceLocation: at(line),
}) as unknown as SceneObjectRender;
const child = (id: string, type: string, line: number, parentId: string) => ({
  id, name: type, type, sceneShapes: [], ownShapes: [], visible: true, parentId, sourceLocation: at(line),
}) as unknown as SceneObjectRender;

/** A block, then a bracket that states rules. */
const SCENE = [
  part('block', 1), child('b1', 'extrude', 2, 'block'),
  part('bracket', 10), child('rules', 'sheet-metal-rules', 11, 'bracket'), child('k1', 'extrude', 12, 'bracket'),
];

function mount(scene: SceneObjectRender[] = SCENE) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const client = { savePreference: vi.fn(), rollback: vi.fn(), editor: { gotoSource: vi.fn(), addBreakpoint: vi.fn() } } as unknown as EngineClient;
  const timeline = new TimelinePanel(
    container, client,
    () => undefined, () => undefined, () => undefined, () => false, () => undefined, () => 1, () => undefined,
  );
  const tracker = new ActivePartTracker();
  setActivePartLocationProvider(() => tracker.location);
  timeline.setActivePart = (row) => (row === null ? tracker.deactivate() : tracker.activate(row));
  timeline.isPartRowActive = (obj) => tracker.isActive(obj);
  tracker.sync(scene);
  timeline.update(scene, scene.length - 1);

  const row = (id: string) => container.querySelector<HTMLElement>(`[data-index="${scene.findIndex(o => o.id === id)}"]`)!;
  const click = (id: string) => row(id).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  const look = (id: string) => ({
    icon: row(id).querySelector('img')!.getAttribute('src'),
    sheetMetal: row(id).dataset.sheetMetal === 'true',
    classes: ['bg-primary/10', 'text-primary', 'bg-sheet-metal/10', 'text-sheet-metal'].filter(name => row(id).classList.contains(name)),
    dot: row(id).querySelector('[title^="Active part"]')?.className.split(' ').find(name => name.startsWith('bg-')) ?? null,
    bold: row(id).querySelector('.truncate')!.classList.contains('font-semibold'),
  });
  return { row, click, look };
}

afterEach(() => {
  setActivePartLocationProvider(() => null);
  document.body.innerHTML = '';
});

describe('a sheet metal part in the timeline', () => {
  it('wears the sheet metal colour while active: cube, tint, name and dot', () => {
    const h = mount();
    // Opens on the last part: the bracket.
    expect(h.look('bracket')).toEqual({
      icon: 'icons/box-sheet-metal.png', sheetMetal: true,
      classes: ['bg-sheet-metal/10', 'text-sheet-metal'], dot: 'bg-sheet-metal', bold: true,
    });
    expect(h.look('block')).toEqual({ icon: 'icons/box.png', sheetMetal: false, classes: [], dot: null, bold: false });
  });

  it('keeps its cube when it is not the active part, the rest of the row plain', () => {
    const h = mount();
    h.click('block');
    expect(h.look('bracket')).toEqual({ icon: 'icons/box-sheet-metal.png', sheetMetal: true, classes: [], dot: null, bold: false });
    // The ordinary part beside it is active in the part blue, as ever.
    expect(h.look('block')).toEqual({
      icon: 'icons/box-blue.png', sheetMetal: false, classes: ['bg-primary/10', 'text-primary'], dot: 'bg-primary', bold: true,
    });
  });

  it('is told by a rules statement of its own body, not by one in another part', () => {
    const scene = [
      part('block', 1), child('b1', 'extrude', 2, 'block'),
      part('bracket', 10), child('rules', 'sheet-metal-rules', 11, 'bracket'),
      part('cover', 20), child('c1', 'extrude', 21, 'cover'),
    ];
    const h = mount(scene);
    expect(h.look('cover').icon).toBe('icons/box-blue.png');
    expect(h.look('cover').classes).toEqual(['bg-primary/10', 'text-primary']);
    expect(h.look('bracket').sheetMetal).toBe(true);
    expect(h.look('block').sheetMetal).toBe(false);
  });

  it('shows an error in the error colour, as any part does', () => {
    const scene = SCENE.map(o => (o.id === 'bracket' ? { ...o, hasError: true, errorMessage: 'boom' } : o)) as SceneObjectRender[];
    const h = mount(scene);
    expect(h.row('bracket').classList.contains('text-error')).toBe(true);
    expect(h.row('bracket').classList.contains('text-sheet-metal')).toBe(false);
    expect(h.look('bracket').icon).toBe('icons/box-sheet-metal.png');
  });
});
