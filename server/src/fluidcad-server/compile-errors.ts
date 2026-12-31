// CompileErrors: a render that threw, as the pages and the render routes report it.

import { extractErrorSourceLocation } from '../../../lib/dist/index.js';
import { normalizePath } from '../normalize-path.ts';
import type { CompileError, PackageProblem } from '../ws-protocol.ts';

/**
 * A render of `filePath` that threw before it had a scene — a syntax error,
 * an import that doesn't resolve, a throw at the module's top level — as
 * the wire carries it: the message, the file, where it was thrown when the
 * stack says (the live-render prefix stripped), and the package imports the
 * render refused, structured, so the missing-package banner can offer to
 * install them. One description for every render path: the live render's
 * error replay and an assembly preview's answer.
 */
export class CompileErrors {
  /** A line of a code excerpt: its number, a colon, the code. */
  private static readonly EXCERPT_LINE = /^\s*(\d+):/;
  /** The line under an excerpt's line that points at a column. */
  private static readonly EXCERPT_MARK = /^\s*\^+\s*$/;

  /**
   * A message as the pages show it. The parser's message for a syntax
   * error excerpts the code once for each place it points at (the token it
   * did not expect, the bracket that token left open): the same lines
   * twice over, a caret apart. The first excerpt stays, which is of where
   * the error is; one that repeats the lines of an earlier one goes. And
   * the file is named by its path, without the live render's prefix.
   */
  static tidy(message: string): string {
    const kept: string[] = [];
    const seen = new Set<string>();
    let excerpt: string[] = [];
    let last = -Infinity;
    const close = () => {
      if (excerpt.length === 0) {
        return;
      }
      const code = excerpt.filter(line => !CompileErrors.EXCERPT_MARK.test(line)).join('\n');
      if (!seen.has(code)) {
        seen.add(code);
        kept.push(...excerpt);
      }
      excerpt = [];
      last = -Infinity;
    };
    for (const line of message.split('\n')) {
      const numbered = CompileErrors.EXCERPT_LINE.exec(line);
      if (numbered) {
        // Line numbers that start over start another excerpt.
        if (Number(numbered[1]) <= last) {
          close();
        }
        last = Number(numbered[1]);
        excerpt.push(line);
      } else if (excerpt.length > 0 && CompileErrors.EXCERPT_MARK.test(line)) {
        excerpt.push(line);
      } else {
        close();
        kept.push(line);
      }
    }
    close();
    return kept.join('\n').replaceAll('virtual:live-render:', '');
  }

  static describe(filePath: string, err: unknown, packageProblems: PackageProblem[]): CompileError {
    const message = CompileErrors.tidy((err as { message?: string } | null)?.message || String(err));
    let sourceLocation = extractErrorSourceLocation(err);
    const normalized = normalizePath(filePath).replace('virtual:live-render:', '');
    if (sourceLocation) {
      sourceLocation = {
        filePath: sourceLocation.filePath.replace('virtual:live-render:', ''),
        line: sourceLocation.line,
        column: sourceLocation.column,
      };
    }
    return {
      message,
      filePath: normalized,
      sourceLocation: sourceLocation ?? undefined,
      ...(packageProblems.length > 0 ? { packageProblems } : {}),
    };
  }
}
