import { expect, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import type { SubSelection } from '../../src/types';
import type { SelectedEntity, Viewer } from '../../src/viewer';
import type { FakeSelectionServer } from './fake-selection-server';

// What a test of a profile dialog with a Solid / Surface kind (revolve, and
// sweep next) drives it with: a viewer that records the highlight and the
// pick channels, the dialog's DOM by role, and the bodies the dialog sent to
// a stubbed network (FakeSelectionServer).

/** The toolbar measures itself with a ResizeObserver, which jsdom lacks. */
export function stubResizeObserver(): void {
  if (typeof ResizeObserver === 'undefined') {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
}

/** An edge of a body by its viewport address; its `sub` is the edge variant itself, so it passes where a click's sub-shape is asked for. */
export const edge = (index: number, shapeId = 'box-solid') => ({ shapeId, sub: { type: 'edge' as const, index } });

/** A face of a body by its viewport address. */
export const face = (index: number, shapeId = 'box-solid') => ({ shapeId, sub: { type: 'face' as const, index } });

/** A viewer that records the highlight and the pick channels; every other call is a no-op. */
export function stubViewer() {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[] }[] = [];
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickProfileWires: false,
    pickAxes: false,
    sceneIsEmpty: false,
    missedSketchRender: false,
    isRegionPicking: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
    highlightEntities: (entities: SelectedEntity[], wireIds: string[] = [], shapeIds: string[] = []) =>
      highlights.push({ entities, wireIds, shapeIds }),
    clearHighlight: () => highlights.push({ entities: [], wireIds: [], shapeIds: [] }),
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, highlights, channels: base };
}

/** The dialog's DOM, found by its panel's id: its rows by role, its tabs, chips and fields. */
export function dialogDom(panelId: string) {
  const panel = () => document.getElementById(panelId)!;
  const role = <T extends HTMLElement = HTMLElement>(name: string) => panel().querySelector<T>(`[data-role="${name}"]`)!;
  const tab = (host: string, label: string) =>
    [...role(host).querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
  /** On show: neither hidden by a class nor by the kind's inline style, on itself or a wrapper. */
  const shows = (name: string) => {
    for (let el: HTMLElement | null = role(name); el && el !== panel(); el = el.parentElement) {
      if (el.classList.contains('hidden') || el.style.display === 'none') {
        return false;
      }
    }
    return true;
  };
  const chips = (slot: string) =>
    [...role(slot).querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
  const type = (name: string, value: string) => {
    const input = role<HTMLInputElement>(name);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const check = (name: string, checked: boolean) => {
    const input = role<HTMLInputElement>(name);
    input.checked = checked;
    input.dispatchEvent(new Event('change'));
  };
  /** The slot wears the primary border: it is the one a viewport click lands in. */
  const armed = (slot: string) => role(slot).querySelector('.border-primary') !== null;
  return {
    panel, role, tab, shows, chips, type, check, armed,
    surface: () => tab('kind-tabs', 'Surface').click(),
    /** Surface with the sketch that came over from Solid taken back off: the profile slot holds nothing. */
    surfaceAlone: () => {
      tab('kind-tabs', 'Surface').click();
      role('surface-profile-slot').querySelector<HTMLButtonElement>('button[title="Remove this selection"]')?.click();
    },
    solid: () => tab('kind-tabs', 'Solid').click(),
    /** The kind tab on show. */
    kind: () => (tab('kind-tabs', 'Surface').className.includes('btn-primary') ? 'surface' : 'solid'),
    message: () => role('message').textContent,
    statement: () => role('preview').textContent,
    apply: () => role<HTMLButtonElement>('apply').click(),
  };
}

/** A click on a body's edge or face, as the viewer hands it to the dialog. */
export function clicker(service: { handleClick(shapeId: string | null, sub: SubSelection): void }) {
  return (entity: { shapeId: string; sub: SubSelection }) => service.handleClick(entity.shapeId, entity.sub);
}

/** Let the debounced statement preview and the ghost chained onto it run. */
export const previewed = () => vi.advanceTimersByTimeAsync(300);

/**
 * The bodies a dialog sent to the server `server` answers with (each test
 * installs its own), without the fields the page adds (the active part, the
 * value scope).
 */
export function sentBodies(server: () => FakeSelectionServer) {
  const sent = (route: string) =>
    server().bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body as Record<string, any>);
  return {
    sent,
    applies: () => sent('api/apply-feature').filter(body => !body.preview),
    lastPreview: () => sent('api/apply-feature').filter(body => body.preview).at(-1)!,
    lastGhost: () => sent('api/feature-ghost').at(-1)!,
  };
}

/** The ghost route's answer of one surface body. */
export const SURFACE_BODY = { success: true, solids: [{ kind: 'surface', meshes: [] }] };

/** A refusal the server marks as one to show. */
export const marked = (reason: string) => ({ success: false, reason, surface: true });

/** None of `fields` is in `body`, not even empty: what a surface's requests leave out. */
export function expectNone(body: Record<string, unknown>, fields: readonly string[]): void {
  for (const field of fields) {
    expect(field in body, field).toBe(false);
  }
}
