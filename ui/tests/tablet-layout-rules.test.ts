// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DIALOG_BOX_CLASS, DIALOG_COLUMN_CLASS, DIALOG_DOCK_CLASS } from '../src/interactive/create-feature/panel-controls';
import {
  CONSTRAINT_BAR_HEIGHT_VARIABLE, SolvedConstraintToolbar,
} from '../src/interactive/solved-constraint-toolbar/solved-constraint-toolbar';
import { bottomRightRow } from '../src/ui/bottom-right-row';
import { GridScaleBar } from '../src/ui/grid-scale-bar';
import { isTabletMode } from '../src/ui/layout-class';
import { MeasureStatusBar } from '../src/ui/measure/measure-status-bar';
import { PointInput } from '../src/ui/point-input';
import { CLICK_THROUGH, GLOBAL_PANEL_CLASS, RAIL_PANEL_CLASS, TREE_WIDTH_VARIABLE } from '../src/ui/rail-styles';
import { PEN_BUTTON_ATTR } from '../src/ui/settings-panel';

/**
 * The stylesheet's block for the tablet layout
 * and the class strings that go with it. jsdom lays nothing out, so nothing
 * here checks what a browser draws: these keep each rule keyed on something
 * a desktop window at the compact density never has (so nothing there
 * changes), and keep the selectors matching the markup they were written
 * against.
 */

const UI = resolve(__dirname, '..');
const SRC = join(UI, 'src');
const css = readFileSync(join(SRC, 'styles.css'), 'utf8');
const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
const start = css.indexOf('Tablet layout. Everything');
const end = css.indexOf('end of the tablet layout');
// From inside the opening comment to the start of the closing one, comments out.
const block = css.slice(start, css.lastIndexOf('/*', end)).replace(/^[\s\S]*?\*\//, '').replace(/\/\*[\s\S]*?\*\//g, '');

/** Each `@container status-row (…) { … }` of the block, whole. */
const STATUS_ROW_RULES = /@container status-row [^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g;

/** The classes of the feature tree's column. */
const panel = RAIL_PANEL_CLASS.split(' ');

/** The body of the rule in the block whose selector list is `selector`, single-spaced. */
function rule(selector: string): string | undefined {
  const flat = block.replace(/\s+/g, ' ');
  const at = flat.indexOf(`${selector} {`);
  return at < 0 ? undefined : flat.slice(at + selector.length + 2, flat.indexOf('}', at)).trim();
}

/** Every file under `dir` whose name ends in one of `extensions`. */
function files(dir: string, extensions: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return files(path, extensions);
    }
    return extensions.some(extension => name.endsWith(extension)) ? [path] : [];
  });
}

describe('the tablet layout\'s block', () => {
  it('is there, in one piece', () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
  });

  it('names a condition a compact desktop window never meets in every selector', () => {
    // The rules inside the status row's container are left out: only tablet mode has it (its own tests below).
    const selectors = block.replace(STATUS_ROW_RULES, '').replace(/\s+/g, ' ').split('}').map(part => part.split('{')[0].trim())
      .filter(selector => selector !== '' && !selector.startsWith('@custom-variant'));
    expect(selectors.length).toBeGreaterThan(5);
    // The keyboard, the layout below the desktop's, the comfortable density,
    // a finger in use; the left slot's stamp and the dialog column, which
    // only read variables that are unset there; and the safe area insets,
    // which are zero on a screen without unsafe edges.
    const keyed = /data-keyboard-open|data-layout="(medium|narrow)"|data-density="comfortable"|data-touch-pointer|^\[data-left-slot(="overlay")?\]$|^\.fluidcad-dialog-column$|^html\[data-fluidcad-app\] body$/;
    for (const selector of selectors) {
      for (const one of selector.split(/,\s*(?![^(]*\))/)) {
        expect(one, one).toMatch(keyed);
      }
    }
  });

  it('defines `tight:` as the comfortable density or a layout below the desktop\'s', () => {
    expect(code).toContain('@custom-variant tight (&:where([data-density="comfortable"] *, [data-layout="medium"] *, [data-layout="narrow"] *));');
  });
});

