import type { LengthUnit } from "../../units/units.js";
import { MM_PER_UNIT } from "../../units/units.js";
import type { StandardPlane } from "../../math/standard-plane.js";
import { BSplineCurve2D } from "./bspline.js";

// The 2D drawing model the DXF and SVG writers share. Pure TypeScript: no
// kernel, no document state — a drawing is plain data in the plane's own
// frame (X right, Y up, the plane's normal toward the viewer), in the
// document's unit, at model coordinates.

export type Vec2 = { x: number; y: number };

/**
 * One curve of a drawing. Direction carries no meaning in a drawing, so arcs
 * and ellipses are always stored counter-clockwise: `start` is in [0, 2π) and
 * `end` in (start, start + 2π]. A mirrored arc cannot be expressed, which is
 * what keeps both writers free of sense bugs.
 */
export type Curve2D =
  | { kind: 'line'; a: Vec2; b: Vec2 }
  | { kind: 'circle'; center: Vec2; radius: number }
  /** Angles in radians, counter-clockwise from `start` to `end`. */
  | { kind: 'arc'; center: Vec2; radius: number; start: number; end: number }
  /**
   * DXF's ellipse model: `major` is the major semi-axis as a vector from the
   * centre, `ratio` minor/major (0 < ratio <= 1), and the point at parameter
   * `t` is `center + cos t · major + sin t · ratio · perp(major)`. Full when
   * `end - start` is 2π.
   */
  | { kind: 'ellipse'; center: Vec2; major: Vec2; ratio: number; start: number; end: number }
  /** A clamped, never periodic NURBS: `knots` is the flat knot vector, `weights` present when rational. */
  | { kind: 'bspline'; degree: number; knots: number[]; poles: Vec2[]; weights?: number[] }
  /** Only where a curve could not be converted; the drawing's warnings say so. */
  | { kind: 'polyline'; points: Vec2[]; closed: boolean };

/**
 * The kind of line an entity is: any name. The built-in kinds, in
 * {@link DRAWING_LAYERS}: a model view's `visible`, sharp edges and
 * silhouettes the viewer sees; `tangent`, smooth (G1) edges between faces,
 * on request; `hidden`, sharp edges and silhouettes behind the model, on
 * request. A flat pattern's `outer`, the outline the sheet is cut along;
 * `inner`, its cut-outs; `bend-up` and `bend-down`, the bend lines by the
 * way the flange rises seen from above the flat; `bend-extent`, where each
 * bend's strip starts and ends. Any other name (an `engrave`, a `label`) is
 * a kind of its own, cleaned and written like these: its place in the
 * order is the drawing's `layerOrder`, its look `styles`.
 */
export type DrawingLayer = string;

/**
 * The built-in layers from the one that wins an overlap to the one that
 * yields: the order of a drawing that gives none (`Drawing2D.layerOrder`).
 */
export const DRAWING_LAYERS: readonly DrawingLayer[] = ['visible', 'tangent', 'hidden', 'outer', 'inner', 'bend-up', 'bend-down', 'bend-extent'];

/**
 * What a curve of a model view comes from: a body of the view — its place
 * in the list the view was given — and the edge or face of it, by the index
 * a pick carries (`PickRef.sub`: the place in `Shape.getIndexedShapes`). A
 * crease or a smooth edge names its edge; a silhouette names the face it
 * is the outline of — a curved face where it turns away from the viewer, or
 * a flat one seen edge-on. `ambiguous` when the geometry fitted more than
 * one edge or face of the body, each of which is then listed: a silhouette
 * along the border of two faces that both turn away there.
 */
export type DrawingSource = { body: number; sub: { type: 'edge' | 'face'; index: number }; ambiguous?: true };

/**
 * One curve of a drawing on its layer. `sources` is present only on a model
 * view computed with them: everything the curve stands for, the pieces of
 * its own layer first, then what it covers on the layers under it (a hidden
 * edge exactly behind a visible one), each source once.
 */
