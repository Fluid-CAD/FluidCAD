// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { Navbar } from '../src/ui/navbar/navbar';

// Workbench filtering: 'part' groups hide in assembly mode and vice versa;
// a mode-'all' group (the Connector tool) stays on the bar in BOTH — the
// a90ba6b6 mode filter had silently dropped it from assembly files.

beforeAll(() => {
  // jsdom has no ResizeObserver/rAF; the scroller only measures with them.
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  const hosts = {
    part: navbar.addGroup('modify'),
    assembly: navbar.addGroup('assembly-tools', { mode: 'assembly' }),
    all: navbar.addGroup('connector', { mode: 'all' }),
  };
  return { navbar, hosts };
}

const hidden = (host: HTMLElement) => host.classList.contains('hidden');

describe('navbar workbench modes', () => {
  it('shows part + all groups in part mode, assembly + all in assembly mode', () => {
    const { navbar, hosts } = mount();
    expect(hidden(hosts.part)).toBe(false);
    expect(hidden(hosts.assembly)).toBe(true);
    expect(hidden(hosts.all)).toBe(false);

    navbar.setMode('assembly');
    expect(hidden(hosts.part)).toBe(true);
    expect(hidden(hosts.assembly)).toBe(false);
    expect(hidden(hosts.all)).toBe(false);

    navbar.setMode('part');
    expect(hidden(hosts.part)).toBe(false);
    expect(hidden(hosts.assembly)).toBe(true);
    expect(hidden(hosts.all)).toBe(false);
  });

  it('keeps visibility votes working on an all-mode group across mode flips', () => {
    const { navbar, hosts } = mount();
    navbar.setGroupVisible('connector', false);
    expect(hidden(hosts.all)).toBe(true);
    navbar.setMode('assembly');
    expect(hidden(hosts.all)).toBe(true);
    navbar.setGroupVisible('connector', true);
    expect(hidden(hosts.all)).toBe(false);
  });

  it('an exclusive part-mode takeover does not suppress groups in assembly mode', () => {
    const { navbar, hosts } = mount();
    navbar.addGroup('sketch', { exclusive: true, visible: true });
    // Part mode: the exclusive group owns the bar.
    expect(hidden(hosts.part)).toBe(true);
    expect(hidden(hosts.all)).toBe(true);
    // Assembly mode: the part-mode exclusive is off-bar — assembly + all show.
    navbar.setMode('assembly');
    expect(hidden(hosts.assembly)).toBe(false);
    expect(hidden(hosts.all)).toBe(false);
  });

  it('cover shows the given tools in place of every group, whatever the mode, and gives the bar back as the owners left it', () => {
    const { navbar, hosts } = mount();
    const bar = hosts.part.parentElement!;
    const tools = document.createElement('div');
    navbar.cover(tools);
    expect(navbar.isCovered).toBe(true);
    expect(tools.isConnected).toBe(true);
    expect(hidden(bar)).toBe(true);
    expect(hidden(tools.parentElement!)).toBe(false);
    // The owners go on setting their groups underneath.
    navbar.setMode('assembly');
    navbar.setGroupVisible('connector', false);
    expect(hidden(bar)).toBe(true);

    navbar.cover(null);
    expect(navbar.isCovered).toBe(false);
    expect(tools.isConnected).toBe(false);
    expect(hidden(bar)).toBe(false);
    expect(hidden(hosts.part)).toBe(true);
    expect(hidden(hosts.assembly)).toBe(false);
    expect(hidden(hosts.all)).toBe(true);
  });
});

// Another contributor's buttons at the end of an app's group (a package's
// commands, D25): after everything the owner puts there, kept when the owner
// rebuilds its host, shown with the group, and out of the way while an
// exclusive group (the sketcher) owns the bar, even in a group immune to it.
describe('a group\'s end', () => {
  it('sits right after the owner\'s tools, survives the owner\'s rebuilds, and shows with the group', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const navbar = new Navbar(container);
    const create = navbar.addGroup('create', { immune: true });
    const modify = navbar.addGroup('modify');
    const sketch = navbar.addGroup('sketch', { visible: false, exclusive: true });
    expect(navbar.groupEnd('nope')).toBeNull();
    const end = navbar.groupEnd('create')!;
    expect(navbar.groupEnd('create')).toBe(end);
    expect(create.nextElementSibling).toBe(end);
    const tool = document.createElement('button');
    end.appendChild(tool);
    create.replaceChildren(document.createElement('button'));
    expect(end.contains(tool)).toBe(true);
    expect(hidden(end)).toBe(false);

    // The sketcher owns the bar: the immune group's own tools stay, another's leave.
    navbar.setGroupVisible('sketch', true);
    expect(hidden(create)).toBe(false);
    expect(hidden(end)).toBe(true);
    navbar.setGroupVisible('sketch', false);
    expect(hidden(end)).toBe(false);

    const modifyEnd = navbar.groupEnd('modify')!;
    navbar.setMode('assembly');
    expect(hidden(modify)).toBe(true);
    expect(hidden(modifyEnd)).toBe(true);
    navbar.setMode('part');

    navbar.freeze();
    expect(end.hasAttribute('inert')).toBe(true);
    navbar.unfreeze();
    expect(end.hasAttribute('inert')).toBe(false);

    navbar.removeGroup('modify');
    expect(modifyEnd.isConnected).toBe(false);
    expect(sketch.isConnected).toBe(true);
  });
});
