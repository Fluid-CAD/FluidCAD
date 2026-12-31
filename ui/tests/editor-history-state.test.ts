import { describe, expect, it, vi } from 'vitest';
import { EditorHistoryState, type HistoryBuffer } from '../src/ui/editor-history-state';

// Whether the file on screen has a step to undo and one to redo: what a
// drawing's Undo and Redo grey by. Read from the editor wherever it can
// change, and told only when it did.

/** A buffer with an undo stack, as a Monaco model answers for one. */
class Buffer implements HistoryBuffer {
  private done = 0;
  private undone = 0;
  edit(): void { this.done++; this.undone = 0; }
  undo(): void { if (this.done > 0) { this.done--; this.undone++; } }
  redo(): void { if (this.undone > 0) { this.undone--; this.done++; } }
  canUndo(): boolean { return this.done > 0; }
  canRedo(): boolean { return this.undone > 0; }
}

function mount() {
  const page = { available: true, buffer: new Buffer() as HistoryBuffer | null | 'unknown' };
  const state = new EditorHistoryState({ available: () => page.available, buffer: () => page.buffer });
  const told = vi.fn();
  state.subscribe(told);
  return { page, state, told };
}

describe('EditorHistoryState', () => {
  it('a file just opened has no step either way; an edit gives one to undo, an undo one to redo, and a new edit takes the redo away', () => {
    const { page, state, told } = mount();
    const buffer = page.buffer as Buffer;
    // Told at once of what there is.
    expect(told.mock.calls).toEqual([[{ undo: false, redo: false }]]);
    buffer.edit();
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: true, redo: false });
    buffer.undo();
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: false, redo: true });
    buffer.redo();
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: true, redo: false });
    buffer.undo();
    buffer.edit();
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: true, redo: false });
    expect(state.steps).toEqual({ undo: true, redo: false });
  });

  it('tells only of a change, and no more once unsubscribed', () => {
    const { page, state } = mount();
    const told = vi.fn();
    const stop = state.subscribe(told);
    told.mockClear();
    state.refresh();
    state.refresh();
    expect(told).not.toHaveBeenCalled();
    (page.buffer as Buffer).edit();
    state.refresh();
    state.refresh();
    expect(told).toHaveBeenCalledTimes(1);
    stop();
    (page.buffer as Buffer).undo();
    state.refresh();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('follows the file on screen: another tab\'s buffer, and a file with none', () => {
    const { page, state, told } = mount();
    const edited = new Buffer();
    edited.edit();
    edited.edit();
    edited.undo();
    page.buffer = edited;
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: true, redo: true });
    // A file the editor has no buffer of: nothing was edited there.
    page.buffer = null;
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: false, redo: false });
  });

  it('no step while no editor has declared the history, whatever the buffer holds', () => {
    const { page, state, told } = mount();
    (page.buffer as Buffer).edit();
    page.available = false;
    state.refresh();
    expect(state.steps).toEqual({ undo: false, redo: false });
    expect(state.can('undo')).toBe(false);
    page.available = true;
    state.refresh();
    expect(told).toHaveBeenLastCalledWith({ undo: true, redo: false });
  });

  it('an editor whose stack cannot be asked offers both steps for as long as it is there', () => {
    const { page, state } = mount();
    page.buffer = 'unknown';
    state.refresh();
    expect(state.steps).toEqual({ undo: true, redo: true });
    page.available = false;
    state.refresh();
    expect(state.steps).toEqual({ undo: false, redo: false });
  });

  it('`can` reads the editor now, ahead of the next refresh: what a key asks before it steps', () => {
    const { page, state } = mount();
    expect(state.can('undo')).toBe(false);
    (page.buffer as Buffer).edit();
    expect(state.can('undo')).toBe(true);
    expect(state.can('redo')).toBe(false);
  });
});
