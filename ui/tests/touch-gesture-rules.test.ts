// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DrawingView } from '../src/interactive/flat-view/drawing-view';

/**
 * The stylesheet's rules for fingers and pens: the page neither zooms nor swipes away, the scene and
 * the drawings keep every gesture on them, and where the main pointer is a
 * finger the chrome is not selectable and its hover-only controls show.
 *
 * jsdom lays nothing out and applies no media query, so nothing here checks
 * what a browser does with the rules. These checks keep the rules in place,
 * and keep their selectors matching the markup they were written against:
 * several name a class or an attribute another file writes.
 */

const SRC = resolve(__dirname, '../src');
const css = readFileSync(join(SRC, 'styles.css'), 'utf8');

/**
 * What the `html` of the app's own pages carries, and the rules for the
 * whole page are written against: the stylesheet is also the embedded
 * viewer's (viewer-ui.ts), whose page is somebody else's document.
 */
const APP = 'html[data-fluidcad-app]';
/** What Viewer stamps on the element it is given: in a page that embeds the viewer, the one box that is ours. */
const VIEWER = '[data-fluidcad-viewer]';
const APP_PAGES = ['index.html', 'web.html', 'start.html', 'web-start.html'];

/** The CSS with comments blanked, so a comment's braces or selectors never count. */
const code = css.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '));

type Rule = { prelude: string; body: string };

/** Every rule at the top level of `source`: its prelude with single spaces, and its body. */
function rulesOf(source: string): Rule[] {
  const rules: Rule[] = [];
  let depth = 0;
  let preludeStart = 0;
  let bodyStart = 0;
  let prelude = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') {
      if (depth === 0) {
        prelude = source.slice(preludeStart, i).trim().replace(/\s+/g, ' ');
        bodyStart = i + 1;
      }
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        rules.push({ prelude, body: source.slice(bodyStart, i) });
        preludeStart = i + 1;
      }
    } else if (ch === ';' && depth === 0) {
      preludeStart = i + 1;
    }
  }
  return rules;
}

const topLevel = rulesOf(code);
/** The block for a main pointer that is a finger, or cannot hover. */
const touchBlock = topLevel.find(rule => rule.prelude === '@media (hover: none), (pointer: coarse)');
const touchRules = rulesOf(touchBlock?.body ?? '');

/**
 * The same rules under the comfortable density: the media query
 * tells the main pointer only, and `data-density` on `<html>` (ui/density.ts)
 * also knows the touch screen of a device whose main pointer is a mouse.
 */
const DENSITY = '[data-density="comfortable"]';
/** The page-level rules again, nested under the app's page at that density. */
const densityBlock = topLevel.find(rule => rule.prelude === `${APP}${DENSITY}`);
const densityRules = rulesOf(densityBlock?.body ?? '');
const squeezed = (text: string): string => text.trim().replace(/\s+/g, ' ');

const declares = (rule: Rule | undefined, property: string, value: string): boolean =>
  new RegExp(`(^|[;{\\s])${property}:\\s*${value}\\s*;`).test(rule?.body ?? '');

/** An element built from HTML, in the document so that selectors with ancestors can match. */
function el(html: string, select?: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return select ? host.querySelector(select)! : host.firstElementChild!;
}

/** The document as one of the app's own pages, or as a page that embeds the viewer. */
function asAppPage(app: boolean): void {
  document.documentElement.toggleAttribute('data-fluidcad-app', app);
}

beforeEach(() => {
  asAppPage(true);
});

afterEach(() => {
  asAppPage(false);
  document.body.innerHTML = '';
});

