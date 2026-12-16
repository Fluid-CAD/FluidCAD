// The ghost request body and the vocabularies its fields draw from.

export type GhostBody = {
  feature?: unknown;
  op?: unknown;
  distance?: unknown;
  distance2?: unknown;
  symmetric?: unknown;
  draft?: unknown;
  drill?: unknown;
  thin?: unknown;
  extendStart?: unknown;
  extendEnd?: unknown;
  angle?: unknown;
  offset?: unknown;
  /** Translate: the distance along X, Y and Z (`offset` is the plane's scalar). */
  translation?: unknown;
  value?: unknown;
  isAngle?: unknown;
  /** Fillet / chamfer: the picked edges. The offset curve: its edges row's picks. The flange: the edges it grows from. */
  edges?: unknown;
  axis?: { kind?: unknown; axis?: unknown; filePath?: unknown; line?: unknown; shapeId?: unknown; index?: unknown };
  profile?: { filePath?: unknown; line?: unknown; kind?: unknown; shapeId?: unknown; index?: unknown; edges?: unknown };
  /** A feature of `SURFACE_FEATURES`: asks for the surfaces `.surface()` makes, in place of the solid. Not the `surface` mark of a refused answer. */
  surface?: unknown;
  /** Extrude: the "Up to face" target — a picked face or a first/last-face literal. */
  toFace?: unknown;
  thickness?: unknown;
  /** Shell: how the offset walls meet at a corner. */
  joinType?: unknown;
  /** Shell: the faces to leave open. The offset surface: the picks of its faces row (`distance` its distance). */
  faces?: unknown;
  parallel?: unknown;
  extend?: unknown;
  spine?: { filePath?: unknown; line?: unknown };
  scope?: unknown;
  exclude?: { filePath?: unknown; line?: unknown };
  /** Hole: `.fasten(…)` — the tap-drill diameter, blind depth and tip angle of the bore the next solid along the axis takes. */
  fasten?: { diameter?: unknown; depth?: unknown; tipAngle?: unknown } | null;
  frames?: unknown;
  flip?: unknown;
  diameter?: unknown;
  depth?: unknown;
  tipAngle?: unknown;
  counterbore?: { diameter?: unknown; depth?: unknown } | null;
  countersink?: { diameter?: unknown; angle?: unknown } | null;
  path?: unknown;
  profiles?: unknown;
  connections?: unknown;
  guides?: unknown;
  startCondition?: unknown;
  endCondition?: unknown;
  source?: unknown;
  /** The intersection curve: the picks of its first and second rows. The lofted flange: `second` is its second profile sketch, by call site. */
  first?: unknown;
  second?: unknown;
  /** The projected curve: the target row's picks (`source` is its source row), its mode and its direction. */
  target?: unknown;
  /** The offset curve: the `{ on }` row's picks (`edges` is its edges row, `distance` its distance). */
  on?: unknown;
  /** The composite curve: the picks of its pieces, in the order the curve is walked. */
  parts?: unknown;
  /** The thicken: the picks of its surfaces row (`thickness` its thickness, `symmetric` half to each side). */
  surfaces?: unknown;
  /** The fill: the picks of its boundary and adjacent faces rows (`guides` is its guides row), and how it meets the faces beside it; `op` joins it or keeps it apart. */
  boundary?: unknown;
  adjacent?: unknown;
  continuity?: unknown;
  /** The bridge: its two ends, how it meets each, and the magnitude at each. */
  from?: unknown;
  to?: unknown;
  startContinuity?: unknown;
  endContinuity?: unknown;
  startMagnitude?: unknown;
  endMagnitude?: unknown;
  mode?: unknown;
  direction?: unknown;
  radius?: unknown;
  endRadius?: unknown;
  pitch?: unknown;
  turns?: unknown;
  height?: unknown;
  startOffset?: unknown;
  endOffset?: unknown;
  kind?: unknown;
  targets?: unknown;
  axes?: unknown;
  plane?: unknown;
  directions?: unknown;
  centered?: unknown;
  count?: unknown;
  sweep?: unknown;
  type?: unknown;
  bases?: unknown;
  rotateX?: unknown;
  rotateY?: unknown;
  rotateZ?: unknown;
  rotationAxes?: unknown;
  position?: unknown;
  /** Bend: the lines row's picks. */
  lines?: unknown;
  /** Jog: its line row's one pick. */
  line?: unknown;
  /** Jog: what its offset is measured between. */
  measure?: unknown;
  /** Jog: the far side keeps its place, and the flat grows. */
  fixedLength?: unknown;
  /** Bend: where its strip lies on each line. */
  align?: unknown;
  skip?: unknown;
  /** Split: the side kept — a literal, or an expression resolved at the statement. The projected curve: which images stay. A bend: the side of its lines that stays. */
  keep?: unknown;
  /** Split: the picks of a surface or a curve to cut with, in place of `plane`. */
  cut?: unknown;
  /** The copy's "Along a repeat" kind: the `repeat()` it follows, by call site. */
  pattern?: unknown;
  close?: unknown;
  entities?: unknown;
  center?: unknown;
  regions?: unknown;
  /**
   * The tab: the side of the sketch plane its thickness goes to (`thickness` the one its dialog asks for while the part states no rules).
   * The contour flange: the side of the profile its sheet goes to.
   */
  side?: unknown;
  /**
   * The flange: its picked edges, where its walls end — `length`, or the
   * target `upTo` — and its options (`angle`, `flip`, `position`, `from`
   * and `radius` are its own too): the K-factor, the width with the end
   * its `offset` is measured from, or the two insets, its bend relief
   * with its sizes, whether its corners are mitred, the gap kept there and
   * its corner relief.
   * The hem: its picked edges, its `length` (none for a roll), its `type`
   * and `position` words, its `gap`, `radius` and `angle`, and the
   * flange's K-factor, width, inset, relief and mitre.
   */
  miter?: unknown;
  /**
   * The lofted flange: its second profile sketch by call site (`profile`
   * the first), the bends per curved region or the tolerance they follow
   * from, whether curved regions stay smooth, and the point of the first
   * profile where the sheet is split. Its `second` is the intersection
   * curve's field of that name.
   */
  facets?: unknown;
  tolerance?: unknown;
  rolled?: unknown;
  rip?: unknown;
  /** The cut-out: which footprint is cut where its sketch is tilted to the wall, and which walls along the projection — `.extent()` and `.through()` words. */
  extent?: unknown;
  through?: unknown;
  /**
   * The unbend: the picked faces of its bends, `all` for every bend of the
   * part, and the face kept in place (`fixed`). The rebend: the unbend it
   * folds back, by call site.
   */
  bends?: unknown;
  all?: unknown;
  fixed?: unknown;
  unbend?: unknown;
  gap?: unknown;
  cornerRelief?: unknown;
  length?: unknown;
  upTo?: unknown;
  kFactor?: unknown;
  width?: unknown;
  offsetFrom?: unknown;
  inset?: unknown;
  relief?: unknown;
  reliefDepth?: unknown;
  reliefWidth?: unknown;
  /** Where the dialog's statement sits — see `GhostValueScope`. */
  valueScope?: unknown;
};

