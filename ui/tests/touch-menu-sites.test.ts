// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeSectionMenu, showSectionMenu } from '../src/interactive/section-view/section-menu';
import { WorkspacePicksMenu } from '../src/workspace/workspace-picks-menu';
import { ProjectHeader } from '../src/project/project-header';
import type { KeepingState } from '../src/project/kept-project';
import { MENU_ROWS_ATTR } from '../src/ui/menu-styles';
import { notePointerKindInUse, type PointerKind } from '../src/input/pointer-kind';

// Three menus that were left out when the others got rows a finger can hit:
// the section views, a workspace's picks, and the project's panel in the top
// bar. Each is stamped as it opens, by the pointer that opens it — tall rows
// for a finger or a pen, the menu as it was for a mouse (compact density).

const stamp = (menu: Element) => menu.getAttribute(MENU_ROWS_ATTR);

const KEPT: KeepingState = {
  place: { kind: 'browser' }, status: 'saved', waiting: 0, unsaved: [], blocked: null, copy: null, isReminderDue: false,
};

beforeEach(() => {
  document.documentElement.removeAttribute('data-density');
  notePointerKindInUse('mouse');
});

afterEach(() => {
  closeSectionMenu();
  document.body.innerHTML = '';
  notePointerKindInUse('mouse');
});

describe('menus stamped for the pointer that opens them', () => {
  const sectionMenu = (kind: PointerKind) => {
    notePointerKindInUse(kind);
    const host = document.createElement('div');
    const anchor = document.createElement('button');
    host.appendChild(anchor);
    document.body.appendChild(host);
    return showSectionMenu(host, anchor, {
      entries: [{ key: 'a', label: 'A-A' }], activeKey: null, onSelect: () => {}, onNew: () => {}, canCreate: true,
    });
  };

  it('the section views menu', () => {
    expect(stamp(sectionMenu('mouse'))).toBeNull();
    expect(stamp(sectionMenu('touch'))).toBe('touch');
    expect(stamp(sectionMenu('pen'))).toBe('touch');
  });

  const picksMenu = (kind: PointerKind) => {
    notePointerKindInUse(kind);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const menu = new WorkspacePicksMenu({
      title: 'Nesting',
      host,
      list: () => [{ path: 'parts/a.part.js', exportName: 'default', name: 'Bracket' }] as any,
      remove: () => {},
    });
    host.appendChild(menu.button);
    menu.open();
    const el = host.querySelector('[data-ref="workspace-picks-menu"]')!;
    menu.close();
    return el;
  };

  it('a workspace\'s picks', () => {
    expect(stamp(picksMenu('mouse'))).toBeNull();
    expect(stamp(picksMenu('touch'))).toBe('touch');
    expect(stamp(picksMenu('pen'))).toBe('touch');
  });

  it('the project\'s panel, by the click that opens it, afresh at each opening', () => {
    const header = new ProjectHeader('bracket', { rows: () => [[{ icon: '', label: 'Rename…', run: () => {} }]] });
    document.body.appendChild(header.element);
    header.update(KEPT, []);
    const button = header.element.querySelector<HTMLButtonElement>('[data-ref="project"]')!;
    const panel = header.element.querySelector<HTMLElement>('[data-ref="panel"]')!;
    const click = (kind: PointerKind) => button.dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType: kind }));

    click('touch');
    expect(panel.classList.contains('hidden')).toBe(false);
    expect(stamp(panel)).toBe('touch');
    click('touch');
    expect(panel.classList.contains('hidden')).toBe(true);

    // The same panel, opened by a mouse this time: as it was for a mouse.
    click('mouse');
    expect(stamp(panel)).toBeNull();
    click('mouse');

    // A click with no pointer of its own (the keyboard's): the pointer in use.
    notePointerKindInUse('pen');
    button.click();
    expect(stamp(panel)).toBe('touch');
  });
});
