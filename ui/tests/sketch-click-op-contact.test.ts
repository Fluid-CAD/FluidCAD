// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The tool's own business — the pick's address, the settle write-back — is
// tested with the plans; here an entity is its id and nothing has drifted.
vi.mock('../src/sketch-solver-client/model', async (original) => ({
  ...(await original<typeof import('../src/sketch-solver-client/model')>()),
  pickForEntity: (_model: unknown, e: { entityId: number; kind: string }) => ({ entityId: e.entityId, kind: e.kind }),
}));
vi.mock('../src/sketch-solver-client/write-back', async (original) => ({
  ...(await original<typeof import('../src/sketch-solver-client/write-back')>()),
  buildSettleWriteBack: () => ({ edits: [] }),
}));

import {
  SketchClickOpService, type ClickOpOutcome, type ClickOpPlan, type SketchClickOpRail,
} from '../src/interactive/sketch-click-op-service';
import type { HoverPreview, SolvedPick } from '../src/interactive/sketch-hover-select-handler';
import { ClaimedPress } from '../src/interactive/drag-move-handler/claimed-press';
import { isReplayedPress, reservePressForCamera } from '../src/input/drag-session';
import { resetInputMode } from '../src/input/input-mode';
import { forgetPenHover } from '../src/input/pointer-hover';
import { notePointerKindInUse, type PointerKind } from '../src/input/pointer-kind';

// Trim and Split cut on one click, with a hover preview of the cut. A finger
// has no hover: its one tap cut blind. For a finger, and a pen that does not
// hover, the press is the preview and the lift is the cut — press, slide to
// refine, lift — and sliding off every edge before lifting cuts nothing. A
// mouse and a pen that hovers click as they always did.

type Cut = { entityId: number; at: [number, number] };

class CutTool extends SketchClickOpService<Cut> {
  sent: Cut[] = [];

  constructor(rail: SketchClickOpRail) {
    super(rail, 'Cut', 'Click an edge');
  }

  protected refusalFor(pick: SolvedPick): string | null {
    if (pick.role !== undefined) {
      return 'Cut needs an edge, not a vertex';
    }
    return pick.kind === 'ellipse' ? 'Cut cannot cut an ellipse' : null;
  }

  protected plan(pick: SolvedPick): ClickOpPlan<Cut> {
    const reason = this.refusalFor(pick);
    return reason !== null
      ? { ok: false, reason }
      : { ok: true, request: { entityId: pick.entityId, at: pick.at! } };
  }

  protected send(request: Cut): Promise<ClickOpOutcome> {
    this.sent.push(request);
    return Promise.resolve({ success: true });
  }

  protected preview(_entity: unknown, at: [number, number]): HoverPreview | null {
    return { kind: 'point', at, snapped: false };
  }
}

/** The sketch, along x: a line, a second line, an ellipse the tool refuses; empty space between them. */
const EDGES = [
  { entityId: 1, kind: 'line', from: 100, to: 200 },
  { entityId: 2, kind: 'line', from: 300, to: 400 },
  { entityId: 3, kind: 'ellipse', from: 500, to: 600 },
] as const;
const edgeAt = (x: number) => EDGES.find(edge => x >= edge.from && x <= edge.to) ?? null;

function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number, buttons?: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: type === 'pointermove' ? -1 : 0,
    buttons: buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
    isPrimary: pointerId === 1,
  });
}

const cleanups: (() => void)[] = [];

