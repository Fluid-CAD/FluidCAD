// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DIALOG_BOX_CLASS, DIALOG_COLUMN_CLASS, DIALOG_DOCK_CLASS } from '../src/interactive/create-feature/panel-controls';
import {
  CONSTRAINT_BAR_HEIGHT_VARIABLE, SolvedConstraintToolbar,
} from '../src/interactive/solved-constraint-toolbar/solved-constraint-toolbar';
import { bottomRightRow } from '../src/ui/bottom-right-row';
import { GLOBAL_PANEL_CLASS, RAIL_PANEL_CLASS } from '../src/ui/rail-styles';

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
    const selectors = block.replace(/\s+/g, ' ').split('}').map(part => part.split('{')[0].trim())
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
    // One row of chips under an armed tool's own, two under the polyline's mode badge.
    expect(sourceOf('interactive/sketch-tool.ts')).toContain('tight:bottom-[calc(160px+var(--fluidcad-chip-row-grow,0px))]');
    expect(sourceOf('interactive/tools/polyline/mode-indicator.ts')).toContain('\'tight:bottom-[calc(208px+2*var(--fluidcad-chip-row-grow,0px))]\'');
    // The rows nothing of the kind stands under stay where they were.
    expect(sourceOf('interactive/sketch-toolbar-service.ts')).toContain('tight:bottom-[116px]');
  });

  it('ends the docked panel column above the status row where the row can reach under it', () => {
    expect(RAIL_PANEL_CLASS.split(' ')).toContain('fluidcad-rail-column');
    expect(RAIL_PANEL_CLASS).toContain('+1.5rem+var(--fluidcad-rail-bottom-clear,0px))]');
    const clear = rule('[data-density="comfortable"]:is([data-layout="medium"], [data-layout="narrow"]) .fluidcad-rail-column');
    // 8 px over the row, and nothing while the row shows nothing.
    expect(clear).toBe('--fluidcad-rail-bottom-clear: calc(var(--fluidcad-status-row-height, -8px) + 8px);');
    expect(code.match(/--fluidcad-rail-bottom-clear:/g)).toHaveLength(1);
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
    expect(tight.some(name => name.includes('--fluidcad-pen-toggle-clear'))).toBe(true);
    // Without the variant it is the bar it always was: centred, one row.
    const plain = classes.filter(name => !name.startsWith('tight:'));
    expect(plain).toEqual(expect.arrayContaining(['left-[calc(50%+var(--fluidcad-editor-width,0px)/2)]', '-translate-x-1/2', 'flex', 'items-center']));
    expect(plain).not.toContain('flex-wrap');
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
