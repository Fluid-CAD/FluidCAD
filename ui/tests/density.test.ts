// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PointerKind } from '../src/input/pointer-kind';
import {
  DENSITY_ATTR, DENSITY_PREFERENCES, DensityController, currentDensity, parseDensityPreference,
  type DensityEnv,
} from '../src/ui/density';

/**
 * The density of the chrome: `data-density` on
 * `<html>`, Compact or Comfortable, from a preference of three values. Auto
 * goes comfortable by what the device has (`any-pointer: coarse`) or shows
 * (the first touch or pen event), and never goes back in the session; a
 * choice said outright always wins; an embedded viewer's page is left alone
 * unless it opts in.
 *
 * The controller is given its device through `DensityEnv`, so each case here
 * builds the one it is about: a root element of its own, never the shared
 * document's.
 */

class FakeStorage {
  readonly items = new Map<string, string>();
  getItem = (key: string): string | null => this.items.get(key) ?? null;
  setItem = (key: string, value: string): void => {
    this.items.set(key, value);
  };
}

/** `(any-pointer: coarse)`, as the test says it answers, with the `change` a device sends when that turns. */
class FakeQuery {
  private readonly heard: ((e: MediaQueryListEvent) => void)[] = [];
  constructor(public matches: boolean) {}
  addEventListener = (_type: string, fn: unknown): void => {
    this.heard.push(fn as (e: MediaQueryListEvent) => void);
  };
  turn(matches: boolean): void {
    this.matches = matches;
    for (const fn of this.heard) {
      fn({ matches } as MediaQueryListEvent);
    }
  }
}

type Device = {
  root: HTMLElement;
  coarse: FakeQuery;
  kept: FakeStorage;
  session: FakeStorage;
  /** A pointer of `kind` comes into use, as `pointer-kind.ts` reports it. */
  use(kind: PointerKind): void;
  env: DensityEnv;
};