export const FEATURES = [
  'extrude', 'revolve', 'sweep', 'loft', 'fillet', 'chamfer', 'helix', 'repeat', 'copy', 'mirror',
  'rotate', 'translate', 'plane', 'rib', 'hole', 'offset', 'fillet2d', 'copy2d', 'mirror2d', 'split',
  'shell', 'intersection-curve', 'projected-curve', 'offset-curve', 'bridge', 'curve', 'thicken', 'offset-surface', 'fill',
  'delete-face', 'tab', 'flange', 'contour-flange', 'lofted-flange', 'bend', 'jog', 'hem', 'cutout', 'unbend', 'rebend',
];

/** How a bridge meets an end — its `.continuity()` words; 'g1' is the default. */
export const BRIDGE_CONTINUITIES = ['g0', 'g1', 'g2'] as const;

/** The projected curve's modes — `.mode()`; the first is the default. */
export const PROJECTION_MODES = ['direction', 'normal'] as const;

/** The projected curve's keep choices — `.keep()`; the first is the default. */
export const PROJECTION_KEEPS = ['nearest', 'all'] as const;

/** The split's keep choices. */
export const SPLIT_KEEPS = ['both', 'front', 'back'];

/**
 * The features whose edit preview names its own statement — `exclude` — so
 * the kernel reads the scene as of just before it: the moves and copies,
 * whose targets the applied statement already moved, the rib and the hole,
 * which read the solids they cut or fuse, the thicken, whose surface the
 * applied statement consumed, the offset surface, whose faces a later
 * statement may have changed, the fill, which reads the bodies beside
 * its boundary, the delete face, whose faces the applied statement took
 * away, the tab, whose wall the applied statement merged with, the bend,
 * whose lines the applied statement took and whose wall it folded, the
 * jog, which took its line and stepped its wall, the cut-out, whose hole the applied statement already cut, and the unbend
 * and the rebend, whose part the applied statement already laid flat or
 * folded back.
 */
