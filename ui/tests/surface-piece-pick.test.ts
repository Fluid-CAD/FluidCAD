// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceSlotRef } from '../src/api';
import { OperandSlotControl } from '../src/interactive/create-feature/operand-slot';
import type { SceneObjectPart, SceneObjectRender, ShapeType, SubSelection } from '../src/types';

// One piece of a split, picked on its own. A surface row takes a click on a
// face of a surface as the whole statement holding it — unless that
// statement holds more than one surface body (the pieces a split leaves):
// then the click takes the body it landed on, a piece, sent as one face pick
// per face of it (the server writes it `sp.front()` / `sp.back()`). The
// statement's timeline row is still every piece; a statement holding one
// surface is still taken whole. A piece reads "Surface 9 · Split 2" on its
// chip, lights alone, and an edit whose argument resolved to every face of
// one piece shows that piece's chip.

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const FILE = '/ws/m.fluid.js';
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];

/** A body with `faces` faces, as the payload's topology lists them. */
function body(shapeId: string, shapeType: ShapeType, faces: number): SceneObjectPart {
  return { shapeId, shapeType, meshes: MESH, faceVertices: Array.from({ length: faces }, () => [0]) };
}

function row(r: Partial<SceneObjectRender> & { id: string }, line: number): SceneObjectRender {
  return { sourceLocation: { filePath: FILE, line, column: 0 }, sceneShapes: [], ownShapes: [], ...r };
}

/**
 * A lofted surface (one body), the split of a wall into a disc (one face)
 * and the wall with a hole (two faces), and a block. `mint` re-mints the
 * shape ids, as a render does.
 */
function scene(mint = ''): SceneObjectRender[] {
  const id = (name: string) => `${name}${mint}`;
  return [
    row({ id: 'skin', type: 'loft', name: 'Loft 1', sceneShapes: [body(id('skin-surface'), 'surface', 3)] }, 2),
    row({
      id: 'sp', type: 'split', name: 'Split 2',
      sceneShapes: [body(id('disc'), 'surface', 1), body(id('holed'), 'surface', 2)],
    }, 4),
    row({ id: 'block', type: 'extrude', name: 'Extrude 1', sceneShapes: [body(id('block-solid'), 'solid', 6)] }, 6),
  ];
}

const rowOf = (id: string) => scene().find(o => o.id === id)!;
const face = (index = 0): SubSelection => ({ type: 'face', index });
const faces = (shapeId: string, ...indexes: number[]) => indexes.map(index => ({ shapeId, sub: { type: 'face', index } }));

