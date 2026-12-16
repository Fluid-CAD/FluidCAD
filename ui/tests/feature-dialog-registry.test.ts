import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FeatureDialogRegistry, ServiceDialog, type FeatureDialogExit,
} from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import type { FeatureEditTarget, ParsedFeatureStatement } from '../src/api';
import type { SceneObjectRender, SubSelection } from '../src/types';
import type { FeatureButton } from '../src/interactive/create-feature/feature-button';

// The part-mode dialogs used to be hand-wired into main.ts: one `||` chain per
// pick channel, one exit() list per dialog, one list per toolbar sync. The
// registry replaces every one of them, so these tests pin what each chain
// said: who takes which pick in which armed state, which dialogs pin the
// sketch toolbar or block the Sketch button, which rows each one edits —
// and the order and the one-dialog-at-a-time rule that make the chains'
// old, differing orders irrelevant.

/**
 * A stand-in for a create-feature service: every pick-state getter the
 * claims read is a flag gated on `armed`, as in every real service, and
 * every handler records its call.
 */
class FakeService {
  armed = false;
  editing = false;
  suspended = false;
  facePicking = false;
  scopePicking = false;
  edgePicking = false;
  axisPicking = false;
  connectorPicking = false;
  planePicking = false;
  directionPicking = false;
  curvePicking = false;
  hoverPicking = false;
  calls: string[] = [];
  edits: unknown[][] = [];
  readonly toolbarButton: FeatureButton;

  constructor(readonly name: string, private readonly onEnter?: () => void) {
    this.toolbarButton = { name } as unknown as FeatureButton;
  }

  get isActive(): boolean {
    return this.armed;
  }

  get isEditing(): boolean {
    return this.editing;
  }

  get sketchUISuspended(): boolean {
    return this.suspended;
  }

  get isPicking(): boolean {
    return this.armed;
  }

  get isFacePicking(): boolean {
    return this.armed && this.facePicking;
  }

  get isScopePicking(): boolean {
    return this.armed && this.scopePicking;
  }

  get isEdgePicking(): boolean {
    return this.armed && this.edgePicking;
  }

  get isAxisPicking(): boolean {
    return this.armed && this.axisPicking;
  }

  get isPlanePicking(): boolean {
    return this.armed && this.planePicking;
  }

  get isConnectorPicking(): boolean {
    return this.armed && this.connectorPicking;
  }

  get isDirectionPicking(): boolean {
    return this.armed && this.directionPicking;
  }

  get isCurvePicking(): boolean {
    return this.armed && this.curvePicking;
  }

  get isHoverPicking(): boolean {
    return this.armed && this.hoverPicking;
  }

  /** What every real service does: the onEnter hook runs, then it arms. */
  enter(): void {
    if (this.armed) {
      return;
    }
    this.onEnter?.();
    this.armed = true;
  }

  exit(opts?: FeatureDialogExit | string): void {
    const end = typeof opts === 'string' ? opts : opts?.editEnd;
    this.calls.push(end ? `exit:${end}` : 'exit');
    this.armed = false;
    this.editing = false;
  }

  enterEdit(...args: unknown[]): void {
    this.edits.push(args);
  }

  handleSceneRendered(): void {
    this.calls.push('render');
  }

  handleClick(): void {
    this.calls.push('click');
  }

  handleTimelinePick(): boolean {
    this.calls.push('timeline');
    return this.armed;
  }

  handleSketchPick(): boolean {
    this.calls.push('sketch');
    return this.armed;
  }

  handlePlanePick(): void {
    this.calls.push('plane');
  }

  handleConnectorPick(): void {
    this.calls.push('connector');
  }

  handleHover(): void {
    this.calls.push('hover');
  }

  handleContextMenu(): void {
    this.calls.push('context');
  }

  handleDoubleClick(): void {
    this.calls.push('dblclick');
  }
}

const PART_ORDER = [
  'extrude', 'rib', 'hole', 'revolve', 'sweep', 'wrap', 'loft', 'helix', 'intersection-curve', 'projected-curve',
  'offset-curve', 'bridge', 'curve', 'thicken', 'offset-surface', 'fill', 'delete-face', 'sheet-metal-rules', 'tab', 'flange',
  'contour-flange', 'lofted-flange', 'bend', 'jog', 'hem', 'cutout', 'unbend', 'rebend', 'repeat', 'copy', 'mirror', 'translate', 'rotate', 'split', 'connector', 'boolean',
  'color', 'plane', 'text',
] as const;
type PartId = typeof PART_ORDER[number];

const FACE: SubSelection = { type: 'face', index: 0 } as SubSelection;
const AXIS: SubSelection = { type: 'axis', index: 0 } as SubSelection;
const ROW = { id: 'r1', type: 'sketch' } as unknown as SceneObjectRender;
const TARGET = { filePath: '/w/model.part.js', line: 3, column: 1 } as FeatureEditTarget;
const INFO = { index: 2, type: 'x', expectedStatement: 'x()' };