describe('the page under a finger', () => {
  it('pans, and does nothing else: no pinch zooms it and no swipe leaves it', () => {
    const root = topLevel.find(rule => rule.prelude === `${APP}, ${APP} body` && rule.body.includes('touch-action'));
    expect(root, `styles.css needs a top-level ${APP}, ${APP} body rule with touch-action`).toBeDefined();
    // Not `manipulation`, which still allows the pinch.
    expect(declares(root, 'touch-action', 'pan-x pan-y')).toBe(true);
    expect(declares(root, 'overscroll-behavior', 'none')).toBe(true);
  });

  it('clips the app to its own box, so nothing laid out past the window widens the page', () => {
    // What a browser makes of it is the touch suite's to say (the page is
    // as wide as the screen in a sketch too); this keeps the rule,
    // and the box it names in the two pages that have one.
    const viewer = topLevel.find(rule => rule.prelude === `${APP} #fluidcad-viewer`);
    expect(viewer, `styles.css needs a top-level ${APP} #fluidcad-viewer rule`).toBeDefined();
    // Not `hidden`, which would leave a box that a focus can still scroll.
    expect(declares(viewer, 'overflow', 'clip')).toBe(true);
    for (const page of ['index.html', 'web.html']) {
      expect(readFileSync(resolve(SRC, '..', page), 'utf8'), page).toContain('<div id="fluidcad-viewer"');
    }
  });

  it('holds the whole page only where the page is the app: each of its own pages says so, and an embedding page is left alone', () => {
    for (const page of APP_PAGES) {
      const html = readFileSync(resolve(SRC, '..', page), 'utf8');
      expect(/<html\b[^>]*\sdata-fluidcad-app[\s>]/.test(html), `${page} needs data-fluidcad-app on its <html>`).toBe(true);
    }
    // No rule holds, or unselects, a bare `html` or `body`: in a page that
    // embeds the viewer those are the host's.
    const held = /touch-action|overscroll-behavior|user-select:\s*none|touch-callout/;
    const wholePage = [...topLevel, ...touchRules]
      .filter(rule => !rule.prelude.startsWith('@') && held.test(rule.body))
      .flatMap(rule => rule.prelude.split(',').map(selector => selector.trim()))
      .filter(selector => /(^|\s)(html|body|:root)$/.test(selector));
    expect(wholePage.length).toBeGreaterThan(0);
    expect(wholePage.filter(selector => !selector.startsWith(APP))).toEqual([]);
  });

  it('keeps the scene\'s gestures the scene\'s whatever the camera library does to its inline style', () => {
    const scene = topLevel.find(rule => rule.prelude.split(', ').includes('#fluidcad-scene canvas') && rule.body.includes('touch-action'));
    expect(scene, 'styles.css needs a touch-action rule for #fluidcad-scene canvas').toBeDefined();
    expect(declares(scene, 'touch-action', 'none')).toBe(true);
    // And by the canvas's own class, in a page that embeds the viewer under another container.
    asAppPage(false);
    expect(el('<div id="docs-figure"><canvas class="fluidcad-scene-canvas"></canvas></div>', 'canvas').matches(scene!.prelude)).toBe(true);
  });

  it('keeps a drag on a drawing the drawing\'s, by the markup DrawingView writes', () => {
    const drawing = topLevel.find(rule => rule.prelude.includes('svg[data-ref="svg"]'));
    expect(drawing, 'styles.css needs a touch-action rule for the DrawingView svg').toBeDefined();
    expect(declares(drawing, 'touch-action', 'none')).toBe(true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    new DrawingView(host);
    const svg = host.querySelector('svg')!;
    expect(svg.matches(drawing!.prelude), `DrawingView's svg no longer matches "${drawing!.prelude}"`).toBe(true);
  });
});

describe('where the main pointer is a finger', () => {
  it('has a block of its own, so nothing in it reaches a mouse', () => {
    expect(touchBlock, 'styles.css needs an @media (hover: none), (pointer: coarse) block').toBeDefined();
    // The page is unselectable only there: with a mouse every label selects as it always did.
    const body = touchRules.find(rule => rule.prelude === `${APP} body`);
    expect(declares(body, 'user-select', 'none')).toBe(true);
    expect(declares(body, '-webkit-user-select', 'none')).toBe(true);
    // Nor under the compact density: the only rules outside the block that
    // do either name the comfortable one.
    const outside = topLevel.filter(rule => !rule.prelude.startsWith('@') && /user-select:\s*none/.test(rule.body));
    expect(outside.map(rule => rule.prelude)).toEqual([`${APP}${DENSITY}`]);
    // (The rule that hides a hover tip while a finger is the pointer in use
    // names such tips too; it shows nothing, and is kept by tablet-layout-rules.test.ts.)
    const forced = topLevel.filter(rule => !rule.prelude.startsWith('@') && rule.prelude.includes('group-hover')
      && !rule.prelude.startsWith('html[data-touch-pointer]'));
    expect(forced.length).toBe(1);
    expect(forced[0].prelude.startsWith(`${DENSITY} `)).toBe(true);
  });

  it('hands the selection back to what is edited or read', () => {
    const rule = touchRules.find(r => r.prelude.startsWith(`${APP} input,`) && declares(r, 'user-select', 'text'));
    expect(rule, 'the block needs a rule restoring user-select: text on fields').toBeDefined();
    const selector = rule!.prelude;
    expect(declares(rule, '-webkit-user-select', 'text')).toBe(true);
    for (const html of [
      '<input>',
      '<textarea></textarea>',
      '<div contenteditable="true"></div>',
      // The code editor, and the host of the widgets it hangs on the body (editor-pane.ts).
      '<div class="monaco-editor"></div>',
      '<div class="monaco-editor fluidcad-monaco-overflow"></div>',
      '<p role="alert"></p>',
      '<aside data-role="hub-panel"></aside>',
    ]) {
      expect(el(html).matches(selector), html).toBe(true);
    }
    // The Agent panel's conversation, not its header or its composer's buttons.
    const chat = el('<aside data-role="chat-panel"><div class="chat-header"></div><div class="chat-transcript"></div></aside>');
    expect(chat.querySelector('.chat-transcript')!.matches(selector)).toBe(true);
    expect(chat.querySelector('.chat-header')!.matches(selector)).toBe(false);
    for (const html of ['<div contenteditable="false"></div>', '<span>Label</span>', '<button>Apply</button>']) {
      expect(el(html).matches(selector), html).toBe(false);
    }
  });

  it('keeps code and error text to copy, outside a control and outside chrome that opted out', () => {
    const rule = touchRules.find(r => r.prelude.includes('.text-error') && declares(r, 'user-select', 'text'));
    expect(rule, 'the block needs a rule restoring user-select: text on code and error text').toBeDefined();
    const selector = rule!.prelude;
    for (const [html, select] of [
      ['<pre>npm install</pre>', 'pre'],
      ['<p>Run <code>fluidcad</code> first.</p>', 'code'],
      ['<p class="text-error text-xs">The file could not be read.</p>', 'p'],
      ['<div class="bg-error text-error-content rounded-md">No such package.</div>', '.text-error-content'],
    ] as const) {
      expect(el(html, select).matches(selector), html).toBe(true);
    }
    for (const [html, select] of [
      // A destructive menu row is pressed, not copied.
      ['<button class="text-error">Delete</button>', 'button'],
      ['<button><span class="text-error">Delete</span></button>', 'span'],
      ['<div role="menuitem" class="text-error">Remove</div>', 'div[role]'],
      ['<a class="text-error">Remove</a>', 'a'],
      // An errored row of a panel that is `select-none` stays a row.
      ['<div class="select-none"><div class="text-error">Sketch 3</div></div>', '.text-error'],
      ['<div class="select-none"><code>x</code></div>', 'code'],
      // Another tone, or the colour as a variant only, is not this rule's.
      ['<p class="text-warning">Careful.</p>', 'p'],
      ['<span class="hover:text-error-content">−</span>', 'span'],
    ] as const) {
      expect(el(html, select).matches(selector), html).toBe(false);
    }
  });

  it('shows the controls a hovering pointer reveals, by the utility that hides them', () => {
    const rule = touchRules.find(r => r.prelude.includes('group-hover') && declares(r, 'opacity', '1'));
    expect(rule, 'the block needs a rule showing the group-hover:opacity-100 controls').toBeDefined();
    const selector = rule!.prelude;
    for (const classes of [
      // A panel row's eye and dots (shapes-panel.ts, parts-panel.ts, joints-panel.ts, connectors-panel.ts, timeline-panel.ts).
      'ml-auto btn btn-ghost btn-square btn-xs opacity-0 group-hover:opacity-100 text-base-content/40',
      // A parameter's pencil (param-row.ts, params-panel.ts).
      'btn btn-ghost btn-xs btn-square h-4 min-h-0 w-4 opacity-0 group-hover:opacity-100 focus:opacity-100',
      // Named groups: a Quick Find tile's and row's pin, a configurations cell's reset, a tool menu cell's pin.
      'absolute top-0.5 right-0.5 opacity-0 group-hover/tile:opacity-100 focus-visible:opacity-100',
      'opacity-60 group-hover/row:opacity-100 focus-visible:opacity-100 group-data-[highlighted]/row:opacity-100',
      'btn btn-ghost opacity-0 group-hover/cell:opacity-100 group-focus-within/cell:opacity-100',
      // The start screen's card menu.
      'absolute top-2 right-2 btn opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[open]:opacity-100',
    ]) {
      expect(el(`<button class="${classes}"></button>`).matches(selector), classes).toBe(true);
    }
    for (const classes of [
      // A sketch tool's hover tip is not a control: a finger has nothing to press on it.
      'absolute top-full opacity-0 pointer-events-none group-hover:opacity-100 transition-opacity',
      // A control that names its own opacity for a coarse pointer keeps it (an inactive tab's close button).
      'opacity-0 group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-70',
      // Hover styling that reveals nothing.
      'group-hover:text-primary opacity-50',
      'opacity-0 focus:opacity-100',
    ]) {
      expect(el(`<button class="${classes}"></button>`).matches(selector), classes).toBe(false);
    }
  });

  it('shows only our own: in a page that embeds the viewer, what is inside the viewer\'s element and nothing of the host', () => {
    const rule = touchRules.find(r => r.prelude.includes('group-hover') && declares(r, 'opacity', '1'))!;
    const selector = rule.prelude;
    // The scope is the rule's last word, and weightless.
    expect(selector.endsWith(`:where(${APP} *, ${VIEWER} *)`), selector).toBe(true);
    // No selector of the rule is left to match by the utility's name alone.
    expect(selector.split(/,(?![^()]*\))/).length).toBe(1);
    const HIDDEN = 'btn opacity-0 group-hover:opacity-100';
    const NAMED = 'opacity-0 group-hover/row:opacity-100';

    // The app's own page: every such control, wherever it is mounted.
    for (const classes of [HIDDEN, NAMED]) {
      expect(el(`<button class="${classes}"></button>`).matches(selector), classes).toBe(true);
    }

    // Somebody else's page, written with Tailwind too.
    asAppPage(false);
    const page = el(`
      <main>
        <article class="group"><button data-host class="${HIDDEN}"></button><a data-host class="${NAMED}"></a></article>
        <div id="docs-figure" data-fluidcad-viewer>
          <div class="group"><button data-ours class="${HIDDEN}"></button></div>
          <div class="panel"><ul><li class="group/row"><button data-ours class="${NAMED}"></button></li></ul></div>
        </div>
        <footer class="group"><button data-host class="${HIDDEN}"></button></footer>
      </main>`);
    const ours = [...page.querySelectorAll('[data-ours]')];
    const theirs = [...page.querySelectorAll('[data-host]')];
    expect(ours.length).toBe(2);
    expect(theirs.length).toBe(3);
    expect(ours.map(control => control.matches(selector))).toEqual([true, true]);
    expect(theirs.map(control => control.matches(selector))).toEqual([false, false, false]);
    // The element itself is the host's to style: only what it holds is ours.
    const root = el(`<div data-fluidcad-viewer class="${HIDDEN}"></div>`);
    expect(root.matches(selector)).toBe(false);
  });

  it('is scoped by the mark the viewer puts on the element it was given', () => {
    const viewer = readFileSync(join(SRC, 'viewer.ts'), 'utf8');
    expect(viewer).toContain("container.setAttribute('data-fluidcad-viewer', '')");
  });
});