describe('what steps up over the on-screen keyboard', () => {
  it('resolves to where it always was while `--keyboard-inset` is unset', () => {
    expect(rule('[data-left-slot]')).toBe('bottom: var(--keyboard-inset, 0px);');
    expect(rule('.fluidcad-dialog-column')).toBe('--fluidcad-dialog-clear: var(--keyboard-inset, 0px);');
    const host = document.createElement('div');
    const row = bottomRightRow(host);
    expect(row.className).toContain('bottom-[max(calc(var(--fluidcad-scene-bottom,0px)+1.5rem),calc(var(--keyboard-inset,0px)+0.5rem))]');
    expect(RAIL_PANEL_CLASS).toContain('var(--keyboard-inset,0px)');
    expect(GLOBAL_PANEL_CLASS).toContain('bottom-[var(--keyboard-inset,0px)]');
    expect(DIALOG_DOCK_CLASS).toContain('bottom-[var(--keyboard-inset,0px)]');
  });

  it('caps a docked feature dialog by the clearance its column declares', () => {
    expect(DIALOG_COLUMN_CLASS.split(' ')).toContain('fluidcad-dialog-column');
    // 16 px short of the window's bottom from where the dialog starts, and
    // the box 64: 212 and 260 px while it starts at its 196.
    expect(DIALOG_COLUMN_CLASS).toContain('sm:max-h-[calc(100dvh-var(--fluidcad-dialog-top,196px)-16px-var(--fluidcad-dialog-clear,0px))]');
    expect(DIALOG_BOX_CLASS).toContain('sm:max-h-[calc(100dvh-var(--fluidcad-dialog-top,196px)-64px-var(--fluidcad-dialog-clear,0px))]');
    // Where the window is tight the clearance also clears the status row in the same corner.
    const tight = rule('[data-density="comfortable"] .fluidcad-dialog-column, [data-layout="medium"] .fluidcad-dialog-column, [data-layout="narrow"] .fluidcad-dialog-column');
    expect(tight).toContain('--fluidcad-status-row-height');
    expect(tight).toContain('--keyboard-inset');
  });

  it('fits a modal above the keyboard, by the classes every dialog\'s backdrop wears', () => {
    expect(rule('html[data-keyboard-open] .fixed.inset-0.flex.justify-center')).toBe('padding-bottom: var(--keyboard-inset);');
    expect(rule('html[data-keyboard-open] .fixed.inset-0.flex.justify-center > *')).toBe('max-height: calc(100dvh - var(--keyboard-inset) - 1rem);');
    // The backdrops are written out dialog by dialog: each one found in the sources still matches.
    const backdrops = files(SRC, ['.ts']).flatMap(path =>
      [...readFileSync(path, 'utf8').matchAll(/'((?:hidden )?fixed inset-0 [^']*bg-black\/50[^']*)'/g)].map(match => ({ path, classes: match[1] })));
    expect(backdrops.length).toBeGreaterThan(15);
    for (const { path, classes } of backdrops) {
      const el = document.createElement('div');
      el.className = classes;
      expect(el.matches('.fixed.inset-0.flex.justify-center'), `${path}: ${classes}`).toBe(true);
    }
  });
});

describe('viewport units', () => {
  it('caps nothing by `vh`: a mobile browser\'s bars make it taller than what shows, and `dvh` follows them', () => {
    const offenders = files(SRC, ['.ts', '.css']).flatMap(path =>
      readFileSync(path, 'utf8').split('\n')
        .map((line, index) => ({ line, where: `${path.slice(UI.length + 1)}:${index + 1}` }))
        .filter(({ line }) => /(?<![a-zA-Z])\d+vh\b/.test(line))
        .map(({ where }) => where));
    expect(offenders).toEqual([]);
  });
});

