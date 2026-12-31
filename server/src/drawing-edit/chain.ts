// The chained calls of one statement — `view(bracket, 'front').at(120, 170).scale(1, 2)`
// — read and rewritten in place: what a drag or a properties panel changes of a
// drawing's view or sheet.

import { getArgumentsNode, type SpliceEdit, type TSNode } from '../code-editor/index.ts';

/** One `.method(…)` link of a chain, as offsets into the code. */
export type ChainLink = {
  method: string;
  /** Where taking the link off starts: the end of what it is chained to, or its dot when a comment stands between. */
  start: number;
  /** The link's dot. */
  dot: number;
  /** The closing parenthesis, exclusive. */
  end: number;
  /** The argument list, parentheses included. */
  argsStart: number;
  argsEnd: number;
  /** The arguments, comments left out. */
  args: TSNode[];
};

/**
 * The edits of one statement's chain, collected over the code as it was
 * and applied together: set a link's arguments (in place when the chain has
 * the link, appended to the chain when not), or take a link off. The rest
 * of the chain, its comments and its line breaks stay as written.
 *
 * Chained calls apply in order, so when a chain has a link twice the last
 * one is in force: it takes the new arguments and the ones it shadowed go.
 * A link appended to a chain written one link a line takes a line of its
 * own, indented as the last.
 */
export class ChainEdits {
  private readonly edits: SpliceEdit[] = [];
  private appended = '';
  private readonly all: ChainLink[];

  /** `call` is the statement's outermost call: the whole chain. */
  constructor(private readonly code: string, private readonly call: TSNode) {
    this.all = ChainEdits.linksOf(code, call);
  }

  /** The chain's links, outermost (last applied) first. */
  static linksOf(code: string, call: TSNode): ChainLink[] {
    const links: ChainLink[] = [];
    let current: TSNode | null = call;
    while (current && current.type === 'call_expression') {
      const fn = current.childForFieldName('function');
      if (!fn || fn.type !== 'member_expression') {
        break;
      }
      const object = fn.childForFieldName('object');
      const property = fn.childForFieldName('property');
      const args = getArgumentsNode(current);
      if (!object || !property || !args) {
        break;
      }
      let dot = property.startIndex - 1;
      while (dot > object.endIndex && code[dot] !== '.') {
        dot--;
      }
      links.push({
        method: property.text,
        start: code.slice(object.endIndex, dot).trim() === '' ? object.endIndex : dot,
        dot,
        end: current.endIndex,
        argsStart: args.startIndex,
        argsEnd: args.endIndex,
        args: args.namedChildren.filter((arg) => arg.type !== 'comment'),
      });
      current = object;
    }
    return links;
  }

  /** The links calling `method`, the one in force first. */
  links(method: string): ChainLink[] {
    return this.all.filter((link) => link.method === method);
  }

  has(method: string): boolean {
    return this.all.some((link) => link.method === method);
  }

  /** `.method(args)` — `args` without the parentheses. */
  set(method: string, args: string): this {
    const [live, ...shadowed] = this.links(method);
    if (!live) {
      this.appended += `${this.separator()}.${method}(${args})`;
      return this;
    }
    if (this.code.slice(live.argsStart, live.argsEnd) !== `(${args})`) {
      this.edits.push({ start: live.argsStart, end: live.argsEnd, text: `(${args})` });
    }
    for (const link of shadowed) {
      this.edits.push({ start: link.start, end: link.end, text: '' });
    }
    return this;
  }

  /** Every `.method(…)` off the chain. */
  remove(method: string): this {
    for (const link of this.links(method)) {
      this.edits.push({ start: link.start, end: link.end, text: '' });
    }
    return this;
  }

  /** Any other edit of the same code, applied with the chain's. */
  add(edit: SpliceEdit): this {
    this.edits.push(edit);
    return this;
  }

  /** The edits, over the code the chain was read from; empty when nothing changes. */
  collected(): SpliceEdit[] {
    return this.appended === ''
      ? [...this.edits]
      : [...this.edits, { start: this.call.endIndex, end: this.call.endIndex, text: this.appended }];
  }

  /** What goes before an appended link: the line break and indent of the chain's last link when it has a line of its own. */
  private separator(): string {
    const last = this.all[0];
    if (!last) {
      return '';
    }
    const between = this.code.slice(last.start, last.dot);
    const lineBreak = between.lastIndexOf('\n');
    if (lineBreak < 0 || between.trim() !== '') {
      return '';
    }
    return between.slice(lineBreak > 0 && between[lineBreak - 1] === '\r' ? lineBreak - 1 : lineBreak);
  }
}
