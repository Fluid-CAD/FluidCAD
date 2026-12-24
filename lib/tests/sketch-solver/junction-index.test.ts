import { describe, expect, it, vi } from "vitest";
import { SketchSystem, end, entityRef, start } from "../../sketch-solver/index.js";

// A tangency compiles in its junction form when a coincident puts the two
// curves together. Every constraint is compiled as it is declared, so the
// index of all coincidents is built only for the kinds that ask for it: built
// each time, an outline of n segments costs n² to declare.
describe("the index of a sketch's coincidents", () => {
  const counted = () => vi.spyOn(SketchSystem.prototype as unknown as { junctions(): object }, "junctions");

  it("is not read to declare an outline of lines", () => {
    const index = counted();
    try {
      const sys = new SketchSystem();
      const lines = Array.from({ length: 50 }, (_, i) => sys.line(i, 0, i + 1, 0));
      for (let i = 1; i < lines.length; i++) {
        sys.constrain({ kind: "coincident", a: end(lines[i - 1]), b: start(lines[i]) });
        sys.constrain({ kind: "distance", a: start(lines[i]), b: end(lines[i]), value: 1 });
      }
      expect(index).not.toHaveBeenCalled();
    } finally {
      index.mockRestore();
    }
  });

  it("is read once for a tangency, and has the coincidents declared until then", () => {
    const rowsOf = (joined: boolean) => {
      const sys = new SketchSystem();
      const line = sys.line(0, 0, 10, 0);
      const arc = sys.arc(10, 5, 10, 0, 15, 5);
      if (joined) {
        sys.constrain({ kind: "coincident", a: end(line), b: start(arc) });
      }
      const index = counted();
      try {
        sys.constrain({ kind: "tangent", a: entityRef(line), b: entityRef(arc) });
        expect(index).toHaveBeenCalledTimes(1);
      } finally {
        index.mockRestore();
      }
      const { rows, rowConstraint } = sys.compiled();
      return rows.filter((_, row) => rowConstraint[row] === rowConstraint.at(-1)).map((row) => row.params.join());
    };
    expect(rowsOf(true)).not.toEqual(rowsOf(false));
  });
});
