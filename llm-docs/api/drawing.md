---
id: api/drawing
title: drawing(name, callback)
summary: Declares a technical drawing in a *.drawing.js file — a named, lazy body of sheet(), view(), projectedView(), sectionView(), detailView(), auxiliaryView(), dimension, centerline and note statements that renders as sheets of paper with dimensioned views of a part on them. Exported from the top level of its file; one drawing per file. Imported from fluidcad/drawing, not fluidcad/core.
tags: [api, drawing, sheet, view, technical drawing, 2d]
symbols: [drawing]
seeAlso: [api/sheet, api/view, api/section-view, api/detail-view, api/auxiliary-view, api/view-reference, api/drawing-dimension, api/centerline, api/note, concepts/drawings, api/part, concepts/assemblies]
---

# drawing

Imported from `fluidcad/drawing` (its own module, not `fluidcad/core`).
Written at the top level of a `*.drawing.js` file, and exported.

```ts
drawing(name: string, callback: () => unknown): Drawing
```

- `name`: the drawing's name. The title block states it.
- `callback`: the body. Only the statements of `fluidcad/drawing` belong in
  it — `sheet()`, `view()`, `projectedView()`, `sectionView()`,
  `detailView()`, `auxiliaryView()`, `dimension()`, `diameter()`,
  `radius()`, `angle()`, `centerline()`, `centerMark()`, `note()` — plus
  plain JavaScript and the filters of `fluidcad/filters` a reference takes.

The definition is lazy: nothing runs until the file renders. Rendering the
file runs the body and shows its sheets in place of a model.

```js
// bracket.drawing.js
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const bracketDrawing = drawing('Bracket', () => {
  sheet('A3', { standard: 'iso' });                       // landscape, first angle
  const front = view(bracket, 'front').at(120, 170).scale(1, 1);
  projectedView(front, 'below');                          // the top view, lined up under it
  projectedView(front, 'right');                          // the left view
  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);
});
```

`bracket` is a `part()` definition exported by `bracket.part.js`
([[api/part]]).

## Rules

- **One drawing per file.** A second `drawing()` that runs is the file's
  error: "a *.drawing.js file holds one drawing, and this one already
  renders 'One'". Add a `sheet()` to the first, or use another file.
- **Export it.** A drawing declared and not exported is the file's error:
  "drawing('Loose') is defined but never rendered — export it".
- **No modelling here.** `sketch`, `extrude` and the other part statements
  are refused in a drawing file ("part-design only and cannot be used in a
  *.drawing.js file"), and so is `unit()` ("unit() is not allowed in drawing
  files"): a sheet is in paper millimetres, and each part is drawn in its
  own file's unit.
- **Drawing statements stay here.** `sheet()`, `view()`,
  `projectedView()` and the annotation statements outside a `*.drawing.js` file throw "can only be used in
  *.drawing.js files"; outside a `drawing()` body they throw "is written
  inside a drawing's body".
- A drawing with no `sheet()` renders as an empty drawing.
- `drawing()` with a name that is no non-empty string, or no callback,
  throws.

Sheets: [[api/sheet]]. Views: [[api/view]]. Dimensions:
[[api/drawing-dimension]], and how they name the part's geometry:
[[api/view-reference]]. Centerlines and center marks: [[api/centerline]].
Notes: [[api/note]]. Checking and exporting a
drawing, and what drawings cannot do yet: [[concepts/drawings]].