export type DrawingEntity = { layer: DrawingLayer; curve: Curve2D; sources?: DrawingSource[] };

/**
 * How a line is drawn: unbroken, dashed, chain (long dash, short dash — a
 * centre line), or the model view's hidden-line dashes.
 */
export type LineType = 'continuous' | 'dashed' | 'chain' | 'hidden';

/**
 * The named layer a kind of line is written on and its style: an AutoCAD
 * colour index (1–255; 7 is black on paper, white on a dark screen) and a
 * line type. Kinds that share a name share one layer.
 *
 * Two hints only an SVG reads: `thin` strokes the layer at half the width,
 * as a model view's hidden and tangent edges are; `label` is the name a
 * drawing program lists the layer by. Left out, the built-in kinds keep
 * the writer's own choice for them and any other kind is drawn full width
 * under its layer name.
 */
export type LayerStyle = { name: string; color: number; lineType: LineType; thin?: boolean; label?: string };

/** The layers a model view is written on when the drawing names none. */
export const MODEL_VIEW_STYLES: Readonly<Partial<Record<DrawingLayer, LayerStyle>>> = {
  visible: { name: 'VISIBLE', color: 7, lineType: 'continuous' },
  tangent: { name: 'TANGENT', color: 9, lineType: 'continuous' },
  hidden: { name: 'HIDDEN', color: 8, lineType: 'hidden' },
};

/**
 * The layers of a model view that keeps its classes of line apart, from the
 * one that wins an overlap to the one that yields: `sharp`, the creases
 * between faces the viewer sees; `outline`, the silhouettes of curved faces;
 * `tangent`, the smooth joins between faces; then the same three behind the
 * model. `sharp` and `outline` together are a plane export's `visible`,
 * `hidden-sharp` and `hidden-outline` its `hidden`; `hidden-tangent` it
 * does not draw at all.
 */
export const VIEW_CLASS_LAYERS: readonly DrawingLayer[] = ['sharp', 'outline', 'tangent', 'hidden-sharp', 'hidden-outline', 'hidden-tangent'];

/**
 * The styles of {@link VIEW_CLASS_LAYERS}: the classes are written on the
 * layers a plane export writes — both visible classes on `VISIBLE`, both
 * hidden ones on `HIDDEN` — and the smooth joins behind the model on a
 * layer of their own, drawn like hidden lines, which a reader can switch
 * off without losing the hidden creases.
 */
export const VIEW_CLASS_STYLES: Readonly<Record<string, LayerStyle>> = {
  sharp: { name: 'VISIBLE', color: 7, lineType: 'continuous', label: 'Visible' },
  outline: { name: 'VISIBLE', color: 7, lineType: 'continuous', label: 'Visible' },
  tangent: { name: 'TANGENT', color: 9, lineType: 'continuous', thin: true, label: 'Tangent' },
  'hidden-sharp': { name: 'HIDDEN', color: 8, lineType: 'hidden', thin: true, label: 'Hidden' },
  'hidden-outline': { name: 'HIDDEN', color: 8, lineType: 'hidden', thin: true, label: 'Hidden' },
  'hidden-tangent': { name: 'HIDDEN-TANGENT', color: 8, lineType: 'hidden', thin: true, label: 'Hidden tangent' },
};

/** One layer of a written file: its style and the kinds of line it holds, in priority order. */
export type WrittenLayer = { style: LayerStyle; layers: DrawingLayer[] };

/**
 * The layers a drawing is written on and the order its kinds of line come
 * in: styles from `styles`, else the model view's, a kind with neither a
 * layer of its own name; the order from `layerOrder`, else the built-in one.
 */
export class DrawingLayers {
  /**
   * The style the drawing gives a kind of line itself, or undefined. Own
   * keys only: a kind is any name, and one called `constructor` is not
   * styled by `Object`.
   */
  static ownStyle(drawing: Pick<Drawing2D, 'styles'>, layer: DrawingLayer): LayerStyle | undefined {
    return drawing.styles && Object.hasOwn(drawing.styles, layer) ? drawing.styles[layer] : undefined;
  }

