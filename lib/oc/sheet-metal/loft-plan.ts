import { BuildError } from "../../common/build-error.js";

/** A point or a direction in the plane of the first profile. */
export type LoftVec2 = { x: number; y: number };
/** A point or a direction in the frame of the first profile: x and y in its plane, z along its normal. */
export type LoftVec3 = { x: number; y: number; z: number };

/** One drawn piece of a profile, in the first profile's 2D frame, the way the profile runs. */
export type LoftPiece =
  | { kind: 'line'; from: LoftVec2; to: LoftVec2 }
  /** `sweep` is the signed angle the arc turns through, positive counter-clockwise; a full circle is ±2π. */
  | { kind: 'arc'; from: LoftVec2; to: LoftVec2; centre: LoftVec2; radius: number; sweep: number };

/** A profile read from its sketch: one chain of lines and arcs. */
export type LoftProfile = { pieces: LoftPiece[]; closed: boolean };

/** How the transition is laid out. */
export type LoftPlanOptions = {
  /** The second profile's plane, along the first one's normal. */
  height: number;
  /** Bends per curved region; null takes them from `tolerance`. */
  facets: number | null;
  /** The most a facet may stand off the curve it replaces. */
  tolerance: number;
  /** Keep a curved region that is a cone or a cylinder smooth. */
  rolled: boolean;
  /** The rules' gap, left open where a closed transition is split. */
  gap: number;
  /** A point of the first profile where a closed transition is split; null for the default place. */
  rip: LoftVec2 | null;
  /**
   * The radius, on the profiles' own face, of a bend that turns `sign`
   * (1 counter-clockwise, −1 clockwise) along the profile.
   */
  bendRadius: (sign: 1 | -1) => number;
  /** The radius, on the profiles' own face, a sharp corner facing a curve is rounded by. */
  cornerRadius: (sign: 1 | -1) => number;
  /** The document unit's name, for messages. */
  unit: string;
};

/**
 * One flat facet: the plane through a straight line of each profile's plane.
 * `pa + s·d` is its line in the first profile's plane, `pb + s·d` in the
 * second's; `n` looks to the profiles' right — out of a closed profile.
 */
export type LoftPlaneStation = { kind: 'plane'; tau: number; pa: LoftVec3; pb: LoftVec3; d: LoftVec3; n: LoftVec3 };

/** One smooth region: the cone or cylinder through two arcs on one axis, between two tangent directions. */
export type LoftRolledStation = {
  kind: 'rolled';
  tau0: number;
  tau1: number;
  /** Which way the arcs turn: 1 counter-clockwise. */
  turn: 1 | -1;
  centre: LoftVec2;
  radiusA: number;
  radiusB: number;
};

export type LoftStation = LoftPlaneStation | LoftRolledStation;

/** A straight line of a facet: where the sheet starts or ends. */
export type LoftLine = { point: LoftVec3; direction: LoftVec3 };

/** The transition laid out: its facets and smooth regions in the order the profiles run, and where the sheet starts and ends. */
export type LoftLayout = {
  stations: LoftStation[];
  /** Where the first facet starts, when the first station is a facet. */
  start: LoftLine | null;
  /** Where the last facet ends. */
  end: LoftLine | null;
  height: number;
  /** Whether a sharp corner was rounded: it faces a curve. */
  rounded: boolean;
  /** Whether the profiles are closed: the sheet is then split at the rip. */
  closed: boolean;
  /** Where the sheet is split, on the first profile; null for open profiles. */
  rip: LoftVec2 | null;
  warnings: string[];
};

type LineElement = { kind: 'line'; from: LoftVec2; to: LoftVec2; tau: number };
type ArcElement = { kind: 'arc'; centre: LoftVec2; radius: number; tau0: number; sweep: number; rounded: boolean };
type CornerElement = { kind: 'corner'; at: LoftVec2; tau0: number; sweep: number };
type TurnElement = ArcElement | CornerElement;
type Element = LineElement | TurnElement;

/** One side of a turn: the arc or corner a profile is on while its direction turns. */
type TurnSide = { element: TurnElement; whole: boolean };

type WallSegment = { kind: 'wall'; tau: number; a: { from: LoftVec2; to: LoftVec2 }; b: { from: LoftVec2; to: LoftVec2 } };
type TurnSegment = { kind: 'turn'; tau0: number; tau1: number; a: TurnSide; b: TurnSide };
type Segment = WallSegment | TurnSegment;

