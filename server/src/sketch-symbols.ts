// Shared vocabulary of the solved-sketch statement model (sketch-rewrite P5).
//
// One home for the constraint-statement and entity-statement name sets so the
// emission transforms, the insert-geometry placement policy, and the import
// linter can never drift apart. NOTE: the linter's own CONSTRAINT_SYMBOLS also
// carries the legacy geometry qualifiers (outside/enclosed/enclosing) — those
// are import symbols, not constraint statements, and stay out of this set.

/** The 17 solved-sketch constraint statement callees (fluidcad/constraints). */
export const SOLVED_CONSTRAINT_KINDS = new Set<string>([
  'coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular',
  'tangent', 'angle', 'distance', 'radius', 'diameter', 'equal',
  'concentric', 'collinear', 'midpoint', 'symmetric', 'fix', 'offsetFrom',
]);

export type SolvedEntityKind = 'line' | 'arc' | 'circle' | 'point' | 'ellipse' | 'eArc';

/** The solved-sketch entity statement callees (fluidcad/core). The ellipse
 * is an entity like the circle: its `center` role is its one point
 * accessor, and the bare name takes horizontal/vertical/concentric/tangent;
 * its radii stay literals. The elliptical arc (`eArc`) is that plus an
 * arc's `start` and `end` roles. */
export const SOLVED_ENTITY_CALLEES = new Set<string>(['line', 'arc', 'circle', 'point', 'ellipse', 'eArc']);

/**
 * What the emission rail may write as geometry: the entity statements, plus
 * the point-driven curves — the bezier and the spline — no solver entities
 * themselves, but rigid functions of their literal points, each an anchor
 * point a constraint target addresses as `bz.point(i)` / `sp.point(i)`
 * (P8). The sketch Mirror tool writes reflected curves this way, one
 * point-pair symmetric per point.
 */
export type SolvedGeometryKind = SolvedEntityKind | 'bezier' | 'spline';

export const SOLVED_GEOMETRY_CALLEES = new Set<string>([...SOLVED_ENTITY_CALLEES, 'bezier', 'spline']);

/** Binding-name hints per entity kind — `const l1 = line(…)`,
 * `const el1 = ellipse(…)`. Reference producers (P6) hoist too:
 * `const prj1 = project(…)`, and so do 2D copy statements whose duplicates
 * are constraint targets (`const cp1 = copy(…)`) and the anchor-point
 * statements (P8): `const t1 = text(…)`, `const bz1 = bezier(…)`. */
export { SOLVED_ENTITY_NAME_HINTS } from '../../lib/dist/selection/sketch-target.js';

/**
 * Edge-consuming derived-op callees — the TAIL region of a solved sketch
 * body (geometry → constraints → derived ops). They resolve their targets
 * over already-built edges, so they must run after every geometry statement;
 * placing them after the constraints keeps pause-before edits (offset,
 * fillet) looking at the fully SOLVED sketch instead of raw guesses.
 * `project`/`intersect` are reference producers, not edge consumers — they
 * stay in the geometry region.
 */
export const DERIVED_OP_CALLEES = new Set<string>([
  'offset', 'fillet', 'mirror', 'copy', 'rotate', 'text',
]);

/**
 * The derived-op statements a constraint target may address as a whole —
 * the 2D copy and the 2D mirror. A copy() duplicate is a solver entity
 * reachable through the slot-indexed accessor (`cp.instance(k)` — the
 * original occupies its own slot, duplicates fill the others, `skip` leaves
 * holes); a mirror() image through the source-keyed accessor
 * (`m.instance(l)`, `m.instance(cp.instance(k))`). offset/fillet/rotate stay
 * untargetable. `text` (and the geometry-region `bezier`) are targetable
 * through their anchor POINTS only (P8): `t.anchor()`, `bz.point(i)`.
 */
export const COPY_CALLEES = new Set<string>(['copy']);
export const MIRROR_CALLEES = new Set<string>(['mirror']);

/**
 * Anchor-point statements (P8): not solver entities themselves, but their
 * position params — the text anchor, a bezier's literal control points —
 * are free solver points a constraint target may address via the
 * featureType-derived accessor.
 */
export const ANCHOR_CALLEES = new Set<string>(['text', 'bezier', 'spline']);

/**
 * The region declaration statement (`region('r1', l1, far(c1))`): the tail
 * of a solved sketch body after the derived ops — it references geometry
 * and derived ops alike, so it lands after both. `far` is its side wrapper;
 * `crossing` its corner argument (`crossing(l1, sp1, 5)`), which names a
 * corner of the region rather than an entity of its loop.
 */
export const REGION_DECLARATION_CALLEE = 'region';
export const REGION_SIDE_CALLEE = 'far';
export const REGION_CORNER_CALLEE = 'crossing';
