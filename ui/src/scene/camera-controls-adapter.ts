import { EventDispatcher, Vector3 } from 'three';
import CameraControls from 'camera-controls';
import type { PointerKind } from '../input/pointer-kind';

/**
 * camera-controls' `truckSpeed` for a pan made with `kind` of pointer.
 *
 * The library's default is 2, and its pan formula reads it differently per
 * camera. A perspective pan multiplies by HALF the height visible at the
 * target, so 2 moves the model exactly as far as the pointer; an
 * orthographic pan multiplies by the WHOLE visible width, so 2 moves it
 * twice as far. Under a mouse that doubled pan is what the orthographic view
 * has always done, and it stays. Under fingers, and under a pen's tip (a
 * barrel-button drag, a drag in a locked sketch), it reads as the model
 * slipping away from what holds it, so there the speed is 1.
 */
export function truckSpeedFor(kind: PointerKind, orthographic: boolean): number {
  return kind !== 'mouse' && orthographic ? 1 : 2;
}

/**
 * Connect `cc` to `element` with one difference: the library's handler of a
 * press is not put on the element but returned, for the camera gate
 * (input/camera-gate.ts) to call when a press is the camera's.
 *
 * The library offers no hook for this. It adds its listeners in `connect`,
 * each a closure of its constructor, so the one for `pointerdown` is taken
 * as it is added — the only moment it can be reached (the view sphere's
 * guard notes its library's listeners the same way). Everything else the
 * library listens to — the wheel, `contextmenu`, `pointercancel`, and the
 * moves and releases it follows on the document once it has a press — is
 * connected as it always was.
 */
export function connectBehindGate(cc: CameraControls, element: HTMLElement): (press: PointerEvent) => void {
  let onPress: ((press: PointerEvent) => void) | null = null;
  const add = element.addEventListener;
  const shadowed = Object.getOwnPropertyDescriptor(element, 'addEventListener');
  element.addEventListener = function (this: HTMLElement, type: string, listener: unknown, options?: unknown): void {
    if (type === 'pointerdown' && onPress === null && typeof listener === 'function') {
      onPress = listener as (press: PointerEvent) => void;
      return;
    }
    (add as (...args: unknown[]) => void).call(element, type, listener, options);
  } as typeof element.addEventListener;
  try {
    cc.connect(element);
  } finally {
    if (shadowed) {
      Object.defineProperty(element, 'addEventListener', shadowed);
    } else {
      delete (element as { addEventListener?: unknown }).addEventListener;
    }
  }
  if (!onPress) {
    // Not the library this was written against. Fail where it shows, not as
    // a view that silently stopped answering presses.
    throw new Error('camera-controls did not register a pointerdown handler on connect: the camera gate has nothing to call');
  }
  return onPress;
}

/**
 * Adapter that wraps a CameraControls instance to provide the duck-typed
 * interface expected by ViewportGizmo.attachControls():
 *   - .target (Vector3, read/write)
 *   - .enabled (boolean)
 *   - .update() (no-args method)
 *   - addEventListener('change', fn) / removeEventListener('change', fn)
 */
export class CameraControlsAdapter extends EventDispatcher<{ change: {} }> {
  readonly target = new Vector3();

  constructor(readonly cc: CameraControls) {
    super();

    // Forward camera-controls 'update' events as 'change' events for the gizmo
    cc.addEventListener('update', () => {
      cc.getTarget(this.target);
      this.dispatchEvent({ type: 'change' });
    });
  }

  get enabled(): boolean {
    return this.cc.enabled;
  }

  set enabled(value: boolean) {
    this.cc.enabled = value;
  }

  /**
   * Called by the gizmo after it directly mutates the camera.
   * Syncs those mutations back into camera-controls.
   */
  update(): void {
    const camera = this.cc.camera;
    const pos = camera.position;
    const t = this.target;
    this.cc.setLookAt(pos.x, pos.y, pos.z, t.x, t.y, t.z, false);
  }
}