/**
 * The layout of a lofted flange between two profiles on parallel planes.
 *
 * The transition is the sheet that touches both profiles along every one of
 * its straight lines: wherever the first profile runs in some direction,
 * the second is taken where it runs in the same direction, and the plane
 * through both is a flat facet. A straight segment gives one facet, facing
 * the parallel segment or the point of the other profile that runs its
 * way. A curved region — an arc facing an arc, or a corner — is cut into
 * facets at even steps of direction, or kept smooth where both arcs are on
 * one axis. A sharp corner that faces a curve is rounded first, by the
 * bend's own radius, so the facets fan out from a corner of that radius
 * and every bend between them has room.
 *
 * Arithmetic on the profiles only: nothing here reads the kernel.
 */
export class LoftPlan {
  /** Below this, in radians, two directions are the same. */
  private static readonly ANGLE = 1e-7;
  /** Below this, two points are the same. */
  private static readonly POINT = 1e-7;

  static layout(first: LoftProfile, second: LoftProfile, options: LoftPlanOptions): LoftLayout {
    if (first.closed !== second.closed) {
      throw new BuildError("Both profiles must be open, or both closed.", "Close the open profile, or open the closed one.");
    }
    const closed = first.closed;
    let a = LoftPlan.oriented(LoftPlan.elementsOf(first), first, closed);
    let b = LoftPlan.oriented(LoftPlan.elementsOf(second), second, closed);
    if (closed) {
      LoftPlan.requireConvex(a);
      LoftPlan.requireConvex(b);
      a = LoftPlan.startingOnLine(a);
      b = LoftPlan.alignedTo(b, a[0].kind === 'line' ? a[0].tau : a[0].tau0);
    } else {
      // Open profiles that turn neither way on the whole say nothing of their direction: the second runs the way the first does.
      const startOf = (elements: Element[]) => elements[0].kind === 'line' ? elements[0].tau : elements[0].tau0;
      if (Math.abs(LoftPlan.totalTurn(b)) < LoftPlan.ANGLE && Math.cos(startOf(b) - startOf(a)) < 0) {
        b = LoftPlan.elementsOf(LoftPlan.reversed(second));
      }
      b = LoftPlan.openAlignedTo(b, a);
    }
    let segments = LoftPlan.match(a, b);
    const rounded = LoftPlan.roundCorners(segments, a, b, closed, options);
    if (rounded) {
      segments = LoftPlan.match(a, b);
    }
    const warnings: string[] = [];
    if (!closed) {
      const { stations, start, end } = LoftPlan.expand(segments, false, options, warnings);
      return { stations, start, end, height: options.height, rounded, closed, rip: null, warnings };
    }
    const rip = LoftPlan.ripOf(segments, a, options);
    const { stations, start, end } = LoftPlan.expand(rip.segments, true, options, warnings, rip);
    return { stations, start, end, height: options.height, rounded, closed, rip: rip.point, warnings };
  }

  // ---- reading a profile as directions ----

  /** The profile's pieces with the direction each runs in, counted on from piece to piece, and a corner wherever the direction jumps. */
  private static elementsOf(profile: LoftProfile): Element[] {
    const pieces = profile.pieces;
    if (pieces.length === 0) {
      throw new BuildError("loftedFlange() needs two profiles: a sketch has no lines.", "Draw each profile as one chain of lines and arcs.");
    }
    const startDirection = (piece: LoftPiece) => piece.kind === 'line'
      ? Math.atan2(piece.to.y - piece.from.y, piece.to.x - piece.from.x)
      : Math.atan2(piece.from.y - piece.centre.y, piece.from.x - piece.centre.x) + Math.sign(piece.sweep) * Math.PI / 2;
    const elements: Element[] = [];
    let tau = startDirection(pieces[0]);
    const turnTo = (direction: number, at: LoftVec2) => {
      const jump = LoftPlan.wrap(direction - tau);
      if (Math.abs(jump) > Math.PI - 1e-3) {
        throw new BuildError("A profile turns back on itself.", "Draw each profile without a segment that doubles back over the one before it.");
      }
      if (Math.abs(jump) > LoftPlan.ANGLE) {
        elements.push({ kind: 'corner', at, tau0: tau, sweep: jump });
      }
      tau += jump;
    };
    pieces.forEach((piece, at) => {
      if (at > 0) {
        turnTo(startDirection(piece), piece.from);
      }
      const last = elements[elements.length - 1];
      if (piece.kind === 'line') {
        if (last?.kind === 'line') {
          last.to = piece.to;
        } else {
          elements.push({ kind: 'line', from: piece.from, to: piece.to, tau });
        }
      } else {
        elements.push({ kind: 'arc', centre: piece.centre, radius: piece.radius, tau0: tau, sweep: piece.sweep, rounded: false });
        tau += piece.sweep;
      }
    });
    if (profile.closed) {
      turnTo(startDirection(pieces[0]), pieces[0].from);
      const [head, tail] = [elements[0], elements[elements.length - 1]];
      if (head.kind === 'line' && tail.kind === 'line' && elements.length > 1) {
        // The profile starts in the middle of a straight side: the two halves are one line.
        head.from = tail.from;
        elements.pop();
      }
    }
    return elements;
  }