describe('a docked dialog under a constraint bar that has wrapped', () => {
  const TIGHT = '[data-density="comfortable"] .fluidcad-dialog-dock, [data-layout="medium"] .fluidcad-dialog-dock, [data-layout="narrow"] .fluidcad-dialog-dock';

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts at 196 px wherever nothing says otherwise, and its caps go by the same top', () => {
    expect(DIALOG_DOCK_CLASS.split(' ')).toContain('fluidcad-dialog-dock');
    expect(DIALOG_DOCK_CLASS.split(' ')).toContain('sm:top-[var(--fluidcad-dialog-top,196px)]');
    // No rule gives the top a value outside a tight window.
    expect(code.match(/--fluidcad-dialog-top:/g)).toHaveLength(1);
    expect(rule(TIGHT)).toBe(`--fluidcad-dialog-top: max(196px, 110px + var(${CONSTRAINT_BAR_HEIGHT_VARIABLE}, 0px));`);
    // 4 px under a bar that starts at 106: a bar of one row (42 px, 54 at
    // the comfortable density) ends above 196 and moves nothing; one of two
    // rows at 44 px (100) puts the dialog at 210.
    const top = (bar: number) => Math.max(196, 110 + bar);
    expect([0, 42, 54, 76, 100].map(top)).toEqual([196, 196, 196, 196, 210]);
  });

  it('is told the bar\'s height while the bar shows, and nothing once it is hidden', () => {
    let measure: (() => void) | null = null;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe(): void {}
      disconnect(): void {}
    });
    const host = document.createElement('div');
    new SolvedConstraintToolbar(host);
    const bar = host.firstElementChild as HTMLElement;
    let height = 100;
    bar.getBoundingClientRect = () => ({ height }) as DOMRect;
    expect(host.style.getPropertyValue(CONSTRAINT_BAR_HEIGHT_VARIABLE)).toBe('');
    measure!();
    expect(host.style.getPropertyValue(CONSTRAINT_BAR_HEIGHT_VARIABLE)).toBe('100px');
    height = 53.6;
    measure!();
    expect(host.style.getPropertyValue(CONSTRAINT_BAR_HEIGHT_VARIABLE)).toBe('54px');
    // Hidden, it has no box.
    height = 0;
    measure!();
    expect(host.style.getPropertyValue(CONSTRAINT_BAR_HEIGHT_VARIABLE)).toBe('');
  });
});

describe('what is stacked over the scene\'s bottom edge', () => {
  const sourceOf = (file: string) => readFileSync(join(SRC, file), 'utf8');

  it('steps up by what a row of chips is taller for under the comfortable density, a row at a time', () => {
    expect(rule('[data-density="comfortable"]')).toBe('--fluidcad-chip-row-grow: 12px;');
    // A chip is 32 px, and 44 there: 12 px more to its row.
    expect(sourceOf('interactive/touch-chips.ts')).toMatch(/CHIP_CLASS = 'btn btn-sm h-8 min-h-8 [^']*'\s*\+ 'comfortable:h-11 comfortable:min-h-11 /);
    // One row of chips under the polyline's mode badge: the armed tool's own.
    expect(sourceOf('interactive/tools/polyline/mode-indicator.ts')).toContain('\'tight:bottom-[calc(164px+var(--fluidcad-chip-row-grow,0px))]\'');
  });

  it('gives an armed tool\'s chips the spot over the readout pill', () => {
    expect(sourceOf('interactive/sketch-tool.ts')).toContain('\'bottom-[72px] max-lg:bottom-[116px] tight:bottom-[116px] z-[111]\'');
  });

  it('runs the docked tree\'s rows to the bottom, and above the status row only where the panel lies over the scene', () => {
    const clears = panel.filter(name => /tablet:pb-/.test(name));
    expect(clears).toHaveLength(1);
    const clear = clears[0];
    // Under the 40rem where the scene no longer starts beside the panel.
    expect(clear).toMatch(/^max-sm:tablet:pb-\[/);
    // The row's own bottom (bottom-right-row.ts), its height and 8 px, from the panel's bottom up.
    const host = document.createElement('div');
    expect(bottomRightRow(host).parentElement!.className).toContain('tablet:bottom-[max(calc(var(--fluidcad-scene-bottom,0px)+1.5rem),calc(var(--keyboard-inset,0px)+0.5rem))]');
    expect(clear).toContain('calc(max(var(--fluidcad-scene-bottom,0px)+1.5rem,var(--keyboard-inset,0px)+0.5rem)+var(--fluidcad-status-row-height,-999rem)+8px-var(--fluidcad-tree-bottom))');
    // The panel's plain padding while the row shows nothing.
    expect(clear).toContain('pb-[max(0.25rem,');
  });
});

