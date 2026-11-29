import { describe, expect, it } from 'vitest';
import { Color, DoubleSide } from 'three';
import { EntityGeometry } from '../src/meshes/entity-geometry';

// The tint drawn over a picked or hovered face. A solid shows only the
// front of its faces, but a surface shows both sides, and a face of one is
// as often picked from behind: the tint is two-sided like the face under
// it, where a front-only tint left such a pick with nothing to show for it.

describe('EntityGeometry.faceOverlayMaterial', () => {
  it('tints a face from both sides, in front of the face and without writing depth', () => {
    const color = new Color('#ffcc00');
    const material = EntityGeometry.faceOverlayMaterial(color);
    expect(material.side).toBe(DoubleSide);
    expect(material.color.getHexString()).toBe('ffcc00');
    expect(material.depthWrite).toBe(false);
    expect(material.polygonOffset).toBe(true);
    expect(material.polygonOffsetFactor).toBeLessThan(0);
    expect(material.polygonOffsetUnits).toBeLessThan(0);
  });
});
