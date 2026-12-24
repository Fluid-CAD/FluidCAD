import type { AnyNode } from 'acorn';
import type { LineIndex } from './text-edits.ts';

/**
 * Where a call is, whichever engine says it. V8 places a frame at the
 * callee's name; Firefox and WebKit place some calls elsewhere between the
 * callee and its arguments. The desktop runs on V8, and an edit finds its
 * statement by the line and column of a frame, so V8's place is the one kept.
 */
export class CallSites {
  /** Each offset an engine may report for a call → the offset V8 reports. */
  private readonly places = new Map<number, number>();

  constructor(private readonly source: string, private readonly lines: LineIndex, calls: readonly AnyNode[]) {
    const own = new Map<AnyNode, number>();
    for (const call of calls) {
      own.set(call, this.placeOf(call));
      this.places.set(own.get(call)!, own.get(call)!);
    }
    // Then the other places, where no other call has its own.
    for (const call of calls) {
      for (const offset of this.otherPlacesOf(call)) {
        if (!this.places.has(offset)) {
          this.places.set(offset, own.get(call)!);
        }
      }
    }
  }

  /** The column V8 gives the call an engine places at `line` and `column` (0-based); the same column when no call is there. */
  columnOf(line: number, column: number): number {
    const place = this.places.get(this.lines.offsetOf(line, column));
    if (place === undefined) {
      return column;
    }
    const position = this.lines.positionOf(place);
    return position.line === line ? position.column : column;
  }

  private placeOf(call: AnyNode): number {
    if (call.type === 'TaggedTemplateExpression') {
      return call.quasi.start;
    }
    if (call.type === 'NewExpression') {
      return call.start;
    }
    const { callee, optional } = call as AnyNode & { callee: AnyNode; optional: boolean };
    if (!optional && callee.type === 'Identifier') {
      return callee.start;
    }
    if (!optional && callee.type === 'MemberExpression' && !callee.computed) {
      return callee.property.start;
    }
    return this.argumentsOf(callee);
  }

  private otherPlacesOf(call: AnyNode): number[] {
    if (call.type === 'TaggedTemplateExpression') {
      return [call.tag.start, call.tag.end];
    }
    const { callee } = call as AnyNode & { callee: AnyNode };
    const property = callee.type === 'MemberExpression' ? [callee.property.start, callee.property.end] : [callee.start];
    // `new A` may have no arguments, and what follows it is then another's.
    const bare = call.type === 'NewExpression' && this.source[call.end - 1] !== ')';
    return [...(bare ? [] : [this.argumentsOf(callee)]), callee.end, ...property];
  }

  /** The `(` that opens the arguments: past the callee's own parentheses, a `?.` and comments. */
  private argumentsOf(callee: AnyNode): number {
    const between = /(?:\s|\)|\?\.|\/\/[^\n\r\u2028\u2029]*|\/\*[^]*?\*\/)*/y;
    between.lastIndex = callee.end;
    between.exec(this.source);
    return between.lastIndex;
  }
}