describe('the status row in tablet mode', () => {
  const roomOf = () => bottomRightRow(document.createElement('div')).parentElement!.className.split(' ');

  it('keeps to the scene, 8 px inside its left edge, on one line', () => {
    expect(roomOf()).toEqual(expect.arrayContaining([
      'tablet:left-[calc(var(--fluidcad-scene-left,0px)+8px)]',
      // Where the row has always ended.
      'tablet:right-[calc(var(--fluidcad-scene-right,0px)+76px)]',
    ]));
    const row = bottomRightRow(document.createElement('div')).className.split(' ');
    expect(row).toEqual(expect.arrayContaining(['tablet:right-0', 'tablet:bottom-0', 'tablet:max-w-full']));
    expect(row.some(name => name.includes('flex-wrap'))).toBe(false);
  });

  it('is laid out as it always was without it: its box is no box, and the row stands in the container', () => {
    expect(roomOf().filter(name => !name.startsWith('tablet:'))).toEqual(['contents']);
    const row = bottomRightRow(document.createElement('div')).className.split(' ');
    expect(row.filter(name => !name.startsWith('tablet:'))).toEqual([
      'absolute', 'bottom-[max(calc(var(--fluidcad-scene-bottom,0px)+1.5rem),calc(var(--keyboard-inset,0px)+0.5rem))]',
      'right-[calc(var(--fluidcad-scene-right,0px)+76px)]', 'z-[150]', 'flex', 'items-end', 'gap-2',
    ]);
  });

  it('makes room for the coordinate pill by its own width, which only that mode gives a container', () => {
    expect(roomOf()).toContain('tablet:@container/status-row');
    expect(code.match(/@container [^{]*/g)!.every(query => query.startsWith('@container status-row (width < '))).toBe(true);
    const rules = block.match(STATUS_ROW_RULES)!.map(text => text.replace(/\s+/g, ' '));
    expect(rules.map(text => /\(width < (\d+)rem\)/.exec(text)![1])).toEqual(['35', '29', '25']);

    // Every selector of them finds what it was written against.
    const host = document.createElement('div');
    new GridScaleBar(host, () => {});
    new MeasureStatusBar(host, () => {}, null);
    const pill = new PointInput(host);
    document.body.appendChild(host);
    const matched = () => rules.map(text => [...text.matchAll(/[{}] ([^{}]+) \{/g)].map(match => match[1]).filter(selector => host.querySelector(selector)).length);
    try {
      expect(matched()).toEqual([0, 0, 0]);
      pill.show({ value: [1, 2], variables: [], onCommit: () => {} });
      // A mouse: the grid spacing leaves on the narrowest row and nothing else does.
      expect(matched()).toEqual([0, 0, 1]);
      press('touch');
      // The live readout: the unit written twice and the fields' air.
      expect(matched()).toEqual([0, 2, 1]);
      host.querySelector<HTMLInputElement>('.point-input-x')!.focus();
      expect(matched()).toEqual([3, 2, 1]);
      expect(rules[2]).toContain('> [data-ref=\'document-unit\'] { display: none; }');
      pill.hide();
      expect(matched()).toEqual([0, 0, 0]);
    } finally {
      press('mouse');
      pill.destroy();
      host.remove();
    }
  });

  /** Make `kind` the pointer in use, far outside the window. */
  function press(kind: 'mouse' | 'touch'): void {
    for (const type of ['pointerdown', 'pointerup']) {
      window.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX: -5000, clientY: -5000 }));
    }
  }
});