  /** The elements running counter-clockwise (a closed profile), or turning that way on the whole (an open one). */
  private static oriented(elements: Element[], profile: LoftProfile, closed: boolean): Element[] {
    const total = LoftPlan.totalTurn(elements);
    if (closed && Math.abs(Math.abs(total) - 2 * Math.PI) > 1e-5) {
      throw new BuildError("A closed profile must go round once without crossing itself.", "Draw the profile as one loop.");
    }
    if (total >= -LoftPlan.ANGLE) {
      return elements;
    }
    return LoftPlan.elementsOf(LoftPlan.reversed(profile));
  }

  /** The profile run the other way. */
  private static reversed(profile: LoftProfile): LoftProfile {
    return {
      closed: profile.closed,
      pieces: [...profile.pieces].reverse().map((piece): LoftPiece => piece.kind === 'line'
        ? { kind: 'line', from: piece.to, to: piece.from }
        : { ...piece, from: piece.to, to: piece.from, sweep: -piece.sweep }),
    };
  }

  private static totalTurn(elements: Element[]): number {
    return elements.reduce((sum, element) => sum + (element.kind === 'line' ? 0 : element.sweep), 0);
  }

  private static requireConvex(elements: Element[]): void {
    if (elements.some(element => element.kind !== 'line' && element.sweep < 0)) {
      throw new BuildError(
        "A closed profile must bulge outward everywhere.",
        "Draw the profile without corners or arcs that turn inward, or split the transition into open profiles.",
      );
    }
  }

  /** A closed profile's elements, starting on its first straight side when it has one. */
  private static startingOnLine(elements: Element[]): Element[] {
    const at = elements.findIndex(element => element.kind === 'line');
    return at <= 0 ? elements : LoftPlan.rotated(elements, at);
  }

  /** The closed profile's elements starting at `at`, directions counted on from there. */
  private static rotated(elements: Element[], at: number): Element[] {
    const shift = (element: Element, by: number): Element => element.kind === 'line'
      ? { ...element, tau: element.tau + by }
      : { ...element, tau0: element.tau0 + by };
    return [...elements.slice(at).map(element => shift(element, 0)), ...elements.slice(0, at).map(element => shift(element, 2 * Math.PI))];
  }

  /**
   * A closed profile's elements starting where it runs in direction `tau`,
   * directions counted from `tau`. A curve or a corner that runs through
   * `tau` is parted there.
   */
  private static alignedTo(elements: Element[], tau: number): Element[] {
    const startOf = (element: Element) => element.kind === 'line' ? element.tau : element.tau0;
    const first = startOf(elements[0]);
    // The same direction, within the turn the profile goes through from its first element.
    let target = tau + 2 * Math.PI * Math.round((first - tau) / (2 * Math.PI));
    if (target < first - LoftPlan.ANGLE) {
      target += 2 * Math.PI;
    }
    const renumbered = (list: Element[]): Element[] => {
      const by = tau - startOf(list[0]);
      return list.map(element => element.kind === 'line' ? { ...element, tau: element.tau + by } : { ...element, tau0: element.tau0 + by });
    };
    const line = elements.findIndex(element => element.kind === 'line'
      && Math.abs(LoftPlan.wrap(element.tau - target)) < LoftPlan.ANGLE);
    if (line >= 0) {
      return renumbered(LoftPlan.rotated(elements, line));
    }
    for (let at = 0; at < elements.length; at++) {
      const element = elements[at];
      if (element.kind === 'line') {
        continue;
      }
      const into = target - element.tau0;
      if (Math.abs(into) < LoftPlan.ANGLE) {
        return renumbered(LoftPlan.rotated(elements, at));
      }
      if (into > 0 && into < element.sweep - LoftPlan.ANGLE) {
        const before: TurnElement = { ...element, sweep: into };
        const after: TurnElement = { ...element, tau0: element.tau0 + into, sweep: element.sweep - into };
        const parted = [...elements.slice(0, at), before, after, ...elements.slice(at + 1)];
        return renumbered(LoftPlan.rotated(parted, at + 1));
      }
    }
    return renumbered(elements);
  }

