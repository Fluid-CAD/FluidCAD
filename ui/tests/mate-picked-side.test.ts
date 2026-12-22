// @vitest-environment jsdom
// A mate side picked on the model: a face or an edge of a part fills a slot.
// Where a connector already stands on the picked anchor the slot takes it;
// where none does the slot holds the pick, previews with its frame, sends
// the pick on Apply (the server makes the connector with the mate), and
// drops when a render re-mints the ids it names.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssemblyMateService } from '../src/interactive/assembly-mate/mate-service';
import type { MateAnchorPick, MateAnchorSource } from '../src/interactive/assembly-mate/mate-anchor-rail';
import type { Viewer } from '../src/viewer';
import type { SerializedAssembly, SubSelection } from '../src/types';

const MAIN = '/ws/main.assembly.js';

const FRAME = {
  origin: { x: 0, y: 0, z: 10 }, xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 },
};
const TOP_FACE = { shapeId: 'solid-arm', sub: { type: 'face' as const, index: 2 } };

type Controller = {
  provisionalConnectors: unknown[][];
  provisionalMates: unknown[];
  pinned: unknown[][];
};

function makeViewer(): { viewer: Viewer; controller: Controller } {
  const record: Controller = { provisionalConnectors: [], provisionalMates: [], pinned: [] };
  const controller = {
    getConnectorRef: (id: string) => (id === 'conn-hinge' ? { name: 'hinge' } : id === 'conn-slot' ? { name: 'slot' } : null),
    findConnectorId: (_instanceId: string, name: string) => (name === 'hinge' ? 'conn-hinge' : name === 'slot' ? 'conn-slot' : null),
    setMatePicking: () => {},
    setMatePickedConnectors: (slots: Iterable<unknown>) => { record.pinned.push([...slots]); },
    setProvisionalMate: (mate: unknown) => { record.provisionalMates.push(mate); },
    setProvisionalConnectors: (connectors: unknown[]) => { record.provisionalConnectors.push([...connectors]); },
    commitProvisionalMate: () => {},
    setHighlightedConnector: () => {},
  };
  return { viewer: { pickConnectors: false, getAssemblyController: () => controller } as unknown as Viewer, controller: record };
}

function instance(instanceId: string, name: string, line: number, extra: Record<string, unknown> = {}) {
  return {
    instanceId, partId: `p-${name}`, partName: name,
    position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 },
    grounded: false, owner: '', name,
    sourceLocation: { filePath: MAIN, line, column: 0 },
    ...extra,
  };
}

function makeAssembly(): SerializedAssembly {
  return {
    instances: [instance('inst-0', 'Arm', 5), instance('inst-1', 'Base', 6)],
    mates: [],
    occurrences: [],
    connectors: [],
  } as unknown as SerializedAssembly;
}

/** A stand-in rail: the test plays the kernel, answering a click with the anchor it "found". */
function makeRail() {
  const rail: MateAnchorSource & {
    enabled: boolean; hovers: unknown[][]; clicks: unknown[][]; cleared: number; takes: boolean;
  } = {
    enabled: false, hovers: [], clicks: [], cleared: 0, takes: true,
    setEnabled(enabled) { this.enabled = enabled; },
    handleHover(...args) { this.hovers.push(args); },
    handleClick(...args) { this.clicks.push(args); return this.takes; },
    clear() { this.cleared += 1; },
  };
  return rail;
}

function pickOf(instanceId: string, existing?: { name: string; slot?: number }): MateAnchorPick {
  return {
    instanceId,
    entity: TOP_FACE,
    anchor: { anchor: { kind: 'center' }, suffix: '.center()', frame: FRAME, ...(existing ? { existing } : {}) },
    label: 'Face center',
  };
}

function panelText(container: HTMLElement, role: 'preview' | 'message'): string {
  return container.querySelector(`[data-role="${role}"]`)?.textContent ?? '';
}

