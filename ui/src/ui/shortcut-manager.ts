import { isEditableTarget } from '../editable-target';

/**
 * Keyboard shortcuts for one scope of the UI.
 *
 * Two binding forms share a manager:
 *
 * - **Chords** — bare letter sequences (`c`, `ll`, `cp`) typed one key at a
 *   time. A chord that is also the prefix of a longer one (`c` vs `ca`)
 *   waits `timeout` ms for the next letter before firing.
 * - **Combos** — a key with modifiers (`mod+z`, `mod+shift+z`, `ctrl+y`).
 *   `mod` is Ctrl or ⌘, whichever the platform uses. Combos fire at once and
 *   never take part in chord matching.
 *
 * Every binding may carry a `when` guard: while it returns false the binding
 * does not exist as far as matching is concerned — the key is not consumed,
 * so a browser default or the host bridge still sees it, and a chord prefix
 * it would have opened does not hold the shorter chord back.
 *
 * All bindings that can be pressed at the same time MUST live in the same
 * manager: two managers listening on the same window match independently, so
 * a letter that is a plain chord in one and a chord prefix in the other fires
 * twice. Registering the same binding twice throws for that reason.
 *
 * A binding may give way ({@link ShortcutOptions.givesWay}): a package's,
 * which the page's own keys always win over. Any later binding that would
 * contend with it takes the keys instead of throwing, and it is told; and it
 * may not take keys a binding that holds its ground already has, nor keys
 * that would make one of those wait (one chord the start of the other).
 */

export type ShortcutOptions = {
  /** The binding exists only while this returns true. */
  when?: () => boolean;
  /**
   * The binding gives way to every other: a later `register` of keys that
   * overlap it ({@link ShortcutManager.overlaps}) takes it out instead of
   * throwing, and this is called with the keys that took its place. Such a
   * binding is refused keys that overlap a binding without it, and keys
   * another one that gives way holds ({@link ShortcutManager.contends}).
   */
  givesWay?: (taker: string) => void;
};

/**
 * `register` refused `keys`: `holder` is the keys of the binding that has
 * them, or that they overlap.
 */
export class ShortcutTakenError extends Error {
  constructor(readonly keys: string, readonly holder: string) {
    super(`Shortcut "${keys}" is already registered`);
  }
}

type Binding = {
  action: () => void;
  when: (() => boolean) | undefined;
  givesWay?: (taker: string) => void;
};

/** A binding as the manager holds it: its keys, and how it is taken out. */
type Held = { keys: string; binding: Binding; unbind: () => void };

type TrieNode = {
  children: Map<string, TrieNode>;
  binding: Binding | null;
};

type Combo = Binding & {
  keys: string;
  key: string;
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  alt: boolean;
};

const MODIFIER_TOKENS = new Set(['mod', 'ctrl', 'meta', 'shift', 'alt']);

function createNode(): TrieNode {
  return { children: new Map(), binding: null };
}

/** Whether `keys` is a bare letter chord (`c`, `ll`) rather than a modifier combo. */
export function isChord(keys: string): boolean {
  return /^[a-z]+$/.test(keys);
}

function parseCombo(keys: string, binding: Binding): Combo {
  const tokens = keys.split('+');
  const key = tokens.pop()!;
  if (key.length === 0 || tokens.length === 0 || tokens.some(t => !MODIFIER_TOKENS.has(t))) {
    throw new Error(`Shortcut "${keys}" is neither a letter chord nor a modifier combo`);
  }
  const has = (t: string) => tokens.includes(t);
  return {
    ...binding,
    keys,
    key,
    mod: has('mod'),
    ctrl: has('ctrl'),
    meta: has('meta'),
    shift: has('shift'),
    alt: has('alt'),
  };
}

function isActive(binding: Binding | null): binding is Binding {
  return binding !== null && (binding.when === undefined || binding.when());
}