  /** An open profile's elements, run the way `a` runs and counted from the direction `a` starts in. */
  private static openAlignedTo(b: Element[], a: Element[]): Element[] {
    const startOf = (elements: Element[]) => elements[0].kind === 'line' ? elements[0].tau : elements[0].tau0;
    const by = startOf(a) - startOf(b);
    const turns = Math.round(by / (2 * Math.PI));
    if (Math.abs(by - 2 * Math.PI * turns) > 1e-5) {
      throw LoftPlan.mismatch();
    }
    const shift = 2 * Math.PI * turns;
    return b.map(element => element.kind === 'line' ? { ...element, tau: element.tau + shift } : { ...element, tau0: element.tau0 + shift });
  }

  // ---- matching ----

  private static mismatch(): BuildError {
    return new BuildError(
      "The profiles do not turn the same way.",
      "Give both profiles the same run of sides and corners, facing each other: a straight side faces a parallel side or a curve, a corner faces a corner or a curve.",
    );
  }

  /** Where a turn's profile is while it runs in direction `tau`. */
  private static pointOn(element: TurnElement, tau: number): LoftVec2 {
    if (element.kind === 'corner') {
      return element.at;
    }
    const sign = Math.sign(element.sweep);
    return {
      x: element.centre.x + sign * element.radius * Math.sin(tau),
      y: element.centre.y - sign * element.radius * Math.cos(tau),
    };
  }

  /**
   * The two profiles walked together by direction: a wall wherever either
   * runs straight, a turn wherever both turn.
   */
  private static match(a: Element[], b: Element[]): Segment[] {
    const segments: Segment[] = [];
    const same = (x: number, y: number) => Math.abs(x - y) < 1e-6;
    let i = 0;
    let j = 0;
    let tau = a[0].kind === 'line' ? a[0].tau : a[0].tau0;
    const endOf = (elements: Element[]): LoftVec2 => {
      const last = elements[elements.length - 1];
      return last.kind === 'line' ? last.to : LoftPlan.pointOn(last, last.tau0 + last.sweep);
    };
    const pointAt = (elements: Element[], at: number): LoftVec2 => {
      const element = elements[at];
      if (!element) {
        return endOf(elements);
      }
      return element.kind === 'line' ? element.from : LoftPlan.pointOn(element, tau);
    };
    while (i < a.length || j < b.length) {
      const [ea, eb] = [a[i], b[j]];
      if (ea?.kind === 'line' || eb?.kind === 'line') {
        const lines = [ea, eb].filter((element): element is LineElement => element?.kind === 'line');
        if (lines.some(line => !same(line.tau, tau))) {
          throw LoftPlan.mismatch();
        }
        const pa = pointAt(a, i);
        const pb = pointAt(b, j);
        segments.push({
          kind: 'wall',
          tau,
          a: ea?.kind === 'line' ? { from: ea.from, to: ea.to } : { from: pa, to: pa },
          b: eb?.kind === 'line' ? { from: eb.from, to: eb.to } : { from: pb, to: pb },
        });
        if (ea?.kind === 'line') i++;
        if (eb?.kind === 'line') j++;
        continue;
      }
      if (!ea || !eb) {
        throw LoftPlan.mismatch();
      }
      const [endA, endB] = [ea.tau0 + ea.sweep, eb.tau0 + eb.sweep];
      const sign = Math.sign(ea.sweep);
      if (sign !== Math.sign(eb.sweep)) {
        throw LoftPlan.mismatch();
      }
      const next = same(endA, endB) ? endA : sign > 0 ? Math.min(endA, endB) : Math.max(endA, endB);
      const wholeA = same(ea.tau0, tau) && same(endA, next);
      const wholeB = same(eb.tau0, tau) && same(endB, next);
      segments.push({ kind: 'turn', tau0: tau, tau1: next, a: { element: ea, whole: wholeA }, b: { element: eb, whole: wholeB } });
      tau = next;
      if (same(endA, next)) i++;
      if (same(endB, next)) j++;
    }
    return segments;
  }

