import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import colorNames from 'color-name';
import { FrameThemes } from '../../ui/src/workspace/frame-theme.ts';
import { WorkspaceKit } from '../src/html-view/workspace-kit.ts';

// The workspace kit's stylesheet (WP 5.6a), which a package workspace's page links
// as `_fluidcad/workspace-kit.css` beside its own files. Small and written by
// hand, it must look right in both themes because the theme's variables
// change, not because of anything in it: so every colour is a variable the
// workspace client sets, no colour is written out, and nothing asks which scheme
// is on. It loads nothing (no import, no font, no picture), and weighs
// nothing against the page's own rules.

const SOURCE = path.resolve(import.meta.dirname, '../src/html-view/workspace-kit.css');
const SHEET = fs.readFileSync(SOURCE, 'utf8');

/** The sheet without its comments. */
const CODE = SHEET.replace(/\/\*[\s\S]*?\*\//g, '');

/** Each rule: its selector list and its declarations. The sheet has no nested blocks. */
const RULES = [...CODE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  selector: selector.trim(),
  declarations: body.split(';').map(part => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf(':');
    return { property: part.slice(0, at).trim(), value: part.slice(at + 1).trim() };
  }),
}));

describe('the workspace kit stylesheet', () => {
  it('is the kit\'s one file, found beside the server, and the one build:server copies into server/dist', () => {
    expect(WorkspaceKit.FILES).toEqual(['workspace-kit.css']);
    expect(WorkspaceKit.file('workspace-kit.css')).not.toBeNull();
    expect(fs.readFileSync(WorkspaceKit.file('workspace-kit.css')!, 'utf8')).toBe(SHEET);
    expect(WorkspaceKit.file('workspace-kit.js')).toBeNull();
    expect(WorkspaceKit.file('../html-document.ts')).toBeNull();
    const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8'));
    expect(pkg.scripts['build:server']).toContain("'workspace-kit.css'");
  });

  it('is small, and every brace is a rule of its own', () => {
    expect(Buffer.byteLength(SHEET)).toBeLessThan(6 * 1024);
    expect(RULES.length).toBeGreaterThan(0);
    expect(CODE.replace(/([^{}]+)\{([^{}]*)\}/g, '').trim()).toBe('');
  });

  it('loads nothing and asks nothing of the browser\'s scheme', () => {
    for (const banned of ['@import', '@font-face', 'url(', '@media', 'prefers-color-scheme', 'light-dark(', 'color-scheme', '!important']) {
      expect(CODE, banned).not.toContain(banned);
    }
  });

  it('takes every colour from a variable the workspace client sets, and writes none out', () => {
    const used = new Set([...CODE.matchAll(/var\(\s*(--[\w-]+)/g)].map(match => match[1]));
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) {
      expect(FrameThemes.VARIABLES, name).toContain(name);
    }
    // No hex colour, no colour function but color-mix() over variables, no named colour.
    expect(CODE).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(CODE).not.toMatch(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i);
    const names = new Set(Object.keys(colorNames));
    for (const { property, value } of RULES.flatMap(rule => rule.declarations)) {
      for (const word of value.toLowerCase().match(/[a-z]+/g) ?? []) {
        expect(names.has(word), `${property}: ${value}`).toBe(false);
      }
    }
  });

  it('weighs nothing: every selector is one :where(), so any rule of the page wins', () => {
    for (const { selector } of RULES) {
      expect(selector, selector).toMatch(/^:where\([^{}]*\)$/);
      // One :where() around the whole list, not a :where() followed by more selector.
      expect(selector.slice(':where('.length, -1), selector).not.toMatch(/\)\s*[:.#[\w]/);
    }
  });

  it('styles elements, never a class of the page but button.primary', () => {
    for (const { selector } of RULES) {
      const classes = [...selector.matchAll(/\.([\w-]+)/g)].map(match => match[1]);
      for (const name of classes) {
        expect(name, selector).toBe('primary');
      }
    }
  });

  it('styles body text, a button plain and primary, an input, a select and a table', () => {
    const covered = (element: string) => RULES.some(rule => new RegExp(`(^|[(,\\s])${element.replace('.', '\\.')}([\\s,):.[]|$)`).test(rule.selector));
    for (const element of ['html', 'body', 'button', 'button.primary', 'input', 'select', 'table', 'th', 'td']) {
      expect(covered(element), element).toBe(true);
    }
  });
});
