// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { TopBarActions } from '../src/ui/top-bar-actions';

/**
 * The top bar's icon buttons say their name under the icon under the
 * comfortable density: a finger gets no
 * tooltip. The caption is in the markup always and shown by the
 * `comfortable:` variant alone; every button has an accessible name whatever
 * the density.
 */

afterEach(() => {
  document.body.innerHTML = '';
});

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const bar = new TopBarActions(container, {
    onImport: () => {},
    onSettings: () => {},
    export: { onExport: () => {}, captureThumbnail: async () => new Blob() },
  });
  const caption = (button: Element) => button.querySelector<HTMLElement>('[data-ref="action-caption"]');
  return { container, bar, caption, buttons: () => [...container.querySelectorAll('button')] };
}

describe('the top bar\'s captions', () => {
  it('names every icon button in a word, and gives each an accessible name', () => {
    const h = mount();
    const named = Object.fromEntries(h.buttons().map(b => [b.getAttribute('aria-label'), h.caption(b)?.textContent]));
    expect(named).toEqual({
      'Import a STEP file': 'Import',
      'Export a solid or surface': 'Export',
      'Settings': 'Settings',
      'Switch to light theme': 'Theme',
      'Actions': 'Menu',
    });
    for (const button of h.buttons()) {
      expect(button.getAttribute('aria-label')).toBeTruthy();
      expect(button.title).toBe(button.getAttribute('aria-label'));
    }
  });

  it('shows them under the comfortable density only: every class that shows one, or makes room, is the variant\'s', () => {
    const h = mount();
    for (const button of h.buttons()) {
      const classes = h.caption(button)!.className.split(' ');
      expect(classes).toContain('hidden');
      expect(classes).toContain('comfortable:block');
      const layout = button.className.split(' ').filter(name => /flex-col|grid|gap-y|content-center|justify-items/.test(name));
      expect(layout.length).toBeGreaterThan(0);
      expect(layout.filter(name => !name.startsWith('comfortable:'))).toEqual([]);
      // The icon is still the button's first child, as the callers that redress it expect.
      expect(button.firstElementChild!.querySelector('svg')).not.toBeNull();
    }
  });

  it('captions a host\'s icon button with its label, and not one that already shows its word', () => {
    const h = mount();
    const packages = { icon: '<svg></svg>', title: 'Packages in this project', label: 'Packages', onClick: () => {} };
    const button = h.bar.addAction(packages);
    expect(h.caption(button)!.textContent).toBe('Packages');
    expect(h.caption(button)!.className.split(' ')).toContain('comfortable:block');

    h.bar.setAction(button, { ...packages, title: 'Publish this package on the hub', label: 'Publish', look: 'accent' });
    expect(h.caption(button)!.className).toBe('hidden');
    expect(button.querySelector('[data-ref="action-label"]')!.textContent).toBe('Publish');
    expect(button.getAttribute('aria-label')).toBe('Publish this package on the hub');

    h.bar.setAction(button, { ...packages, label: undefined });
    expect(h.caption(button)!.textContent).toBe('Packages in this project');
    expect(h.caption(button)!.className.split(' ')).toEqual(expect.arrayContaining(['comfortable:block', 'truncate']));
  });
});