  /**
   * Rounds every sharp corner that faces a curve, or part of a corner, by
   * the bend's own radius — in place, in the profiles' elements. A corner
   * that faces a corner turning as far stays sharp: the one bend between
   * its two walls is its rounding. Returns whether any was rounded.
   */
  private static roundCorners(segments: Segment[], a: Element[], b: Element[], closed: boolean, options: LoftPlanOptions): boolean {
    const toRound = new Set<CornerElement>();
    for (const segment of segments) {
      if (segment.kind !== 'turn') {
        continue;
      }
      const [ea, eb] = [segment.a.element, segment.b.element];
      const sharpPair = ea.kind === 'corner' && eb.kind === 'corner' && segment.a.whole && segment.b.whole;
      if (sharpPair) {
        continue;
      }
      if (ea.kind === 'corner') toRound.add(ea);
      if (eb.kind === 'corner') toRound.add(eb);
    }
    if (toRound.size === 0) {
      return false;
    }
    for (const elements of [a, b]) {
      const count = elements.length;
      const at = (index: number) => elements[closed ? ((index % count) + count) % count : index];
      const sameCorner = (x: Element | undefined, y: CornerElement) =>
        x?.kind === 'corner' && Math.hypot(x.at.x - y.at.x, y.at.y - x.at.y) < LoftPlan.POINT;
      const done = new Set<Element>();
      for (let index = 0; index < count; index++) {
        const corner = elements[index];
        if (corner.kind !== 'corner' || done.has(corner)) {
          continue;
        }
        // One corner can stand as two elements, parted where the other profile starts: they are rounded as one.
        let from = index;
        let to = index;
        while (to - from < count - 1 && sameCorner(at(from - 1), corner)) from--;
        while (to - from < count - 1 && sameCorner(at(to + 1), corner)) to++;
        const group: CornerElement[] = [];
        for (let k = from; k <= to; k++) group.push(at(k) as CornerElement);
        group.forEach(member => done.add(member));
        if (!group.some(member => toRound.has(member))) {
          continue;
        }
        const [before, after] = [at(from - 1), at(to + 1)];
        if (before?.kind !== 'line' || after?.kind !== 'line') {
          throw new BuildError(
            "A sharp corner between an arc and its neighbour faces a curve of the other profile.",
            "Round that corner in the sketch, or let the arc meet its neighbour tangent.",
          );
        }
        const sweep = group.reduce((sum, member) => sum + member.sweep, 0);
        const sign = Math.sign(sweep) as 1 | -1;
        const radius = options.cornerRadius(sign);
        const back = radius * Math.tan(Math.abs(sweep) / 2);
        const into = group[0].tau0;
        const d0 = { x: Math.cos(into), y: Math.sin(into) };
        const d1 = { x: Math.cos(into + sweep), y: Math.sin(into + sweep) };
        const start = { x: corner.at.x - d0.x * back, y: corner.at.y - d0.y * back };
        before.to = start;
        after.from = { x: corner.at.x + d1.x * back, y: corner.at.y + d1.y * back };
        const centre = { x: start.x - sign * d0.y * radius, y: start.y + sign * d0.x * radius };
        for (const member of group) {
          elements[elements.indexOf(member)] = { kind: 'arc', centre, radius, tau0: member.tau0, sweep: member.sweep, rounded: true };
        }
      }
      for (const element of elements) {
        if (element.kind !== 'line') {
          continue;
        }
        const along = (element.to.x - element.from.x) * Math.cos(element.tau) + (element.to.y - element.from.y) * Math.sin(element.tau);
        if (along < 1e-6) {
          throw new BuildError(
            `A side of a profile is too short for the bends at its corners (radius ${LoftPlan.shown(options.bendRadius(1))} ${options.unit}).`,
            "Lengthen that side, or use a smaller bend radius.",
          );
        }
      }
    }
    return true;
  }

  // ---- the rip ----

