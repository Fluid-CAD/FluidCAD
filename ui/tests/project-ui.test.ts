// @vitest-environment jsdom

// What a page that keeps its project itself says of it: in the header, and in
// one notice at a time.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeepingState, KeptProject } from '../src/project/kept-project';
import { PageMessage } from '../src/project/page-message';
import { ProjectUi } from '../src/project/project-ui';

const SAVED: KeepingState = { place: { kind: 'browser' }, status: 'saved', waiting: 0, unsaved: [], blocked: null, copy: { downloadedAt: null, hasUndownloadedWork: true }, isReminderDue: false };
const FAILED: KeepingState = { ...SAVED, status: 'failed', unsaved: [{ path: 'a.js', why: 'there is no room left. Free some disk space.', conflict: null }] };

describe('the project in the page', () => {
  let state: KeepingState;
  let tell: () => void;
  let done: string[];
  let toasts: string[];
  let ui: ProjectUi;

  beforeEach(() => {
    vi.useFakeTimers();
    done = [];
    toasts = [];
    state = SAVED;
    const project = {
      name: 'Desk <b>lamp</b>',
      get state() { return state; },
      onChange: (listener: () => void) => { tell = listener; },
      onTell: (listener: (message: string) => void) => listener('told before'),
      retry: async () => { done.push('retry'); },
      settle: async (path: string, keep: string) => { done.push(`${path} ${keep}`); },
      download: async () => { done.push('download'); },
      snooze: () => { done.push('snooze'); },
      leave: async () => { done.push('leave'); },
    } as unknown as KeptProject;
    ui = new ProjectUi({
      container: document.body, project, mount: (header) => document.body.appendChild(header),
      settleClash: ({ path }, keep) => done.push(`${path} ${keep}`), toast: (message) => toasts.push(message),
      menu: {
        commands: Object.fromEntries(['save', 'save-all', 'quick-open', 'import', 'export', 'report-bug'].map((name) => [name, () => { done.push(name); }])),
        page: { restartEngine: async () => { done.push('restart'); }, licences: '/licences/', privacy: '/privacy/' },
        openExternal: (url) => { done.push(url); },
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const show = (next: KeepingState) => { state = next; tell(); };
  const status = () => document.querySelector('[data-ref="project"] [role="status"]')!.textContent!.trim();
  const notice = () => {
    const element = document.querySelector('#fluidcad-project-notice')!;
    return element.classList.contains('hidden') ? null : element.querySelector('[data-ref="message"]')!.textContent;
  };
  const press = (label: string) => [...document.querySelectorAll('button')].filter((button) => button.textContent?.trim() === label && !button.closest('.hidden')).at(-1)!.click();
  const panel = () => {
    document.querySelector<HTMLElement>('[data-ref="project"]')!.click();
    return document.querySelector('[data-ref="panel"]')!.textContent;
  };

  it('has the user\'s name, as text, and says what it had to say before', () => {
    expect(document.querySelector('[data-ref="name"]')!.textContent).toBe('Desk <b>lamp</b>');
    expect(toasts).toEqual(['told before']);
  });

  it('says saving only when it takes a while', () => {
    expect(status()).toBe('Saved');
    show({ ...SAVED, status: 'saving', waiting: 2 });
    expect(status()).toBe('Saved');
    vi.advanceTimersByTime(700);
    expect(status()).toBe('Saving…');
    show(SAVED);
    expect(status()).toBe('Saved');
  });

  it('says where the project is, what the user has of it, and lets them take it or leave', () => {
    expect(panel()).toMatch(/Stored in this browser\..*Not downloaded yet.*Download as ZIP.*All projects/s);
    press('Download as ZIP');
    panel();
    press('All projects');
    expect(done).toEqual(['download', 'leave']);
    show({ ...SAVED, place: { kind: 'folder', name: 'Bench' }, copy: null });
    const text = panel();
    expect(text).toContain('Saved in the folder “Bench”.');
    expect(text).not.toContain('Download');
  });

  it('keeps what is pressed where it is until the press is over, whatever is stored meanwhile', () => {
    show(FAILED);
    panel();
    const find = (label: string) => [...document.querySelectorAll<HTMLElement>('[data-ref="panel"] button')].find((button) => button.textContent!.trim() === label)!;
    const [row, action] = [find('Download project'), find('Try again')];
    action.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    show({ ...SAVED, status: 'saving', waiting: 1 });
    expect(find('Try again')).toBe(action);
    action.dispatchEvent(new Event('pointerup', { bubbles: true }));
    vi.advanceTimersByTime(1);
    expect(find('Try again')).toBeUndefined();
    expect(document.querySelector('[data-ref="panel"]')!.textContent).toContain('Saving a change in this browser…');
    // Pressed by a key, or not yet.
    expect(find('Download project')).toBe(row);
  });

  it('has what the desktop has in its menu, with the keys of what a browser lets a page have', () => {
    expect(panel()).toMatch(/SaveCtrl\+S.*Save allCtrl\+Alt\+S.*New or open file…Ctrl\+P.*Import STEP….*Export…Ctrl\+E.*Restart engine.*Documentation.*Report a bug.*Licences.*Privacy/s);
    const rows = [...document.querySelectorAll<HTMLElement>('[data-ref="panel"] button')];
    ['Import STEP…', 'Restart engine', 'Licences', 'Privacy'].forEach((label) => rows.find((row) => row.textContent!.trim() === label)!.click());
    expect(done).toEqual(['import', 'restart', '/licences/', '/privacy/']);
  });

  it('answers its keys, but those the page had already', () => {
    const press = (init: KeyboardEventInit, on: EventTarget = document.body) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, ...init });
      on.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press({ key: 's' })).toBe(true);
    expect(press({ key: 'ß', code: 'KeyS', altKey: true })).toBe(true);
    expect(press({ key: 'P', code: 'KeyP', shiftKey: true })).toBe(false);
    expect(press({ key: 'n' })).toBe(false);
    expect(press({ key: 's', ctrlKey: false })).toBe(false);
    // The listeners of earlier tests, over windows of their own, are there too.
    expect(done).toEqual(['save', 'save-all']);
    const editor = document.createElement('div');
    document.body.appendChild(editor);
    editor.addEventListener('keydown', (event) => event.preventDefault());
    press({ key: 's' }, editor);
    expect(done).toEqual(['save', 'save-all']);
  });

  it('says at once in the header what is not saved, with a notice when it does not pass, and tries again', () => {
    show(FAILED);
    expect(status()).toBe('Not saved');
    expect(notice()).toBeNull();
    vi.advanceTimersByTime(4_100);
    expect(notice()).toBe('a.js: there is no room left. Free some disk space.');
    press('Try again');
    expect(done).toEqual(['retry']);
    show(SAVED);
    expect(notice()).toBeNull();
  });

  it('tells at once what will not pass by itself, one at a time', () => {
    show({ ...FAILED, blocked: { why: 'The browser no longer lets this page save.', action: 'Allow again' } });
    expect(notice()).toBe('The browser no longer lets this page save.');
    press('Allow again');
    expect(done).toEqual(['retry']);
  });

  it('shows both sides of a file two programs changed, and settles it as the user says', async () => {
    vi.useRealTimers();
    // One side deleted it: no texts to compare, which is Monaco's part.
    show({ ...SAVED, status: 'failed', unsaved: [{ path: 'a.js', why: 'another program changed it.', conflict: { ours: new TextEncoder().encode('mine'), theirs: null } }] });
    press('Compare');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toMatch(/a\.js.*The file was deleted\..*mine/s);
    press('Leave it deleted');
    await expect.poll(() => done).toEqual(['a.js theirs']);
    for (const answer of ['Decide later', 'Keep mine']) {
      await new Promise((resolve) => setTimeout(resolve));
      press('Compare');
      press(answer);
    }
    await expect.poll(() => done).toEqual(['a.js theirs', 'a.js ours']);
  });

  it('tells of an unsaved text whose file changed, though all that was saved is stored', async () => {
    vi.useRealTimers();
    ui.showClashes([{ absPath: '/p/b.js', path: 'b.js', mine: 'mine', theirs: null }]);
    expect(status()).toBe('Changed on disk');
    expect(notice()).toBe('b.js changed on disk, and you have unsaved changes to it.');
    press('Compare');
    press('Keep mine');
    await expect.poll(() => done).toEqual(['b.js mine']);
  });

  it('reminds of a download quietly, and not again for now', () => {
    show({ ...SAVED, isReminderDue: true });
    expect(notice()).toContain('is only in this browser');
    press('Not now');
    expect(done).toEqual(['snooze']);
  });
});

describe('a message in place of a project', () => {
  afterEach(() => document.body.replaceChildren());

  it('lets nothing behind it be reached, until it is gone', async () => {
    const behind = document.body.appendChild(document.createElement('div'));
    const message = new PageMessage(document.body);
    let runs = 0;
    message.show({ title: 'Open in another tab', text: 'So it is.', actions: [{ label: 'Open it here', run: () => { runs++; } }, { label: 'All projects', run: () => {} }] });
    message.show({ title: 'Still', text: 'So it is.', actions: [{ label: 'Open it here', run: () => { runs++; } }] });
    expect(behind.inert).toBe(true);
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe('Open it here');
    (document.activeElement as HTMLElement).click();
    expect(runs).toBe(1);
    message.hide();
    expect(behind.inert).toBe(false);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