  static styleOf(drawing: Pick<Drawing2D, 'styles'>, layer: DrawingLayer): LayerStyle {
    return DrawingLayers.ownStyle(drawing, layer)
      ?? (Object.hasOwn(MODEL_VIEW_STYLES, layer) ? MODEL_VIEW_STYLES[layer] : undefined)
      ?? { name: layer.toUpperCase(), color: 7, lineType: 'continuous' };
  }

  /**
   * Every layer the drawing's entities are on, from the one that wins an
   * overlap to the one that yields: its `layerOrder`, else the built-in
   * {@link DRAWING_LAYERS}, then each kind the entities hold that the order
   * leaves out, in the order they first appear. Every entity has a place
   * in it, so nothing that walks the layers in this order drops one.
   */
  static order(drawing: Pick<Drawing2D, 'layerOrder' | 'entities'>): DrawingLayer[] {
    return DrawingLayers.complete(drawing.layerOrder ?? DRAWING_LAYERS, drawing.entities);
  }

  /** `order` without repeats, then each layer of `items` it leaves out, in the order they first appear. */
  static complete(order: readonly DrawingLayer[], items: readonly { layer: DrawingLayer }[]): DrawingLayer[] {
    const seen = new Set<DrawingLayer>();
    const out: DrawingLayer[] = [];
    for (const layer of order) {
      if (!seen.has(layer)) {
        seen.add(layer);
        out.push(layer);
      }
    }
    for (const item of items) {
      if (!seen.has(item.layer)) {
        seen.add(item.layer);
        out.push(item.layer);
      }
    }
    return out;
  }

  /**
   * The layers the entities are on, merged by name (as DXF does: case
   * aside) in priority order: the first kind of a name gives the layer its
   * spelling, colour and line type.
   */
  static written(drawing: Pick<Drawing2D, 'styles' | 'entities' | 'layerOrder'>): WrittenLayer[] {
    const present = new Set(drawing.entities.map((e) => e.layer));
    const used = DrawingLayers.order(drawing).filter((layer) => present.has(layer));
    const out: WrittenLayer[] = [];
    for (const layer of used) {
      const style = DrawingLayers.styleOf(drawing, layer);
      const same = out.find((written) => written.style.name.toUpperCase() === style.name.toUpperCase());
      if (same) {
        same.layers.push(layer);
      } else {
        out.push({ style, layers: [layer] });
      }
    }
    return out;
  }
}

export type DrawingBounds = { min: Vec2; max: Vec2 };

/**
 * A closed area of a drawing, in the drawing's own coordinates: its outer
 * border and the border of each hole in it, each a loop of curves in the
 * order they follow one another round it (a lone circle is a loop of its
 * own). A section view's cut faces are these: what a hatch fills.
 * `body` is the place of the body that was cut in the view's list, as a
 * source's.
 */
export type DrawingRegion = { outer: Curve2D[]; holes: Curve2D[][]; body?: number };

export interface Drawing2D {
  /** The unit the numbers are in — the document's. */
  unit: LengthUnit;
  /** The standard plane the drawing is a view on, when it is one. */
  plane?: StandardPlane;
  /** Cleaned, chained and deterministically ordered — see `DrawingCleanup`. */
  entities: DrawingEntity[];
  /** Null for an empty drawing. */
  bounds: DrawingBounds | null;
  /** What the reader of the file should know: curves approximated by polylines, … */
  warnings: string[];
  /** The named layer of each kind of line; a model view names none and is written on its own (`MODEL_VIEW_STYLES`). */
  styles?: Partial<Record<DrawingLayer, LayerStyle>>;
  /**
   * The kinds of line from the one that wins an overlap to the one that
   * yields, which is also the order they are written in. Left out, the
   * built-in {@link DRAWING_LAYERS}; a kind the entities hold that the
   * order leaves out comes after it (see `DrawingLayers.order`).
   */
  layerOrder?: DrawingLayer[];
  /**
   * The areas the view fills beside its curves: the faces a section view's
   * cut left, seen from the front. Absent on any other drawing.
   */
  regions?: DrawingRegion[];
}