  /**
   * Where a closed transition is split, and the segments from there round:
   * in a wall (which then stands at both ends of the sheet), or in a curve
   * that goes all the way round.
   */
  private static ripOf(segments: Segment[], a: Element[], options: LoftPlanOptions): RipCut {
    const walls = segments.flatMap((segment, at) => segment.kind === 'wall' ? [{ segment, at }] : []);
    const lengthOf = (side: { from: LoftVec2; to: LoftVec2 }) => Math.hypot(side.to.x - side.from.x, side.to.y - side.from.y);
    const lerp = (side: { from: LoftVec2; to: LoftVec2 }, f: number): LoftVec2 =>
      ({ x: side.from.x + (side.to.x - side.from.x) * f, y: side.from.y + (side.to.y - side.from.y) * f });
    const turned = (segment: Segment): Segment => {
      const on = 2 * Math.PI;
      const side = (turn: TurnSide): TurnSide => ({ ...turn, element: { ...turn.element, tau0: turn.element.tau0 + on } });
      return segment.kind === 'wall'
        ? { ...segment, tau: segment.tau + on }
        : { ...segment, tau0: segment.tau0 + on, tau1: segment.tau1 + on, a: side(segment.a), b: side(segment.b) };
    };
    const inWall = (at: number, fraction: number): RipCut => {
      const wall = segments[at] as WallSegment;
      return {
        kind: 'wall',
        // The split wall stands at both ends of the sheet: once where the profiles start, once a full turn on.
        // The segments before it follow a full turn on, so directions keep counting up along the sheet.
        segments: [...segments.slice(at), ...segments.slice(0, at).map(turned), { ...wall, tau: wall.tau + 2 * Math.PI }],
        point: lerp(wall.a, fraction),
        fraction,
      };
    };
    const round = segments.length === 1 && segments[0].kind === 'turn' ? segments[0] : null;
    if (options.rip) {
      const rip = options.rip;
      const near = LoftPlan.nearestOn(a, rip);
      if (near.element.kind === 'line') {
        const line = near.element;
        const found = walls.find(({ segment }) => segment.a.from === line.from && segment.a.to === line.to);
        if (found) {
          return inWall(found.at, Math.min(1, Math.max(0, near.fraction)));
        }
      } else if (round && near.element.kind === 'arc') {
        return { kind: 'round', segments, point: LoftPlan.pointOn(near.element, near.tau), tau: near.tau };
      } else {
        // A point of a curve of the first profile, where it faces a straight side of the second.
        const element = near.element;
        const facing = walls
          .filter(({ segment }) => lengthOf(segment.a) < LoftPlan.POINT && element.kind === 'arc'
            && Math.hypot(LoftPlan.pointOn(element, segment.tau).x - segment.a.from.x, LoftPlan.pointOn(element, segment.tau).y - segment.a.from.y) < 1e-6)
          .map(found => ({ ...found, distance: Math.hypot(found.segment.a.from.x - near.point.x, found.segment.a.from.y - near.point.y) }))
          .sort((x, y) => x.distance - y.distance)[0];
        if (facing) {
          return inWall(facing.at, 0.5);
        }
      }
      throw new BuildError(
        "The sheet cannot be split there: the rip must cross a flat wall.",
        "Put the rip point on a straight side of the first profile, or where it faces a straight side of the second.",
      );
    }
    const longest = (side: 'a' | 'b') => walls.reduce<{ at: number; length: number } | null>((best, { segment, at }) => {
      const length = lengthOf(segment[side]);
      return length > (best?.length ?? LoftPlan.POINT) + 1e-9 ? { at, length } : best;
    }, null);
    const wall = longest('a') ?? longest('b');
    if (wall) {
      return inWall(wall.at, 0.5);
    }
    if (round) {
      const tau = round.tau0;
      return { kind: 'round', segments, point: LoftPlan.pointOn(round.a.element, tau), tau };
    }
    throw new BuildError(
      "These profiles have no straight side to split the sheet on.",
      "Give one of them a straight side, or use two circles.",
    );
  }

  /** The element of `elements` nearest `point`, and where on it. */
  private static nearestOn(elements: Element[], point: LoftVec2): { element: Element; fraction: number; tau: number; point: LoftVec2; distance: number } {
    let best: { element: Element; fraction: number; tau: number; point: LoftVec2; distance: number } | null = null;
    for (const element of elements) {
      let candidate: { fraction: number; tau: number; point: LoftVec2 };
      if (element.kind === 'line') {
        const [dx, dy] = [element.to.x - element.from.x, element.to.y - element.from.y];
        const length2 = dx * dx + dy * dy;
        const fraction = Math.min(1, Math.max(0, ((point.x - element.from.x) * dx + (point.y - element.from.y) * dy) / length2));
        candidate = { fraction, tau: element.tau, point: { x: element.from.x + dx * fraction, y: element.from.y + dy * fraction } };
      } else if (element.kind === 'corner') {
        candidate = { fraction: 0, tau: element.tau0, point: element.at };
      } else {
        const sign = Math.sign(element.sweep);
        const radial = Math.atan2(point.y - element.centre.y, point.x - element.centre.x);
        // The direction the arc runs in at that radial angle, within its sweep.
        let into = LoftPlan.wrap(radial + sign * Math.PI / 2 - element.tau0);
        if (sign * into < 0) {
          into += sign * 2 * Math.PI;
        }
        const clamped = sign > 0 ? Math.min(into, element.sweep) : Math.max(into, element.sweep);
        const tau = element.tau0 + clamped;
        candidate = { fraction: clamped / element.sweep, tau, point: LoftPlan.pointOn(element, tau) };
      }
      const distance = Math.hypot(candidate.point.x - point.x, candidate.point.y - point.y);
      if (!best || distance < best.distance) {
        best = { element, ...candidate, distance };
      }
    }
    return best!;
  }

  // ---- facets ----

