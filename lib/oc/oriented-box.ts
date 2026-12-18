/** A point or a direction as three numbers: `[x, y, z]`. */
export type Vec3 = [number, number, number];

/**
 * The smallest box round a shape, turned to fit it: what a board is cut
 * from. `size` is its sides, longest first; `axes[i]` the unit direction
 * `size[i]` runs along, the third the cross product of the first two (a
 * right-handed frame); `center` the middle of the box.
 */
export type OrientedBoxMeasure = {
  size: Vec3;
  axes: [Vec3, Vec3, Vec3];
  center: Vec3;
};

/** A direction the box may stand on, and how much of the mesh's area faces along it. */
type Cluster = { normal: Vec3; area: number };

/** The best box along one candidate direction: its sides as measured, with their axes, and its middle. */
type Fit = {
  /** The two sides of the smallest rectangle round the outline, then the thickness along the candidate. */
  sides: Vec3;
  axes: [Vec3, Vec3, Vec3];
  center: Vec3;
  volume: number;
  surface: number;
};

/**
 * The oriented box round a triangle mesh, by Kerf's algorithm: the box
 * stands on one of the mesh's largest flat faces (or on a world axis), its
 * thickness is the extent along that face's normal, and its other two sides
 * are the smallest rectangle round the outline the mesh casts along it. Of
 * those candidates the one of least volume wins; when volumes tie (a flat
 * shape measures none along several), the one of least surface.
 *
 * A face's normal is a direction worth trying because a part made of flat
 * boards always has one face along each side of its board. A curved shape
 * has only the world axes and its biggest flat patches to try, so its box
 * is a small one, not always the very smallest.
 *
 * Pure arithmetic over numbers: no kernel. {@link ShapeOps.orientedBox}
 * meshes a shape and asks this.
 */
export class OrientedBox {

  /** How many of the largest flat faces are tried, besides the world axes. */
  private static readonly CANDIDATES = 10;

  /**
   * Two triangle normals closer than this (|cos| of the angle between them,
   * about 1.8°) belong to one flat face: the mesher's normals on a plane
   * differ by rounding only, and a curved face's facets by more.
   */
  private static readonly SAME_FACE_COS = 0.9995;

  /**
   * The width of a cell of the grid normals are hashed into: wider than
   * the chord between two normals {@link SAME_FACE_COS} joins, so a
   * normal's match is always in its own cell or a neighbouring one.
   */
  private static readonly CELL = 0.04;

  /** Relative to the mesh's size: what counts as nothing next to it (an edge, a sliver, a turn of the outline). */
  private static readonly EPS = 1e-9;

  /**
   * Relative to the mesh's size: two boxes whose volumes (or surfaces)
   * differ by less are as small as each other. Rounding makes a flat
   * shape's thickness about 1e-16 of its size, far below this.
   */
  private static readonly TIE = 1e-12;

  /**
   * The oriented box round the triangles `indices` makes of `vertices`
   * (flat: `x, y, z` per vertex, three vertex indices per triangle). The
   * box bounds the vertices the triangles use; a mesh with no triangle
   * measures `[0, 0, 0]` at the origin, along the world axes.
   */
  static ofMesh(vertices: ArrayLike<number>, indices: ArrayLike<number>): OrientedBoxMeasure {
    const points = OrientedBox.usedPoints(vertices, indices);
    if (points.length === 0) {
      return OrientedBox.empty();
    }
    const scale = OrientedBox.scaleOf(points);
    const candidates: Vec3[] = OrientedBox.clusters(vertices, indices, scale)
      .slice(0, OrientedBox.CANDIDATES)
      .map((cluster) => cluster.normal);
    candidates.push([1, 0, 0], [0, 1, 0], [0, 0, 1]);

    const volumeTie = scale * scale * scale * OrientedBox.TIE;
    const surfaceTie = scale * scale * OrientedBox.TIE;
    let best: Fit | null = null;
    for (const normal of candidates) {
      const fit = OrientedBox.fitAlong(points, normal, scale);
      if (best === null || OrientedBox.smaller(fit, best, volumeTie, surfaceTie)) {
        best = fit;
      }
    }
    return OrientedBox.sorted(best!);
  }