describe('FeatureDialogRegistry', () => {
  function fakeDialog(id: string, service: FakeService) {
    return new ServiceDialog(id, service, {
      picking: (s) => s.isPicking,
      claims: { click: (s) => s.isPicking },
      timelinePicks: true,
    });
  }

  it('offers a pick in registration order and stops at the first taker', () => {
    const registry = new FeatureDialogRegistry();
    const a = new FakeService('a');
    const b = new FakeService('b');
    registry.register(fakeDialog('a', a));
    registry.register(fakeDialog('b', b));
    a.armed = true;
    b.armed = true;
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(a.calls).toEqual(['click']);
    expect(b.calls).toEqual([]);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(b.calls).toEqual([]);
  });

  it('answers false when no dialog claims the pick, and never runs an unclaimed handler', () => {
    const registry = new FeatureDialogRegistry();
    const a = new FakeService('a');
    registry.register(fakeDialog('a', a));
    expect(registry.routeClick(null, FACE)).toBe(false);
    expect(registry.routePlanePick('q')).toBe(false);
    expect(registry.routeAxisPick('x', AXIS)).toBe(false);
    expect(a.calls).toEqual([]);
    // Timeline picks are the service's own to refuse: it is asked, it says no.
    expect(registry.routeTimelinePick(ROW)).toBe(false);
    expect(a.calls).toEqual(['timeline']);
  });

  it('refuses a second dialog under the same id', () => {
    const registry = new FeatureDialogRegistry();
    registry.register(fakeDialog('a', new FakeService('a')));
    expect(() => registry.register(fakeDialog('a', new FakeService('a')))).toThrow(/already registered/);
  });

  it('exits every dialog but the one opening, and Continue ends only open edit sessions', () => {
    const registry = new FeatureDialogRegistry();
    const services = ['a', 'b', 'c'].map((n) => new FakeService(n));
    services.forEach((s) => registry.register(fakeDialog(s.name, s)));
    registry.exitAll({ except: 'b' });
    expect(services.map((s) => s.calls)).toEqual([['exit'], [], ['exit']]);

    services.forEach((s) => { s.calls = []; });
    services[0].armed = true;
    services[2].armed = true;
    services[2].editing = true;
    registry.continueEdits();
    expect(services.map((s) => s.calls)).toEqual([[], [], ['exit:continue']]);
    expect(services[0].armed).toBe(true);
  });

  it('hands each render to every dialog, in order', () => {
    const registry = new FeatureDialogRegistry();
    const order: string[] = [];
    for (const name of ['a', 'b']) {
      const service = new FakeService(name);
      service.handleSceneRendered = () => order.push(name);
      registry.register(fakeDialog(name, service));
    }
    registry.handleSceneRendered([], -1, false);
    expect(order).toEqual(['a', 'b']);
  });

  it('opens an edit only for the parsed kind its dialog declared', () => {
    const registry = new FeatureDialogRegistry();
    const service = new FakeService('rib');
    registry.register(new ServiceDialog('rib', service, {
      edit: { rowTypes: ['rib'], kind: 'rib', open: (t, p, i, row) => service.enterEdit(t, p, i, row) },
      picking: () => false,
    }));
    const rib = { feature: 'rib' } as ParsedFeatureStatement;
    expect(registry.editsRowType('rib')).toBe(true);
    expect(registry.editsRowType('extrude')).toBe(false);
    expect(registry.forParsedFeature('extrude')).toBeNull();
    const dialog = registry.forParsedFeature('rib');
    dialog!.enterEdit!(TARGET, rib, INFO, ROW);
    // A mismatched parse is never handed to the service.
    dialog!.enterEdit!(TARGET, { feature: 'extrude' } as ParsedFeatureStatement, INFO, ROW);
    expect(service.edits).toEqual([[TARGET, rib, INFO, ROW]]);
    expect(registry.forStatement(rib)).toBe(dialog);
  });

  it('takes a dialog out of every chain, closing it first', () => {
    const registry = new FeatureDialogRegistry();
    const a = new FakeService('a');
    const b = new FakeService('b');
    registry.register(fakeDialog('a', a));
    registry.register(fakeDialog('b', b));
    a.armed = true;
    registry.unregister('a');
    expect(a.calls).toEqual(['exit']);
    expect(registry.ids).toEqual(['b']);
    expect(registry.get('a')).toBeNull();
    b.armed = true;
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(a.calls).toEqual(['exit']);
    // An id that was never registered (or already left) is nothing to take out.
    registry.unregister('a');
    // The id is free again.
    registry.register(fakeDialog('a', new FakeService('a')));
    expect(registry.ids).toEqual(['b', 'a']);
  });
});

