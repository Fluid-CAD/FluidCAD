// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Vector2, Vector3 } from 'three';
import type { PointerKind } from '../src/input/pointer-kind';
import type { BadgeHitTarget } from '../src/meshes/containers/solved-constraint-meshes';
import { addFrameHook, runFrameHooks } from '../src/meshes/frame-hooks';
import { PickedValuePopup, placeBesideLabel, type LabelBox } from '../src/interactive/picked-value-popup';

// "Edit" beside the value it edits: where it goes, and that it stays
// there while everything around it moves.

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe('the place beside a label', () => {
  const SCENE = box(48, 104, 1132, 716);
  const WIDTH = 88;
  const HEIGHT = 44;
  const label = (x: number, y: number, halfWidth = 26, halfHeight = 9): LabelBox => ({ x, y, halfWidth, halfHeight });
  const place = (at: LabelBox, chrome = [] as ReturnType<typeof box>[], scene = SCENE) => {
    const placed = placeBesideLabel(at, WIDTH, HEIGHT, scene, chrome);
    return placed && box(placed.left, placed.top, WIDTH, HEIGHT);
  };

  it('is centred over it, clear of the finger on it', () => {
    const placed = place(label(400, 400))!;
    expect(placed.left + WIDTH / 2).toBe(400);
    expect(400 - placed.bottom).toBe(32);
    // And of the label itself where that is taller than a finger is wide: one turned along its line.
    expect(place(label(400, 400, 20, 50))!.bottom).toBe(400 - 50 - 10);
  });

  it('is under it where the scene ends above', () => {
    const placed = place(label(400, 130))!;
    expect(placed.top).toBe(130 + 32);
    expect(placed.left + WIDTH / 2).toBe(400);
  });

  it('is pushed aside a little by what is in the way, and goes under the label before it is pushed far', () => {
    const bar = box(515, 106, 110, 54);
    const near = place(label(470, 210), [bar])!;
    expect(near.right).toBe(515 - 8);
    expect(near.bottom).toBe(210 - 32);
    const under = place(label(500, 210), [bar])!;
    expect(under.top).toBe(210 + 32);
    expect(under.left + WIDTH / 2).toBe(500);
  });

  it('is beside it where neither over nor under will do', () => {
    const placed = place(label(400, 400), [box(300, 320, 200, 50), box(300, 430, 200, 50)])!;
    expect(placed.left).toBe(400 + 26 + 10);
    expect(placed.top + HEIGHT / 2).toBe(400);
  });

  it('keeps off the label, the chrome and the scene\'s edges wherever the label is', () => {
    const chrome = [box(515, 106, 110, 54), box(1090, 114, 80, 80), box(924, 196, 240, 500), box(541, 718, 146, 34), box(913, 752, 234, 44)];
    let shown = 0;
    for (let x = 40; x <= 1190; x += 23) {
      for (let y = 96; y <= 830; y += 17) {
        const at = label(x, y);
        const placed = place(at, chrome);
        if (!placed) {
          continue;
        }
        shown += 1;
        expect(overlap(placed, box(x - 26, y - 9, 52, 18))).toBe(false);
        expect(chrome.some(one => overlap(placed, one))).toBe(false);
        expect(placed.left).toBeGreaterThanOrEqual(SCENE.left + 8);
        expect(placed.right).toBeLessThanOrEqual(SCENE.right - 8);
        expect(placed.top).toBeGreaterThanOrEqual(SCENE.top + 8);
        expect(placed.bottom).toBeLessThanOrEqual(SCENE.bottom - 8);
        // Still at the label, not merely clear of everything.
        expect(Math.hypot(placed.left + WIDTH / 2 - x, placed.top + HEIGHT / 2 - y)).toBeLessThan(100);
      }
    }
    expect(shown).toBeGreaterThan(1000);
  });

  it('is none for a label past the edge or under something, nor where there is no room', () => {
    expect(place(label(30, 400))).toBeNull();
    expect(place(label(400, 100))).toBeNull();
    expect(place(label(1000, 400), [box(924, 196, 240, 500)])).toBeNull();
    expect(place(label(100, 130), [], box(48, 104, 110, 60))).toBeNull();
  });
});