/** Whether any binding under `node` (itself excluded) is active. */
function hasActiveDescendant(node: TrieNode): boolean {
  for (const child of node.children.values()) {
    if (isActive(child.binding) || hasActiveDescendant(child)) {
      return true;
    }
  }
  return false;
}

export const IS_MAC_PLATFORM = typeof navigator !== 'undefined'
  && /Mac|iPhone|iPad/.test(navigator.userAgent);

/**
 * A binding as shown to the user: chords verbatim (`ll`), combos with the
 * platform's modifier names (`Ctrl+Shift+Z`, `⌘⇧Z`).
 */
export function formatShortcut(keys: string, mac: boolean = IS_MAC_PLATFORM): string {
  if (isChord(keys)) {
    return keys;
  }
  const tokens = keys.split('+');
  const key = tokens.pop()!;
  const keyLabel = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
  if (mac) {
    const glyphs: Record<string, string> = { mod: '⌘', meta: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧' };
    return tokens.map(t => glyphs[t]).join('') + keyLabel;
  }
  const names: Record<string, string> = { mod: 'Ctrl', meta: 'Meta', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' };
  return [...tokens.map(t => names[t]), keyLabel].join('+');
}

export class ShortcutManager {
  private root: TrieNode = createNode();
  private combos: Combo[] = [];
  /** Every binding, in the order it was made: what a new one is checked against. */
  private held: Held[] = [];
  private buffer = '';
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private pendingAction: (() => void) | null = null;
  private enabled = false;
  private readonly timeout: number;
  private readonly boundHandler: (e: KeyboardEvent) => void;

  /**
   * While this returns true, letters are left alone rather than matched as
   * chords — the sketcher's coordinate pill takes the next printable key
   * to open itself. `isEditableTarget` only covers an *already* focused
   * field, and this manager's listener is registered before any tool's, so
   * standing down has to be explicit rather than a propagation trick.
   * Combos are unaffected: a modifier key is never a pill keystroke.
   */
  suspendWhile: (() => boolean) | null = null;

  constructor(options?: { timeout?: number }) {
    this.timeout = options?.timeout ?? 300;
    this.boundHandler = this.handleKeyDown.bind(this);
  }

  /**
   * Bind `keys` — a letter chord or a `mod+shift+z`-style combo — to
   * `action`. Throws ({@link ShortcutTakenError}) when the binding is
   * already taken: a silent overwrite would hide exactly the collision this
   * class exists to prevent. A binding that gives way is the exception:
   * keys it holds are taken from it ({@link ShortcutOptions.givesWay}). The
   * returned function takes this binding out again, freeing the keys (a
   * command removed with its workspace); it does nothing the second time.
   */
  register(keys: string, action: () => void, options?: ShortcutOptions): () => void {
    const binding: Binding = { action, when: options?.when, givesWay: options?.givesWay };
    const chord = isChord(keys);
    if (!chord) {
      // A malformed combo throws before anything is looked at.
      parseCombo(keys.toLowerCase(), binding);
    }
    // Who the new binding would contend with, before anything changes: a
    // refusal leaves the manager as it was.
    const yields = binding.givesWay !== undefined;
    const holder = this.held.find(other => other.binding.givesWay === undefined
      ? (yields ? ShortcutManager.overlaps(keys, other.keys) : ShortcutManager.sameKeys(keys, other.keys))
      : (yields && ShortcutManager.contends(keys, other.keys)));
    if (holder) {
      throw new ShortcutTakenError(keys, holder.keys);
    }
    if (!yields) {
      for (const other of this.held.filter(candidate => candidate.binding.givesWay !== undefined && ShortcutManager.overlaps(keys, candidate.keys))) {
        other.unbind();
        other.binding.givesWay?.(keys);
      }
    }
    let unbind: () => void;
    if (chord) {
      let node = this.root;
      for (const ch of keys) {
        let child = node.children.get(ch);
        if (!child) {
          child = createNode();
          node.children.set(ch, child);
        }
        node = child;
      }
      if (node.binding) {
        throw new ShortcutTakenError(keys, keys);
      }
      node.binding = binding;
      const bound = node;
      unbind = () => {
        // A node left empty is harmless: matching looks only at bindings.
        if (bound.binding === binding) {
          bound.binding = null;
        }
      };
    } else {
      const combo = parseCombo(keys.toLowerCase(), binding);
      if (this.combos.some(c => c.keys === combo.keys)) {
        throw new ShortcutTakenError(keys, combo.keys);
      }
      this.combos.push(combo);
      unbind = () => {
        const index = this.combos.indexOf(combo);
        if (index >= 0) {
          this.combos.splice(index, 1);
        }
      };
    }
    const held: Held = {
      keys,
      binding,
      unbind: () => {
        unbind();
        this.held = this.held.filter(other => other !== held);
      },
    };
    this.held.push(held);
    return held.unbind;
  }

  /**
   * Whether one keypress can fire both `a` and `b`: the same letter chord,
   * or combos of one key, the same Shift and Alt, and a Ctrl and ⌘ that one
   * press holds for both (`mod` is either; `mod+s` and `ctrl+s` meet on
   * Ctrl+S). Modifiers in any order, either case. Malformed keys contend
   * with nothing.
   */
  static contends(a: string, b: string): boolean {
    if (isChord(a) || isChord(b)) {
      return a === b;
    }
    const left = ShortcutManager.comboOf(a);
    const right = ShortcutManager.comboOf(b);
    if (!left || !right || left.key !== right.key || left.shift !== right.shift || left.alt !== right.alt) {
      return false;
    }
    const presses = (combo: Combo) => combo.mod
      ? ['ctrl', 'meta', 'both']
      : [combo.ctrl && combo.meta ? 'both' : combo.ctrl ? 'ctrl' : combo.meta ? 'meta' : 'none'];
    const theirs = presses(right);
    return presses(left).some(press => theirs.includes(press));
  }

  /**
   * Whether binding `a` beside `b` would change what `b` does: they
   * {@link contends contend}, or one letter chord is the start of the other,
   * which makes the shorter wait for the next letter before it fires.
   */
  static overlaps(a: string, b: string): boolean {
    if (isChord(a) && isChord(b)) {
      return a.startsWith(b) || b.startsWith(a);
    }
    return ShortcutManager.contends(a, b);
  }

  /** Whether `keys` is a binding the manager takes: a letter chord, or a combo of modifiers and a key. */
  static isShortcut(keys: string): boolean {
    return isChord(keys) || ShortcutManager.comboOf(keys) !== null;
  }

  /** The rule two bindings that hold their ground are refused by: the same chord, or the same combo as written. */
  private static sameKeys(a: string, b: string): boolean {
    return isChord(a) || isChord(b) ? a === b : a.toLowerCase() === b.toLowerCase();
  }

  private static comboOf(keys: string): Combo | null {
    try {
      return parseCombo(keys.toLowerCase(), { action: () => {}, when: undefined });
    } catch {
      return null;
    }
  }

  /** Every registered binding string — for tooltips and tests. */
  bindings(): string[] {
    const out: string[] = [];
    const walk = (node: TrieNode, prefix: string) => {
      if (node.binding) {
        out.push(prefix);
      }
      for (const [ch, child] of node.children) {
        walk(child, prefix + ch);
      }
    };
    walk(this.root, '');
    for (const combo of this.combos) {
      out.push(combo.keys);
    }
    return out;
  }

  /** Listening for keys right now. */
  get isEnabled(): boolean {
    return this.enabled;
  }

  enable(): void {
    if (this.enabled) {
      return;
    }
    this.enabled = true;
    this.resetState();
    window.addEventListener('keydown', this.boundHandler);
  }

  disable(): void {
    if (!this.enabled) {
      return;
    }
    this.enabled = false;
    if (this.pendingAction) {
      const action = this.pendingAction;
      this.resetState();
      action();
    } else {
      this.resetState();
    }
    window.removeEventListener('keydown', this.boundHandler);
  }

  destroy(): void {
    this.disable();
    this.root = createNode();
    this.combos = [];
    this.held = [];
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      // A modifier ends any chord in flight before the combo is looked up.
      this.firePendingAndReset();
      this.handleCombo(e);
      return;
    }

    if (e.repeat) {
      return;
    }

    if (isEditableTarget(e.target)) {
      return;
    }

    const key = e.key.toLowerCase();

    if (e.shiftKey && this.handleCombo(e)) {
      return;
    }

    if (this.suspendWhile?.()) {
      this.resetState();
      return;
    }

    if (key === 'escape') {
      this.resetState();
      return;
    }

    if (key.length !== 1 || key < 'a' || key > 'z') {
      this.firePendingAndReset();
      return;
    }

    this.clearTimer();

    const candidate = this.buffer + key;
    const { exactMatch, hasLongerPrefix } = this.lookupTrie(candidate);

    if (exactMatch && !hasLongerPrefix) {
      e.preventDefault();
      const action = exactMatch;
      this.resetState();
      action();
    } else if (exactMatch && hasLongerPrefix) {
      e.preventDefault();
      this.buffer = candidate;
      this.pendingAction = exactMatch;
      this.startTimer();
    } else if (hasLongerPrefix) {
      e.preventDefault();
      this.buffer = candidate;
      this.startTimer();
    } else {
      if (this.pendingAction) {
        e.preventDefault();
        const action = this.pendingAction;
        this.resetState();
        action();
      } else {
        this.resetState();
      }
    }
  }

  /**
   * Combos fire on repeat too — holding Ctrl+Z to walk back through the
   * history is how every editor behaves. A focused field keeps its own
   * Ctrl+Z (the code editor has a native undo stack of its own).
   */
  private handleCombo(e: KeyboardEvent): boolean {
    if (isEditableTarget(e.target)) {
      return false;
    }
    const combo = this.matchCombo(e);
    if (!combo) {
      return false;
    }
    e.preventDefault();
    combo.action();
    return true;
  }

  private matchCombo(e: KeyboardEvent): Combo | null {
    const key = e.key.toLowerCase();
    for (const combo of this.combos) {
      if (combo.key !== key || !isActive(combo)) {
        continue;
      }
      // `mod` takes either primary modifier, as the editor-pane toggle
      // always has; a literal ctrl/meta wants exactly that one.
      const modOk = combo.mod
        ? (e.ctrlKey || e.metaKey)
        : (combo.ctrl === e.ctrlKey && combo.meta === e.metaKey);
      if (modOk && combo.shift === e.shiftKey && combo.alt === e.altKey) {
        return combo;
      }
    }
    return null;
  }

  private lookupTrie(sequence: string): { exactMatch: (() => void) | null; hasLongerPrefix: boolean } {
    let node = this.root;
    for (const ch of sequence) {
      const child = node.children.get(ch);
      if (!child) {
        return { exactMatch: null, hasLongerPrefix: false };
      }
      node = child;
    }
    return {
      exactMatch: isActive(node.binding) ? node.binding.action : null,
      hasLongerPrefix: hasActiveDescendant(node),
    };
  }

  private firePendingAndReset(): void {
    if (this.pendingAction) {
      const action = this.pendingAction;
      this.resetState();
      action();
    } else {
      this.resetState();
    }
  }

  private resetState(): void {
    this.clearTimer();
    this.buffer = '';
    this.pendingAction = null;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private startTimer(): void {
    this.clearTimer();
    this.timerId = setTimeout(() => {
      this.timerId = null;
      this.firePendingAndReset();
    }, this.timeout);
  }
}
