// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANIMATE_WORKSPACE, AnimateBar, StandaloneAnimateBar,
  type AnimateBarHost, type AnimateOptions, type AnimateTarget,
} from '../src/ui/animate-bar';
import type { WorkspaceSceneKind } from '../src/workspace/workspace';
import { DragReadout } from '../src/ui/drag-readout';
import { WorkspaceHost } from '../src/workspace/workspace-host';

// Playback semantics: Single stops at End; Loop restarts from Start after
// the End frame (skipping Start when a whole-turn sweep makes it the same
// pose as End); Reciprocate bounces start→end→start. Frames are pumped
// through a stubbed rAF with explicit timestamps (one step per 40ms+).
//
// The bar runs two ways, and the playback suites run against both: as the
// workspace in the host's bottom slot (the app), and standalone, built as
// `new AnimateBar(container, host, onClose)` (the read-only viewer library
// exports StandaloneAnimateBar under that name).

/** The bar as a page drives it, whichever way it runs. */
type Driver = {
  open(target: AnimateTarget, options?: AnimateOptions): void;
  isOpen(): boolean;
  play(): void;
  isPlaying(): boolean;
  mateId(): string | null;
};

type Harness = {
  bar: Driver;
  driven: number[];
  settle: ReturnType<typeof vi.fn>;
  pump: (frames: number) => void;
  el: (ref: string) => HTMLElement;
  container: HTMLElement;
};

let rafCb: FrameRequestCallback | null;
let now: number;
let sceneKind: WorkspaceSceneKind | null;

function fakeHost(driven: number[], settle: () => void): AnimateBarHost {
  return {
    getMateDriveState: () => ({ kind: 'angle', value: 0 }),
    driveMateValue: (_id, value) => {
      driven.push(value);
      return true;
    },
    settle,
  };
}

/** The app's way: registered on a workspace host, opened through its handle. */
function inHost(container: HTMLElement, host: AnimateBarHost) {
  const scene = document.createElement('div');
  container.appendChild(scene);
  const workspaceHost = new WorkspaceHost({
    container, scene,
    highlight: { draw: () => {} },
    sceneKind: () => sceneKind,
    projectKey: async () => '/ws',
  });
  const workspace = workspaceHost.register(ANIMATE_WORKSPACE, AnimateBar.module(host));
  const bar: Driver = {
    open: (target, options) => workspace.open({ ...target, ...options }),
    isOpen: () => workspace.isOpen,
    play: () => workspace.instance.play(),
    isPlaying: () => workspace.instance.isPlaying(),
    mateId: () => workspace.instance.mateId(),
  };
  return { bar, workspace, workspaceHost };
}

const WAYS = {
  'on the workspace host': (container: HTMLElement, host: AnimateBarHost): Driver => inHost(container, host).bar,
  'standalone': (container: HTMLElement, host: AnimateBarHost): Driver => new StandaloneAnimateBar(container, host, () => {}),
};

function mount(build: (container: HTMLElement, host: AnimateBarHost) => Driver = WAYS['on the workspace host']): Harness {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const driven: number[] = [];
  const settle = vi.fn();
  const bar = build(container, fakeHost(driven, settle));
  bar.open({ mateId: 'm1', kind: 'angle' });
  const el = (ref: string) => container.querySelector<HTMLElement>(`[data-ref="${ref}"]`)!;
  (el('start') as HTMLInputElement).value = '0';
  (el('end') as HTMLInputElement).value = '90';
  (el('steps') as HTMLInputElement).value = '3';
  (el('playback') as HTMLSelectElement).value = 'single';
  return { bar, driven, settle, pump, el, container };
}

/** Advance time past the step interval, then deliver one animation frame. */
function pump(frames: number) {
  for (let i = 0; i < frames; i += 1) {
    now += 50;
    const cb = rafCb;
    rafCb = null;
    cb?.(now);
  }
}