  /** The box of nothing: no size, at the origin, along the world axes. */
  static empty(): OrientedBoxMeasure {
    return { size: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], center: [0, 0, 0] };
  }

  /** Whether `fit` is the smaller box: less volume, or as much and less surface. */
  private static smaller(fit: Fit, best: Fit, volumeTie: number, surfaceTie: number): boolean {
    if (fit.volume < best.volume - volumeTie) {
      return true;
    }
    if (fit.volume > best.volume + volumeTie) {
      return false;
    }
    return fit.surface < best.surface - surfaceTie;
  }

  /** The vertices some triangle uses, once each, as points. */
  private static usedPoints(vertices: ArrayLike<number>, indices: ArrayLike<number>): Vec3[] {
    const count = Math.floor(vertices.length / 3);
    const used = new Uint8Array(count);
    const points: Vec3[] = [];
    const triangles = indices.length - (indices.length % 3);
    for (let i = 0; i < triangles; i++) {
      const index = indices[i];
      if (index < 0 || index >= count || used[index] === 1) {
        continue;
      }
      used[index] = 1;
      points.push([vertices[3 * index], vertices[3 * index + 1], vertices[3 * index + 2]]);
    }
    return points;
  }

  /** The largest side of the points' world box: what the tolerances are relative to. */
  private static scaleOf(points: Vec3[]): number {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const point of points) {
      for (let k = 0; k < 3; k++) {
        if (point[k] < min[k]) {
          min[k] = point[k];
        }
        if (point[k] > max[k]) {
          max[k] = point[k];
        }
      }
    }
    return Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  }

  /**
   * The mesh's flat faces: its triangles gathered by normal (a normal and
   * its opposite are one direction), largest area first. Each triangle
   * joins the first face whose normal is within {@link SAME_FACE_COS} of
   * its own, the faces looked up in a grid of normals so a curved mesh of
   * thousands of facets stays linear; larger triangles are placed first,
   * so a face's normal is its largest triangle's.
   */
  private static clusters(vertices: ArrayLike<number>, indices: ArrayLike<number>, scale: number): Cluster[] {
    const count = Math.floor(vertices.length / 3);
    const degenerate = scale * scale * OrientedBox.EPS;
    const facets: Cluster[] = [];
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      if (a < 0 || b < 0 || c < 0 || a >= count || b >= count || c >= count) {
        continue;
      }
      const ab: Vec3 = [vertices[3 * b] - vertices[3 * a], vertices[3 * b + 1] - vertices[3 * a + 1], vertices[3 * b + 2] - vertices[3 * a + 2]];
      const ac: Vec3 = [vertices[3 * c] - vertices[3 * a], vertices[3 * c + 1] - vertices[3 * a + 1], vertices[3 * c + 2] - vertices[3 * a + 2]];
      const n = OrientedBox.cross(ab, ac);
      const twice = OrientedBox.length(n);
      if (twice <= degenerate) {
        continue;
      }
      facets.push({ normal: [n[0] / twice, n[1] / twice, n[2] / twice], area: twice / 2 });
    }
    facets.sort((x, y) => y.area - x.area);

    const faces: Cluster[] = [];
    const grid = new Map<number, Cluster[]>();
    for (const facet of facets) {
      const face = OrientedBox.faceNear(grid, facet.normal);
      if (face !== null) {
        face.area += facet.area;
        continue;
      }
      const created: Cluster = { normal: OrientedBox.canonical(facet.normal), area: facet.area };
      faces.push(created);
      const key = OrientedBox.cellKey(OrientedBox.cellOf(created.normal));
      const cell = grid.get(key);
      if (cell === undefined) {
        grid.set(key, [created]);
      } else {
        cell.push(created);
      }
    }
    return faces.sort((x, y) => y.area - x.area);
  }

  /**
   * The face whose normal is within {@link SAME_FACE_COS} of `normal`, or
   * of its opposite, looked up in the grid cells round either; null for none.
   * Faces are filed by their canonical normal, so both ends are searched.
   */
  private static faceNear(grid: Map<number, Cluster[]>, normal: Vec3): Cluster | null {
    for (const end of [normal, OrientedBox.scale(normal, -1)]) {
      const [ci, cj, ck] = OrientedBox.cellOf(end);
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (let dk = -1; dk <= 1; dk++) {
            const cell = grid.get(OrientedBox.cellKey([ci + di, cj + dj, ck + dk]));
            if (cell === undefined) {
              continue;
            }
            for (const face of cell) {
              if (Math.abs(OrientedBox.dot(face.normal, normal)) > OrientedBox.SAME_FACE_COS) {
                return face;
              }
            }
          }
        }
      }
    }
    return null;
  }

  /** The grid cell a unit normal falls in. */
  private static cellOf(normal: Vec3): Vec3 {
    return [
      Math.floor(normal[0] / OrientedBox.CELL),
      Math.floor(normal[1] / OrientedBox.CELL),
      Math.floor(normal[2] / OrientedBox.CELL),
    ];
  }

  /** One number for a cell: each index of a unit normal's cell lies within ±26. */
  private static cellKey(cell: Vec3): number {
    return ((cell[0] + 64) * 128 + (cell[1] + 64)) * 128 + (cell[2] + 64);
  }

  /**
   * The box standing on `normal`: the extent along it is the thickness, and
   * the smallest rectangle round the points' outline in the plane across it
   * gives the other two sides and their directions.
   */
  private static fitAlong(points: Vec3[], normal: Vec3, scale: number): Fit {
    const u = OrientedBox.across(normal);
    const v = OrientedBox.cross(normal, u);
    let minT = Infinity;
    let maxT = -Infinity;
    const outline: [number, number][] = [];
    for (const point of points) {
      const t = OrientedBox.dot(point, normal);
      if (t < minT) {
        minT = t;
      }
      if (t > maxT) {
        maxT = t;
      }
      outline.push([OrientedBox.dot(point, u), OrientedBox.dot(point, v)]);
    }
    const rect = OrientedBox.smallestRectangle(OrientedBox.hull(outline, scale), scale);
    const thickness = maxT - minT;
    // The rectangle's directions, from the (u, v) plane back into space.
    const first = OrientedBox.add(OrientedBox.scale(u, rect.dir[0]), OrientedBox.scale(v, rect.dir[1]));
    const second = OrientedBox.add(OrientedBox.scale(u, -rect.dir[1]), OrientedBox.scale(v, rect.dir[0]));
    const middle = OrientedBox.add(
      OrientedBox.add(OrientedBox.scale(first, rect.center[0]), OrientedBox.scale(second, rect.center[1])),
      OrientedBox.scale(normal, (minT + maxT) / 2),
    );
    const sides: Vec3 = [rect.width, rect.height, thickness];
    return {
      sides,
      axes: [first, second, normal],
      center: middle,
      volume: sides[0] * sides[1] * sides[2],
      surface: sides[0] * sides[1] + sides[1] * sides[2] + sides[2] * sides[0],
    };
  }

  /**
   * The convex hull of points in a plane (Andrew's monotone chain),
   * counter-clockwise, collinear points left out; one or two points for an
   * outline with no area.
   */
  private static hull(points: [number, number][], scale: number): [number, number][] {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (sorted.length <= 2) {
      return sorted;
    }
    const straight = scale * scale * OrientedBox.EPS;
    const turn = (o: [number, number], a: [number, number], b: [number, number]) =>
      (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [];
    for (const p of sorted) {
      while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= straight) {
        lower.pop();
      }
      lower.push(p);
    }
    const upper: [number, number][] = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = sorted[i];
      while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= straight) {
        upper.pop();
      }
      upper.push(p);
    }
    upper.pop();
    lower.pop();
    const all = lower.concat(upper);
    return all.length > 0 ? all : [sorted[0]];
  }

  /**
   * The smallest rectangle round a convex polygon: one of its sides lies
   * along an edge of the polygon, so each edge is tried. `dir` is the unit
   * direction of `width` in the plane, `height` runs a quarter turn
   * counter-clockwise from it, and `center` is the rectangle's middle in
   * those two directions.
   */
  private static smallestRectangle(
    hull: [number, number][],
    scale: number,
  ): { width: number; height: number; dir: [number, number]; center: [number, number] } {
    const point = hull[0] ?? [0, 0];
    let best = { width: 0, height: 0, dir: [1, 0] as [number, number], center: [point[0], point[1]] as [number, number] };
    let bestArea = Infinity;
    const shortest = scale * OrientedBox.EPS;
    const areaTie = scale * scale * OrientedBox.EPS;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const edge = Math.hypot(ex, ey);
      if (edge <= shortest) {
        continue;
      }
      const ux = ex / edge;
      const uy = ey / edge;
      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (const p of hull) {
        const along = p[0] * ux + p[1] * uy;
        const side = -p[0] * uy + p[1] * ux;
        if (along < minU) {
          minU = along;
        }
        if (along > maxU) {
          maxU = along;
        }
        if (side < minV) {
          minV = side;
        }
        if (side > maxV) {
          maxV = side;
        }
      }
      const width = maxU - minU;
      const height = maxV - minV;
      if (width * height < bestArea - areaTie) {
        bestArea = width * height;
        best = { width, height, dir: [ux, uy], center: [(minU + maxU) / 2, (minV + maxV) / 2] };
      }
    }
    return best;
  }

  /** The box with its sides longest first, its axes signed to read plainly and right-handed. */
  private static sorted(fit: Fit): OrientedBoxMeasure {
    const order = [0, 1, 2].sort((i, j) => fit.sides[j] - fit.sides[i]);
    const first = OrientedBox.canonical(fit.axes[order[0]]);
    const second = OrientedBox.canonical(fit.axes[order[1]]);
    const third = OrientedBox.clean(OrientedBox.cross(first, second));
    return {
      size: [fit.sides[order[0]], fit.sides[order[1]], fit.sides[order[2]]],
      axes: [first, second, third],
      center: OrientedBox.clean(fit.center),
    };
  }

  /** A unit vector across `normal`. */
  private static across(normal: Vec3): Vec3 {
    const helper: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = OrientedBox.cross(normal, helper);
    return OrientedBox.scale(u, 1 / OrientedBox.length(u));
  }

  /**
   * A direction signed so its largest component is positive, the way one
   * reads an axis: `[0, 0, 1]`, not `[0, 0, -1]`.
   */
  private static canonical(direction: Vec3): Vec3 {
    let lead = 0;
    for (let k = 1; k < 3; k++) {
      if (Math.abs(direction[k]) > Math.abs(direction[lead]) + 1e-12) {
        lead = k;
      }
    }
    return OrientedBox.clean(direction[lead] < 0 ? OrientedBox.scale(direction, -1) : direction);
  }

  /** Rounding noise next to a unit length read as zero, and no negative zero. */
  private static clean(vector: Vec3): Vec3 {
    return vector.map((value) => (Math.abs(value) < 1e-15 ? 0 : value)) as Vec3;
  }

  private static dot(a: Vec3, b: Vec3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  private static cross(a: Vec3, b: Vec3): Vec3 {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  private static add(a: Vec3, b: Vec3): Vec3 {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  }

  private static scale(a: Vec3, s: number): Vec3 {
    return [a[0] * s, a[1] * s, a[2] * s];
  }

  private static length(a: Vec3): number {
    return Math.hypot(a[0], a[1], a[2]);
  }
}
