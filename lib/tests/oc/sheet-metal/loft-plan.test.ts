import { describe, it, expect } from "vitest";
import { LoftPlan, Vec, type LoftLayout, type LoftPiece, type LoftPlaneStation, type LoftPlanOptions, type LoftProfile, type LoftRolledStation } from "../../../oc/sheet-metal/loft-plan.js";

const rad = (degrees: number) => degrees * Math.PI / 180;

const options = (overrides: Partial<LoftPlanOptions> = {}): LoftPlanOptions => ({
  height: 80, facets: null, tolerance: 0.1, rolled: false, gap: 0.1, rip: null,
  bendRadius: () => 2, cornerRadius: () => 2, unit: 'mm',
  ...overrides,
});

/** A square of side `size` centred on the origin, counter-clockwise from its lower left corner. */
function square(size: number, clockwise = false): LoftProfile {
  const h = size / 2;
  const corners = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => ({ x, y }));
  const ring = clockwise ? [...corners].reverse() : corners;
  return { closed: true, pieces: ring.map((from, at): LoftPiece => ({ kind: 'line', from, to: ring[(at + 1) % 4] })) };
}

function circle(radius: number, centre = { x: 0, y: 0 }): LoftProfile {
  const at = { x: centre.x + radius, y: centre.y };
  return { closed: true, pieces: [{ kind: 'arc', from: at, to: at, centre, radius, sweep: 2 * Math.PI }] };
}

const planes = (layout: LoftLayout) => layout.stations.filter((station): station is LoftPlaneStation => station.kind === 'plane');
const rolled = (layout: LoftLayout) => layout.stations.filter((station): station is LoftRolledStation => station.kind === 'rolled');