beforeEach(() => {
  rafCb = null;
  now = 1000;
  sceneKind = 'assembly';
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    rafCb = cb;
    return 1;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { rafCb = null; });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

for (const [way, build] of Object.entries(WAYS)) {
  describe(`animate bar defaults (${way})`, () => {
    const values = (el: Harness['el']) => ({
      start: (el('start') as HTMLInputElement).value,
      end: (el('end') as HTMLInputElement).value,
      playback: (el('playback') as HTMLSelectElement).value,
      units: Array.from(document.querySelectorAll('[data-ref="unit"]')).map(u => u.textContent),
    });

    it('revolute: one full turn from 0, looping, in degrees', () => {
      const { bar, el } = mount(build);
      bar.open({ mateId: 'm1', kind: 'angle' });
      expect(values(el)).toEqual({ start: '0', end: '360', playback: 'loop', units: ['°', '°'] });
    });

    it('slider: a short travel from the current value, once', () => {
      const { bar, el } = mount(build);
      bar.open({ mateId: 'm1', kind: 'slide' });
      expect(values(el)).toMatchObject({ start: '0', end: '10', playback: 'single' });
    });

    it('authored limits seed Start/End for a revolute', () => {
      const { bar, el } = mount(build);
      bar.open({ mateId: 'm1', kind: 'angle', limits: [-45, 45] });
      expect(values(el)).toMatchObject({ start: '-45', end: '45', playback: 'loop' });
    });

    it('carries no mate label', () => {
      const { el } = mount(build);
      expect(el('start').closest('.absolute')!.textContent).not.toContain('revolute');
    });

    it('uses an embedded playback preference and preserves user changes on rebuild', () => {
      const { bar, el, driven } = mount(build);
      bar.open({ mateId: 'm1', kind: 'angle', limits: [0, 90] }, { playback: 'reciprocate' });
      expect(values(el).playback).toBe('reciprocate');
      (el('steps') as HTMLInputElement).value = '3';
      bar.play();
      pump(6);
      expect(driven).toEqual([0, 30, 60, 90, 60, 30, 0]);
      (el('playback') as HTMLSelectElement).value = 'single';
      bar.open({ mateId: 'm1', kind: 'angle' }, { playback: 'reciprocate', preserveSettings: true });
      expect(values(el).playback).toBe('single');
    });
  });

  describe(`animate bar playback (${way})`, () => {
    it('programmatic play is idempotent', () => {
      const { bar } = mount(build);
      bar.play();
      bar.play();
      expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
      expect(bar.isPlaying()).toBe(true);
    });

    it('rebinds a rebuilt mate without resetting edited playback settings', () => {
      const { bar, el } = mount(build);
      bar.open({ mateId: 'm1', kind: 'angle' }, { preserveSettings: true });
      expect((el('end') as HTMLInputElement).value).toBe('90');
      expect((el('steps') as HTMLInputElement).value).toBe('3');
      bar.open({ mateId: 'm2', kind: 'slide' }, { preserveSettings: true });
      expect((el('end') as HTMLInputElement).value).toBe('10');
      expect(bar.mateId()).toBe('m2');
    });

    it('single: sweeps start→end once and stops', () => {
      const { driven, settle, el } = mount(build);
      el('play').click();
      pump(6);
      expect(driven).toEqual([0, 30, 60, 90]);
      expect(el('play').title).toBe('Play'); // auto-paused at End
      expect(settle).toHaveBeenCalled();
    });

    it('loop: restarts from Start after the End frame', () => {
      const { driven, el } = mount(build);
      (el('playback') as HTMLSelectElement).value = 'loop';
      el('play').click();
      pump(8);
      expect(driven).toEqual([0, 30, 60, 90, 0, 30, 60, 90, 0]);
      expect(el('play').title).toBe('Pause'); // still running
    });

    it('loop: a whole-turn sweep skips the Start frame at the seam (End already showed that pose)', () => {
      const { driven, el } = mount(build);
      (el('end') as HTMLInputElement).value = '360';
      (el('playback') as HTMLSelectElement).value = 'loop';
      el('play').click();
      pump(8);
      // No 0 after 360: that frame would hold the mechanism still for one step.
      expect(driven).toEqual([0, 120, 240, 360, 120, 240, 360, 120, 240]);
    });

    it('loop: a multi-turn sweep and a non-zero start still meet at the seam', () => {
      const { driven, el } = mount(build);
      (el('start') as HTMLInputElement).value = '45';
      (el('end') as HTMLInputElement).value = '765';
      (el('playback') as HTMLSelectElement).value = 'loop';
      el('play').click();
      pump(5);
      expect(driven).toEqual([45, 285, 525, 765, 285, 525]);
    });

    it('reciprocate: bounces at both ends', () => {
      const { driven, el } = mount(build);
      (el('playback') as HTMLSelectElement).value = 'reciprocate';
      el('play').click();
      pump(8);
      expect(driven).toEqual([0, 30, 60, 90, 60, 30, 0, 30, 60]);
    });

    it('stop: halts and drives back to the value at open', () => {
      const { driven, settle, el } = mount(build);
      (el('playback') as HTMLSelectElement).value = 'loop';
      el('play').click();
      pump(2);
      el('stop').click();
      expect(driven[driven.length - 1]).toBe(0); // restValue captured at open
      expect(el('play').title).toBe('Play');
      expect(settle).toHaveBeenCalled();
    });

    it('× stops first, driving the part back, then closes the bar', () => {
      const { bar, driven, settle, el } = mount(build);
      (el('playback') as HTMLSelectElement).value = 'loop';
      el('play').click();
      pump(2);
      el('close').click();
      expect(driven).toEqual([0, 30, 60, 0]);
      expect(settle).toHaveBeenCalled();
      expect(bar.isOpen()).toBe(false);
      expect(bar.isPlaying()).toBe(false);
      expect(bar.mateId()).toBe(null);
    });
  });
}

describe('the animate bar on the workspace host', () => {
  function mountInHost() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const driven: number[] = [];
    const settle = vi.fn();
    const hosted = inHost(container, fakeHost(driven, settle));
    const el = (ref: string) => container.querySelector<HTMLElement>(`[data-ref="${ref}"]`)!;
    return { ...hosted, container, driven, settle, el };
  }

  it('is a strip in the bottom slot with no title bar of its own, hidden until opened on a mate', () => {
    const { workspace, workspaceHost, container } = mountInHost();
    const root = workspace.surface.root;
    expect(root.dataset.workspace).toBe('animate');
    expect(root.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('[data-ref="workspace-bar"]')).toBeNull();
    // Its only close button is the bar's ×.
    expect(container.querySelectorAll('[data-ref="close"]')).toHaveLength(1);
    expect(workspaceHost.openElement('bottom')).toBeNull();
    workspace.open({ mateId: 'm1', kind: 'angle' });
    expect(workspace.isOpen).toBe(true);
    // The drag readout lifts above this.
    expect(workspaceHost.openElement('bottom')).toBe(root);
    // It takes no room from the scene.
    expect(container.style.getPropertyValue('--fluidcad-scene-right')).toBe('');
    expect(container.style.getPropertyValue('--fluidcad-scene-bottom')).toBe('');
  });

  it('opens only over an assembly, and a part on screen closes it: playback stops where it is', () => {
    const { workspace, workspaceHost, driven, settle, el } = mountInHost();
    sceneKind = 'part';
    workspace.open({ mateId: 'm1', kind: 'angle' });
    expect(workspace.isOpen).toBe(false);
    sceneKind = 'assembly';
    workspace.open({ mateId: 'm1', kind: 'angle' });
    (el('end') as HTMLInputElement).value = '90';
    (el('steps') as HTMLInputElement).value = '3';
    el('play').click();
    pump(2);
    sceneKind = 'part';
    workspaceHost.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    expect(workspace.instance.isPlaying()).toBe(false);
    expect(workspace.instance.mateId()).toBe(null);
    // Not driven back: the pose belongs to a scene that is not on screen.
    expect(driven).toEqual([0, 30, 60]);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('a drag\'s readout lifts above the open bar, and falls back to its own row when the bar closes', () => {
    const { workspace, workspaceHost, container } = mountInHost();
    const readout = new DragReadout(container);
    // As the assembly rail wires it.
    readout.setObstacle(() => workspaceHost.openElement('bottom'));
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1600, bottom: 900, width: 1600, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    workspace.surface.root.getBoundingClientRect = () => ({ left: 600, top: 790, right: 1000, bottom: 876, width: 400, height: 86, x: 600, y: 790, toJSON: () => ({}) });
    const pill = () => [...container.children].find(child => child.textContent?.startsWith('Angle')) as HTMLElement;
    workspace.open({ mateId: 'm1', kind: 'angle' });
    readout.update({ kind: 'angle', value: 30 });
    // 8px clear of the bar's top edge.
    expect(pill().style.bottom).toBe(`${900 - 790 + 8}px`);
    workspace.setOpen(false);
    readout.update({ kind: 'angle', value: 31 });
    expect(pill().style.bottom).toBe('');
    readout.dispose();
  });

  it('is not remembered open: a new page leaves it closed', async () => {
    const { workspace } = mountInHost();
    await new Promise(resolve => setTimeout(resolve, 0));
    workspace.open({ mateId: 'm1', kind: 'angle' });
    expect(localStorage.getItem('fluidcad.workspace:animate:/ws')).toBeNull();
  });

  it('goes with the rail: disposed, it stops playing and leaves the page, and registers again for the next rail', () => {
    const { workspace, workspaceHost, container, el } = mountInHost();
    workspace.open({ mateId: 'm1', kind: 'angle' });
    el('play').click();
    const root = workspace.surface.root;
    workspace.dispose();
    expect(workspace.instance.isPlaying()).toBe(false);
    expect(root.isConnected).toBe(false);
    expect(workspaceHost.openElement('bottom')).toBeNull();
    const next = workspaceHost.register(ANIMATE_WORKSPACE, AnimateBar.module(fakeHost([], () => {})));
    next.open({ mateId: 'm2', kind: 'slide' });
    expect(container.querySelectorAll('[data-workspace="animate"]')).toHaveLength(1);
  });
});

describe('the standalone animate bar (fluidcad/viewer-ui)', () => {
  function mountStandalone() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const driven: number[] = [];
    const settle = vi.fn();
    const onClose = vi.fn();
    const bar = new StandaloneAnimateBar(container, fakeHost(driven, settle), onClose);
    const el = (ref: string) => container.querySelector<HTMLElement>(`[data-ref="${ref}"]`)!;
    return { bar, container, driven, settle, onClose, el };
  }

  it('is seated where the bottom slot seats it, and its open element is there while it is open', () => {
    const { bar, container } = mountStandalone();
    const root = container.querySelector<HTMLElement>('[data-workspace="animate"]')!;
    expect(bar.isOpen()).toBe(false);
    expect(bar.openElement()).toBeNull();
    const seated = document.createElement('div');
    WorkspaceHost.seatBottom(seated);
    expect([...seated.classList].every(name => root.classList.contains(name))).toBe(true);
    bar.open({ mateId: 'm1', kind: 'angle' });
    expect(bar.isOpen()).toBe(true);
    expect(bar.openElement()).toBe(root);
  });

  it('close tells the page once, and only when it was open; × does the same', () => {
    const { bar, onClose, el } = mountStandalone();
    bar.close();
    expect(onClose).not.toHaveBeenCalled();
    bar.open({ mateId: 'm1', kind: 'angle' });
    bar.close();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(bar.isOpen()).toBe(false);
    bar.open({ mateId: 'm1', kind: 'angle' });
    el('close').click();
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(bar.isOpen()).toBe(false);
  });

  it('clearing a scene cancels playback without restoring its pose, and hides the bar', () => {
    const { bar, driven, settle, onClose } = mountStandalone();
    bar.open({ mateId: 'm1', kind: 'angle' });
    bar.play();
    bar.clear();
    pump(4);
    expect(driven).toEqual([0]);
    expect(settle).not.toHaveBeenCalled();
    expect(bar.mateId()).toBe(null);
    expect(bar.isOpen()).toBe(false);
    expect(bar.isPlaying()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('pause holds the pose and settles; dispose stops and removes the bar', () => {
    const { bar, container, settle } = mountStandalone();
    bar.open({ mateId: 'm1', kind: 'angle' });
    bar.play();
    bar.pause();
    expect(bar.isPlaying()).toBe(false);
    expect(settle).toHaveBeenCalledTimes(1);
    bar.play();
    bar.dispose();
    expect(bar.isPlaying()).toBe(false);
    expect(container.querySelector('[data-workspace="animate"]')).toBeNull();
  });
});