describe('the popup', () => {
  const cleanups: (() => void)[] = [];

  function use(kind: PointerKind): void {
    document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: kind, pointerId: 3 }));
  }

  /** jsdom lays nothing out: an element's box is what it is given here. */
  function boxed(el: HTMLElement, get: () => ReturnType<typeof box>): HTMLElement {
    el.getBoundingClientRect = vi.fn(() => ({ ...get(), width: get().right - get().left, height: get().bottom - get().top }) as DOMRect);
    return el;
  }

  /** A scene of 800 x 600 at (100, 50), one unit of the model a pixel, and a label at the middle of it. */
  function mount() {
    const container = boxed(document.createElement('div'), () => box(100, 50, 800, 600));
    const canvas = boxed(document.createElement('canvas'), () => box(100, 50, 800, 600));
    container.appendChild(document.createElement('div')).appendChild(canvas);
    document.body.appendChild(container);
    const camera = new OrthographicCamera(-400, 400, 300, -300, 0.1, 1000);
    camera.position.set(0, 0, 100);
    // Asked for its size by the labels other files' sketches left in the registry.
    const renderer = { domElement: canvas, getSize: (size: Vector2) => size.set(800, 600) };
    const requestRender = vi.fn();
    const pressed = vi.fn();
    const popup = new PickedValuePopup({ renderer, camera, requestRender } as any, container, pressed);
    const element = container.querySelector<HTMLElement>('[data-ref="touch-chips"]')!;
    Object.defineProperty(element, 'offsetWidth', { value: 88 });
    Object.defineProperty(element, 'offsetHeight', { value: 44 });
    const target = {
      objId: 'length-1', anchorWorld: new Vector3(), placement: { visible: true, dx: 0, dy: 0 }, halfWidthPx: 26, halfHeightPx: 9, roll: 0,
    } as unknown as BadgeHitTarget;
    cleanups.push(() => popup.release(), () => container.remove());
    return {
      container, canvas, renderer, camera, popup, element, target, requestRender, pressed,
      frame: (by: unknown = renderer) => runFrameHooks(by as any, camera),
      shown: () => !element.classList.contains('hidden'),
      /** Where it is in the container, by its middle. */
      at: () => [parseFloat(element.style.left) + 44, parseFloat(element.style.top) + 22],
      layoutReads: () => (canvas.getBoundingClientRect as ReturnType<typeof vi.fn>).mock.calls.length,
    };
  }

  beforeEach(() => use('touch'));

  afterEach(() => {
    cleanups.splice(0).forEach(clean => clean());
    // The suite shares one window: leave it believing in a mouse.
    use('mouse');
  });

  it('stands over the label from the next frame on, and goes at once when it is let go of', () => {
    const { popup, target, requestRender, frame, shown, at } = mount();
    popup.follow(() => target);
    expect(requestRender).toHaveBeenCalled();
    expect(shown()).toBe(false);
    frame();
    expect(shown()).toBe(true);
    expect(at()).toEqual([400, 300 - 32 - 22]);
    popup.release();
    expect(shown()).toBe(false);
    frame();
    expect(shown()).toBe(false);
  });

  it('goes with the label as the view pans, zooms and lays it out elsewhere', () => {
    const { popup, camera, target, frame, at } = mount();
    target.anchorWorld.set(50, 0, 0);
    popup.follow(() => target);
    frame();
    expect(at()).toEqual([450, 246]);
    camera.position.x = 20;
    frame();
    expect(at()).toEqual([430, 246]);
    camera.zoom = 2;
    camera.updateProjectionMatrix();
    frame();
    expect(at()).toEqual([460, 246]);
    target.placement.dy = 40;
    frame();
    expect(at()).toEqual([460, 286]);
  });

  it('is placed after a label that a new mesh lays out in its own turn of the frame', async () => {
    const { popup, target, requestRender, frame, at } = mount();
    let label = target;
    popup.follow(() => label);
    frame();
    // The sketch drawn anew: its layout is behind the popup in the frame, and moves the label at each one.
    const next = { ...target, placement: { visible: true, dx: 0, dy: 0 } } as BadgeHitTarget;
    cleanups.push(addFrameHook(() => { next.placement.dy += 10; }));
    label = next;
    await Promise.resolve();
    requestRender.mockClear();
    frame();
    // Not while the frame is being drawn, which would count as the answer.
    expect(requestRender).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(requestRender).toHaveBeenCalled();
    frame();
    expect(at()).toEqual([400, 246 + 20]);
    frame();
    expect(at()).toEqual([400, 246 + 30]);
  });

  it('measures the page once, not at every frame, and again after the window has changed', () => {
    const { popup, camera, target, requestRender, frame, layoutReads } = mount();
    popup.follow(() => target);
    frame();
    const once = layoutReads();
    for (let i = 0; i < 5; i++) {
      camera.position.x += 5;
      frame();
    }
    expect(layoutReads()).toBe(once);
    requestRender.mockClear();
    window.dispatchEvent(new Event('resize'));
    expect(requestRender).toHaveBeenCalled();
    frame();
    expect(layoutReads()).toBeGreaterThan(once);
  });

  it('keeps clear of whatever takes a press over the scene, in a wrapper or not, and of nothing else', async () => {
    const { container, popup, target, frame, at } = mount();
    const over = () => box(430, 230, 140, 90);
    const add = (style: string, parent: HTMLElement = container) => {
      const el = boxed(document.createElement('div'), over);
      el.style.cssText = style;
      return parent.appendChild(el);
    };
    add('display: none');
    add('pointer-events: none');
    // A modal's backdrop, over the popup too.
    boxed(add(''), () => box(0, 0, 1000, 800));
    popup.follow(() => target);
    frame();
    expect(at()).toEqual([400, 246]);
    // One comes, in a wrapper without a size of its own.
    const wrapper = boxed(document.createElement('div'), () => box(0, 0, 0, 0));
    add('', wrapper);
    container.appendChild(wrapper);
    await Promise.resolve();
    frame();
    expect(at()).toEqual([400, 354]);
  });

  it('is not up while its owner has no label for it, or the label is not drawn', () => {
    const { popup, target, frame, shown } = mount();
    let label: BadgeHitTarget | null = target;
    popup.follow(() => label);
    frame();
    label = null;
    frame();
    expect(shown()).toBe(false);
    label = target;
    frame();
    expect(shown()).toBe(true);
    target.placement.visible = false;
    frame();
    expect(shown()).toBe(false);
    target.placement.visible = true;
    target.anchorWorld.set(900, 0, 0);
    frame();
    expect(shown()).toBe(false);
  });

  it('is for a finger and a pen: a mouse takes it away, and the finger after it has it back', () => {
    const { popup, target, requestRender, frame, shown } = mount();
    popup.follow(() => target);
    frame();
    use('mouse');
    expect(shown()).toBe(false);
    frame();
    expect(shown()).toBe(false);
    requestRender.mockClear();
    use('pen');
    expect(requestRender).toHaveBeenCalled();
    frame();
    expect(shown()).toBe(true);
  });

  it('stays where it is while a picture of the model is drawn, with a camera of its own', () => {
    const { popup, renderer, camera, target, frame, at } = mount();
    popup.follow(() => target);
    frame();
    camera.position.x = 100;
    frame({ ...renderer });
    expect(at()).toEqual([400, 246]);
  });

  it('asks for the value at the label', () => {
    const { popup, element, target, frame, pressed } = mount();
    target.anchorWorld.set(50, 20, 0);
    popup.follow(() => target);
    frame();
    element.querySelector<HTMLElement>('[data-chip="edit-value"]')!.click();
    expect(pressed).toHaveBeenCalledExactlyOnceWith({ clientX: 550, clientY: 330 });
  });
});
