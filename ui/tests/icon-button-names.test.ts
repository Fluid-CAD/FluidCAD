// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { FROM_TITLE_ATTR, nameIconButton, watchIconButtons } from '../src/ui/icon-button-names';

/**
 * Icon buttons are named in `title` all over the chrome, which a finger
 * never sees and a screen reader may not read as the name. One watch gives
 * each its `title` as its `aria-label`, and leaves every button that names
 * itself alone.
 */

let stop: (() => void) | null = null;

function host(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

/** Let the MutationObserver's records be delivered. */
const settled = () => new Promise<void>(resolve => setTimeout(resolve, 0));

afterEach(() => {
  stop?.();
  stop = null;
  document.body.innerHTML = '';
});

describe('an icon button\'s name', () => {
  it('is its title, when it has no words and no name of its own', () => {
    const el = host(`
      <button id="svg" title="Add parameter"><svg></svg></button>
      <button id="glyph" title="Close">×</button>
      <button id="span" title="Delete parameter"><span class="[&>svg]:size-4"><svg></svg></span></button>
      <button id="words" title="A dry run: the hub checks everything">Check</button>
      <button id="own" title="Pen mode is on" aria-label="Pen mode"><svg></svg></button>
      <button id="labelled" title="Remove" aria-labelledby="x"><svg></svg></button>
      <button id="bare"><svg></svg></button>
      <div id="handle" title="Drag to resize"></div>`);
    stop = watchIconButtons(el);
    const name = (id: string) => el.querySelector(`#${id}`)!.getAttribute('aria-label');
    expect(name('svg')).toBe('Add parameter');
    expect(name('glyph')).toBe('Close');
    expect(name('span')).toBe('Delete parameter');
    // Its words are its name; the title describes it.
    expect(name('words')).toBeNull();
    expect(name('own')).toBe('Pen mode');
    expect(name('labelled')).toBeNull();
    expect(name('bare')).toBeNull();
    expect(name('handle')).toBeNull();
    expect(el.querySelector('#svg')!.hasAttribute(FROM_TITLE_ATTR)).toBe(true);
    expect(el.querySelector('#own')!.hasAttribute(FROM_TITLE_ATTR)).toBe(false);
  });

  it('is given to buttons built later, and follows a title that changes', async () => {
    const el = host('');
    stop = watchIconButtons(el);
    const panel = document.createElement('div');
    panel.innerHTML = '<div><button title="Show its connectors"><svg></svg></button></div>';
    el.appendChild(panel);
    const button = panel.querySelector('button')!;
    await settled();
    expect(button.getAttribute('aria-label')).toBe('Show its connectors');

    button.title = 'Hide its connectors';
    await settled();
    expect(button.getAttribute('aria-label')).toBe('Hide its connectors');

    // A title assigned after the button is in the page, as most of the chrome does it.
    const late = document.createElement('button');
    late.innerHTML = '<svg></svg>';
    el.appendChild(late);
    late.title = 'Toggle grid';
    await settled();
    expect(late.getAttribute('aria-label')).toBe('Toggle grid');
  });

  it('is taken back when the button comes to say its own name, or loses its title', async () => {
    const el = host('<button title="Pen mode is off"><svg></svg></button>');
    stop = watchIconButtons(el);
    const button = el.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Pen mode is off');
    button.innerHTML = '<svg></svg><span>Pen mode</span>';
    await settled();
    expect(button.hasAttribute('aria-label')).toBe(false);
    expect(button.hasAttribute(FROM_TITLE_ATTR)).toBe(false);

    button.innerHTML = '<svg></svg>';
    await settled();
    expect(button.getAttribute('aria-label')).toBe('Pen mode is off');
    button.removeAttribute('title');
    await settled();
    expect(button.hasAttribute('aria-label')).toBe(false);
  });

  it('never replaces a name its author gives later', () => {
    const el = host('<button title="Settings"><svg></svg></button>');
    const button = el.querySelector('button')!;
    nameIconButton(button);
    expect(button.getAttribute('aria-label')).toBe('Settings');
    // The author names it afterwards: it is theirs from then on, whatever the title becomes.
    button.setAttribute('aria-label', 'Viewport settings');
    button.title = 'Settings (S)';
    nameIconButton(button);
    expect(button.getAttribute('aria-label')).toBe('Viewport settings');
    expect(button.hasAttribute(FROM_TITLE_ATTR)).toBe(false);
  });

  it('stops when told to', async () => {
    const el = host('');
    const end = watchIconButtons(el);
    end();
    el.innerHTML = '<button title="Close"><svg></svg></button>';
    await settled();
    expect(el.querySelector('button')!.hasAttribute('aria-label')).toBe(false);
  });
});