describe('under the comfortable density, whatever the main pointer is', () => {
  it('says every page-level rule of the block again, selector for selector and declaration for declaration', () => {
    expect(densityBlock, `styles.css needs a top-level ${APP}${DENSITY} rule`).toBeDefined();
    const pageRules = touchRules.filter(rule => rule.prelude.startsWith(APP));
    expect(pageRules.length).toBe(3);
    // The block's `html[data-fluidcad-app] X` is `& X` in the nest.
    const expected = pageRules.map(rule => [rule.prelude.replaceAll(`${APP} `, '& '), squeezed(rule.body)]);
    expect(densityRules.map(rule => [rule.prelude, squeezed(rule.body)])).toEqual(expected);
  });

  it('shows the hover-revealed controls by the same selector, on a page that embeds the viewer too', () => {
    const inBlock = touchRules.find(r => r.prelude.includes('group-hover') && declares(r, 'opacity', '1'))!;
    const rule = topLevel.find(r => r.prelude === `${DENSITY} ${inBlock.prelude}`);
    expect(rule, 'styles.css needs the hover-reveal rule keyed on the comfortable density').toBeDefined();
    expect(squeezed(rule!.body)).toBe(squeezed(inBlock.body));
    const button = el('<button class="btn opacity-0 group-hover:opacity-100"></button>');
    const embedded = el('<div data-fluidcad-viewer><button class="btn opacity-0 group-hover:opacity-100"></button></div>', 'button');
    expect(button.matches(rule!.prelude)).toBe(false);
    document.documentElement.setAttribute('data-density', 'comfortable');
    expect(button.matches(rule!.prelude)).toBe(true);
    // Not only on the app's own pages: an embedding page that opted in has
    // the viewer's shown, and keeps its own as it wrote them.
    asAppPage(false);
    expect(embedded.matches(rule!.prelude)).toBe(true);
    expect(button.matches(rule!.prelude)).toBe(false);
    document.documentElement.setAttribute('data-density', 'compact');
    expect(embedded.matches(rule!.prelude)).toBe(false);
    document.documentElement.removeAttribute('data-density');
  });

  it('raises the size tokens there and nowhere else', () => {
    const tokens = topLevel.filter(rule => /--size-(field|selector):/.test(rule.body) && !rule.prelude.startsWith('@'));
    // Every rule that sets a token names the density; the themes' own values are inside `@plugin`.
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.filter(rule => !rule.prelude.startsWith(DENSITY)).map(rule => rule.prelude)).toEqual([]);
    // On a nested theme too, which would otherwise set both back for what it holds.
    const raised = tokens.find(rule => rule.prelude === `${DENSITY}, ${DENSITY} [data-theme]`);
    // 0.34375rem x 8 = 44 px for a `btn-sm` and an `input-sm`, x 6 = 33 px for a `btn-xs`, at the pinned 16 px root.
    expect(declares(raised, '--size-field', '0.34375rem')).toBe(true);
    expect(declares(raised, '--size-selector', '0.3125rem')).toBe(true);
    expect(0.34375 * 16 * 8).toBe(44);
    expect(0.34375 * 16 * 6).toBe(33);
  });

  it('is a variant a class string can use, and no rule for the density is written without naming it', () => {
    expect(code).toMatch(/@custom-variant comfortable \(&:where\(\[data-density="comfortable"\] \*\)\);/);
    const named = topLevel.filter(rule => rule.prelude.includes('data-density'));
    expect(named.length).toBeGreaterThan(0);
    // Each begins with the comfortable density (or with the app's page at it): none is for `compact`, none for any value.
    expect(named.filter(rule => !rule.prelude.startsWith(DENSITY) && !rule.prelude.startsWith(`${APP}${DENSITY}`)).map(rule => rule.prelude)).toEqual([]);
  });
});