function device(options: { app?: boolean; coarse?: boolean; written?: string; last?: PointerKind } = {}): Device {
  const root = document.createElement('html');
  if (options.app !== false) {
    root.setAttribute('data-fluidcad-app', '');
  }
  if (options.written !== undefined) {
    root.setAttribute(DENSITY_ATTR, options.written);
  }
  const coarse = new FakeQuery(options.coarse === true);
  const kept = new FakeStorage();
  const session = new FakeStorage();
  const listeners = new Set<(kind: PointerKind) => void>();
  let last: PointerKind = options.last ?? 'mouse';
  return {
    root, coarse, kept, session,
    use(kind) {
      if (kind === last) {
        return;
      }
      last = kind;
      for (const fn of [...listeners]) {
        fn(kind);
      }
    },
    env: {
      root, coarse, kept, session,
      lastPointerKind: () => last,
      onPointerKindChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
  };
}

function started(d: Device): DensityController {
  const controller = new DensityController(d.env);
  controller.start();
  return controller;
}

const attr = (d: Device) => d.root.getAttribute(DENSITY_ATTR);

afterEach(() => {
  document.documentElement.removeAttribute(DENSITY_ATTR);
  document.documentElement.removeAttribute('data-fluidcad-app');
});

describe('Auto', () => {
  it('is the preference until one is chosen, and compact on a device with a mouse alone', () => {
    const d = device();
    const controller = started(d);
    expect(controller.preference).toBe('auto');
    expect(attr(d)).toBe('compact');
    expect(controller.density).toBe('compact');
  });

  it('is comfortable from the start where the device has a finger or a pen at all', () => {
    const d = device({ coarse: true });
    expect(started(d).density).toBe('comfortable');
    expect(attr(d)).toBe('comfortable');
  });

  it.each(['touch', 'pen'] as const)('goes comfortable at the first %s event', (kind) => {
    const d = device();
    const controller = started(d);
    const heard = vi.fn();
    controller.onChange(heard);
    d.use(kind);
    expect(attr(d)).toBe('comfortable');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith('comfortable');
  });

  it('counts a finger that pressed before the page was marked', () => {
    const d = device({ last: 'touch' });
    expect(started(d).density).toBe('comfortable');
  });

  it('does not flip back when the mouse is picked up again, however often the two alternate', () => {
    const d = device();
    const controller = started(d);
    const heard = vi.fn();
    controller.onChange(heard);
    for (const kind of ['touch', 'mouse', 'pen', 'mouse', 'touch', 'mouse'] as const) {
      d.use(kind);
      expect(attr(d)).toBe('comfortable');
    }
    // One change in all: the chrome was re-laid out once.
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('stays comfortable on the pages the tab opens next, and starts over in a new session', () => {
    const first = device();
    started(first);
    first.use('touch');
    // The next page of the same tab: the same session storage, a mouse so far.
    const next = device();
    next.env.session = first.session;
    expect(new DensityController(next.env).density).toBe('compact');
    expect(started(next).density).toBe('comfortable');
    // Another session of the same browser: only what outlives the tab is shared.
    const later = device();
    later.env.kept = first.kept;
    expect(started(later).density).toBe('compact');
  });

  it('follows a touch screen that turns up later', () => {
    const d = device();
    started(d);
    d.coarse.turn(true);
    expect(attr(d)).toBe('comfortable');
    // And keeps it when the screen goes again.
    d.coarse.turn(false);
    expect(attr(d)).toBe('comfortable');
  });
});

describe('a choice said outright', () => {
  it('wins over the device: Compact on a tablet, Comfortable under a mouse', () => {
    const tablet = device({ coarse: true });
    const onTablet = started(tablet);
    onTablet.setPreference('compact');
    expect(attr(tablet)).toBe('compact');
    tablet.use('touch');
    tablet.use('pen');
    expect(attr(tablet)).toBe('compact');

    const desk = device();
    const onDesk = started(desk);
    onDesk.setPreference('comfortable');
    expect(attr(desk)).toBe('comfortable');
    desk.use('mouse');
    expect(attr(desk)).toBe('comfortable');
  });

  it('gives way to the device again when Auto is chosen back, with what was seen meanwhile', () => {
    const d = device();
    const controller = started(d);
    controller.setPreference('compact');
    d.use('touch');
    expect(attr(d)).toBe('compact');
    controller.setPreference('auto');
    expect(attr(d)).toBe('comfortable');

    const untouched = device();
    const other = started(untouched);
    other.setPreference('comfortable');
    other.setPreference('auto');
    expect(attr(untouched)).toBe('compact');
  });

  it('tells its listeners of a change, and only of one', () => {
    const d = device();
    const controller = started(d);
    const heard = vi.fn();
    const stop = controller.onChange(heard);
    controller.setPreference('comfortable');
    controller.setPreference('comfortable');
    expect(heard.mock.calls).toEqual([['comfortable']]);
    stop();
    controller.setPreference('compact');
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('what the next page starts from', () => {
  it('is the choice the last page of this origin kept', () => {
    const d = device({ coarse: true });
    started(d).setPreference('compact');
    expect(d.kept.items.get('fluidcad-density')).toBe('compact');
    const next = device({ coarse: true });
    next.env.kept = d.kept;
    const controller = started(next);
    expect(controller.preference).toBe('compact');
    expect(attr(next)).toBe('compact');
  });

  it('is the choice the server wrote into the markup, ahead of what the origin kept', () => {
    const d = device({ written: 'comfortable' });
    d.kept.setItem('fluidcad-density', 'compact');
    const controller = started(d);
    expect(controller.preference).toBe('comfortable');
    expect(attr(d)).toBe('comfortable');
  });

  it('is Auto for anything kept that is not a choice', () => {
    const d = device();
    d.kept.setItem('fluidcad-density', 'huge');
    expect(started(d).preference).toBe('auto');
    expect(DENSITY_PREFERENCES.map(parseDensityPreference)).toEqual(['auto', 'compact', 'comfortable']);
    for (const value of [undefined, null, '', 'Comfortable', 3]) {
      expect(parseDensityPreference(value)).toBe('auto');
    }
  });

  it('works where the browser keeps nothing, or refuses', () => {
    const none = device({ coarse: true });
    none.env.kept = null;
    none.env.session = null;
    none.env.coarse = null;
    const controller = started(none);
    expect(controller.density).toBe('compact');
    none.use('touch');
    expect(attr(none)).toBe('comfortable');

    const refusing = device();
    const refuse = (): never => {
      throw new DOMException('denied', 'SecurityError');
    };
    refusing.env.kept = { getItem: refuse, setItem: refuse };
    refusing.env.session = { getItem: refuse, setItem: refuse };
    const second = started(refusing);
    second.setPreference('comfortable');
    expect(attr(refusing)).toBe('comfortable');
  });
});

describe('a page that embeds the viewer', () => {
  it('is never marked: its <html> is somebody else\'s', () => {
    const d = device({ app: false, coarse: true });
    const controller = started(d);
    d.use('touch');
    controller.setPreference('comfortable');
    expect(d.root.hasAttribute(DENSITY_ATTR)).toBe(false);
    expect(controller.density).toBe('compact');
    expect(d.kept.items.size).toBe(0);
  });

  it('opts in by writing the attribute: its own choice, or `auto` for the device\'s', () => {
    const fixed = device({ app: false, written: 'comfortable' });
    const controller = started(fixed);
    expect(controller.preference).toBe('comfortable');
    expect(attr(fixed)).toBe('comfortable');
    // The app's own kept choice is not the embedding page's.
    const auto = device({ app: false, written: 'auto' });
    auto.kept.setItem('fluidcad-density', 'comfortable');
    started(auto);
    expect(attr(auto)).toBe('compact');
    auto.use('pen');
    expect(attr(auto)).toBe('comfortable');
  });
});

describe('the density the code reads', () => {
  it('is the attribute on the page, compact where there is none', () => {
    expect(currentDensity()).toBe('compact');
    document.documentElement.setAttribute(DENSITY_ATTR, 'comfortable');
    expect(currentDensity()).toBe('comfortable');
    document.documentElement.setAttribute(DENSITY_ATTR, 'compact');
    expect(currentDensity()).toBe('compact');
  });
});
