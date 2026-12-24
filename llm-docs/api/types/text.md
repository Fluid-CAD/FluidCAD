---
id: api/types/text
title: Text
summary: "The Text type. Extends ExtrudableGeometry; adds 13 methods."
tags: [api, type, interface]
symbols: [Text, IText]
seeAlso: [api/types/extrudable-geometry]
---
# Text

```ts
interface Text extends ExtrudableGeometry {
  size(value: number): this;
  at(position: [number, number]): this;
  anchor(): Vertex;
  font(name: string, options?: FontOptions): this;
  weight(value: string | number): this;
  bold(): this;
  italic(value?: boolean): this;
  align(value: "left" | "right" | "start" | "end" | "center" | "space-between" | "space-around"): this;
  lineSpacing(value: number): this;
  letterSpacing(value: number): this;
  offset(value: number): this;
  flip(value?: boolean): this;
  startAt(distance: number): this;
}
```

Extends [[api/types/extrudable-geometry]].

## Methods

### `size()`

Sets the text height (em size) in model units. Default 10.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `number` | The em size. |

### `at()`

Places the text anchor at an explicit local position. Default: the
sketch plane origin. Not applicable to text following a path.

| Parameter | Type | Description |
| --- | --- | --- |
| `position` | `[number, number]` | The anchor point in sketch coordinates. |

### `anchor()`

Returns the anchor point — a solver point entity constraints can
target, so the solve positions the text. Not applicable to text
following a path.

**Returns**: [[api/types/vertex]].

### `font()`

Sets the font. A name without a font extension (e.g. `"Arial"`) is a
family: the one a font file in the project's `fonts/` folder has, else a
system font (in the browser, one FluidCAD comes with). A family that is
not there is replaced by the closest one, with a warning on the text. A
value ending in `.ttf`/`.otf`/`.ttc`/`.woff` (e.g.
`"fonts/Brand.ttf"`) is loaded as a file relative to the project — or, in
an installed package's file, to the package, which ships it. When
omitted, a default system font is used.

| Parameter | Type | Description |
| --- | --- | --- |
| `name` | `string` | A family name or a relative font file path. |
| `options` | `FontOptions` | Optional `{ from: 'project' }`: read the font file from the project that uses the package, for a name the model passes in. *(optional)* |

### `weight()`

Sets the font weight: a number (100–900) or a name such as `"regular"`,
`"medium"`, or `"bold"`. Resolves to the matching face (or the wght axis of a
variable font).

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `string` \| `number` | The weight as a number or name. |

### `bold()`

Shortcut for `weight(700)`.

### `italic()`

Renders the italic/oblique face of the font.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `boolean` | Whether to use italic (defaults to true). *(optional)* |

### `align()`

Horizontal alignment of the text. For straight text it is relative to the
origin point; for text along a path it positions the run against the
path: `"start"` begins at the path's start, `"center"` centers on the
midpoint, `"end"` finishes at the path's end, `"space-between"` justifies
the glyphs evenly across the whole path, and `"space-around"` spreads
them with half a gap before the first glyph and after the last, like the
CSS flexbox value (both path text only). `"left"` and `"right"` are
synonyms of `"start"` and `"end"`.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `"left"` \| `"right"` \| `"start"` \| `"end"` \| `"center"` \| `"space-between"` \| `"space-around"` | `"left"`/`"start"` (default), `"center"`, `"right"`/`"end"`, `"space-between"`, or `"space-around"`. |

### `lineSpacing()`

Line-height multiplier for multi-line text (newlines in the string).

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `number` | Multiplier on the font's natural line height (default 1). |

### `letterSpacing()`

Extra spacing added between glyphs, in model units (default 0).

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `number` | The additional advance per glyph. |

### `offset()`

Shifts the baseline perpendicular to the path, in model units: positive
values move the text toward its "up" side, negative below the path.
Only applies to text following a path (`text(string, path)`).

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `number` | The perpendicular baseline shift. |

### `flip()`

Mirrors the text to the other side of the path, reversing the reading
direction. On a closed path (circle, loop) text sits on the outside by
default — `.flip()` moves it inside. On an open path it mirrors the text
below the curve. Only applies to text following a path.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `boolean` | Whether to flip (defaults to true). *(optional)* |

### `startAt()`

Shifts where the text starts along the path, as an arc-length distance
from the path's start (combines with `align()`). On a closed path the
text wraps around. Only applies to text following a path.

| Parameter | Type | Description |
| --- | --- | --- |
| `distance` | `number` | The arc-length shift in model units. |

## Inherited

From [[api/types/geometry]]: `guide()`, `edge()`, `start()`, `end()`

From [[api/types/scene-object]]: `name()`