/**
 * How close two points of a drawing are to be one, in millimetres: the
 * coincidence, carrier-matching and zero-length tolerance of the whole
 * pipeline. Looser than the kernel's 1e-7 so the noise of its trimming never
 * splits a carrier, far tighter than anything drawn.
 */
export const DRAWING_TOLERANCE_MM = 1e-5;

const TWO_PI = 2 * Math.PI;

/** Geometry of single curves: evaluation, ends, bounds. */
export class Curves {
  /** `mm` millimetres in `unit` — the pure counterpart of `mmTol`, for code that knows its unit. */
  static tolerance(unit: LengthUnit, mm: number): number {
    return mm / MM_PER_UNIT[unit];
  }

  /** The point at `angle` on a circle or arc. */
  static circlePoint(center: Vec2, radius: number, angle: number): Vec2 {
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  }

  /** The point at parameter `t` on an ellipse. */
  static ellipsePoint(curve: Extract<Curve2D, { kind: 'ellipse' }>, t: number): Vec2 {
    const c = Math.cos(t);
    const s = Math.sin(t) * curve.ratio;
    return {
      x: curve.center.x + c * curve.major.x - s * curve.major.y,
      y: curve.center.y + c * curve.major.y + s * curve.major.x,
    };
  }

  /** `angle` brought into [0, 2π). */
  static normalizeAngle(angle: number): number {
    const a = angle % TWO_PI;
    return a < 0 ? a + TWO_PI : a;
  }

  /** Whether the curve closes on itself (a loop of its own). */
  static isClosed(curve: Curve2D, tolerance: number): boolean {
    switch (curve.kind) {
      case 'line':
        return false;
      case 'circle':
        return true;
      case 'arc':
        return false;
      case 'ellipse':
        return curve.end - curve.start >= TWO_PI - 1e-12; // unit: angular
      case 'polyline':
        return curve.closed;
      case 'bspline': {
        const [a, b] = Curves.endpoints(curve)!;
        return Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
      }
    }
  }

  /** Start and end point; null for a circle (it has neither). A closed curve answers the same point twice. */
  static endpoints(curve: Curve2D): [Vec2, Vec2] | null {
    switch (curve.kind) {
      case 'line':
        return [curve.a, curve.b];
      case 'circle':
        return null;
      case 'arc':
        return [
          Curves.circlePoint(curve.center, curve.radius, curve.start),
          Curves.circlePoint(curve.center, curve.radius, curve.end),
        ];
      case 'ellipse':
        return [Curves.ellipsePoint(curve, curve.start), Curves.ellipsePoint(curve, curve.end)];
      case 'bspline': {
        const [t0, t1] = BSplineCurve2D.domain(curve);
        return [BSplineCurve2D.evaluate(curve, t0), BSplineCurve2D.evaluate(curve, t1)];
      }
      case 'polyline':
        return curve.closed
          ? [curve.points[0], curve.points[0]]
          : [curve.points[0], curve.points[curve.points.length - 1]];
    }
  }

