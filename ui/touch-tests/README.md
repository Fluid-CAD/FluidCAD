# Touch and pen tests

The built workspace page (`ui/dist`) behind a built server (`server/dist`), driven in Chromium by an emulated finger, an emulated hovering pen and a mouse. This is phase 0 of `reports/FluidCAD touch and pen usability.md`: it turns the live tester's observations into assertions, so that every later phase can be checked.

It is a folder of its own beside `ui/tests` because it tests the same thing those do, the UI, but against the built page in a real browser. `web/browser-tests` is the other browser suite; it tests the page that has no server (`web/dist`), and its helpers are about that build.

## Before running

The suite runs whatever is built. It builds nothing, so a stale build gives a stale answer.

| What | Refreshed by |
|---|---|
| `ui/dist` (the page under test) | `npm run build:ui` |
| `server/dist` | `npm run build:lib && npm run build:server` |
| Playwright 1.58.0 | `npm ci` in `ui/touch-tests` |
| Chromium for it | `npx playwright install chromium` in `ui/touch-tests` |

## Running

From the repository root:

```bash
npm run test:touch                 # everything
npm run test:touch:baselines       # the two baseline groups: these must always pass
npm run test:touch:phase1          # phase 1's acceptance tests
npm run test:touch:phase2          # phase 2's acceptance tests
npm run test:touch:phase3          # phase 3's acceptance tests
npm run test:touch:phase4          # phase 4's acceptance tests
npm run test:touch:flagged         # what the phases' authors flagged as never seen in the built app
npm run test:touch -- tablet-mode  # tablet mode: the docked tree, the constraint bar, the numpad, the circles
npm run test:touch -- -t "slides the model about 100 px"    # one test, by a part of its name
npm run test:touch -- touch-baselines -t "with a pen"       # one file, one group
```

A run starts one server on a free port (never 3200) over a scratch workspace in `.verify-tmp/touch-tests-<pid>/`, and stops it by its process id at the end. A killed run leaves that folder behind with a `server.pid` in it. A failed test leaves a picture of its page in `ui/touch-tests/out/`.

### What a run costs

Chromium draws WebGL in software here, on every core it can see, so the run caps itself before it starts anything: low priority (nice 15), and pinned to 4 cores with `taskset` on Linux. The server, the test workers and the browser inherit both. One browser with one page is open at a time, and the files take turns.

```bash
TOUCH_TEST_CPUS=2 npm run test:touch     # fewer cores; a number at or above the machine's count leaves the run unpinned
```

The whole suite is 210 tests. Split over four runs side by side, each on 5 cores of its own, it took 9 minutes (2026-12-26); an earlier run of 171 tests used 2.4 cores on average, 3.6 at its peak (both on a 20-core machine). The two baseline groups alone take about 6 minutes. While working on one thing, run one test or one file, not the suite.

On a machine that is busy with something else, a step can still come too early for a page that is slow. The failure's picture shows what was on screen. Run that test again on its own before calling it a failure. Two causes are dealt with: a tap whose lift the page hears late stays a tap (`hold-timer.ts`), and the finger and the pen here lift on time however long the page takes to answer the landing; and a test starts only once Undo is enabled, which is when the code editor, the last thing to load, has stopped holding the page up.

## What is emulated, and what is not

| Pointer | How | What the page sees |
|---|---|---|
| Finger | CDP `Input.dispatchTouchEvent` | `pointerType: 'touch'`, touch events, and the mouse events Chromium adds after a clean tap |
| Pen that hovers | CDP `Input.dispatchMouseEvent` typed `pen` | `pointerType: 'pen'` with hover and a full mouse stream; the barrel button is button 2 |
| Mouse | Playwright's own | the regression baseline |

Every page opens in the **compact** density, on the tablet as on the desk. Left to itself (the Auto setting) the page takes the comfortable density on any device with a touch screen: 44 px buttons, taller rows, a constraint bar that holds only what the picks allow, a feature tree that is closed until it is asked for and docks beside the scene, and so every control at another place and size than the baselines were measured at. `Workbench.open` pins it twice: through the saved preference (`uiDensity`, which has the last word when the page loads its preferences) and through the page's own storage (`fluidcad-density`, the only pin a `server/dist` built before the setting honours). A test of the touch density, and the size census under it, pass `{ density: 'comfortable' }` to `open` (`'auto'` for the setting a new user has); `bench.density()` reads what `<html data-density>` says.

