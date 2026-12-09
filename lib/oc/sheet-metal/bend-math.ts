/**
 * The arithmetic of one bend, from the K-factor alone. A bend turns a wall
 * through `angle` degrees (0 is flat, 90 an L) round an inside `radius` in a
 * sheet `thickness` thick; `kFactor` places the layer that keeps its length,
 * from 0 on the inside face to 1 on the outside face. Lengths are in
 * whatever unit the caller's are; nothing here reads the kernel.
 */
export class BendMath {
  /** The flat length of the bend region: the arc of the neutral layer. */
  static allowance(angle: number, radius: number, kFactor: number, thickness: number): number {
    BendMath.requireBend(angle, radius, thickness);
    return BendMath.radians(angle) * (radius + kFactor * thickness);
  }

  /**
   * The outside setback: from the corner the two outside faces would meet
   * at, were the bend sharp, back to where the bend starts. It has no value
   * at 180°, where those faces are parallel and meet nowhere.
   */
  static setback(angle: number, radius: number, thickness: number): number {
    BendMath.requireBend(angle, radius, thickness);
    if (angle >= 180) {
      throw new RangeError(`A bend of ${angle}° has no outside setback: its two walls never meet. The angle must be under 180°.`);
    }
    return (radius + thickness) * Math.tan(BendMath.radians(angle) / 2);
  }

  /**
   * The inside setback: from the corner the two inside faces would meet at,
   * were the bend sharp, back to where the bend starts. Like the outside
   * setback it has no value at 180°.
   */
  static insideSetback(angle: number, radius: number): number {
    if (!(angle >= 0) || !(radius >= 0)) {
      throw new RangeError(`A bend has an angle and a radius of 0 or more; got ${angle}° and ${radius}.`);
    }
    if (angle >= 180) {
      throw new RangeError(`A bend of ${angle}° has no inside setback: its two walls never meet. The angle must be under 180°.`);
    }
    return radius * Math.tan(BendMath.radians(angle) / 2);
  }

  /**
   * How much shorter the flat sheet is than its two legs measured to the
   * outside corner: twice the setback less the allowance.
   */
  static deduction(angle: number, radius: number, kFactor: number, thickness: number): number {
    return 2 * BendMath.setback(angle, radius, thickness) - BendMath.allowance(angle, radius, kFactor, thickness);
  }

  /** The flat length of two walls joined by one bend, each leg measured to the outside corner. */
  static flatLength(
    legA: number,
    legB: number,
    angle: number,
    radius: number,
    kFactor: number,
    thickness: number,
  ): number {
    return legA + legB - BendMath.deduction(angle, radius, kFactor, thickness);
  }

  private static radians(degrees: number): number {
    return degrees * Math.PI / 180;
  }

  private static requireBend(angle: number, radius: number, thickness: number): void {
    if (!(angle >= 0)) {
      throw new RangeError(`A bend angle is 0° or more; got ${angle}.`);
    }
    if (!(radius >= 0)) {
      throw new RangeError(`A bend radius is 0 or more; got ${radius}.`);
    }
    if (!(thickness > 0)) {
      throw new RangeError(`A sheet thickness is greater than 0; got ${thickness}.`);
    }
  }
}
