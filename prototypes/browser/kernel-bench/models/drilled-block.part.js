// Boolean-heavy: a 160 x 160 x 60 block drilled through along all three axes,
// 25 + 10 + 10 holes that intersect inside it, then 9 bosses fused on top one
// feature at a time.
import { sketch, plane, line, circle, extrude, cut } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

const S = 160;
const H = 60;
const corners = [[0, 0], [S, 0], [S, S], [0, S]];
sketch('xy', () => {
  const lines = corners.map((p, i) => line(p, corners[(i + 1) % 4]));
  lines.forEach((l, i) => {
    coincident(l.end(), lines[(i + 1) % 4].start());
    fix(l.start(), corners[i]);
  });
});
extrude(H);

const at = (n, i) => (S / n) * (i + 0.5);
sketch(plane('xy', { offset: H }), () => {
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      circle([at(5, i), at(5, j)], 8);
    }
  }
});
cut(H);
sketch(plane('xz', { offset: -S }), () => {
  for (let i = 0; i < 5; i++) {
    for (const z of [18, 42]) {
      circle([at(5, i), z], 7);
    }
  }
});
cut(S);
sketch(plane('yz', { offset: S }), () => {
  for (let i = 0; i < 5; i++) {
    for (const z of [18, 42]) {
      circle([at(5, i), z], 6);
    }
  }
});
cut(S);
for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 3; j++) {
    sketch(plane('xy', { offset: H }), () => {
      circle([32 + i * 32, 32 + j * 32], 10);
    });
    extrude(8);
  }
}