describe('PartFeatureDialogs', () => {
  let registry: FeatureDialogRegistry;
  let fakes: Record<PartId, FakeService>;

  beforeEach(() => {
    registry = new FeatureDialogRegistry();
    // The shared onEnter every dialog runs before it arms (main.ts's
    // enterPartDialog): close every other registered dialog.
    fakes = Object.fromEntries(PART_ORDER.map((id) => [
      id, new FakeService(id, () => registry.exitAll({ except: id })),
    ])) as Record<PartId, FakeService>;
    // The services are keyed as main.ts names them; the dialogs by their ids.
    const services = {
      ...fakes,
      intersectionCurve: fakes['intersection-curve'],
      projectedCurve: fakes['projected-curve'],
      offsetCurve: fakes['offset-curve'],
      compositeCurve: fakes.curve,
      offsetSurface: fakes['offset-surface'],
      deleteFace: fakes['delete-face'],
      sheetMetalRules: fakes['sheet-metal-rules'],
      contourFlange: fakes['contour-flange'],
      loftedFlange: fakes['lofted-flange'],
    };
    PartFeatureDialogs.register(registry, services as unknown as PartDialogServices);
  });

  /** Arm one dialog, with whatever pick state the case needs. */
  function arm(id: PartId, state: Partial<FakeService> = {}): FakeService {
    const service = fakes[id];
    Object.assign(service, { armed: true, ...state });
    return service;
  }

  /** Which dialogs' handlers ran for the last pick. */
  function takers(call: string): string[] {
    return PART_ORDER.filter((id) => fakes[id].calls.includes(call));
  }

  it('registers the dialogs in the scene fan-out order', () => {
    expect(registry.ids).toEqual([...PART_ORDER]);
  });

  it('keeps one dialog open at a time: opening one exits every other', () => {
    for (const id of PART_ORDER) {
      fakes[id].enter();
      const open = PART_ORDER.filter((other) => fakes[other].isActive);
      expect(open).toEqual([id]);
    }
    // And back again, in reverse.
    for (const id of [...PART_ORDER].reverse()) {
      fakes[id].enter();
      expect(PART_ORDER.filter((other) => fakes[other].isActive)).toEqual([id]);
    }
  });

  it('gives a viewport click to the armed dialog only while its click slot is armed', () => {
    const plainClickers: PartId[] = ['rib', 'hole', 'helix', 'repeat', 'copy', 'mirror', 'translate', 'rotate', 'split', 'connector', 'boolean', 'color', 'plane'];
    for (const id of plainClickers) {
      const service = arm(id);
      expect(registry.routeClick('s1', FACE), id).toBe(true);
      expect(takers('click')).toEqual([id]);
      service.exit();
      service.calls = [];
    }
    // Extrude takes faces only for "Up to face" or an armed scope slot.
    arm('extrude');
    expect(registry.routeClick('s1', FACE)).toBe(false);
    fakes.extrude.facePicking = true;
    expect(registry.routeClick('s1', FACE)).toBe(true);
    fakes.extrude.facePicking = false;
    fakes.extrude.scopePicking = true;
    expect(registry.routeClick('s1', FACE)).toBe(true);
    fakes.extrude.exit();
    // Revolve, sweep, wrap and loft by their own pick states.
    const byState: [PartId, keyof FakeService][] = [
      ['revolve', 'axisPicking'], ['sweep', 'edgePicking'], ['wrap', 'facePicking'], ['loft', 'facePicking'],
    ];
    for (const [id, flag] of byState) {
      arm(id);
      expect(registry.routeClick('s1', FACE), id).toBe(false);
      Object.assign(fakes[id], { [flag]: true });
      expect(registry.routeClick('s1', FACE), id).toBe(true);
      fakes[id].exit();
      Object.assign(fakes[id], { [flag]: false });
    }
    // The text dialog takes no viewport picks.
    arm('text');
    expect(registry.routeClick('s1', FACE)).toBe(false);
  });

  it('routes axis-line picks to the armed axis slot, through the service click handler', () => {
    for (const id of ['repeat', 'copy', 'rotate', 'helix', 'revolve'] as PartId[]) {
      arm(id);
      expect(registry.routeAxisPick('a1', AXIS), id).toBe(false);
      fakes[id].axisPicking = true;
      expect(registry.routeAxisPick('a1', AXIS), id).toBe(true);
      expect(takers('click')).toEqual([id]);
      fakes[id].exit();
      fakes[id].axisPicking = false;
      fakes[id].calls = [];
    }
    arm('extrude', { axisPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('routes plane quads, connector gizmos and sketch wires to the dialogs that take them', () => {
    for (const id of ['flange', 'repeat', 'mirror', 'split', 'plane'] as PartId[]) {
      arm(id);
      expect(registry.routePlanePick('q1'), id).toBe(false);
      fakes[id].planePicking = true;
      expect(registry.routePlanePick('q1'), id).toBe(true);
      fakes[id].exit();
      fakes[id].planePicking = false;
    }
    arm('wrap', { planePicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    fakes.wrap.exit();

    const connectorTakers: PartId[] = ['hole', 'copy', 'repeat'];
    for (const id of PART_ORDER) {
      arm(id);
      expect(registry.routeConnectorPick('c1', {}), id).toBe(connectorTakers.includes(id));
      fakes[id].exit();
    }
    // An armed axis slot takes a connector gizmo — its Z axis — and only then.
    for (const id of PART_ORDER) {
      fakes[id].calls = [];
    }
    for (const id of ['revolve', 'helix', 'rotate'] as PartId[]) {
      arm(id, { axisPicking: true });
      expect(registry.routeConnectorPick('c1', {}), id).toBe(false);
      fakes[id].connectorPicking = true;
      expect(registry.routeConnectorPick('c1', {}), id).toBe(true);
      expect(takers('connector')).toEqual([id]);
      fakes[id].exit();
      fakes[id].connectorPicking = false;
      fakes[id].calls = [];
    }

    const sketchTakers: PartId[] = [
      'extrude', 'rib', 'revolve', 'sweep', 'wrap', 'loft', 'projected-curve', 'offset-curve', 'bridge', 'curve', 'fill', 'tab',
      'contour-flange', 'lofted-flange', 'bend', 'jog', 'cutout', 'split', 'plane',
    ];
    for (const id of PART_ORDER) {
      arm(id);
      expect(registry.routeSketchPick('w1'), id).toBe(sketchTakers.includes(id));
      fakes[id].exit();
    }
  });

  it('routes timeline picks to every dialog with timeline slots', () => {
    const takersOfRows = PART_ORDER.filter((id) => id !== 'connector' && id !== 'text' && id !== 'sheet-metal-rules');
    for (const id of PART_ORDER) {
      arm(id);
      expect(registry.routeTimelinePick(ROW), id).toBe(takersOfRows.includes(id));
      fakes[id].exit();
    }
  });

  it('routes hover to the anchor rails, and the right-click menu and double-click to sweep path picking', () => {
    arm('connector');
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(true);
    fakes.connector.exit();
    arm('hole');
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(true);
    fakes.hole.exit();
    arm('extrude', { facePicking: true });
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    fakes.extrude.exit();

    arm('sweep');
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(false);
    fakes.sweep.edgePicking = true;
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(fakes.sweep.calls).toEqual(['context', 'dblclick']);
    fakes.sweep.exit();
    fakes.sweep.edgePicking = false;

    // The Color dialog's Face tab takes both as well; its Shape tab does not.
    arm('color');
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(false);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(false);
    fakes.color.facePicking = true;
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(fakes.color.calls).toEqual(['context', 'dblclick']);
  });

  it('reads which dialogs own the viewport for the neutral-mode menu', () => {
    expect(registry.isPicking).toBe(false);
    // Extrude and sweep own it while creating, but in an edit session only
    // while a face, scope or path slot picks.
    arm('extrude', { editing: true });
    expect(registry.isPicking).toBe(false);
    fakes.extrude.scopePicking = true;
    expect(registry.isPicking).toBe(true);
    fakes.extrude.exit();
    fakes.extrude.scopePicking = false;
    arm('extrude');
    expect(registry.isPicking).toBe(true);
    fakes.extrude.exit();
    arm('sweep', { editing: true });
    expect(registry.isPicking).toBe(false);
    fakes.sweep.edgePicking = true;
    expect(registry.isPicking).toBe(true);
    fakes.sweep.exit();
    fakes.sweep.edgePicking = false;
    // Revolve by its axis slot, wrap and loft by their face slots.
    arm('revolve');
    expect(registry.isPicking).toBe(false);
    fakes.revolve.exit();
    arm('text');
    expect(registry.isPicking).toBe(false);
    fakes.text.exit();
    arm('boolean');
    expect(registry.isPicking).toBe(true);
  });

  it('pins the sketch toolbar for the sketch-finishing dialogs, and blocks the Sketch button for all but text', () => {
    const pinners = PART_ORDER.filter((id) => {
      arm(id, { suspended: true });
      const pinned = registry.pinsSketchToolbar;
      fakes[id].exit();
      fakes[id].suspended = false;
      return pinned;
    });
    expect(pinners).toEqual(['extrude', 'rib', 'hole', 'revolve', 'sweep', 'wrap', 'loft', 'tab', 'contour-flange', 'lofted-flange', 'cutout', 'connector', 'plane']);
    // Armed but not suspended (armed outside a sketch): no pin.
    arm('extrude');
    expect(registry.pinsSketchToolbar).toBe(false);
    fakes.extrude.exit();

    const blockers = PART_ORDER.filter((id) => {
      arm(id);
      const blocked = registry.blocksSketchButton;
      fakes[id].exit();
      return blocked;
    });
    expect(blockers).toEqual(PART_ORDER.filter((id) => id !== 'text'));
  });

  it('reports a suspended sketch UI for any dialog, the text dialog while it is open', () => {
    expect(registry.sketchUISuspended).toBe(false);
    fakes.connector.suspended = true;
    expect(registry.sketchUISuspended).toBe(true);
    fakes.connector.suspended = false;
    arm('text');
    expect(registry.sketchUISuspended).toBe(true);
  });

  it('hands Finish Sketch the create-group buttons (Helix opens from the Curves menu, which hides whole)', () => {
    const names = registry.toolbarButtons.map((b) => (b as unknown as { name: string }).name);
    expect(names).toEqual(['extrude', 'rib', 'hole', 'revolve', 'sweep', 'wrap', 'loft', 'plane']);
  });

  it('edits the rows each dialog owns, and opens the dialog for its parsed kind', () => {
    const rowTypes = [
      'extrude', 'cut', 'rib', 'hole', 'revolve', 'sweep', 'wrap', 'loft', 'helix', 'intersection-curve', 'projected-curve',
      'offset-curve', 'bridge', 'curve', 'thicken', 'offset-surface', 'fill', 'delete-face', 'sheet-metal-rules', 'tab', 'flange', 'contour-flange', 'lofted-flange', 'bend', 'jog', 'hem', 'cutout', 'unbend', 'rebend', 'repeat-linear', 'repeat-circular',
      'repeat-matrix',
      'copy-linear',
      'copy-circular', 'copy-pattern',
      'mirror', 'translate', 'rotate', 'split', 'connector', 'fuse', 'subtract', 'common', 'color', 'plane', 'text',
    ];
    for (const type of rowTypes) {
      expect(registry.editsRowType(type), type).toBe(true);
    }
    for (const type of ['shell', 'fillet', 'chamfer', 'offset', 'fillet2d', 'projection', 'intersect', 'slot', 'sketch']) {
      expect(registry.editsRowType(type), type).toBe(false);
    }
    const kinds: [ParsedFeatureStatement['feature'], PartId][] = [
      ['extrude', 'extrude'], ['rib', 'rib'], ['hole', 'hole'], ['revolve', 'revolve'], ['sweep', 'sweep'],
      ['wrap', 'wrap'], ['loft', 'loft'], ['helix', 'helix'], ['intersection-curve', 'intersection-curve'],
      ['projected-curve', 'projected-curve'], ['offset-curve', 'offset-curve'], ['bridge', 'bridge'], ['curve', 'curve'],
      ['thicken', 'thicken'], ['offset-surface', 'offset-surface'], ['fill', 'fill'], ['delete-face', 'delete-face'],
      ['sheet-metal-rules', 'sheet-metal-rules'], ['tab', 'tab'], ['flange', 'flange'], ['contour-flange', 'contour-flange'], ['lofted-flange', 'lofted-flange'], ['bend', 'bend'], ['jog', 'jog'], ['hem', 'hem'], ['cutout', 'cutout'], ['unbend', 'unbend'], ['rebend', 'rebend'], ['repeat', 'repeat'],
      ['copy', 'copy'],
      ['mirror', 'mirror'], ['translate', 'translate'], ['rotate', 'rotate'], ['split', 'split'], ['connector', 'connector'], ['boolean', 'boolean'],
      ['color', 'color'], ['plane', 'plane'], ['text', 'text'],
    ];
    for (const [kind, id] of kinds) {
      const dialog = registry.forParsedFeature(kind);
      expect(dialog?.id, kind).toBe(id);
      const parsed = { feature: kind } as ParsedFeatureStatement;
      dialog!.enterEdit!(TARGET, parsed, INFO, ROW);
      expect(fakes[id].edits.at(-1)!.slice(0, 3), kind).toEqual([TARGET, parsed, INFO]);
    }
    for (const kind of ['shell', 'fillet', 'chamfer', 'offset', 'project', 'slot', 'sketch'] as const) {
      expect(registry.forParsedFeature(kind), kind).toBeNull();
    }
  });

  it('registers Intersect for intersection-curve rows, opened from the Curves menu with its icon, with the claims of two surface rows', () => {
    const dialog = registry.get('intersection-curve')!;
    expect(dialog.editRowTypes).toEqual(['intersection-curve']);
    expect(registry.forParsedFeature('intersection-curve')).toBe(dialog);
    // A curve tool has no create-group button: its cell in the Curves menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new IntersectionCurveFeatureService\(container, viewer, navbar,\s*curvesMenu\.add\(\{\s*id: 'intersection-curve',\s*label: 'Intersect',\s*iconSrc: iconUrl\('intersection-curve'\),[^}]*order: 10,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/intersection-curve.png', import.meta.url)))).toBe(true);

    // Armed, both rows pick faces: a click, the right-click menu, a
    // double-click and a surface's timeline row are its own.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('intersection-curve');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    // No axis, plane, connector, sketch wire or hover: a surface row takes none of them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['intersection-curve']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Project for projected-curve rows, opened from the Curves menu with its icon, with the claims of a curve row, a surface row and a direction', () => {
    const dialog = registry.get('projected-curve')!;
    expect(dialog.editRowTypes).toEqual(['projected-curve']);
    expect(registry.forParsedFeature('projected-curve')).toBe(dialog);
    // A curve tool has no create-group button: its cell in the Curves menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new ProjectedCurveFeatureService\(container, viewer, navbar,\s*curvesMenu\.add\(\{\s*id: 'projected-curve',\s*label: 'Project',\s*iconSrc: iconUrl\('projected-curve'\),[^}]*tip: 'Project a curve onto faces',\s*order: 20,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/projected-curve.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in the armed row, an edge or a face of a body
    // grows its operand row by the right-click menu or a double-click, and a
    // timeline row lands there too.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('projected-curve');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    // The curve row takes a sketch's wire.
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline', 'sketch']);
    // Axis lines, plane quads and connector gizmos are the Direction row's,
    // only while it is armed.
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    service.directionPicking = true;
    service.calls = [];
    expect(registry.routeAxisPick('a1', AXIS)).toBe(true);
    expect(registry.routePlanePick('q1')).toBe(true);
    expect(registry.routeConnectorPick('c1', {})).toBe(true);
    // An axis line reaches the service's own click handler, as for every dialog.
    expect(service.calls).toEqual(['click', 'plane', 'connector']);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['projected-curve']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Offset for offset-curve rows only, opened from the Curves menu with its icon, with the claims of a curve row and a surface row', () => {
    const dialog = registry.get('offset-curve')!;
    expect(dialog.editRowTypes).toEqual(['offset-curve']);
    expect(registry.forParsedFeature('offset-curve')).toBe(dialog);
    // The sketch tool's `offset` rows are no row of its own.
    expect(registry.editsRowType('offset')).toBe(false);
    expect(registry.forParsedFeature('offset')).toBeNull();
    // A curve tool has no create-group button: its cell in the Curves menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new OffsetCurveFeatureService\(container, viewer, navbar,\s*curvesMenu\.add\(\{\s*id: 'offset-curve',\s*label: 'Offset',\s*iconSrc: iconUrl\('offset-curve'\),[^}]*tip: 'Offset a curve along faces',\s*order: 30,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/offset-curve.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in the armed row, an edge or a face of a body
    // grows it by the right-click menu or a double-click, a timeline row
    // lands there too, and the curve row takes a sketch's wire.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('offset-curve');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline', 'sketch']);
    // No axis, plane, connector or hover: neither row takes them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['offset-curve']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Bridge for bridge rows, opened from the Curves menu with its icon, with the claims of two end rows', () => {
    const dialog = registry.get('bridge')!;
    expect(dialog.editRowTypes).toEqual(['bridge']);
    expect(registry.forParsedFeature('bridge')).toBe(dialog);
    // A curve tool has no create-group button: its cell in the Curves menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new BridgeFeatureService\(container, viewer, navbar,\s*curvesMenu\.add\(\{\s*id: 'bridge',\s*label: 'Bridge',\s*iconSrc: iconUrl\('bridge'\),[^}]*tip: 'Join two curve ends smoothly',\s*order: 40,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/bridge.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in the armed end row, a sketch's wire too (a
    // sketch's edge is picked by it), the right-click menu and a
    // double-click are its own (and grow nothing), and a timeline row
    // reaches it to be refused in its words.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('bridge');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline', 'sketch']);
    // The hover floats the hovered edge's nearer end while an end row is armed.
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    service.hoverPicking = true;
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(true);
    expect(service.calls.at(-1)).toBe('hover');
    // No axis, plane or connector: an end row takes none of them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(takers('click')).toEqual(['bridge']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Composite for curve rows, opened last from the Curves menu with its icon, with the claims of one curve row', () => {
    const dialog = registry.get('curve')!;
    expect(dialog.editRowTypes).toEqual(['curve']);
    expect(registry.forParsedFeature('curve')).toBe(dialog);
    // A curve tool has no create-group button: its cell in the Curves menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new CompositeCurveFeatureService\(container, viewer, navbar,\s*curvesMenu\.add\(\{\s*id: 'curve',\s*label: 'Composite',\s*iconSrc: iconUrl\('curve'\),\s*tip: 'Join curves and edges into one curve',\s*order: 50,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/curve.png', import.meta.url)))).toBe(true);
    // Its cell is the menu's last: no other cell is ordered at or after it.
    const orders = [...main.matchAll(/curvesMenu\.add\(\{[^}]*?order: (\d+),/g)].map(match => Number(match[1]));
    expect(orders).toEqual([0, 10, 20, 30, 40, 50]);

    // Armed, a click lands in the row, an edge of a body grows it by the
    // right-click menu or a double-click, a timeline row lands there too,
    // and the row takes a sketch's wire.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('curve');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline', 'sketch']);
    // No axis, plane, connector or hover: a curve row takes none of them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['curve']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers the sheet metal Rules for their rows, opened from the Sheet Metal menu with its icons, taking no pick', () => {
    const dialog = registry.get('sheet-metal-rules')!;
    expect(dialog.editRowTypes).toEqual(['sheet-metal-rules']);
    expect(registry.forParsedFeature('sheet-metal-rules')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    // The menu follows Surfaces on the bar, and hides with it in sketch mode.
    expect(main.indexOf('const sheetMetalMenu = new ToolMenu(')).toBeGreaterThan(main.indexOf('const surfacesMenu = new ToolMenu('));
    expect(main).toMatch(/const sheetMetalMenu = new ToolMenu\(navbar, \{\s*group: 'sheet-metal',\s*label: 'Sheet Metal',\s*icon: 'sheet-metal',/);
    expect(main).toMatch(/new SheetMetalRulesService\(container, viewer,\s*sheetMetalMenu\.add\(\{\s*id: 'sheet-metal-rules',\s*label: 'Rules',\s*iconSrc: iconUrl\('sheet-metal-rules'\),[^}]*order: 0,/);
    expect(main).toMatch(/curvesMenu,\s*surfacesMenu,\s*sheetMetalMenu,\s*modifyService\.sketchButton,/);
    for (const icon of ['sheet-metal', 'sheet-metal-rules']) {
      expect(existsSync(fileURLToPath(new URL(`../public/icons/${icon}.png`, import.meta.url))), icon).toBe(true);
    }

    // Armed, it claims nothing of the viewport or the timeline.
    arm('sheet-metal-rules', {
      picking: true, axisPicking: true, planePicking: true, connectorPicking: true, hoverPicking: true,
    } as Partial<FakeService>);
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeTimelinePick(ROW)).toBe(false);
    expect(registry.routeSketchPick('w1')).toBe(false);
  });

  it('registers the sheet metal Tab for tab rows, opened from the Sheet Metal menu after Rules, finishing a sketch as Extrude does', () => {
    const dialog = registry.get('tab')!;
    expect(dialog.editRowTypes).toEqual(['tab']);
    expect(registry.forParsedFeature('tab')).toBe(dialog);
    // A sheet metal tool has no create-group button: its cell in the Sheet Metal menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new TabFeatureService\(container, viewer,\s*sheetMetalMenu\.add\(\{\s*id: 'tab',\s*label: 'Tab',\s*iconSrc: iconUrl\('tab'\),[^}]*order: 10,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/tab.png', import.meta.url)))).toBe(true);
    // The rules dialog takes each render first: the tab reads its thickness off those rows.
    expect(registry.ids.indexOf('tab')).toBe(registry.ids.indexOf('sheet-metal-rules') + 1);

    // A new tab holds the viewport for its sketch and regions; a click is its own only with the scope slot armed.
    const service = arm('tab');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    service.scopePicking = true;
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(takers('click')).toEqual(['tab']);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    // An edit takes picks for its scope alone.
    Object.assign(service, { editing: true, scopePicking: false });
    expect(dialog.isPicking).toBe(false);
    // Armed from a sketch, it keeps the sketch toolbar pinned until it is applied.
    Object.assign(service, { editing: false, suspended: true });
    expect(registry.pinsSketchToolbar).toBe(true);
  });

  it('registers the sheet metal Contour Flange for contour-flange rows, opened from the Sheet Metal menu after Flange, taking a sketch and edges', () => {
    const dialog = registry.get('contour-flange')!;
    expect(dialog.editRowTypes).toEqual(['contour-flange']);
    expect(registry.forParsedFeature('contour-flange')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new ContourFlangeFeatureService\(container, viewer,\s*sheetMetalMenu\.add\(\{\s*id: 'contour-flange',\s*label: 'Contour Flange',\s*iconSrc: iconUrl\('contour-flange'\),[^}]*order: 30,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/contour-flange.png', import.meta.url)))).toBe(true);
    // It starts a part without rules too, so no lock holds its cell off.
    expect(main).not.toMatch(/SheetMetalToolLock\(\s*\[[^\]]*contourFlange/);
    expect(registry.ids.indexOf('contour-flange')).toBe(registry.ids.indexOf('flange') + 1);
    // Armed, a sketch's wire lands in it (its profile), and clicks and the pointer as its rows ask.
    const service = arm('contour-flange');
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(service.calls).toEqual(['sketch', 'click']);
  });

  it('registers the sheet metal Lofted Flange for lofted-flange rows, opened from the Sheet Metal menu after Contour Flange, taking two sketches and a point of the first', () => {
    const dialog = registry.get('lofted-flange')!;
    expect(dialog.editRowTypes).toEqual(['lofted-flange']);
    expect(registry.forParsedFeature('lofted-flange')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new LoftedFlangeFeatureService\(container, viewer,\s*sheetMetalMenu\.add\(\{\s*id: 'lofted-flange',\s*label: 'Lofted Flange',\s*iconSrc: iconUrl\('lofted-flange'\),[^}]*order: 35,/);
    // The marker of where the sheet is split follows the dialog.
    expect(main).toMatch(/new RipMarkerOverlay\(viewer, loftedFlangeService\);\s*loftedFlangeService\.onRipChanged = \(\) => loftedFlangeRipMarker\.refresh\(\);/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/lofted-flange.png', import.meta.url)))).toBe(true);
    // It starts a part without rules too, so no lock holds its cell off.
    expect(main).not.toMatch(/SheetMetalToolLock\(\s*\[[^\]]*loftedFlange/);
    expect(registry.ids.indexOf('lofted-flange')).toBe(registry.ids.indexOf('contour-flange') + 1);
    // Armed, a sketch's wire lands in it (a profile, or the rip on the first), and clicks and timeline rows as its rows ask.
    expect(dialog.isPicking).toBe(false);
    const service = arm('lofted-flange');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['sketch', 'click', 'timeline']);
    // No plane, axis or hover: its rows take none.
    Object.assign(service, { planePicking: true, axisPicking: true, hoverPicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('registers the sheet metal Bend for bend rows, opened from the Sheet Metal menu after Lofted Flange, taking lines of sketches, edges and curves', () => {
    const dialog = registry.get('bend')!;
    expect(dialog.editRowTypes).toEqual(['bend']);
    expect(registry.forParsedFeature('bend')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const bendCell = sheetMetalMenu\.add\(\{\s*id: 'bend',\s*label: 'Bend',\s*iconSrc: iconUrl\('bend'\),[^}]*order: 40,/);
    expect(main).toMatch(/new BendFeatureService\(container, viewer, bendCell,/);
    // The arrow on the model follows the preview.
    expect(main).toMatch(/new BendSideOverlay\(viewer, container, bendService\);\s*bendService\.onFrameChanged = \(\) => bendSideOverlay\.refresh\(\);/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/bend.png', import.meta.url)))).toBe(true);
    expect(registry.ids.indexOf('bend')).toBe(registry.ids.indexOf('lofted-flange') + 1);
    // Armed, a sketch's wire lands in it (the line drawn there), and clicks, double-clicks, right-clicks and timeline rows as its row asks.
    expect(dialog.isPicking).toBe(false);
    const service = arm('bend');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['sketch', 'click', 'context', 'dblclick', 'timeline']);
    // No plane, axis or hover: the row takes none.
    Object.assign(service, { planePicking: true, axisPicking: true, hoverPicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('registers the sheet metal Jog for jog rows, opened from the Sheet Metal menu after Bend, taking a line of a sketch, an edge or a curve as the bend does', () => {
    const dialog = registry.get('jog')!;
    expect(dialog.editRowTypes).toEqual(['jog']);
    expect(registry.forParsedFeature('jog')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const jogCell = sheetMetalMenu\.add\(\{\s*id: 'jog',\s*label: 'Jog',\s*iconSrc: iconUrl\('jog'\),[^}]*order: 45,/);
    expect(main).toMatch(/new JogFeatureService\(container, viewer, jogCell,/);
    // The bend's arrow on the model, on the jog's line, follows the preview.
    expect(main).toMatch(/new BendSideOverlay\(viewer, container, jogService\);\s*jogService\.onFrameChanged = \(\) => jogSideOverlay\.refresh\(\);/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/jog.png', import.meta.url)))).toBe(true);
    expect(registry.ids.indexOf('jog')).toBe(registry.ids.indexOf('bend') + 1);
    // Armed, a sketch's wire lands in it (the line drawn there), and clicks, double-clicks, right-clicks and timeline rows as its row asks.
    expect(dialog.isPicking).toBe(false);
    const service = arm('jog');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['sketch', 'click', 'context', 'dblclick', 'timeline']);
    // No plane, axis or hover: the row takes none.
    Object.assign(service, { planePicking: true, axisPicking: true, hoverPicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('registers the sheet metal Hem for hem rows, opened from the Sheet Metal menu after Jog, taking edges as the flange does', () => {
    const dialog = registry.get('hem')!;
    expect(dialog.editRowTypes).toEqual(['hem']);
    expect(registry.forParsedFeature('hem')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const hemCell = sheetMetalMenu\.add\(\{\s*id: 'hem',\s*label: 'Hem',\s*iconSrc: iconUrl\('hem'\),[^}]*order: 50,/);
    expect(main).toMatch(/new HemFeatureService\(container, viewer, hemCell,/);
    // A hem narrower than its edge wears the flange's dimensions on the model.
    expect(main).toMatch(/new FlangeSpanOverlay\(viewer, container, hemService\);\s*hemService\.onFrameChanged = \(\) => hemSpanOverlay\.refresh\(\);/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/hem.png', import.meta.url)))).toBe(true);
    expect(registry.ids.indexOf('hem')).toBe(registry.ids.indexOf('jog') + 1);
    // Armed, clicks, double-clicks, right-clicks and timeline rows land in its Edge row; with several edges it follows the pointer.
    expect(dialog.isPicking).toBe(false);
    const service = arm('hem');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    // No sketch wire, plane or axis: the row takes edges of solids alone.
    expect(registry.routeSketchPick('w1')).toBe(false);
    Object.assign(service, { planePicking: true, axisPicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('registers the sheet metal Cut-out for cutout rows, opened from the Sheet Metal menu after Hem, taking a sketch and solids', () => {
    const dialog = registry.get('cutout')!;
    expect(dialog.editRowTypes).toEqual(['cutout']);
    expect(registry.forParsedFeature('cutout')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const cutoutCell = sheetMetalMenu\.add\(\{\s*id: 'cutout',\s*label: 'Cut-out',\s*iconSrc: iconUrl\('cutout'\),[^}]*order: 60,/);
    expect(main).toMatch(/new CutoutFeatureService\(container, viewer, cutoutCell,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/cutout.png', import.meta.url)))).toBe(true);
    expect(registry.ids.indexOf('cutout')).toBe(registry.ids.indexOf('hem') + 1);
    // Armed, a sketch's wire lands in it (its profile), and clicks, double-clicks, right-clicks and timeline rows as its rows ask.
    expect(dialog.isPicking).toBe(false);
    const service = arm('cutout');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['sketch', 'click', 'context', 'dblclick', 'timeline']);
    // No plane, axis or hover: neither row takes them.
    Object.assign(service, { planePicking: true, axisPicking: true, hoverPicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('registers the sheet metal Unbend for unbend rows, opened from the Sheet Metal menu after Cut-out, taking faces', () => {
    const dialog = registry.get('unbend')!;
    expect(dialog.editRowTypes).toEqual(['unbend']);
    expect(registry.forParsedFeature('unbend')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const unbendCell = sheetMetalMenu\.add\(\{\s*id: 'unbend',\s*label: 'Unbend',\s*iconSrc: iconUrl\('unbend'\),[^}]*order: 70,/);
    expect(main).toMatch(/new UnbendFeatureService\(container, viewer, unbendCell,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/unbend.png', import.meta.url)))).toBe(true);
    expect(registry.ids.indexOf('unbend')).toBe(registry.ids.indexOf('cutout') + 1);
    // Armed, clicks, double-clicks, right-clicks and timeline rows land in its rows; no sketch's wire, plane, axis or hover.
    const service = arm('unbend');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    Object.assign(service, { planePicking: true, axisPicking: true, hoverPicking: true });
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
  });

  it('registers the sheet metal Rebend for rebend rows, opened from the Sheet Metal menu after Unbend, taking an unbend\'s row', () => {
    const dialog = registry.get('rebend')!;
    expect(dialog.editRowTypes).toEqual(['rebend']);
    expect(registry.forParsedFeature('rebend')).toBe(dialog);
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const rebendCell = sheetMetalMenu\.add\(\{\s*id: 'rebend',\s*label: 'Rebend',\s*iconSrc: iconUrl\('rebend'\),[^}]*order: 71,/);
    expect(main).toMatch(/new RebendFeatureService\(container, viewer, rebendCell,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/rebend.png', import.meta.url)))).toBe(true);
    expect(registry.ids.indexOf('rebend')).toBe(registry.ids.indexOf('unbend') + 1);
    // Armed, a timeline row lands in its row; the view's clicks and right-clicks are the dialog's, its double-clicks not.
    const service = arm('rebend');
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(false);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'timeline']);
  });

  it('registers the sheet metal Flange for flange rows, opened from the Sheet Metal menu after Tab, with the claims of its edge and its target', () => {
    const dialog = registry.get('flange')!;
    expect(dialog.editRowTypes).toEqual(['flange']);
    expect(registry.forParsedFeature('flange')).toBe(dialog);
    // A sheet metal tool has no create-group button: its cell in the Sheet Metal menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/const flangeCell = sheetMetalMenu\.add\(\{\s*id: 'flange',\s*label: 'Flange',\s*iconSrc: iconUrl\('flange'\),[^}]*order: 20,/);
    expect(main).toMatch(/new FlangeFeatureService\(container, viewer, flangeCell,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/flange.png', import.meta.url)))).toBe(true);
    // The cells of the Sheet Metal menu: Rules, Tab, Flange, Contour Flange, Lofted Flange, Bend, Jog, Hem, Cut-out, Unbend, Rebend, and Flat Pattern last.
    const orders = [...main.matchAll(/sheetMetalMenu\.add\(\{[^}]*?order: (\d+),/g)].map(match => Number(match[1]));
    expect(orders).toEqual([0, 10, 20, 30, 35, 40, 45, 50, 60, 70, 71, 90]);
    // Its cell is off, saying why, while the part at hand states no rules — the Bend, Jog, Hem, Cut-out, Unbend and Rebend cells with it.
    expect(main).toMatch(/new SheetMetalToolLock\(\s*\[flangeCell, bendCell, jogCell, hemCell, cutoutCell, unbendCell, rebendCell\],\s*\(\) => !sheetMetalRulesService\.partStatesRules,\s*FlangeFeatureService\.NEEDS_RULES,/);
    expect(main.match(/sheetMetalWallToolLock\.sync\(\)/g)).toHaveLength(2);
    expect(registry.ids.indexOf('flange')).toBe(registry.ids.indexOf('tab') + 1);

    // Armed, a click lands in the armed row — the edge, or the face the
    // flange runs up to — and a timeline row is the armed row's to take or
    // refuse. Neither row takes a sketch's wire.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('flange');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    // A plane quad is the target's, while Up to is armed.
    expect(registry.routePlanePick('q1')).toBe(false);
    service.planePicking = true;
    expect(registry.routePlanePick('q1')).toBe(true);
    // No axis, connector or hover: neither row takes them.
    Object.assign(service, { axisPicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Thicken for thicken rows, opened first from the Surfaces menu with its icon, with the claims of a surface row and a scope', () => {
    const dialog = registry.get('thicken')!;
    expect(dialog.editRowTypes).toEqual(['thicken']);
    expect(registry.forParsedFeature('thicken')).toBe(dialog);
    // A surface tool has no create-group button: its cell in the Surfaces menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new ThickenFeatureService\(container, viewer, navbar,\s*surfacesMenu\.add\(\{\s*id: 'thicken',\s*label: 'Thicken',\s*iconSrc: iconUrl\('thicken'\),\s*tip: 'Give a surface a thickness: make a solid of it',\s*order: 10,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/thicken.png', import.meta.url)))).toBe(true);
    // Its cell is the Surfaces menu's first.
    const orders = [...main.matchAll(/surfacesMenu\.add\(\{[^}]*?order: (\d+),/g)].map(match => Number(match[1]));
    expect(orders).toEqual([10, 20, 30, 60]);

    // Armed, a click lands in the armed row, a face of a solid grows the
    // surface row by the right-click menu or a double-click, and a timeline
    // row lands there too. A surface row takes no sketch's wire.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('thicken');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    // No axis, plane, connector or hover: neither row takes them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['thicken']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Offset for offset-surface rows, opened second from the Surfaces menu with its icon, with the claims of a surface row', () => {
    const dialog = registry.get('offset-surface')!;
    expect(dialog.editRowTypes).toEqual(['offset-surface']);
    expect(registry.forParsedFeature('offset-surface')).toBe(dialog);
    // The sketch tool's `offset` rows are no row of its own.
    expect(registry.editsRowType('offset')).toBe(false);
    // A surface tool has no create-group button: its cell in the Surfaces menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new OffsetSurfaceFeatureService\(container, viewer, navbar,\s*surfacesMenu\.add\(\{\s*id: 'offset-surface',\s*label: 'Offset',\s*iconSrc: iconUrl\('offset-surface'\),[^}]*tip: 'Offset faces into a new surface',\s*order: 20,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/offset-surface.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in its row, a face of a solid grows it by the
    // right-click menu or a double-click, and a timeline row lands there
    // too. A surface row takes no sketch's wire.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('offset-surface');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    // No axis, plane, connector or hover: a surface row takes none of them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['offset-surface']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Fill for fill rows, opened third from the Surfaces menu with its icon, with the claims of curve and face rows', () => {
    const dialog = registry.get('fill')!;
    expect(dialog.editRowTypes).toEqual(['fill']);
    expect(registry.forParsedFeature('fill')).toBe(dialog);
    // A surface tool has no create-group button: its cell in the Surfaces menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new FillFeatureService\(container, viewer, navbar,\s*surfacesMenu\.add\(\{\s*id: 'fill',\s*label: 'Fill',\s*iconSrc: iconUrl\('fill'\),\s*tip: 'Fill a closed loop of edges with a surface',\s*order: 30,/);
    // The cells of the menu, in the order it shows them.
    expect([...main.matchAll(/surfacesMenu\.add\(\{\s*id: '([a-z-]+)'[^}]*order: (\d+),/g)].map(match => [match[1], Number(match[2])]))
      .toEqual([['thicken', 10], ['offset-surface', 20], ['fill', 30], ['delete-face', 60]]);
    expect(existsSync(fileURLToPath(new URL('../public/icons/fill.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in its armed row, an edge or a face grows it by
    // the right-click menu or a double-click, and a timeline row and a
    // sketch's wire land in a curve row.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('fill');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline', 'sketch']);
    // No axis, plane, connector or hover: its rows take none of them.
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['fill']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Delete face for delete-face rows, opened last from the Surfaces menu with its icon, with the claims of a row of single faces', () => {
    const dialog = registry.get('delete-face')!;
    expect(dialog.editRowTypes).toEqual(['delete-face']);
    expect(registry.forParsedFeature('delete-face')).toBe(dialog);
    // A surface tool has no create-group button: its cell in the Surfaces menu opens it.
    expect(dialog.toolbarButton).toBeNull();
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new DeleteFaceFeatureService\(container, viewer, navbar,\s*surfacesMenu\.add\(\{\s*id: 'delete-face',\s*label: 'Delete face',\s*iconSrc: iconUrl\('delete-face'\),\s*tip: 'Delete faces of a solid or a surface: heal the gap, cap it or leave it open',\s*order: 60,/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/delete-face.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in its row, a face grows it by the right-click
    // menu or a double-click, and a timeline row is routed to it — to be
    // refused there, a body being no face. It takes no sketch's wire.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('delete-face');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(false);
    expect(service.calls).toEqual(['click', 'context', 'dblclick', 'timeline']);
    Object.assign(service, { axisPicking: true, planePicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routePlanePick('q1')).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['delete-face']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it('registers Split for split rows, opened from its own button only, with the claims of a cut and the targets of two tabs', () => {
    const dialog = registry.get('split')!;
    expect(dialog.editRowTypes).toEqual(['split']);
    expect(registry.forParsedFeature('split')).toBe(dialog);
    // Its button sits beside Boolean in the boolean group; no menu cell opens it.
    const main = readFileSync(fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'utf8');
    expect(main).toMatch(/new SplitFeatureService\(container, viewer, navbar, \{/);
    expect(main).not.toMatch(/trim-surface/);
    expect(existsSync(fileURLToPath(new URL('../public/icons/split.png', import.meta.url)))).toBe(true);

    // Armed, a click lands in the armed row, a timeline row lands in the row
    // that takes it, Cut takes a sketch's wire, and a plane quad while Cut is
    // armed. The Face tab's Targets, a surface row, grows by a double-click
    // or the right-click menu.
    expect(dialog.isPicking).toBe(false);
    expect(registry.routeClick('s1', FACE)).toBe(false);
    const service = arm('split');
    expect(dialog.isPicking).toBe(true);
    expect(registry.routeClick('s1', FACE)).toBe(true);
    expect(registry.routeContextMenu('s1', FACE, 1, 2)).toBe(true);
    expect(registry.routeDoubleClick('s1', FACE)).toBe(true);
    expect(registry.routeTimelinePick(ROW)).toBe(true);
    expect(registry.routeSketchPick('w1')).toBe(true);
    expect(registry.routePlanePick('q1')).toBe(false);
    service.planePicking = true;
    expect(registry.routePlanePick('q1')).toBe(true);
    // No axis, connector or hover.
    Object.assign(service, { axisPicking: true, connectorPicking: true, directionPicking: true, hoverPicking: true });
    expect(registry.routeAxisPick('a1', AXIS)).toBe(false);
    expect(registry.routeConnectorPick('c1', {})).toBe(false);
    expect(registry.routeHover('s1', FACE, 1, 2)).toBe(false);
    expect(takers('click')).toEqual(['split']);
    // Nor does it pin the sketch toolbar: it finishes no sketch.
    service.suspended = true;
    expect(registry.pinsSketchToolbar).toBe(false);
  });

  it("opens a connector edit with the frame its row carries, or none for a failed build", () => {
    const dialog = registry.forParsedFeature('connector')!;
    const parsed = { feature: 'connector' } as ParsedFeatureStatement;
    const v = { x: 0, y: 0, z: 1 };
    const frame = { name: 'c', origin: v, xDirection: v, yDirection: v, normal: v };
    dialog.enterEdit!(TARGET, parsed, INFO, { type: 'connector', object: frame } as unknown as SceneObjectRender);
    dialog.enterEdit!(TARGET, parsed, INFO, { type: 'connector', object: { name: 'c' } } as unknown as SceneObjectRender);
    expect(fakes.connector.edits.map((args) => args[3])).toEqual([frame, null]);
  });

  it("ends the text dialog's session with the editEnd Continue asks for", () => {
    arm('text');
    registry.continueEdits();
    expect(fakes.text.calls).toEqual(['exit:continue']);
    arm('text');
    fakes.text.calls = [];
    registry.exitAll();
    expect(fakes.text.calls).toEqual(['exit']);
  });
});