function makeRig(opts: { wired?: boolean } = {}) {
  const wired = opts.wired ?? true;
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};

  const model = {} as any;
  const messages: string[] = [];
  let picks: SolvedPick[] = [];
  let hover: { entityId: number; kind: string } | null = null;
  const previews: (HoverPreview | null)[] = [];
  let tool!: CutTool;

  // -- The hover handler, as the tool is promised it ------------------------
  // Capture `pointerdown` on the canvas, first: hit-tests the press. A mouse
  // and a pen that hovers are lit by their moves; a contact is lit at its
  // press and followed while it is down. The click is read from the
  // `pointerup` on the canvas, bubble phase — and not made at all of a
  // contact the tool holds.
  const lightAt = (x: number, y: number) => {
    const edge = edgeAt(x);
    hover = edge ? { entityId: edge.entityId, kind: edge.kind } : null;
    previews.push(edge ? tool.previewFor(edge as any, [x, y], model) : null);
  };
  const down = new Map<number, { held: boolean }>();
  canvas.addEventListener('pointerdown', (e) => {
    if (isReplayedPress(e) || (e.pointerType === 'touch' && !e.isPrimary)) {
      return;
    }
    down.set(e.pointerId, { held: tool.holdsContact });
    lightAt(e.clientX, e.clientY);
  }, true);
  canvas.addEventListener('pointermove', (e) => {
    if (e.buttons === 0 || down.has(e.pointerId)) {
      lightAt(e.clientX, e.clientY);
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    const press = down.get(e.pointerId);
    down.delete(e.pointerId);
    if (press && !press.held) {
      picks = hover ? [{ ...hover, at: [e.clientX, e.clientY] } as SolvedPick] : [];
      tool.refresh();
    }
    if (e.pointerType !== 'mouse') {
      hover = null;
    }
  });

  // -- The geometry drag: claims a press on an edge, unless the tool holds contacts
  const dragged: number[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    if (ClaimedPress.isSpokenFor(e, canvas)) {
      return;
    }
    if (tool.holdsContact || !edgeAt(e.clientX)) {
      return;
    }
    dragged.push(e.pointerId);
    ClaimedPress.claim(e, canvas, { mouseDragPx: 4, onMove: () => {}, onRelease: () => {}, onTakenAway: () => {} });
  }, true);

  // -- The camera: hears, in the bubble phase, the presses nobody claimed ---
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });

  const rail: SketchClickOpRail = {
    picks: () => picks,
    model: () => model,
    sketch: () => ({ filePath: '/ws/a.part.js', sketchLine: 3 }),
    clearSelection: () => { picks = []; },
    message: (text) => { messages.push(text); },
    noteEdit: () => {},
    ...(wired
      ? {
        canvas: () => canvas,
        hoverPick: () => (hover ? ({ ...hover } as SolvedPick) : null),
      }
      : {}),
  };
  tool = new CutTool(rail);
  tool.enter();
  messages.length = 0;

  cleanups.push(() => {
    tool.exit();
    canvas.remove();
  });

  const send = (type: string, kind: PointerKind, id: number, x: number, y = 50, buttons?: number) => {
    const e = pointer(type, kind, id, x, y, buttons);
    canvas.dispatchEvent(e);
    return e;
  };

  return { canvas, tool, send, messages, previews, dragged, camPresses };
}

beforeEach(() => {
  resetInputMode();
  forgetPenHover();
  notePointerKindInUse('mouse');
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) {
    fn();
  }
});

describe('a click tool under the mouse', () => {
  it('previews on hover and cuts on the click, by the selection, as it always did', () => {
    const rig = makeRig();
    rig.send('pointermove', 'mouse', 1, 150, 50, 0);
    expect(rig.previews.at(-1)).toEqual({ kind: 'point', at: [150, 50], snapped: false });
    expect(rig.tool.holdsContact).toBe(false);

    rig.send('pointerdown', 'mouse', 1, 150);
    // The press is not the tool's: the geometry drag has it, as before.
    expect(rig.dragged).toEqual([1]);
    rig.send('pointerup', 'mouse', 1, 150);

    expect(rig.tool.sent).toEqual([{ entityId: 1, at: [150, 50] }]);
  });

  it('leaves a press on empty space to the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 250);
    rig.send('pointerup', 'mouse', 1, 250);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    expect(rig.tool.sent).toEqual([]);
  });
});