function mount(opts: { ordered?: boolean; facesOnly?: boolean } = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const control = new OperandSlotControl(host, {
    kind: 'surface', label: 'Surfaces', prompt: 'Pick surfaces, or faces of a solid', multiple: true,
    ordered: opts.ordered, facesOnly: opts.facesOnly,
  });
  control.setScene(scene());
  const chips = () => [...host.querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
  const titles = () => [...host.querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.title);
  const remove = (index: number) =>
    host.querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[index].click();
  /** The picks as Apply reads them: an object by its row id, an entity as it is, a kept element by its place. */
  const sent = () => {
    const picks = control.picks();
    return 'keep' in picks ? 'keep' : picks.picks.map((pick) => {
      if (pick.kind === 'kept') {
        return `kept:${pick.sourceIndex}`;
      }
      return pick.kind === 'object' ? pick.row.id : pick.entity;
    });
  };
  return { host, control, chips, titles, remove, sent };
}

describe('a surface row over a statement holding several surfaces', () => {
  it('takes a click on a face of one piece as that piece, sent as each of its faces, and a statement of one surface whole', () => {
    const { control, chips, sent } = mount();
    expect(control.takeClick('disc', face())).toBe('taken');
    expect(control.takeClick('holed', face(1))).toBe('taken');
    expect(control.takeClick('skin-surface', face(2))).toBe('taken');
    // The Shapes panel numbers the surfaces in timeline order: the loft's is Surface 1.
    expect(chips()).toEqual(['Surface 2 · Split 2', 'Surface 3 · Split 2', 'Loft 1']);
    expect(sent()).toEqual([...faces('disc', 0), ...faces('holed', 0, 1), 'skin']);
    const picks = control.picks();
    if (!('keep' in picks)) {
      expect(picks.objects.map(o => o.id)).toEqual(['skin']);
      expect(picks.entities).toEqual([...faces('disc', 0), ...faces('holed', 0, 1)]);
    }
  });

  it('takes a piece back off for a second click on any of its faces, or its chip\'s ✕', () => {
    const { control, chips, remove } = mount();
    control.takeClick('holed', face(0));
    control.takeClick('holed', face(1));
    expect(chips()).toEqual([]);
    control.takeClick('disc', face());
    control.takeClick('holed', face(1));
    remove(0);
    expect(chips()).toEqual(['Surface 3 · Split 2']);
  });

  it('lights only the piece it holds, whole', () => {
    const { control } = mount();
    control.takeClick('holed', face(1));
    expect(control.highlight()).toEqual({ entities: [], wireIds: [], shapeIds: ['holed'] });
  });

  it('takes the statement\'s timeline row as every piece, in place of a piece it held, and a piece in place of the statement', () => {
    const { control, chips, sent } = mount();
    control.takeClick('disc', face());
    expect(control.takeRow(rowOf('sp'))).toBe('taken');
    expect(chips()).toEqual(['Split 2']);
    expect(sent()).toEqual(['sp']);
    expect(control.highlight().shapeIds).toEqual(['disc', 'holed']);
    control.takeClick('holed', face(0));
    expect(chips()).toEqual(['Surface 3 · Split 2']);
  });

  it('takes a face of a solid as that face, as before', () => {
    const { control, sent } = mount();
    control.takeClick('block-solid', face(4));
    expect(sent()).toEqual(faces('block-solid', 4));
  });

  it('lights on hover what a click would take: the piece, every body of a statement of one surface, nothing more for a solid\'s face', () => {
    const { control } = mount();
    expect(control.hoverBodies('disc', face())).toEqual(['disc']);
    expect(control.hoverBodies('holed', face(1))).toEqual(['holed']);
    expect(control.hoverBodies('skin-surface', face(2))).toEqual(['skin-surface']);
    expect(control.hoverBodies('block-solid', face(4))).toBeNull();
    expect(control.hoverBodies('holed', { type: 'edge', index: 0 })).toBeNull();
    // A row of single faces takes a surface's face as itself, so it hovers as itself.
    expect(mount({ facesOnly: true }).control.hoverBodies('disc', face())).toBeNull();
  });

  it('takes the statement whole for a body whose faces the render does not list', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const control = new OperandSlotControl(host, { kind: 'surface', label: 'Surfaces', prompt: 'Pick', multiple: true });
    const blind = scene().map(r => r.id === 'sp'
      ? { ...r, sceneShapes: r.sceneShapes.map(({ faceVertices: _f, ...shape }) => ({ ...shape, meshes: MESH })) }
      : r);
    control.setScene(blind);
    control.takeClick('disc', face());
    const picks = control.picks();
    expect('keep' in picks ? 'keep' : picks.picks.map(pick => pick.kind === 'object' ? pick.row.id : pick.kind)).toEqual(['sp']);
  });

  it('drops a piece with the render that re-minted its ids', () => {
    const { control, chips } = mount();
    control.takeClick('disc', face());
    control.takeRow(rowOf('skin'));
    expect(control.setScene(scene('-2'))).toBe(true);
    expect(chips()).toEqual(['Loft 1']);
  });
});

describe('an edit of an argument naming one piece', () => {
  /** What the engine resolves `sp.front()` to: every face of the disc. */
  const FRONT: SourceSlotRef = { kind: 'entities', entities: [{ shapeId: 'disc', sub: { type: 'face', index: 0 } }] };

  it('reopens an ordered row on the piece\'s chip, kept as written, and a re-pick of the other piece in its place', () => {
    const { control, chips, titles, sent } = mount({ ordered: true });
    control.seedKeep(['sp.front()'], [FRONT]);
    expect(chips()).toEqual(['Surface 2 · Split 2']);
    expect(titles()).toEqual(['sp.front()']);
    expect(control.highlight().shapeIds).toEqual(['disc']);
    // Kept, it sends nothing.
    expect(sent()).toBe('keep');
    // A click on the disc takes the kept argument off; the wall goes in its place.
    control.takeClick('disc', face());
    control.takeClick('holed', face(0));
    expect(chips()).toEqual(['Surface 3 · Split 2']);
    expect(sent()).toEqual(faces('holed', 0, 1));
    // Picked again, the disc is the argument as written, back by its place.
    const back = mount({ ordered: true });
    back.control.seedKeep(['sp.front()'], [FRONT]);
    back.remove(0);
    back.control.takeClick('disc', face());
    expect(back.sent()).toBe('keep');
  });

  it('reads a kept piece on a list\'s "Current" chip, and a first pick starts from it', () => {
    const { control, chips, sent } = mount();
    control.seedKeep(['sp.back()'], [{ kind: 'entities', entities: faces('holed', 0, 1) as never }]);
    expect(chips()).toEqual(['Current: Surface 3 · Split 2']);
    control.takeClick('skin-surface', face());
    expect(chips()).toEqual(['Surface 3 · Split 2', 'Loft 1']);
    expect(sent()).toEqual([...faces('holed', 0, 1), 'skin']);
  });

  it('keeps faces that are not every face of one piece as faces', () => {
    const { control, chips } = mount({ ordered: true });
    control.seedKeep(['select(face().first())'], [{ kind: 'entities', entities: faces('holed', 1) as never }]);
    expect(chips()).toEqual(['select(face().first())']);
    expect(control.highlight().entities).toEqual(faces('holed', 1));
  });
});