  private static expand(
    segments: Segment[],
    closed: boolean,
    options: LoftPlanOptions,
    warnings: string[],
    rip?: RipCut,
  ): { stations: LoftStation[]; start: LoftLine | null; end: LoftLine | null } {
    const height = options.height;
    const lift = (point: LoftVec2, z: number): LoftVec3 => ({ x: point.x, y: point.y, z });
    const planeAt = (tau: number, pa: LoftVec2, pb: LoftVec2): LoftPlaneStation => {
      const d = { x: Math.cos(tau), y: Math.sin(tau), z: 0 };
      const w = { x: pb.x - pa.x, y: pb.y - pa.y, z: height };
      const n = Vec.unit(Vec.scale(Vec.cross(d, w), Math.sign(height)));
      return { kind: 'plane', tau, pa: lift(pa, 0), pb: lift(pb, height), d, n };
    };
    const tangentPlane = (turn: TurnSegment, tau: number) =>
      planeAt(tau, LoftPlan.pointOn(turn.a.element, tau), LoftPlan.pointOn(turn.b.element, tau));
    const isRolled = (turn: TurnSegment): boolean => {
      const [ea, eb] = [turn.a.element, turn.b.element];
      return options.rolled && ea.kind === 'arc' && eb.kind === 'arc' && !(ea.rounded && eb.rounded)
        && Math.hypot(ea.centre.x - eb.centre.x, ea.centre.y - eb.centre.y) < 1e-6;
    };
    const facetsOf = (turn: TurnSegment): number => {
      const [ea, eb] = [turn.a.element, turn.b.element];
      if (ea.kind === 'corner' || eb.kind === 'corner') {
        return 1;
      }
      if (ea.rounded && eb.rounded) {
        return 1;
      }
      const span = Math.abs(turn.tau1 - turn.tau0);
      if (options.facets !== null) {
        return options.facets;
      }
      const radius = Math.max(ea.radius, eb.radius);
      const step = 2 * Math.acos(radius / (radius + options.tolerance));
      return Math.max(1, Math.ceil(span / step - 1e-9));
    };

    const stations: LoftStation[] = [];
    let start: LoftLine | null = null;
    let end: LoftLine | null = null;
    let stayedFaceted = false;
    let previousRolled = false;

    const round = rip?.kind === 'round' ? rip : null;
    for (let at = 0; at < segments.length; at++) {
      const segment = segments[at];
      const before = segments[at - 1];
      if (segment.kind === 'wall') {
        const first = at === 0;
        const last = at === segments.length - 1;
        const station = planeAt(segment.tau, segment.a.from, segment.b.from);
        stations.push(station);
        previousRolled = false;
        const ruling = (fraction: number, shift: number): LoftLine => {
          const pa = { x: segment.a.from.x + (segment.a.to.x - segment.a.from.x) * fraction, y: segment.a.from.y + (segment.a.to.y - segment.a.from.y) * fraction };
          const pb = { x: segment.b.from.x + (segment.b.to.x - segment.b.from.x) * fraction, y: segment.b.from.y + (segment.b.to.y - segment.b.from.y) * fraction };
          const direction = Vec.unit({ x: pb.x - pa.x, y: pb.y - pa.y, z: height });
          // `shift` is measured square to the line: along the profile it is longer where the line leans.
          const lean = Vec.length(Vec.cross(station.d, direction));
          return { point: Vec.add(lift(pa, 0), Vec.scale(station.d, shift / lean)), direction };
        };
        if (rip?.kind === 'wall') {
          if (first) start = ruling(rip.fraction, options.gap / 2);
          if (last) end = ruling(rip.fraction, -options.gap / 2);
        } else if (!closed) {
          if (first) start = ruling(0, 0);
          if (last) end = ruling(1, 0);
        }
        continue;
      }
      // A turn. Its ends are shared with a wall or the turn beside it, or free: an end of the sheet.
      const sharp = segment.a.element.kind === 'corner' && segment.b.element.kind === 'corner';
      const freeStart = round !== null || (!closed && at === 0);
      const freeEnd = round !== null || (!closed && at === segments.length - 1);
      const tau0 = round ? round.tau : segment.tau0;
      const tau1 = round ? round.tau + (segment.tau1 - segment.tau0) : segment.tau1;
      const sign = Math.sign(tau1 - tau0) as 1 | -1;
      // A plane where two turns meet with no wall between: tangent to both.
      if (before?.kind === 'turn' && !freeStart) {
        stations.push(tangentPlane(segment, tau0));
      }
      if (sharp) {
        if (freeStart || freeEnd) {
          throw LoftPlan.mismatch();
        }
        previousRolled = false;
        continue;
      }
      const wantsRolled = options.rolled && segment.a.element.kind === 'arc' && segment.b.element.kind === 'arc'
        && !(segment.a.element.rounded && segment.b.element.rounded);
      const rolled = isRolled(segment) && !previousRolled;
      if (wantsRolled && !rolled) {
        stayedFaceted = true;
      }
      if (rolled) {
        const [ea, eb] = [segment.a.element as ArcElement, segment.b.element as ArcElement];
        // The gap of a rolled region is an angle: as wide as the rules' gap where the cone is narrowest.
        const open = round ? options.gap / Math.min(ea.radius, eb.radius) / 2 : 0;
        stations.push({
          kind: 'rolled', tau0: tau0 + sign * open, tau1: tau1 - sign * open, turn: sign,
          centre: ea.centre, radiusA: ea.radius, radiusB: eb.radius,
        });
        previousRolled = true;
        continue;
      }
      previousRolled = false;
      const count = facetsOf(segment);
      const step = (tau1 - tau0) / count;
      const made: LoftPlaneStation[] = [];
      if (round) {
        // Split where two facets would meet: the facets start half a step each side of the rip.
        for (let k = 0; k < count; k++) {
          made.push(tangentPlane(segment, tau0 + (k + 0.5) * step));
        }
        start = LoftPlan.shifted(LoftPlan.crease(tangentPlane(segment, tau0 - step / 2), made[0]), made[0], options.gap / 2);
        const last = made[made.length - 1];
        end = LoftPlan.shifted(LoftPlan.crease(last, tangentPlane(segment, tau1 + step / 2)), last, -options.gap / 2);
      } else {
        // Bends `count`, at even steps; a facet stands at each end, the neighbour's where there is one.
        for (let k = freeStart ? 0 : 1; k <= (freeEnd ? count : count - 1); k++) {
          made.push(tangentPlane(segment, tau0 + k * step));
        }
        const rulingAt = (tau: number): LoftLine => {
          const [pa, pb] = [LoftPlan.pointOn(segment.a.element, tau), LoftPlan.pointOn(segment.b.element, tau)];
          return { point: lift(pa, 0), direction: Vec.unit({ x: pb.x - pa.x, y: pb.y - pa.y, z: height }) };
        };
        if (freeStart) start = rulingAt(tau0);
        if (freeEnd) end = rulingAt(tau1);
      }
      stations.push(...made);
    }
    if (stayedFaceted) {
      warnings.push("loftedFlange: a curved region is neither a cone nor a cylinder, so it stays faceted.");
    }
    return { stations, start, end };
  }

