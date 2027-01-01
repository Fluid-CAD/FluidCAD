---
id: api/note
title: "note(text)"
summary: "Writes a note on the current sheet of a *.drawing.js file, imported from fluidcad/drawing. .at(x, y) places its first line's start in paper millimetres from the sheet's bottom-left corner; a line feed in the text starts a new line; .leader(ref) points it at geometry of a view with an arrowhead (a dot on a face seen from the front). A note with a leader whose reference names nothing is dangling, like a dimension."
tags: [api, drawing, note, text, leader, annotation, callout]
symbols: [note]
seeAlso: [api/view-reference, api/drawing-dimension, api/centerline, api/sheet, concepts/drawings]
---

# note

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after a
`sheet()`.

```ts
note(text): Note
  .at(x, y)          // where the first line starts, on its baseline: paper mm from the sheet's bottom-left corner
  .leader(ref)       // points the note at geometry of a view on the same sheet
  .name(label)       // the row's name; default "Note 1"
```

```js
note('BREAK ALL EDGES\n0.5 MAX').at(30, 40).name('General');          // two lines, no leader
note('RAMP MACHINED').leader(top.exposed('ramp')).name('Finish');      // placed outside the view it points into
note('DRILL THROUGH\n2 PLACES').leader(top.feature('Holes').internalFaces(0)).at(150, 60);
```

- `text`: a non-empty string. `\n` starts a new line below. The text is
  written as given: nothing in it is measured, so a size typed into a note
  does not follow the part. State sizes with a dimension
  ([[api/drawing-dimension]]) and use its `.prefix()` / `.suffix()` for the
  words around the value.
- `.at(x, y)`: sheet coordinates, like a view's `.at()`. Left out: a note
  with a leader is put outside the view it points into, clear of what is
  written there; a note with neither starts in the top-left corner of the
  sheet's frame. Two notes with neither `.at()` nor `.leader()` would start
  at the same place: give each an `.at()`.
- `.leader(ref)`: a view reference ([[api/view-reference]]). The leader
  ends with an arrowhead on a point, on the middle of an edge, or on the
  rim of a circle or a hole; on a face seen from the front it ends with a
  dot on the face. The view must be on the note's sheet.

A note's text is set at the height of a dimension's value, the sheet's
`style.dimension.textHeight`; the level stretch of the leader beside the
text is `style.dimension.leaderLanding` ([[api/sheet]]).

## Errors

- A leader whose reference names nothing, or geometry its view does not
  show (`… is not visible in this view.`), leaves the note **dangling**:
  nothing is drawn for it and its row says why. A note without a leader
  always builds.
- `note(): takes the text to write — note('BREAK ALL EDGES'), with a line feed between lines.`
- `note(): .at(x, y) takes two numbers of millimetres on the sheet.`
- `note(): .leader() takes a reference to a view's model — note('DRILL').leader(top.feature('Bore').internalFaces()).`
- `note(): the leader's view is on another sheet — a note is written on the sheet of the view it points into.`
