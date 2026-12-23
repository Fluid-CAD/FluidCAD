/** One replacement of `[start, end)` of the original text; `start === end` inserts. */
type Edit = { start: number; end: number; text: string };

/** Where one edit left the columns of its generated line: `from` maps to `original`, and what follows runs in step. */
type Segment = { generated: number; original: number; insideEdit: boolean };

/**
 * Edits to a source text that never move a line: every edit stays on one
 * line, so a generated line is the original line, and a column is off by
 * what the edits before it on that line added. {@link columnMap} undoes that.
 */
export class TextEdits {
  private readonly edits: Edit[] = [];

  constructor(private readonly source: string) {}

  insert(at: number, text: string): void {
    this.add({ start: at, end: at, text });
  }

  /** Replace a range that holds no line break. */
  replace(start: number, end: number, text: string): void {
    this.add({ start, end, text });
  }

  /**
   * Replace a range by `text` and spaces, its line breaks and its columns
   * kept. The text goes at the range's start; only when the range's first
   * line is too short for it do the columns after it on that line move.
   */
  blank(start: number, end: number, text = ''): void {
    let at = start;
    for (const line of this.source.slice(start, end).split(/(\r\n|[\n\r\u2028\u2029])/)) {
      if (!/^(\r\n|[\n\r\u2028\u2029])$/.test(line) && (line !== '' || at === start)) {
        const content = at === start ? text : '';
        this.add({ start: at, end: at + line.length, text: content.padEnd(line.length) });
      }
      at += line.length;
    }
  }

  apply(): { code: string; columns: ColumnMap } {
    // At one position insertions come before a replacement, in the order they were made.
    const edits = this.edits
      .map((edit, order) => ({ ...edit, order }))
      .sort((a, b) => a.start - b.start || Number(a.end > a.start) - Number(b.end > b.start) || a.order - b.order);
    const lines = new LineIndex(this.source);
    const segments = new Map<number, Segment[]>();
    let code = '';
    let done = 0;
    let line = -1;
    let shift = 0;
    for (const edit of edits) {
      if (edit.start < done) {
        throw new Error(`Overlapping edits at offset ${edit.start}`);
      }
      code += this.source.slice(done, edit.start) + edit.text;
      done = edit.end;
      const position = lines.positionOf(edit.start);
      if (position.line !== line) {
        line = position.line;
        shift = 0;
      }
      const added = edit.text.length - (edit.end - edit.start);
      if (added === 0 && edit.text.trim() === '') {
        continue;
      }
      const list = segments.get(line) ?? [];
      segments.set(line, list);
      list.push({ generated: position.column + shift, original: position.column, insideEdit: true });
      shift += added;
      const end = position.column + (edit.end - edit.start);
      list.push({ generated: end + shift, original: end, insideEdit: false });
    }
    return { code: code + this.source.slice(done), columns: new ColumnMap(segments) };
  }

  private add(edit: Edit): void {
    this.edits.push(edit);
  }
}

/** Reads a generated column back as the original one. Lines are 1-based, columns 0-based. */
export class ColumnMap {
  constructor(private readonly segments: ReadonlyMap<number, readonly Segment[]>) {}

  /** The original column; one inside an edit's text is the start of what the edit replaced. */
  original(line: number, column: number): number {
    let current: Segment | null = null;
    for (const segment of this.segments.get(line) ?? []) {
      if (segment.generated > column) {
        break;
      }
      current = segment;
    }
    if (!current) {
      return column;
    }
    return current.insideEdit ? current.original : current.original + column - current.generated;
  }
}

/** Offsets as positions: lines 1-based, columns 0-based, in UTF-16 units as every engine counts them. */
export class LineIndex {
  private readonly starts: number[] = [0];

  constructor(source: string) {
    const breaks = /\r\n|[\n\r\u2028\u2029]/g;
    while (breaks.exec(source)) {
      this.starts.push(breaks.lastIndex);
    }
  }

  positionOf(offset: number): { line: number; column: number } {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { line: low + 1, column: offset - this.starts[low] };
  }

  offsetOf(line: number, column: number): number {
    return (this.starts[line - 1] ?? 0) + column;
  }
}
