---
id: api/text
title: text(string) / text(string, path)
summary: Renders a text string as sketch geometry — glyph outlines that extrude, wrap, or follow a path like any other profile.
tags: [api, 2d, sketch]
symbols: [text]
seeAlso: [api/sketch, api/wrap, api/extrude, api/types/text]
---

# text

Imported from `fluidcad/core`.

```ts
text(text: string)                           // anchored at the sketch plane origin
text(text: string, path: SceneObject)        // glyphs laid out along a sketch path
```

Returns `Text` (an extrudable geometry). Glyph outlines become regular
sketch profiles: `extrude()` them for 3D text, `wrap()` them onto a
cylinder, or use them as cut profiles. The string anchors at the sketch
plane origin with the baseline along the local x axis — chain
`.at([x, y])` to place it elsewhere. When following a path, the path is
left in place; mark it `.guide()` to keep it out of extruded profiles.

Chain methods:

- `.at([x, y])` — anchor position in sketch coordinates (default the
  plane origin).
- `.anchor()` — the anchor as a solver point: constrain it
  (`coincident(t.anchor(), origin())`, `fix`, `distance`) like any
  other point so the text is fully constrained.

- `.size(height)` — cap height in mm (default 10).
- `.font(name)` / `.weight(400 | "bold")` / `.bold()` / `.italic()` —
  typeface selection; a family name is the font file of that family in the
  project's `fonts/` folder, else a system font (one that is not there is
  substituted, with a warning on the text), and a name
  ending in `.ttf`/`.otf`/`.ttc`/`.woff` is a font file relative to the
  project — in an installed package's file, to the package, which ships it
  (a missing one fails, naming the package). `.font(name, { from: 'project' })`
  reads the file from the project using the package, for a name that
  project passes in (see [[concepts/packages]]).
- `.align("left" | "center" | "right" | "start" | "end" | "space-between" | "space-around")` —
  alignment relative to the cursor, or along a path; `"space-between"` and
  `"space-around"` distribute glyphs over the whole path like the CSS
  flexbox values (path text only).
- `.lineSpacing(factor)` / `.letterSpacing(extra)` — multi-line and
  tracking control.
- Path layout only: `.offset(distance)` — shift glyphs off the path,
  `.flip()` — mirror to the other side, `.startAt(distance)` — arc-length
  start position.

## Example

```fluid.js
import { extrude, origin, sketch, text } from "fluidcad/core";
import { coincident } from "fluidcad/constraints";

sketch("xz", () => {
    const label = text("FluidCAD").size(14).bold();
    coincident(label.anchor(), origin());   // the anchor is the text's solver point
});
extrude(4);
```

See [[api/wrap]] for wrapping text onto cylinders and cones, and
[[api/types/text]] for the full chain-method reference.