describe('a click tool under a finger', () => {
  it('a tap on an edge previews at the press and cuts at the lift, once', () => {
    const rig = makeRig();
    notePointerKindInUse('touch');
    expect(rig.tool.holdsContact).toBe(true);

    rig.send('pointerdown', 'touch', 1, 150);
    expect(rig.previews.at(-1)).toEqual({ kind: 'point', at: [150, 50], snapped: false });
    // Held by the tool: no drag of the edge, and the camera never hears.
    expect(rig.dragged).toEqual([]);
    expect(rig.camPresses).toEqual([]);
    expect(rig.tool.sent).toEqual([]);

    rig.send('pointerup', 'touch', 1, 151);
    expect(rig.tool.sent).toEqual([{ entityId: 1, at: [150, 50] }]);
  });

  it('press, slide, lift: the cut is what is previewed under the contact when it lifts', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 150);
    rig.send('pointermove', 'touch', 1, 180);
    expect(rig.previews.at(-1)).toEqual({ kind: 'point', at: [180, 50], snapped: false });
    // Onto the other line.
    rig.send('pointermove', 'touch', 1, 350);
    expect(rig.previews.at(-1)).toEqual({ kind: 'point', at: [350, 50], snapped: false });
    rig.send('pointerup', 'touch', 1, 352);

    expect(rig.tool.sent).toEqual([{ entityId: 2, at: [350, 50] }]);
    expect(rig.dragged).toEqual([]);
    expect(rig.camPresses).toEqual([]);
  });

  it('sliding off every edge and lifting cuts nothing', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 150);
    rig.send('pointermove', 'touch', 1, 250);
    expect(rig.previews.at(-1)).toBeNull();
    rig.send('pointerup', 'touch', 1, 250);

    expect(rig.tool.sent).toEqual([]);
    expect(rig.messages).toEqual([]);
  });

  it('a press on empty space that slides onto an edge cuts it at the lift', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 250);
    expect(rig.camPresses).toEqual([]);
    rig.send('pointermove', 'touch', 1, 320);
    rig.send('pointerup', 'touch', 1, 320);
    expect(rig.tool.sent).toEqual([{ entityId: 2, at: [320, 50] }]);
  });

  it('a second finger gives the press up: nothing is cut and both fingers go to the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 150);
    rig.send('pointerdown', 'touch', 2, 450);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);

    rig.send('pointerup', 'touch', 2, 450);
    rig.send('pointerup', 'touch', 1, 150);
    expect(rig.tool.sent).toEqual([]);
  });

  it('a contact the browser cancels cuts nothing', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 150);
    rig.send('pointercancel', 'touch', 1, 150);
    expect(rig.tool.sent).toEqual([]);
  });

  it('leaves alone a press kept for the camera (fingers only navigate)', () => {
    const rig = makeRig();
    const press = pointer('pointerdown', 'touch', 1, 150, 50);
    reservePressForCamera(press);
    rig.canvas.dispatchEvent(press);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }]);
    rig.send('pointerup', 'touch', 1, 150);
    expect(rig.tool.sent).toEqual([]);
  });

  it('says why, and cuts nothing, at the lift on an edge the tool refuses', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 550);
    // Never a preview of an edit that cannot happen.
    expect(rig.previews.at(-1)).toBeNull();
    rig.send('pointerup', 'touch', 1, 550);

    expect(rig.tool.sent).toEqual([]);
    expect(rig.messages).toEqual(['Cut cannot cut an ellipse']);
  });

  it('cuts nothing when the tool is put away under the contact', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 150);
    rig.tool.exit();
    rig.send('pointerup', 'touch', 1, 150);
    expect(rig.tool.sent).toEqual([]);
    expect(rig.tool.holdsContact).toBe(false);
  });

  it('does not start a second cut while one is in flight', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 150);
    rig.send('pointerup', 'touch', 1, 150);
    // The first is still with the server.
    rig.send('pointerdown', 'touch', 1, 350);
    expect(rig.dragged).toEqual([]);
    rig.send('pointerup', 'touch', 1, 350);
    expect(rig.tool.sent).toEqual([{ entityId: 1, at: [150, 50] }]);
  });

  it('stays the click tool it was on a rail that gives it no canvas', () => {
    const rig = makeRig({ wired: false });
    notePointerKindInUse('touch');
    expect(rig.tool.holdsContact).toBe(false);
    rig.send('pointerdown', 'touch', 1, 150);
    rig.send('pointerup', 'touch', 1, 150);
    // The handler's own click, through the selection.
    expect(rig.tool.sent).toEqual([{ entityId: 1, at: [150, 50] }]);
  });
});

describe('a click tool under a pen', () => {
  it('a pen that hovers clicks as the mouse does', () => {
    const rig = makeRig();
    rig.send('pointermove', 'pen', 1, 150, 50, 0);
    expect(rig.tool.holdsContact).toBe(false);
    rig.send('pointerdown', 'pen', 1, 150);
    expect(rig.dragged).toEqual([1]);
    rig.send('pointerup', 'pen', 1, 150);
    expect(rig.tool.sent).toEqual([{ entityId: 1, at: [150, 50] }]);
  });

  it('a pen that does not hover presses, slides and lifts, as a finger does', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 150);
    expect(rig.dragged).toEqual([]);
    expect(rig.camPresses).toEqual([]);
    rig.send('pointermove', 'pen', 1, 330);
    rig.send('pointerup', 'pen', 1, 330);
    expect(rig.tool.sent).toEqual([{ entityId: 2, at: [330, 50] }]);
  });
});