export const EXCLUDING_FEATURES = ['rib', 'hole', 'copy', 'mirror', 'rotate', 'translate', 'split', 'thicken', 'offset-surface', 'fill', 'delete-face', 'tab', 'bend', 'jog', 'cutout', 'unbend', 'rebend'];

/** The features that modify edges of an existing solid rather than sweep a profile. */
export const BAND_FEATURES = ['fillet', 'chamfer'];

/** The shell's join forms — `shell().join()`; omitted is the kernel's 'arc'. */
export const SHELL_JOINS = ['arc', 'intersection', 'tangent'];

/** The features that sweep one profile — the only ones carrying a profile ref. */
export const PROFILE_FEATURES = ['extrude', 'revolve', 'sweep', 'tab', 'contour-flange'];

/** The operations of a sheet metal wall — a tab, a flange, a contour flange, a lofted flange: it is added to a part or starts one, and removes nothing. */
export const WALL_OPS = ['add', 'new'];

/** The sheet metal walls, which take {@link WALL_OPS} alone. */
export const WALL_FEATURES = ['tab', 'flange', 'contour-flange', 'lofted-flange'];

/** The tab's sides of its sketch plane — one `.flip()` / `.symmetric()` choice; the first is the default. */
export const TAB_SIDES = ['one', 'flip', 'symmetric'];

/**
 * The profile features with a surface mode — `.surface()`: their preview
 * takes the `surface` flag, which asks for the surfaces the profile's curves
 * sweep, and picked edges as the profile (`{kind: "edges", edges}`; a
 * loft's, as one of its sections).
 */
export const SURFACE_FEATURES = ['extrude', 'revolve', 'sweep', 'loft'];

export const OPS = ['add', 'remove', 'new'];

export const STANDARD_AXES = ['x', 'y', 'z'];

export const STANDARD_PLANES = ['xy', 'xz', 'yz'];

export const CONDITION_TYPES = ['normal', 'tangent'];

export const REPEAT_KINDS = ['linear', 'circular', 'mirror', 'rotate'];

/** The copy's two: it walks an axis or spins around one, and mirrors nothing. */
export const COPY_KINDS = ['linear', 'circular'];

/** The plane dialog's three forms; the base count follows from the type. */
export const PLANE_TYPES = ['offset', 'mid', 'edge'];

/** The circular dialog's two angle forms: the whole sweep, or one step of it. */
export const SWEEP_MODES = ['angle', 'offset'];

/**
 * Two directions is what the repeat and copy dialogs write; more is
 * hand-written code.
 */
export const MAX_GHOST_DIRECTIONS = 2;

/** The ceiling on a copy's skip list — the dialog's own (copy-skip.ts). */
export const MAX_GHOST_SKIP = 256;