The tablet is a 1180x820 screen at pixel ratio 1 that reports `(pointer: coarse)` and `(hover: none)`. A real tablet's ratio is 2, and the evidence was recorded at 2; the suite gives the same results at 1 and draws a quarter of the pixels, and a test that is about the ratio passes `{ deviceScaleFactor: 2 }` to `open`. Chromium runs in the new headless mode with software WebGL, because the default headless shell has no swipe back: the swipe tests would pass there for the wrong reason.

The emulation is close to Chrome on Android and to Chromium on a Windows touch screen. It is not iPadOS Safari. It sends no `contextmenu` for a long press and starts no HTML5 drag from touch. There is no on-screen keyboard, no palm, and no pen without hover (Apple Pencil on older iPads). Those are the probe page's to answer, below.

## The groups

**`mouse-baselines.test.ts`** (33 tests) is the mouse as it works today: turning, sliding and zooming the view (a right drag slides the model twice as far as the cursor goes, which is the mouse's to keep), Fit, the view sphere, face, edge and rim selection, the 4 px reach of an edge, a plain click replacing and Ctrl+click adding, the selection menu, starting a sketch, a line with its rubber band and size field between the clicks, rectangle and circle, sketch picks and their 9 px reach, dragging a line's end, a dimension, Delete and Finish Sketch, Extrude, Fillet, History rows, the rollback handle and the code pane's edge. These pass today and must pass after every phase.

**`touch-baselines.test.ts`** (42 tests) is what a finger and a pen do today: the finger's half of the list above (32 tests), and a hovering pen's (10 tests), which gets the hover highlight, the rubber band and the size field as the mouse does. These pass today and must keep passing.

Four of them changed with phase 3, because the app did. A value field opened for a finger or a pen is a readout now: it shows its value and takes no focus, and a tap on it gives it the focus and opens the app's own numpad under it. The field says `inputmode="none"` meanwhile, so the device's keyboard stays down until the numpad's keyboard key is pressed. So the pen's line test reads the size off the readout where it looked for a focused field, and the finger's dimension test taps the value, has the numpad come up, types (with a hardware keyboard, which works beside the numpad), and presses the field's own check mark where it typed into a field that had the focus and pressed Enter. The numpad's own keys are pressed in `tablet-mode-acceptance.test.ts`. The two rectangle tests are as they were and pass again: the height's readout used to open over the corner the finger had just tapped, so the third tap, "the same spot again", landed on the readout's cancel button; it is anchored by the finger now.

Most of the rest is what the live run found already working. Four tests are what phase 1 made true, in the place of what the live run saw: a second tap adds to the selection (it replaced it), a tap on a selected face takes it back out, a finger takes an edge from up to 12 px away and a pen from up to 8 (5 px off took the face beside it), and two fingers slide the model as far as they travel (it went twice as far). One is what phase 2 made true: a finger resting on a face for a second opens the selection menu and selects nothing (it selected the face, on the late click the browser sent at the lift). A pen drag turning the view, which the live run saw, is in `phase2-acceptance.test.ts`, with the slop it now waits for.

**`phase1-acceptance.test.ts`** (19 tests) is phase 1's verification paragraph as assertions. Every one fails against a build from before phase 1:

| Test | What it finds today |
|---|---|
| does not zoom the page when two fingers spread on the History panel | `visualViewport.scale` goes to 5 |
| does not zoom the page when two fingers spread on the toolbar or on the top bar | scale 1.24 on the toolbar (the top bar gave 1.41 in the live run) |
| stays in the app when a finger swipes right on the toolbar | the tab goes back to `about:blank` |
| scrolls the toolbar with a swipe: left to reach the hidden tools, right to come back | the strip does not move |
| changes nothing when a finger swipes right on the top bar | the tab goes back to `about:blank` |
| narrows the code pane by about 100 px with a 100 px drag of its edge | 20 px, then the browser cancels the pointer |
| opens Rename, Edit feature, Breakpoint here and Remove from the dots on a feature's History row | the row has no button |
| shows the eye on a History row without a hover, where the device cannot hover | the eye's opacity is 0 |
| shows the sketch a feature used with a tap on that eye | the eye's opacity is 0 |
| keeps the face selected when an edge is tapped after it | the edge replaces the face |
| keeps the face selected when the pen taps an edge after it | the edge replaces the face |
| selects the edge when the finger lands 8 px beside it | the face beside the edge is selected |
| clears two selected faces with one tap on empty space | the second tap replaces the first face: two are never selected |
| adds a second sketch pick with a tap, and clears both with one tap on empty space | the second tap replaces the first pick |
| goes back to replacing when a mouse clicks after the taps, and says so in the hint | the taps replace, and the hint says "Ctrl+click" to a finger |
| scrolls the strip with a swipe along the tabs, and moves a tab only once a finger has rested on it | the swipe drags the tab it began on to another place |
| opens a tab's menu for a finger held on the tab, and keeps it open when the press lifts | nothing opens: the menu is a right click's, and the emulation sends no `contextmenu` for a held finger |
| opens a tab's menu for a pen held on the tab, and keeps it open when the press lifts | nothing opens for the held tip; only the barrel button's right click did |
| slides the model about 100 px when two fingers travel 100 px | the model moves about 200 px, as it does under the mouse |

**`phase2-acceptance.test.ts`** (13 tests) is phase 2's verification sentence as assertions: the 3D view reads pointer events, and the camera waits behind a gate. The second column is what the plan's evidence, or the code before phase 2, says each one found then; none of them was run against a build from before phase 2.

| Test | Before phase 2 |
|---|---|
| takes the edge from the finger's whole reach: on it, 8 px and 12 px beside it, and the face from 13 px | the same, since phase 1's stopgap; kept here as the tolerance table the plan names |
| leaves the camera exactly where it was when a tap slides 6 px, and still selects | the camera moved from [90, -25, 55] to [86.33, -26.49, 57.46] |
| turns the view, and selects nothing, once the finger has slid past its slop | a 12 px slide both turned the view and selected |
| lights the face under a resting finger before it lifts, and takes the light off when the press is taken away | nothing showed before the lift |
| leaves nothing lit on a face that a second tap has taken back out of the selection | predicted by the audit, never observed: the `mousemove` of the tap repaints the face in the hover colour |
| opens the selection menu for a finger held 600 ms on a face, with no contextmenu event; the lift neither selects nor turns the view | nothing opened; the face was selected at the lift |
| keeps a press held on empty space a press: nothing opens, and its lift still clears the selection | the same; kept as the other half of the rule above |
| starts a two-finger slide without a jump, and loses none of the travel to a dead zone | the travel was 1:1 since phase 1; the first finger's drift turned the view before the second landed |
| starts a pinch without a jump, and zooms from the first pixels the fingers spread | the same; kept so that the gate never grows a dead zone for two fingers |
| shows no pen mode button until a pen has touched the screen | there was no such button |
| after a pen has tapped, a finger's tap selects nothing and its drag still turns the view; the Pen mode button gives fingers their taps back | the finger's tap selected |
| a pen's tap that slides 6 px leaves the camera where it was, and its drag turns the view | the slide turned the view |
| opens the selection menu for a pen held still on a face, and the lift does not close it | nothing opened |

**`phase3-acceptance.test.ts`** (16 tests) is phase 3's verification sentence as assertions: the sketcher reads pointer events. The second column is what the plan's evidence, or the code before phase 3, says each one found then; none of them was run against a build from before phase 3.

| Test | Before phase 3 |
|---|---|
| with Line armed, a finger down and moving shows the rubber band, and the lift writes the line(...) statement | the drag slid the view and drew nothing |
| after a tapped start, a finger that presses, slides and lifts places the end: the band is over the start dot while it is down | a green start dot and nothing else until the committing tap |
| still draws a line with two taps | the same; kept so that taps stay click, move, click |
| draws a rectangle with one stroke from corner to corner, and a circle from its centre out | the drag slid the view |
| a second finger during a stroke places nothing, and the two fingers zoom | no stroke existed; kept so that two fingers always navigate |
| shows the keys of a keyboard as chips to a finger, and none to a mouse | Escape and Ctrl had no on-screen twin while drawing. (N, look straight at the sketch, was a chip here too; it is a circle under the view sphere now, in `tablet-mode-acceptance.test.ts`) |
| changes the polyline's segment mode with a tap on its badge | the badge took no pointer events; the mode was Space only |
| with Type size on, a finger-drawn line waits for its size, and the typed one ends up as a dimension | the size field got the focus and lost it inside the second tap |
| types the height of a tapped rectangle into the readout the second tap leaves open | the field focused itself; nothing confirmed it but Enter |
| dimensions a finger-drawn line: Dimension, a tap to place, a tap on the value, its check mark | worked with a hardware keyboard's Enter only |
| offers "Edit" for a dimension picked by its label (where the button stands is in `tablet-mode-acceptance.test.ts`) | a double click on the label was the one way in |
| two tapped lines enable Parallel | the same since phase 1's stopgap; the pick is hit-tested at the press now |
| lights the line under a resting finger before it lifts, and selects it at the lift | nothing showed before the lift |
| in pen mode a finger does not draw, and the pen does | the finger's taps placed points through the mouse events of a tap |
| a mouse draws a line with two clicks | the same: the short form of the mouse baseline |
| a hovering pen draws a line with two taps, and its drag slides the sketch and draws nothing | the same: a pen that hovers keeps the mouse's model |

**`phase4-acceptance.test.ts`** (39 tests) is phase 4's verification sentence as assertions: the size census under the comfortable density, and the three layouts. Every page in it is opened comfortable (`{ density: 'comfortable' }`), which no baseline is. The feature tree is closed on such a page, so a test about its rows or its column opens it first (`openTree`): with the tree closed there is nothing for the constraint bar or the status row to run into.

| Group | What it holds |
|---|---|
| which density a page takes (2) | Automatic is comfortable on the tablet and compact on the desk; Settings switches it at once (the tree closes, and has rows of a finger's size when it is opened), saves it (`uiDensity`), and a page loaded again is served with it |
| the size census (3) | no control with a side under 24 px; every primary control (toolbar tools, rail buttons, History row actions, dialog buttons, constraint buttons, a tab's close) 44 px where it is pressed, but the three listed by name with what they measure and why they were left (a pick's line number, 36 wide, and a History row's dots and eye, 36 wide in a 40 px row): a control that joins the list or leaves it fails the test until the list says so; and what only a finger or a pen is shown 44 px too: the on-screen keys, the numpad's fourteen, the two circles by the view sphere, and the coordinate pill's fields and buttons with the status chips beside it. The constraint bar shows only the buttons its picks allow, so it is measured under six sets of picks that between them show all fifteen. The census is taken once, by whichever of the three tests runs first |
| the layout at 1180x820, 1024x768 and 820x1180 (6 each) | a docked dialog clear of the status chips; with the feature tree open, the constraint bar at its widest (seven buttons, for two crossing lines) in one row, clear of the tree, the view sphere and the docked Sketch dialog; the armed tool's one row of chips clear of the status row, the dialog and the bar; the status row, coordinate pill included, inside the scene and clear of the tree; the page no wider than its window in a sketch; every toolbar tool reached by paging; the code pane docked at 1180 and laid over the scene at the two narrower sizes, where a tap on the scene closes it |
| a bar that wraps to two rows (1) | in a window 678 px wide with the tree open, the docked Sketch dialog starts 4 px under the bar, and all seven buttons keep their 44 px |
| the feature tree with build timings (1) | the column is 270 px wide then; the scene starts 50 px further right and the constraint bar, centred in what is left, 25; at its widest the bar is clear of the wider column too |
| the main flows, by finger and by pen (7 each) | the model where the compact density has it; select a face, an edge, a rim, add a face; draw a line and a rectangle; dimension; extrude; fillet; a History row's menu |

Four of its findings were bugs of the comfortable density and are fixed: a tooltip waiting under the last constraint button made the page 100 px wider than a tablet's screen in every sketch (`#fluidcad-viewer` clips now); a tab's enlarged close button reached 4 px past its tab, so the strip took itself for scrolled and laid its paging arrow over the button; where the constraint bar wraps to two rows its last 10 px lay under the top of the docked Sketch dialog (the dialog starts 4 px under the bar now); and on the upright tablet the coordinate pill started 17 px inside the History column's box (the column docks beside the scene now, and the status row is fitted into the scene that is left).

**`tablet-mode-acceptance.test.ts`** (28 tests) is what the app's own page does by itself under the comfortable density. How much room it takes, and how large its buttons are, is in `phase4-acceptance.test.ts`.

| Group | What it holds |
|---|---|
| the feature tree (2) | closed when the page opens and docked when its button on the rail is pressed: the scene's left edge moves from 48 to 268 px, the model stays whole and is picked where it is drawn, and closing gives the scene its width back; at the compact density it is open from the start and floats over a scene that keeps its width |
| the toolbar while the app loads (2) | with the code editor and the list of features held back, Undo, Redo and Draft are in their places, greyed, and no tool moves when they come to life; at both densities |
| the constraint bar (4) | Dimension alone while nothing is picked, Horizontal, Vertical, Dimension and Delete with a line picked; for each of six sets of picks the buttons that set allows, none of them greyed; a constraint applied from the button that came up; all fifteen at the compact density, greyed where the picks do not allow them |
| the circles by the view sphere (5) | Pen mode, there once a pen has been used: just left of the sphere with its centre level with the sphere's, in a sketch and in a part, with and without a dialog; it switches whether a finger picks; a finger that turns the view by the sphere's left ball and on across the button does not switch it, and one on the button's near edge turns nothing. The constraint bar at its widest ends short of the button, at 1180x820, at 820x1180 and there beside the open tree. Look straight at the sketch, for a finger and for a pen: under the sphere and left of the dialog; not there while Lock camera is on nor for a mouse, there once it is off, and it brings a turned view back to where it was |
| the popup beside a picked value (3) | "Edit" stands at the label of the dimension that was tapped, clear of it and of everything on the page, at 1180x820 and 820x1180: as picked, after a pan and a zoom, by the dialog, at the top edge, after an edit; the value input opens beside the label and under the toolbar; with the label off the scene, or dragged, there is no popup |
| the numpad of a value (5) | a value typed on its keys by a finger and by a pen reaches the file, with `inputmode="none"` on the field at every key; a second tap goes on behind the value and a long press does nothing, with no text selected for the system's menu to open on; its keyboard key is what asks for the device's keyboard, for an expression the pad has no keys for, and the pad can be had back |
| the status row beside the open tree (1) | at 820x1180, with the column at 220 px and at 270: the whole row and every control in it inside the scene with a tool armed, with its coordinates typed into, and with P up beside a new name |
| a tap with two fingers (6) | one step of Undo and a notice that says so: an extrude, a line with the Line tool armed (no point placed), a dimension with the first finger on the line it measures, a block moved by a finger, with pen mode off and on; the view and the selection stay as they were, and with nothing left to undo it says nothing. A pinch, a slide of two fingers, two fingers that rest and a finger held still undo nothing |

**`flagged-acceptance.test.ts`** (16 tests) is what the phases' authors unit-tested module by module and flagged as never seen in the built app.

| Group | What it holds |
|---|---|
| the sketcher (4) | Trim and Split by finger: the press shows the cut, a slide moves it, the lift cuts once, a lift off every edge cuts nothing; a dimension placed by a mouse leaves the camera free (no button taken for held, wheel and drag at once, the render loop back to rest); a tapped readout opens clear of the finger and inside the scene under the comfortable density, and so does the numpad a tap on it brings, whose keys type the value |
| the 3D view (1) | a press held where no menu is offered stays a press |
| pen mode and the drawing buffer (5) | pen mode kept across a reload as it was switched, off or on (the button is named "Pen mode" either way, and `aria-pressed` says which); a finger landing as the pen lifts ignored, a later one turning the view; no sketch drag by a finger in pen mode; the desk at its own pixel ratio and at `?pixelRatioCap=1`; a 3x tablet held to 2 |
| an assembly by finger (6) | a tap selects a face and stands the move handle with its Snap chip (none for a mouse); one finger on a block moves the block, two move the view; in pen mode a finger moves no block; a press held during mate picking opens no menu and picks as a tap does |

## Writing a test

A test opens its own page, so it starts from the default view, an empty selection and default preferences:

```ts
const open = useWorkbenches();                       // once in a describe

it('selects the face that is tapped', async () => {
  const bench = await open('tablet', BOX);           // or 'desk'; the model is on screen when this returns
  await bench.finger.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
  await eventually(() => bench.selection()).toEqual(['Plane', 'Area', '3685.84 mm²']);
});
```

| File | What it holds |
|---|---|
| `pointers.ts` | `Finger`: `tap`, `driftingTap`, `doubleTap`, `longPress`, `drag`, `twoFingerTap`, `twoFingerPan`, `pinch`, `twoFingers`, and `down` / `move` / `up` / `cancel` for a look at the page mid-gesture. `Pen`: `hover`, `hoverPath`, `tap`, `doubleTap`, `longPress`, `drag`, `barrelClick`. `Mouse`: `move`, `click` (button, modifiers), `doubleTap`, `drag`, `wheel`. All three are a `Pointer` (`tap`, `doubleTap`, `drag`), so one body runs with each |
| `workbench.ts` | `Workbench.open`, then `loadModel`, `loadProject` (an assembly and its parts), `source`, `statements(/line\(/)`, `selection`, `selectionHint`, `openTabs` / `tabStrip` (the tabs, the active one and the ones a press has lifted), `camera`, `cameraAtRest`, `modelBounds`, `picture`, `pageScale`, `url`, `media`, `recordEvents` / `events`, `control` / `controlOnScreen` / `press`, `menuItems`, `popupMenu` (the open popup menu's box and row height), `historyRows` / `historyRow`, `tree` / `openTree` (the feature tree's column and the scene beside it), `resize`, `enabledConstraints` / `constraintButtons` (what the bar can do, and what it shows), `numpad` / `pressKeys`, `inSketch`, `picks`, `textFields`, `codePane` / `openCodePane`, `controlSizes` (the size census: each control's box, how much of the page takes a press for it, and whether it is scrolled out of its list), `density`, and `throughout` for "nothing happened" |
| `png.ts` | `modelBoundsIn`, `pickedLabelIn` and `changedPixels`, for what only the 3D view shows |
| `models.ts` | The models and where their faces, edges and sketch entities are on screen |
| `scenarios.ts` | What a user does that comes out the same with any pointer: the baselines' shared bodies. `typesTheValue` is the one that differs by pointer: a mouse's value field has the focus and Enter confirms it, a finger's and a pen's is a readout that is tapped (`opensTheNumpad`), typed into and confirmed with its check mark. `PICKS_FOR_EVERY_CONSTRAINT` and `picksTheSet` bring up every button of the constraint bar |
| `suite.ts` | `useWorkbenches`, `eventually`, `A_BEAT` |
| `app-server.ts`, `cpu-cap.ts`, `global-setup.ts` | The server on its scratch workspace, the run's CPU cap, and the checks that the builds are there |

Four rules keep the suite from flaking:

- **Wait on what the app shows.** `eventually(read)` polls a reading until it holds; `cameraAtRest()` waits for the view to stop easing; `Workbench.open` returns when the server says the page has drawn the scene. The sleeps inside a gesture are the gesture's own pace, not a wait.
- **A claim that nothing happened needs a window.** No event announces that a page did not zoom. `throughout(ms, read, holds)` reads for as long as the effect took when it did happen, and stops at the first reading that fails.
- **A tap follows a swipe by 600 ms or more.** Chromium drops a tap that lands within about 300 to 450 ms of a swipe's lift on an element whose `touch-action` is restricted.
- **Coordinates come from `models.ts`.** They hold for the default view at 1180x820, with the feature tree closed where it docks (the comfortable density): opened, everything in the scene is half the column's width further right. The first test of each baseline file checks the model's outline against them, so a view that moved fails there, with the offset, and not as thirty wrong selections.

Three readings have limits worth knowing. `camera().target` is always the origin in today's build, whatever the view looks at, so tests compare `position` and `modelBounds()`. `modelBounds()` finds the model by the colour of its faces in the dark theme. And in the default view at the compact density the box's left side starts about 11 px under the History panel, so `modelBounds().left` says less than the model moved when it slides right: the tests that measure a slide read `right`.

## The probe page

`probe/probe.html` is one self-contained page for a real tablet. It logs every pointer, mouse, touch, click, double click, context menu, drag, focus, input and viewport event with its `pointerType`, `pointerId`, `isPrimary`, `button`, `buttons`, `pressure`, tilt, twist, contact size and timing. It has a pad whose `touch-action` can be switched, the page's own `touch-action` and `overscroll-behavior`, three fields (text, numeric, and a 14 px one), draggable rows, and at its top the questions of the plan's table "What only real tablets can settle". It is not part of any build.

```bash
npm run probe:touch        # prints http://<this machine's address>:4310/
```

Open the printed address on a tablet on the same network. "Send to the computer" saves the log, the ticked questions and the device note under `ui/touch-tests/out/probe-logs/`; "Copy log" and "Download" work without the server. `PROBE_PORT` changes the port. The server answers anyone on the network for as long as it runs, so stop it with Ctrl+C after the sitting.