  /**
   * `count + 1` points along the curve from start to end, evenly spaced in
   * its own parameter (per segment for a polyline). What bounds, signatures
   * and the tests' round-trip oracle are measured on.
   */
  static sample(curve: Curve2D, count: number): Vec2[] {
    const points: Vec2[] = [];
    const at = (i: number, from: number, to: number) => from + ((to - from) * i) / count;
    switch (curve.kind) {
      case 'line':
        for (let i = 0; i <= count; i++) {
          points.push({ x: at(i, curve.a.x, curve.b.x), y: at(i, curve.a.y, curve.b.y) });
        }
        return points;
      case 'circle':
        for (let i = 0; i <= count; i++) {
          points.push(Curves.circlePoint(curve.center, curve.radius, at(i, 0, TWO_PI)));
        }
        return points;
      case 'arc':
        for (let i = 0; i <= count; i++) {
          points.push(Curves.circlePoint(curve.center, curve.radius, at(i, curve.start, curve.end)));
        }
        return points;
      case 'ellipse':
        for (let i = 0; i <= count; i++) {
          points.push(Curves.ellipsePoint(curve, at(i, curve.start, curve.end)));
        }
        return points;
      case 'bspline': {
        const [t0, t1] = BSplineCurve2D.domain(curve);
        for (let i = 0; i <= count; i++) {
          points.push(BSplineCurve2D.evaluate(curve, at(i, t0, t1)));
        }
        return points;
      }
      case 'polyline': {
        const vertices = curve.closed ? [...curve.points, curve.points[0]] : curve.points;
        const perSegment = Math.max(1, Math.ceil(count / Math.max(1, vertices.length - 1)));
        for (let s = 0; s + 1 < vertices.length; s++) {
          for (let i = s === 0 ? 0 : 1; i <= perSegment; i++) {
            const f = i / perSegment;
            points.push({
              x: vertices[s].x + (vertices[s + 1].x - vertices[s].x) * f,
              y: vertices[s].y + (vertices[s + 1].y - vertices[s].y) * f,
            });
          }
        }
        return points;
      }
    }
  }

  /** Exact bounds for lines, circles, arcs and ellipses; a spline's are its sampled extent, never its looser control polygon. */
  static bounds(curve: Curve2D): DrawingBounds {
    const box = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
    const add = (p: Vec2) => {
      box.min.x = Math.min(box.min.x, p.x);
      box.min.y = Math.min(box.min.y, p.y);
      box.max.x = Math.max(box.max.x, p.x);
      box.max.y = Math.max(box.max.y, p.y);
    };
    switch (curve.kind) {
      case 'line':
        add(curve.a);
        add(curve.b);
        break;
      case 'circle':
        add({ x: curve.center.x - curve.radius, y: curve.center.y - curve.radius });
        add({ x: curve.center.x + curve.radius, y: curve.center.y + curve.radius });
        break;
      case 'arc': {
        add(Curves.circlePoint(curve.center, curve.radius, curve.start));
        add(Curves.circlePoint(curve.center, curve.radius, curve.end));
        // The axis extremes the arc passes through: multiples of π/2.
        for (let k = Math.ceil(curve.start / (Math.PI / 2)); k * (Math.PI / 2) <= curve.end; k++) {
          add(Curves.circlePoint(curve.center, curve.radius, k * (Math.PI / 2)));
        }
        break;
      }
      case 'ellipse': {
        add(Curves.ellipsePoint(curve, curve.start));
        add(Curves.ellipsePoint(curve, curve.end));
        // x(t) and y(t) are each A·cos(t − φ): extremes at φ + kπ.
        const phis = [
          Math.atan2(-curve.ratio * curve.major.y, curve.major.x),
          Math.atan2(curve.ratio * curve.major.x, curve.major.y),
        ];
        for (const phi of phis) {
          for (let k = Math.ceil((curve.start - phi) / Math.PI); phi + k * Math.PI <= curve.end; k++) {
            add(Curves.ellipsePoint(curve, phi + k * Math.PI));
          }
        }
        break;
      }
      case 'bspline':
        for (const p of Curves.sample(curve, Math.max(64, curve.poles.length * 8))) {
          add(p);
        }
        break;
      case 'polyline':
        for (const p of curve.points) {
          add(p);
        }
        break;
    }
    return box;
  }

  /** The bounds of every entity together; null when there is none. */
  static boundsOf(entities: readonly DrawingEntity[]): DrawingBounds | null {
    if (entities.length === 0) {
      return null;
    }
    const box = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
    for (const entity of entities) {
      const b = Curves.bounds(entity.curve);
      box.min.x = Math.min(box.min.x, b.min.x);
      box.min.y = Math.min(box.min.y, b.min.y);
      box.max.x = Math.max(box.max.x, b.max.x);
      box.max.y = Math.max(box.max.y, b.max.y);
    }
    return box;
  }
}
