import { lastPointerKind } from '../input/pointer-kind';

/**
 * What the value editors over the scene — the size and dimension input, the
 * calibration distance, the coordinate pill — do for a hand that has no
 * keyboard under it: the confirm and cancel buttons, the size of the field,
 * and where the floating ones go. The on-screen numpad the two floating
 * inputs have is `value-keypad.ts`.
 *
 * Everything here is decided by the pointer in use (`pointerType`, through
 * `pointer-kind.ts`), never by a media query: a mouse comes with a keyboard
 * and its user is shown nothing new and nothing moved.
 */

/** Whether the pointer in use comes without a keyboard: a finger or a pen. */
export function keyboardless(): boolean {
  return lastPointerKind() !== 'mouse';
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export type EntryAction = 'confirm' | 'cancel' | 'open' | 'numpad';

const ICON_ATTRS = 'width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
/** What each button shows. */
export const ENTRY_ICONS: Record<EntryAction, string> = {
  confirm: `<svg ${ICON_ATTRS} stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`,
  cancel: `<svg ${ICON_ATTRS} stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  // A keyboard: the button that asks for one.
  open: `<svg ${ICON_ATTRS} stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/>`
    + '<path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
  // Back to the numbers, spelled as a keyboard's own key for them is.
  numpad: '<span class="text-xs font-semibold leading-none">123</span>',
};

/**
 * 32 px and no less under the compact density, whatever its tokens make of
 * `btn-sm`: these are pressed by a finger (the size of the chips in
 * `touch-chips.ts`). Under the comfortable density, 44 px, like every other
 * control a finger is given there: said outright too, so the two sizes are
 * read off one line. `touch-manipulation` keeps a quick second tap a tap.
 */
const ACTION_CLASS = 'btn btn-sm btn-square h-8 min-h-8 w-8 min-w-8 p-0 shrink-0 touch-manipulation '
  + 'comfortable:h-11 comfortable:min-h-11 comfortable:w-11 comfortable:min-w-11';

/**
 * One of an editor's on-screen keys, created hidden: its owner shows it while
 * a finger or a pen is the pointer in use.
 *
 * A press takes no focus — the field beside it keeps the caret and the
 * on-screen keyboard, exactly as the P toggle does it — so nothing a blur
 * does can run before the button's own click.
 */
export function createEntryButton(action: EntryAction, label: string, onPress: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.tabIndex = -1;
  button.className = `${ACTION_CLASS} ${action === 'confirm' ? 'btn-primary' : 'btn-ghost'} hidden`;
  button.innerHTML = ENTRY_ICONS[action];
  button.title = label;
  button.setAttribute('aria-label', label);
  button.dataset.entryAction = action;
  button.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  button.addEventListener('mouseup', (e) => e.stopPropagation());
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    onPress();
  });
  return button;
}

/**
 * The Escape a cancel button stands for, sent the way the key arrives: to
 * `target`, and on up to the window. The owners of these editors finish
 * their own half of a cancel from that keydown (a tool drops the shape it had
 * started, the gizmo ends its gesture), so the button reaches them too.
 */
export function sendEscape(target: EventTarget): void {
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
  }));
}

// ---------------------------------------------------------------------------
// The field
// ---------------------------------------------------------------------------

/** The font iOS Safari does not zoom the page for when a field takes focus. */
const TOUCH_FONT = 'text-[16px]';
/**
 * A field a finger can hit, and that reads as one: it is tapped to be
 * edited. As tall as the buttons beside it: 32 px, and 44 under the
 * comfortable density.
 */
const TOUCH_FIELD = ['h-8', 'comfortable:h-11', 'px-1.5', 'rounded', 'bg-base-content/5'];

/** The attributes of a field that takes numbers, names and expressions. */
export function setEntryAttributes(input: HTMLInputElement, enterKeyHint: 'done' | 'next' = 'done'): void {
  // Still `type="text"` and no `inputmode="decimal"`: the field takes
  // expressions and parameter names, and the iOS decimal keypad has no minus.
  // The floating inputs set `inputmode="none"` themselves while their own
  // numpad is what types (value-keypad.ts).
  input.setAttribute('enterkeyhint', enterKeyHint);
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
}

/**
 * Size a floating editor's field for the pointer in use. `mouseWidth` is the
 * width class the field has always had; `touchWidth` holds as many characters
 * at 16 px.
 */
export function sizeEntryField(input: HTMLInputElement, touch: boolean, mouseWidth: string, touchWidth: string): void {
  input.classList.toggle('text-sm', !touch);
  input.classList.toggle('bg-transparent', !touch);
  input.classList.toggle(mouseWidth, !touch);
  input.classList.toggle(TOUCH_FONT, touch);
  input.classList.toggle(touchWidth, touch);
  for (const name of TOUCH_FIELD) {
    input.classList.toggle(name, touch);
  }
}

/**
 * The font alone, for a field whose box and classes belong to someone else (a
 * dialog's): inline, so it holds whatever size class the dialog gave it.
 */
export function sizeEntryFont(input: HTMLInputElement, touch: boolean): void {
  input.style.fontSize = touch ? '16px' : '';
}

/**
 * A small toggle beside the field (the P of `param()`), grown to a finger's
 * size: 32 px, and 44 under the comfortable density, where a mouse's is 32.
 */
export function sizeEntryToggle(button: HTMLElement, touch: boolean): void {
  button.classList.toggle('w-5', !touch);
  button.classList.toggle('h-5', !touch);
  button.classList.toggle('w-8', touch);
  button.classList.toggle('h-8', touch);
  // One at a time: two `size-*` of the same variant would leave the size to
  // the order the stylesheet happens to list them in.
  button.classList.toggle('comfortable:size-8', !touch);
  button.classList.toggle('comfortable:size-11', touch);
}

/** Suggestion rows at least 32 px tall while a finger or a pen picks them, 44 under the comfortable density. */
export function sizeSuggestionRows(dropdown: HTMLElement, touch: boolean): void {
  dropdown.querySelectorAll('[data-idx]').forEach((row) => {
    row.classList.toggle('min-h-8', touch);
    row.classList.toggle('comfortable:min-h-11', touch);
  });
}

// ---------------------------------------------------------------------------
// Contact
// ---------------------------------------------------------------------------

export type ContactPoint = { x: number; y: number };

// The fingers and pens on the glass right now, and where. A floating editor
// follows a pointer that is down (it reads out what is being drawn) and waits
// for one that is not (it is about to be tapped); and it keeps clear of where
// the contact really is, which is not always the point its owner anchors it
// to (the gizmo's value sits by the gizmo, the finger on one of its arrows).
const contacts = new Map<number, ContactPoint>();
let contactsInstalled = false;

/**
 * How long the point a finger or a pen last left is still taken to be under
 * the hand, ms. A tap is answered at its lift or a moment after it (a round
 * trip to the server), when the list above is already empty; the hand has
 * not gone anywhere by then, and an editor that opens for the tap must not
 * open under it.
 */
export const LIFTED_CONTACT_MEMORY_MS = 1000;

/** Where a finger or a pen last left the glass, and when (`performance.now()`). */
let lifted: (ContactPoint & { at: number }) | null = null;

function rememberLift(pointerId: number): void {
  const contact = contacts.get(pointerId);
  if (contact) {
    lifted = { x: contact.x, y: contact.y, at: performance.now() };
    contacts.delete(pointerId);
  }
}

function installContactTracker(): void {
  if (contactsInstalled || typeof window === 'undefined') {
    return;
  }
  contactsInstalled = true;
  const options = { capture: true, passive: true } as const;
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') {
      return;
    }
    // A primary pointer lands on a glass nothing else is on: whatever is
    // still listed lifted without being heard (a handler further up stopped
    // its release). The list mends itself at the next press instead of
    // holding an editor away from a finger that left long ago.
    if (e.isPrimary) {
      contacts.clear();
    }
    contacts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }, options);
  window.addEventListener('pointermove', (e) => {
    const contact = contacts.get(e.pointerId);
    if (!contact) {
      return;
    }
    // A pen that moves with nothing pressed is above the glass again.
    if (e.buttons === 0 && e.pointerType === 'pen') {
      rememberLift(e.pointerId);
      return;
    }
    contact.x = e.clientX;
    contact.y = e.clientY;
  }, options);
  const lift = (e: PointerEvent) => {
    const contact = contacts.get(e.pointerId);
    // A lift says where it happened; a cancel may not.
    if (contact && e.type === 'pointerup') {
      contact.x = e.clientX;
      contact.y = e.clientY;
    }
    rememberLift(e.pointerId);
  };
  window.addEventListener('pointerup', lift, options);
  window.addEventListener('pointercancel', lift, options);
}

/** Whether a finger or a pen is on the glass. */
export function contactIsDown(): boolean {
  installContactTracker();
  return contacts.size > 0;
}

/** Where the fingers and pens on the glass are, client px. */
export function contactPoints(): ContactPoint[] {
  installContactTracker();
  return [...contacts.values()];
}

/**
 * {@link contactPoints}, and the point a finger or a pen left within the
 * last {@link LIFTED_CONTACT_MEMORY_MS}: where a hand is, or still is as far
 * as anyone can tell. What an editor that has just opened keeps clear of.
 */
export function recentContactPoints(now: number = performance.now()): ContactPoint[] {
  const points = contactPoints();
  if (lifted && now - lifted.at <= LIFTED_CONTACT_MEMORY_MS) {
    points.push({ x: lifted.x, y: lifted.y });
  }
  return points;
}

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------

export type Box = { left: number; top: number; right: number; bottom: number };
export type Placed = { left: number; top: number };

type Clearance = {
  /** From the contact point up to the editor's bottom edge. */
  above: number;
  /** From the contact point sideways to the editor's near edge. */
  side: number;
  /** From the contact point down to the editor's top edge. */
  below: number;
  /** No part of the editor comes nearer to the contact point than this. */
  keepOut: number;
};

/**
 * How far an editor stays from what points at it, CSS px. A fingertip covers
 * about 10 mm around its contact point and the finger lies below it; a pen
 * tip covers next to nothing, its barrel and the hand a little more.
 */
const CLEARANCE: Record<'touch' | 'pen', Clearance> = {
  touch: { above: 44, side: 48, below: 64, keepOut: 28 },
  pen: { above: 24, side: 24, below: 32, keepOut: 12 },
};

/** The editor stays this far inside the area it may use. */
const EDGE_MARGIN = 8;

/**
 * How far a pointer that is NOT down may be from the editor before the editor
 * comes after it. Inside it the editor stays where it is: an editor that kept
 * its offset from a hovering pen could never be reached by that pen.
 */
const LEASH_PX = 72;

function clamp(value: number, min: number, max: number): number {
  // A box wider than its bounds keeps its leading edge in view.
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

/** `(left, top)` moved the least that puts a `width` x `height` box inside `bounds`. */
export function clampIntoBounds(left: number, top: number, width: number, height: number, bounds: Box): Placed {
  return {
    left: clamp(left, bounds.left + EDGE_MARGIN, bounds.right - EDGE_MARGIN - width),
    top: clamp(top, bounds.top + EDGE_MARGIN, bounds.bottom - EDGE_MARGIN - height),
  };
}

function distanceToBox(x: number, y: number, at: Placed, width: number, height: number): number {
  const dx = Math.max(at.left - x, 0, x - (at.left + width));
  const dy = Math.max(at.top - y, 0, y - (at.top + height));
  return Math.hypot(dx, dy);
}

export type ContactPlacement = {
  /** The contact point, or the point an owner anchors the editor to. */
  x: number;
  y: number;
  /** The editor's box. */
  width: number;
  height: number;
  /** Where the editor may go, in the coordinates of `x` and `y`. */
  bounds: Box;
  kind: 'touch' | 'pen';
  /** Contacts elsewhere than (`x`, `y`) that the editor must not cover either. */
  avoid?: readonly ContactPoint[];
  /**
   * How much of the bottom of `bounds` something covers — the on-screen
   * keyboard. Optional: {@link visibleBounds} already leaves out what
   * `visualViewport` reports as covered.
   */
  bottomInset?: number;
};

/**
 * Where an editor goes to be read past the finger or the pen at (`x`, `y`):
 * above the contact point, which is where a hand never is; beside it when the
 * top edge leaves no room (on the side with more of it); below only when
 * nothing else fits. Always inside `bounds`, and never over the contact
 * point.
 */
export function placeClearOfContact(p: ContactPlacement): Placed {
  const { x, y, width, height } = p;
  const clear = CLEARANCE[p.kind];
  const bounds = p.bottomInset ? { ...p.bounds, bottom: p.bounds.bottom - p.bottomInset } : p.bounds;
  const onLeft = { left: x - clear.side - width, top: y - height / 2 };
  const onRight = { left: x + clear.side, top: y - height / 2 };
  const candidates: Placed[] = [
    { left: x - width / 2, top: y - clear.above - height },
    ...(x - bounds.left >= bounds.right - x ? [onLeft, onRight] : [onRight, onLeft]),
    { left: x - width / 2, top: y + clear.below },
  ];
  const contacts = [{ x, y }, ...(p.avoid ?? [])];
  let best = candidates[0];
  let bestDistance = -1;
  for (const candidate of candidates) {
    const placed = clampIntoBounds(candidate.left, candidate.top, width, height, bounds);
    const distance = Math.min(...contacts.map((at) => distanceToBox(at.x, at.y, placed, width, height)));
    if (distance >= clear.keepOut) {
      return placed;
    }
    if (distance > bestDistance) {
      best = placed;
      bestDistance = distance;
    }
  }
  // Bounds too small to clear the contact at all: as far from it as they allow.
  return best;
}

/**
 * {@link placeClearOfContact} for an editor that is already on screen at
 * `current`. A pointer that is down has the editor follow it. One that is not
 * — a pen above the glass, a finger that has lifted — leaves the editor
 * where it is while it stays within {@link LEASH_PX}, so the pointer can come
 * to the editor and tap it; past that the editor trails behind, or is placed
 * afresh where trailing would leave it under the hand.
 */
export function followContact(p: ContactPlacement & { current: Placed | null; pressed: boolean }): Placed {
  if (!p.current || p.pressed) {
    return placeClearOfContact(p);
  }
  const { x, y, width, height } = p;
  const bounds = p.bottomInset ? { ...p.bounds, bottom: p.bounds.bottom - p.bottomInset } : p.bounds;
  const current = clampIntoBounds(p.current.left, p.current.top, width, height, bounds);
  const distance = distanceToBox(x, y, current, width, height);
  if (distance <= LEASH_PX) {
    return current;
  }
  const nearestX = Math.max(current.left, Math.min(x, current.left + width));
  const nearestY = Math.max(current.top, Math.min(y, current.top + height));
  const pull = (distance - LEASH_PX) / distance;
  const trailed = clampIntoBounds(
    current.left + (x - nearestX) * pull, current.top + (y - nearestY) * pull, width, height, bounds,
  );
  return trailed.top + height <= y ? trailed : placeClearOfContact(p);
}

// What a later helper knows to be covered at the bottom of the window (the
// on-screen keyboard, where `visualViewport` does not say), and who re-places
// when the visible area changes.
let bottomInset = 0;
const boundsListeners = new Set<() => void>();

/**
 * Tell the value editors how many CSS px of the bottom of the window are
 * covered (the on-screen keyboard). Open editors move out from under it.
 */
export function setValueEntryBottomInset(px: number): void {
  const next = Math.max(0, px);
  if (next === bottomInset) {
    return;
  }
  bottomInset = next;
  for (const fn of [...boundsListeners]) {
    fn();
  }
}

/** The part of the window that can be seen, client px: the visual viewport, less the inset given. */
function visibleWindow(): Box {
  const viewport = window.visualViewport;
  const view = viewport
    ? {
      left: viewport.offsetLeft,
      top: viewport.offsetTop,
      right: viewport.offsetLeft + viewport.width,
      bottom: viewport.offsetTop + viewport.height,
    }
    : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  return { ...view, bottom: Math.min(view.bottom, window.innerHeight - bottomInset) };
}

/** The part of `container` that can be seen, client px. */
export function visibleBounds(container: Box): Box {
  const view = visibleWindow();
  // No box to speak of (not laid out yet): the window alone bounds the editor.
  if (container.right - container.left <= 0 || container.bottom - container.top <= 0) {
    return view;
  }
  return {
    left: Math.max(view.left, container.left),
    top: Math.max(view.top, container.top),
    right: Math.min(view.right, container.right),
    bottom: Math.min(view.bottom, container.bottom),
  };
}

/** How many px of the bottom of `container` cannot be seen (the keyboard is over them). */
export function coveredBottom(container: Box): number {
  return Math.max(0, container.bottom - visibleWindow().bottom);
}

/** Call `fn` whenever the visible area changes: the keyboard opens, closes or is told of. */
export function watchVisibleBounds(fn: () => void): () => void {
  boundsListeners.add(fn);
  const viewport = typeof window === 'undefined' ? null : window.visualViewport;
  viewport?.addEventListener('resize', fn);
  viewport?.addEventListener('scroll', fn);
  return () => {
    boundsListeners.delete(fn);
    viewport?.removeEventListener('resize', fn);
    viewport?.removeEventListener('scroll', fn);
  };
}

const MOUSE_OFFSET_X = 16;
const MOUSE_OFFSET_Y = -36;

/** How far down the bars at the top of the app reach over `el`'s container, px: `--fluidcad-chrome-top`, as the stylesheets read it. */
function chromeTop(el: HTMLElement): number {
  const top = parseFloat(getComputedStyle(el).getPropertyValue('--fluidcad-chrome-top'));
  return Number.isFinite(top) ? top : 104;
}

/**
 * Where a floating value editor sits. `el` is the editor, `position:
 * absolute` in its container; `box` is the part that is placed: the field's
 * row, with the numpad under it while that is open (a suggestion list and an
 * error line hang below it).
 *
 * For a mouse this is the placement the editors have always had: 16 px right
 * of the cursor and 36 px above it, or centred on the point. For a finger or
 * a pen see {@link followContact}.
 */
export class FloatingEntryPlacement {
  private anchor: { x: number; y: number; centered: boolean } | null = null;
  /** Where a finger or a pen has the editor, container px; null while a mouse places it. */
  private held: Placed | null = null;

  constructor(private readonly el: HTMLElement, private readonly box: HTMLElement) {}

  /**
   * Where a finger or a pen may have the editor: what can be seen of the
   * container (`rect`), under the app's own bars, whose buttons it would
   * otherwise lie on. Over them only where nothing else is left for what is
   * `height` px tall, the editor with what hangs from it: a low window with
   * the device's keyboard up.
   */
  private boundsIn(rect: DOMRect, height = this.box.offsetHeight): Box {
    const bounds = visibleBounds(rect);
    const under = Math.max(bounds.top, rect.top + chromeTop(this.el));
    return bounds.bottom - under >= height + 2 * EDGE_MARGIN ? { ...bounds, top: under } : bounds;
  }

  /**
   * Place the editor for the point (`clientX`, `clientY`).
   * `fresh`: the editor has just opened there — it does not stay where its
   * last use left it. `editing`: it is being typed into — it stays put, since
   * a field cannot be typed into, or its buttons tapped, while it moves.
   * Neither is read for a mouse.
   */
  place(clientX: number, clientY: number, options: { centered?: boolean; fresh?: boolean; editing?: boolean } = {}): void {
    const centered = options.centered ?? false;
    this.anchor = { x: clientX, y: clientY, centered };
    const rect = this.el.parentElement!.getBoundingClientRect();
    const kind = lastPointerKind();
    if (kind === 'mouse') {
      this.held = null;
      // Centering goes by the field's own box — the dropdown and the error
      // line hang below it and must not pull it off the point.
      const dx = centered ? -this.box.offsetWidth / 2 : MOUSE_OFFSET_X;
      const dy = centered ? -this.box.offsetHeight / 2 : MOUSE_OFFSET_Y;
      this.el.style.left = `${clientX - rect.left + dx}px`;
      this.el.style.top = `${clientY - rect.top + dy}px`;
      return;
    }
    const current = options.fresh || !this.held
      ? null
      : { left: this.held.left + rect.left, top: this.held.top + rect.top };
    if (current && options.editing) {
      this.keepInView();
      return;
    }
    this.hold(followContact({
      x: clientX,
      y: clientY,
      width: this.box.offsetWidth,
      height: this.box.offsetHeight,
      bounds: this.boundsIn(rect),
      kind,
      // An editor that opens now also keeps off the spot just tapped: its
      // owner may anchor it elsewhere (a dimension's label, a gizmo), and
      // the finger that asked for it has lifted but not left. One already
      // on screen is past that: it waits to be reached, or follows.
      avoid: current ? contactPoints() : recentContactPoints(),
      current,
      pressed: contactIsDown(),
    }), rect);
  }

  /**
   * Run `change`, which makes the box taller or shorter — the numpad opens
   * under the field's row, or goes — and settle the editor at its new size.
   *
   * It stays where it is if it can: whole in view, and clear of the point it
   * is anchored to, which is where the hand last pointed at the drawing.
   * Otherwise it grows upwards, its bottom edge staying where it was (a
   * readout sits just above that point, and a numpad unfolding down would
   * cover it); and where neither fits it is placed afresh. The tap that asked
   * for the numpad is no reason to move: it landed on the editor itself.
   */
  resize(change: () => void): void {
    const before = this.box.offsetHeight;
    change();
    const kind = lastPointerKind();
    if (!this.held || !this.anchor || kind === 'mouse') {
      return;
    }
    const { x, y } = this.anchor;
    const rect = this.el.parentElement!.getBoundingClientRect();
    const width = this.box.offsetWidth;
    const height = this.box.offsetHeight;
    const bounds = this.boundsIn(rect);
    const left = this.held.left + rect.left;
    const top = this.held.top + rect.top;
    for (const candidate of [top, top + before - height]) {
      const placed = clampIntoBounds(left, candidate, width, height, bounds);
      if (distanceToBox(x, y, placed, width, height) >= CLEARANCE[kind].keepOut) {
        this.hold(placed, rect);
        return;
      }
    }
    this.hold(placeClearOfContact({ x, y, width, height, bounds, kind }), rect);
  }

  /**
   * Whether something `height` px tall that hangs from the editor belongs
   * above it: there is no room for it below, and more above. For an editor
   * that must not move to make the room ({@link keepInView}), because its
   * keys are being pressed.
   */
  hangsAbove(height: number): boolean {
    if (!this.held || lastPointerKind() === 'mouse') {
      return false;
    }
    const rect = this.el.parentElement!.getBoundingClientRect();
    const bounds = this.boundsIn(rect, this.box.offsetHeight + height);
    const top = this.held.top + rect.top;
    const below = bounds.bottom - EDGE_MARGIN - (top + this.box.offsetHeight);
    return height > below && top - bounds.top - EDGE_MARGIN > below;
  }

  /**
   * Stay where it is, but in view: its suggestion list opened under it, or
   * the keyboard rose over it. A mouse's editor is not moved.
   */
  keepInView(): void {
    if (!this.held || lastPointerKind() === 'mouse') {
      return;
    }
    const rect = this.el.parentElement!.getBoundingClientRect();
    const height = Math.max(this.box.offsetHeight, this.el.offsetHeight);
    this.hold(clampIntoBounds(
      this.held.left + rect.left,
      this.held.top + rect.top,
      Math.max(this.box.offsetWidth, this.el.offsetWidth),
      height,
      this.boundsIn(rect, height),
    ), rect);
  }

  /**
   * The pointer in use changed kind while the editor is open. Back to a
   * mouse: back to the mouse's place. To a finger or a pen: the editor stays
   * where it is — the press that changed the kind may be on its way to it.
   */
  kindChanged(): void {
    if (!this.anchor) {
      return;
    }
    if (lastPointerKind() === 'mouse') {
      this.place(this.anchor.x, this.anchor.y, { centered: this.anchor.centered });
      return;
    }
    this.held ??= { left: parseFloat(this.el.style.left) || 0, top: parseFloat(this.el.style.top) || 0 };
    this.keepInView();
  }

  /** The editor closed: its next opening starts afresh. */
  reset(): void {
    this.anchor = null;
    this.held = null;
  }

  private hold(at: Placed, rect: DOMRect): void {
    this.held = { left: at.left - rect.left, top: at.top - rect.top };
    this.el.style.left = `${this.held.left}px`;
    this.el.style.top = `${this.held.top}px`;
  }
}

installContactTracker();