  /** The line two facets meet on. */
  static crease(first: LoftPlaneStation, second: LoftPlaneStation): LoftLine {
    const c = Vec.cross(first.n, second.n);
    const size2 = Vec.dot(c, c);
    if (size2 < 1e-18) {
      throw new BuildError("Two facets of the transition lie in one plane.", "Use fewer facets.");
    }
    const k1 = Vec.dot(first.n, first.pa);
    const k2 = Vec.dot(second.n, second.pa);
    const point = Vec.scale(Vec.add(Vec.scale(Vec.cross(second.n, c), k1), Vec.scale(Vec.cross(c, first.n), k2)), 1 / size2);
    return { point, direction: Vec.unit(c) };
  }

  /** `line`, a line of `plane`, moved in the plane by `by` along the way the profiles run. */
  private static shifted(line: LoftLine, plane: LoftPlaneStation, by: number): LoftLine {
    let across = Vec.unit(Vec.cross(plane.n, line.direction));
    if (Vec.dot(across, plane.d) < 0) {
      across = Vec.scale(across, -1);
    }
    return { point: Vec.add(line.point, Vec.scale(across, by)), direction: line.direction };
  }

  /** An angle brought into (−π, π]. */
  private static wrap(angle: number): number {
    const turned = angle % (2 * Math.PI);
    return turned > Math.PI ? turned - 2 * Math.PI : turned <= -Math.PI ? turned + 2 * Math.PI : turned;
  }

  private static shown(value: number): number {
    return Math.round(value * 1e4) / 1e4;
  }
}

/** Where a closed transition is split. */
type RipCut =
  | { kind: 'wall'; segments: Segment[]; point: LoftVec2; fraction: number }
  | { kind: 'round'; segments: Segment[]; point: LoftVec2; tau: number };

/** Arithmetic on {@link LoftVec3}. */
export class Vec {
  static add(a: LoftVec3, b: LoftVec3): LoftVec3 {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
  }

  static sub(a: LoftVec3, b: LoftVec3): LoftVec3 {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  }

  static scale(a: LoftVec3, by: number): LoftVec3 {
    return { x: a.x * by, y: a.y * by, z: a.z * by };
  }

  static dot(a: LoftVec3, b: LoftVec3): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  static cross(a: LoftVec3, b: LoftVec3): LoftVec3 {
    return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
  }

  static length(a: LoftVec3): number {
    return Math.sqrt(Vec.dot(a, a));
  }

  static unit(a: LoftVec3): LoftVec3 {
    return Vec.scale(a, 1 / Vec.length(a));
  }
}