describe("LoftPlan", () => {
  it("joins two parallel lines with one facet, whichever way the second is drawn", () => {
    const first: LoftProfile = { closed: false, pieces: [{ kind: 'line', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }] };
    for (const [from, to] of [[{ x: 10, y: 20 }, { x: 90, y: 20 }], [{ x: 90, y: 20 }, { x: 10, y: 20 }]]) {
      const layout = LoftPlan.layout(first, { closed: false, pieces: [{ kind: 'line', from, to }] }, options({ height: 50 }));
      expect(layout.stations).toHaveLength(1);
      expect(layout.closed).toBe(false);
      expect(layout.rip).toBeNull();
      // The sheet starts on the line through both starts and ends on the one through both ends.
      expect(layout.start!.point).toEqual({ x: 0, y: 0, z: 0 });
      expect(layout.end!.point).toEqual({ x: 100, y: 0, z: 0 });
      expect(layout.end!.direction.x).toBeCloseTo(-10 / Math.hypot(10, 20, 50), 12);
    }
  });

  it("gives a square facing a square four facets, the split one at both ends, with no corner rounded", () => {
    const layout = LoftPlan.layout(square(60), square(100), options({ height: 50 }));
    expect(planes(layout)).toHaveLength(5);
    expect(layout.rounded).toBe(false);
    expect(layout.rip).toEqual({ x: 0, y: -30 });
    // The gap is measured square to the split line: 0.05 each way along the side.
    expect(layout.start!.point.x).toBeCloseTo(0.05, 12);
    expect(layout.end!.point.x).toBeCloseTo(-0.05, 12);
    // Each facet looks out of the profiles and leans with its side.
    const [front, right] = planes(layout);
    expect(front.n.y).toBeLessThan(0);
    expect(right.n.x).toBeGreaterThan(0);
    expect(front.n.z).toBeCloseTo(-20 / Math.hypot(20, 50), 12);
  });

  it("reads a profile drawn clockwise as the same profile", () => {
    const one = LoftPlan.layout(square(60), square(100), options({ height: 50 }));
    const other = LoftPlan.layout(square(60, true), square(100, true), options({ height: 50 }));
    // The same facets, looking out the same ways; only the side it starts on follows the drawing.
    const looks = (layout: LoftLayout) => [...new Set(planes(layout).map(plane => `${plane.n.x.toFixed(9)} ${plane.n.y.toFixed(9)}`.replace(/-0\.000000000/g, '0.000000000')))].sort();
    expect(looks(other)).toEqual(looks(one));
  });

  it("fans a square's corner out to the quarter circle it faces: the corner rounded, a facet at every step", () => {
    const layout = LoftPlan.layout(square(100), circle(30), options({ facets: 6 }));
    expect(layout.rounded).toBe(true);
    // Five facets inside each corner, four sides, one of them twice.
    expect(planes(layout)).toHaveLength(5 + 4 * 5);
    expect(rolled(layout)).toHaveLength(0);
    // Each facet touches the rounded corner and the circle where both run its way: 15° apart.
    const steps = planes(layout).slice(0, 7).map(plane => plane.tau);
    steps.slice(1).forEach((tau, at) => expect(tau - steps[at]).toBeCloseTo(rad(15), 12));
    const facet = planes(layout)[1];
    expect(Math.hypot(facet.pb.x, facet.pb.y)).toBeCloseTo(30, 12);
    expect(Math.hypot(facet.pa.x - 48, facet.pa.y + 48)).toBeCloseTo(2, 12);
    // The facet's plane holds the direction both run in there.
    expect(Vec.dot(facet.n, facet.d)).toBeCloseTo(0, 12);
    expect(Vec.dot(facet.n, Vec.sub(facet.pb, facet.pa))).toBeCloseTo(0, 12);
  });

  it("takes the number of bends from the tolerance when no count is given", () => {
    // A facet may stand 0.1 off a circle of radius 30: steps of 2·acos(30 / 30.1) = 9.35°, ten to a quarter.
    const layout = LoftPlan.layout(square(100), circle(30), options());
    expect(planes(layout)).toHaveLength(5 + 4 * 9);
  });

  it("facets a circle facing a circle from the rip: as many facets as bends plus one", () => {
    const layout = LoftPlan.layout(circle(50), circle(30), options({ facets: 12 }));
    expect(planes(layout)).toHaveLength(12);
    expect(layout.rip!.x).toBeCloseTo(50, 12);
    expect(layout.rip!.y).toBeCloseTo(0, 12);
    // The facets start half a step from the rip.
    expect(planes(layout)[0].tau - rad(90)).toBeCloseTo(rad(15), 12);
  });

  it("keeps two circles on one axis smooth when rolled, open by the gap where the cone is narrowest", () => {
    const layout = LoftPlan.layout(circle(50), circle(30), options({ rolled: true }));
    expect(planes(layout)).toHaveLength(0);
    const [cone] = rolled(layout);
    expect(cone.radiusA).toBe(50);
    expect(cone.radiusB).toBe(30);
    expect(Math.abs(cone.tau1 - cone.tau0)).toBeCloseTo(2 * Math.PI - 0.1 / 30, 12);
    expect(layout.warnings).toEqual([]);
  });

  it("facets circles on two axes even when rolled is asked, and says so", () => {
    const layout = LoftPlan.layout(circle(50), circle(30, { x: 5, y: 0 }), options({ rolled: true, facets: 8 }));
    expect(rolled(layout)).toHaveLength(0);
    expect(planes(layout)).toHaveLength(8);
    expect(layout.warnings).toEqual(["loftedFlange: a curved region is neither a cone nor a cylinder, so it stays faceted."]);
  });

  it("splits the sheet at the point of the first profile nearest the rip", () => {
    const layout = LoftPlan.layout(square(60), square(100), options({ height: 50, rip: { x: 40, y: 12 } }));
    expect(layout.rip).toEqual({ x: 30, y: 12 });
    expect(planes(layout)[0].n.x).toBeGreaterThan(0.9);
  });

  it("refuses profiles that cannot face each other", () => {
    const line: LoftProfile = { closed: false, pieces: [{ kind: 'line', from: { x: 0, y: 0 }, to: { x: 50, y: 0 } }] };
    const corner: LoftProfile = {
      closed: false,
      pieces: [{ kind: 'line', from: { x: 0, y: 0 }, to: { x: 50, y: 0 } }, { kind: 'line', from: { x: 50, y: 0 }, to: { x: 50, y: 50 } }],
    };
    expect(() => LoftPlan.layout(square(60), line, options())).toThrow("Both profiles must be open, or both closed.");
    expect(() => LoftPlan.layout(corner, line, options())).toThrow("The profiles do not turn the same way.");
    const dented: LoftProfile = {
      closed: true,
      pieces: [[0, 0], [60, 0], [60, 20], [20, 20], [20, 60], [0, 60]].map(([x, y], at, all): LoftPiece => ({
        kind: 'line', from: { x, y }, to: { x: all[(at + 1) % all.length][0], y: all[(at + 1) % all.length][1] },
      })),
    };
    expect(() => LoftPlan.layout(dented, dented, options())).toThrow("A closed profile must bulge outward everywhere.");
  });

  it("refuses a side too short for the bends at its corners", () => {
    expect(() => LoftPlan.layout(square(3), circle(30), options({ facets: 4 }))).toThrow("too short for the bends at its corners");
  });
});