describe('the feature tree\'s column in tablet mode', () => {
  const TABLET = 'html[data-fluidcad-app][data-density="comfortable"]';

  it('goes by the app\'s own page at the comfortable density, in the stylesheet as in the code', () => {
    expect(code).toContain(`@custom-variant tablet (&:where(${TABLET} *));`);
    const root = document.documentElement;
    for (const [app, density, tablet] of [
      [true, 'comfortable', true], [true, 'compact', false], [false, 'comfortable', false], [false, null, false],
    ] as const) {
      root.toggleAttribute('data-fluidcad-app', app);
      if (density === null) {
        root.removeAttribute('data-density');
      } else {
        root.setAttribute('data-density', density);
      }
      expect(isTabletMode(), `${app} ${density}`).toBe(tablet);
      expect(root.matches(TABLET), `${app} ${density}`).toBe(tablet);
    }
    root.removeAttribute('data-fluidcad-app');
    root.removeAttribute('data-density');
  });

  it('floats exactly where it always did without it', () => {
    expect(panel.filter(name => !name.includes('tablet:'))).toEqual([
      'absolute',
      'left-[calc(var(--fluidcad-panel-left,0px)+var(--fluidcad-panel-gap))]',
      'top-[calc(var(--fluidcad-chrome-top,104px)+var(--fluidcad-panel-inset-top,0px)+var(--fluidcad-panel-gap))]',
      'bottom-[calc(max(var(--fluidcad-panel-inset-bottom,0px)+var(--fluidcad-scene-bottom,0px),var(--keyboard-inset,0px))+1.5rem)]',
      'w-[220px]', 'z-[99]', 'flex', 'flex-col', 'gap-1', 'select-none', 'hidden', CLICK_THROUGH,
    ]);
  });

  it('is docked like the project Parameters column: flush, opaque, bordered on the right, down to the bottom', () => {
    expect(panel).toEqual(expect.arrayContaining([
      'tablet:left-[var(--fluidcad-panel-left,0px)]',
      'tablet:top-[var(--fluidcad-chrome-top,104px)]',
      'tablet:[--fluidcad-tree-bottom:var(--keyboard-inset,0px)]',
      'tablet:bottom-[var(--fluidcad-tree-bottom)]',
      // No scene behind it to let a press through to.
      'tablet:pointer-events-auto',
    ]));
    for (const surface of ['bg-base-100', 'border-r', 'border-base-content/10']) {
      expect(GLOBAL_PANEL_CLASS.split(' ')).toContain(surface);
      expect(panel).toContain(`tablet:${surface}`);
    }
    // Shown and hidden by the plain `hidden`, which no `tablet:` display may outrank.
    expect(panel.filter(name => /tablet:(flex|block|grid|hidden)$/.test(name))).toEqual([]);
  });

  it('moves the scene\'s left edge and nothing else, and not on a window under 40rem', () => {
    const flat = code.replace(/\s+/g, ' ');
    expect(flat).toContain(`--fluidcad-scene-left: calc(var(--fluidcad-panel-left) + var(${TREE_WIDTH_VARIABLE}, 0px));`);
    expect(flat).toContain('--fluidcad-panel-left: calc(var(--fluidcad-dock-left) + var(--fluidcad-global-params-width, 0px));');
    expect(flat).toContain('@media (width < 40rem) { :root { --fluidcad-scene-left: var(--fluidcad-editor-width, 0px); } }');
    expect(code.match(new RegExp(TREE_WIDTH_VARIABLE, 'g'))).toHaveLength(1);
  });

  it('leaves nothing on the scene to be placed by the panel\'s edge or the code pane\'s', () => {
    // What starts where the docked panels do, or takes the model's whole
    // place, over the tree. Everything else over the scene reads
    // `--fluidcad-scene-left`, which is the scene's edge in every mode.
    const seated = new Set([
      // Its centred place at the compact density; `tight:` puts it by the scene's edge.
      'interactive/solved-constraint-toolbar/solved-constraint-toolbar.ts',
      'ui/rail-styles.ts',
      'workspace/workspace-host.ts',
    ]);
    const others = files(SRC, ['.ts']).filter(path => /var\(--fluidcad-(panel-left|editor-width)/.test(readFileSync(path, 'utf8')))
      .map(path => path.slice(SRC.length + 1)).filter(path => !seated.has(path));
    expect(others).toEqual([]);
  });
});

describe('the sketch constraint bar', () => {
  it('fits between the History column and the view sphere, and wraps, only where the window is tight', () => {
    const host = document.createElement('div');
    new SolvedConstraintToolbar(host);
    const classes = (host.firstElementChild as HTMLElement).className.split(' ');
    const tight = classes.filter(name => name.startsWith('tight:'));
    expect(tight).toEqual(expect.arrayContaining(['tight:flex-wrap', 'tight:justify-center', 'tight:w-fit', 'tight:mx-auto', 'tight:translate-x-0']));
    expect(tight.some(name => name.includes('--fluidcad-tree-clear'))).toBe(true);
    // The sphere is 80 px wide, 10 px in from the scene's edge, and the pen mode button stands beside it once a pen has been used.
    expect(tight).toContain('tight:right-[calc(var(--fluidcad-scene-right,0px)+100px+var(--fluidcad-pen-button-room,0px))]');
    // Without the variant it is the bar it always was: centred, one row.
    const plain = classes.filter(name => !name.startsWith('tight:'));
    expect(plain).toEqual(expect.arrayContaining(['left-[calc(50%+var(--fluidcad-editor-width,0px)/2)]', '-translate-x-1/2', 'flex', 'items-center']));
    expect(plain).not.toContain('flex-wrap');
  });
});

describe('what keeps clear of the pen mode button', () => {
  const flat = code.replace(/\s+/g, ' ');

  it('is laid out for it only while the viewer says it is there', () => {
    // 32 px wide, 44 under the comfortable density, and 8 px from the sphere.
    expect(flat).toContain(`[${PEN_BUTTON_ATTR}] { --fluidcad-pen-button-room: 40px; }`);
    expect(flat).toContain(`[data-density="comfortable"] [${PEN_BUTTON_ATTR}] { --fluidcad-pen-button-room: 52px; }`);
    // No rule for a message or the measure panel without the stamp.
    const rules = flat.match(/[^{};]*\.fluidcad-(?:scene-message|measure-panel)[^{]*\{/g)!.map(one => one.trim());
    expect(rules).toEqual([`[${PEN_BUTTON_ATTR}] .fluidcad-scene-message {`, `[${PEN_BUTTON_ATTR}] .fluidcad-measure-panel {`]);
  });

  it('is every message centred over the top of the scene', () => {
    const others = files(SRC, ['.ts']).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return (source.match(/'[^'\n]*\babsolute top-\[[^'\n]*'(?:\s*\+ '[^'\n]*')*/g) ?? [])
        .filter(classes => classes.includes('-translate-x-1/2') && !classes.includes('fluidcad-scene-message'))
        .map(() => path.slice(SRC.length + 1));
    });
    // The bar has a band of its own.
    expect(others).toEqual(['interactive/solved-constraint-toolbar/solved-constraint-toolbar.ts']);
    // The build errors' banner has its top from elsewhere: lower in a sketch.
    expect(readFileSync(join(SRC, 'ui/error-banner.ts'), 'utf8')).toMatch(/fluidcad-scene-message \[--fluidcad-message-width:600px\][^']* max-w-\[600px\]'/);
  });
});

describe('tooltips while a finger is the pointer in use', () => {
  it('are not shown for a hover, unless asked for', () => {
    const daisy = rule('html[data-touch-pointer] .tooltip:not(.tooltip-open):hover > .tooltip-content, html[data-touch-pointer] .tooltip:not(.tooltip-open):hover[data-tip]::before, html[data-touch-pointer] .tooltip:not(.tooltip-open):hover::after');
    expect(daisy).toBe('opacity: 0;');
    const tips = 'html[data-touch-pointer] .pointer-events-none:is([class*="group-hover:opacity-100"], [class*="group-hover/"][class*=":opacity-100"])';
    expect(rule(tips)).toBe('opacity: 0;');
    // The constraint bar's own tips are of that kind.
    const host = document.createElement('div');
    new SolvedConstraintToolbar(host);
    const tip = host.querySelector('.group > div')!;
    expect(tip.matches('.pointer-events-none:is([class*="group-hover:opacity-100"], [class*="group-hover/"][class*=":opacity-100"])')).toBe(true);
  });
});

describe('safe areas', () => {
  it('insets the app as a whole, on the app\'s own pages', () => {
    const body = rule('html[data-fluidcad-app] body');
    expect(body).toBe('padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);');
  });

  it('asks the four entry pages to run edge to edge, and leaves the theme the server rewrites as it was', () => {
    for (const page of ['index.html', 'web.html', 'start.html', 'web-start.html']) {
      const html = readFileSync(join(UI, page), 'utf8');
      expect(html, page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">');
      expect(html, page).toContain('data-theme="fluidcad-dark"');
    }
  });
});