const FACE: SubSelection = { type: 'face', index: 2 } as SubSelection;
const GIZMO: SubSelection = { type: 'connector', index: 0 } as SubSelection;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) }));
  vi.stubGlobal('fetch', fetchSpy);
});
/** Every dialog a test opened: closed after it, so none stays registered for the next file's Escape. */
const opened: AssemblyMateService[] = [];
afterEach(() => {
  for (const svc of opened.splice(0)) {
    svc.exit();
  }
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function open(type: 'fastened' | 'revolute' | 'tangent' = 'fastened') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const { viewer, controller } = makeViewer();
  const rail = makeRail();
  let assembly = makeAssembly();
  const svc = new AssemblyMateService(container, viewer, { getAssembly: () => assembly, anchors: rail });
  svc.enter(type);
  opened.push(svc);
  return { container, controller, rail, svc, setAssembly: (next: SerializedAssembly) => { assembly = next; } };
}

describe('a mate side picked on a face or an edge', () => {
  it('arms the rail with the dialog, and hands it hovers and face clicks with their instance', () => {
    const { rail, svc } = open();
    expect(rail.enabled).toBe(true);
    svc.handleHover('solid-arm', FACE, 10, 20, 'inst-0');
    expect(rail.hovers).toEqual([['solid-arm', FACE, 10, 20, 'inst-0']]);
    svc.handleClick('solid-arm', FACE, 'inst-0');
    expect(rail.clicks).toEqual([['solid-arm', FACE, 'inst-0']]);
    svc.exit();
    expect(rail.enabled).toBe(false);
  });

  it('leaves a tangent mate\'s faces and edges to the tangent flow', () => {
    const { rail, svc } = open('tangent');
    expect(rail.enabled).toBe(false);
    svc.handleHover('solid-arm', FACE, 10, 20, 'inst-0');
    expect(rail.hovers).toEqual([]);
  });

  it('takes the connector already standing on the anchor', () => {
    const { container, controller, rail, svc } = open();
    svc.handleClick('solid-arm', FACE, 'inst-0');
    rail.onPick!(pickOf('inst-0', { name: 'hinge' }));
    expect(container.textContent).toContain('Arm · hinge');
    expect(container.textContent).not.toContain('new');
    // Nothing provisional: the slot is an ordinary connector pick.
    expect(controller.provisionalConnectors).toEqual([]);
    svc.handleClick('conn-slot', GIZMO, 'inst-1');
    expect(panelText(container, 'preview')).toBe("mate('fastened', Arm.connectors.hinge, Base.connectors.slot);");
  });

  it('holds a pick where no connector stands, and previews the mate with its frame', () => {
    const { container, controller, rail, svc } = open('revolute');
    svc.handleClick('solid-arm', FACE, 'inst-0');
    rail.onPick!(pickOf('inst-0'));
    expect(container.textContent).toContain('Arm · Face center · new');
    expect(panelText(container, 'message')).toBe('');
    expect(controller.provisionalConnectors.at(-1)).toEqual([
      { instanceId: 'inst-0', connectorId: '__mate-pick-a__', frame: FRAME },
    ]);
    // A pending pick pins no gizmo of the scene.
    expect(controller.pinned.at(-1)).toEqual([]);

    svc.handleClick('conn-slot', GIZMO, 'inst-1');
    expect(panelText(container, 'preview')).toBe("mate('revolute', Arm.connectors.new, Base.connectors.slot);");
    expect(controller.provisionalMates.at(-1)).toMatchObject({
      type: 'revolute',
      connectorA: { instanceId: 'inst-0', connectorId: '__mate-pick-a__' },
      connectorB: { instanceId: 'inst-1', connectorId: 'conn-slot' },
    });
    expect(controller.pinned.at(-1)).toEqual([{ instanceId: 'inst-1', connectorId: 'conn-slot' }]);
  });

  it('sends the pick on Apply for the server to make the connector', async () => {
    const { rail, svc } = open();
    rail.onPick!(pickOf('inst-0'));
    svc.handleClick('conn-slot', GIZMO, 'inst-1');
    await (svc as any).apply();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.filePath).toBe(MAIN);
    expect(body.create.connectorA).toEqual({ instanceLine: 5, pick: TOP_FACE, anchor: { kind: 'center' } });
    expect(body.create.connectorB).toEqual({ instanceLine: 6, connectorName: 'slot' });
  });

  it('sends both sides as picks, each with its own provisional frame', async () => {
    const { controller, rail, svc } = open();
    rail.onPick!(pickOf('inst-0'));
    rail.onPick!(pickOf('inst-1'));
    expect(controller.provisionalConnectors.at(-1)).toEqual([
      { instanceId: 'inst-0', connectorId: '__mate-pick-a__', frame: FRAME },
      { instanceId: 'inst-1', connectorId: '__mate-pick-b__', frame: FRAME },
    ]);
    await (svc as any).apply();
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.create.connectorA).toEqual({ instanceLine: 5, pick: TOP_FACE, anchor: { kind: 'center' } });
    expect(body.create.connectorB).toEqual({ instanceLine: 6, pick: TOP_FACE, anchor: { kind: 'center' } });
  });

  it('refuses the same point of the same instance for both sides', () => {
    const { container, rail } = open();
    rail.onPick!(pickOf('inst-0'));
    rail.onPick!(pickOf('inst-0'));
    expect(panelText(container, 'message')).toBe('A connector cannot be mated to itself — pick a different one.');
  });

  it('carries a replica\'s row with the pick', async () => {
    const { rail, svc, setAssembly } = open();
    setAssembly({
      ...makeAssembly(),
      instances: [instance('inst-0', 'Arm', 9, { replica: { statement: 'rep-0', row: 2 } }), instance('inst-1', 'Base', 6)],
    } as unknown as SerializedAssembly);
    rail.onPick!(pickOf('inst-0'));
    svc.handleClick('conn-slot', GIZMO, 'inst-1');
    await (svc as any).apply();
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.create.connectorA).toEqual({ instanceLine: 9, replicaRow: 2, pick: TOP_FACE, anchor: { kind: 'center' } });
  });

  it('drops a pending pick when the scene re-renders, and keeps a connector pick', () => {
    const { container, controller, rail, svc } = open();
    rail.onPick!(pickOf('inst-0'));
    svc.handleClick('conn-slot', GIZMO, 'inst-1');
    svc.handleSceneRendered('assembly');
    expect(rail.cleared).toBe(1);
    expect(container.textContent).not.toContain('Face center');
    expect(container.textContent).toContain('Base · slot');
    expect(panelText(container, 'message')).toBe('The scene re-rendered — re-pick the dropped face/edge.');
    expect(controller.provisionalConnectors.at(-1)).toEqual([]);
  });

  it('takes the frames down when the dialog closes', () => {
    const { controller, rail, svc } = open();
    rail.onPick!(pickOf('inst-0'));
    svc.exit();
    expect(controller.provisionalConnectors.at(-1)).toEqual([]);
  });

  it('shows the kernel\'s refusal of a clicked face', () => {
    const { container, rail } = open();
    rail.onRefuse!('no connector anchor available on this shape');
    expect(panelText(container, 'message')).toBe('no connector anchor available on this shape');
  });

  it('points at the connector tool when a face click cannot be read', () => {
    const { container, rail, svc } = open();
    rail.takes = false;
    svc.handleClick('solid-arm', FACE, 'inst-0');
    expect(panelText(container, 'message')).toContain('click a connector gizmo');
  });
});
