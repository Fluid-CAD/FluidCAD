import { decodeSourceUrl } from './source-url.ts';

/** One frame that names a file: its path decoded, line and column 1-based as the engine counts them. */
export type StackFrame = {
  path: string;
  /** The function the engine names, or '' for the module's own body. */
  functionName: string;
  line: number;
  column: number;
  /** Whether the frame is a caller across an `await`, not one still on the stack. */
  async: boolean;
};

/**
 * Reads `Error.stack` of the three engines. The formats, for a module's
 * function as its `ModuleLoader` names it:
 *
 *     Chromium   `    at name (/p/a.part.js:3:7)`, `    at async name (…)`, `    at /p/a.part.js:3:7`
 *     Firefox    `name@/p/a.part.js:3:7`, `async*name@…`, `@…` for no name
 *     WebKit     `name@blob:http://host/id:3:7`, `@…` for no name
 *
 * A WebKit frame without a place (`name@`, evaluated code) is left out.
 */
export class StackFrames {
  private static readonly V8 = /^\s*at (async )?(?:(.*?) \()?((?:(?! \().)*?):(\d+):(\d+)\)?$/;
  private static readonly AT_SIGN = /^(async\*)?(?:([^@]*)@)?(.+?):(\d+)(?::(\d+))?$/;

  /**
   * The frames of `stack` that name a file, innermost first. V8 opens a
   * stack with the error's message, which may span lines and may itself
   * look like a frame; pass it as `message` to have it left out.
   */
  static parse(stack: string, message = ''): StackFrame[] {
    const frames: StackFrame[] = [];
    let text = stack;
    if (/^\s+at /m.test(stack)) {
      const header = message === '' ? -1 : stack.indexOf(message);
      text = header === -1 ? stack : stack.slice(header + message.length);
    }
    for (const line of text.split('\n')) {
      const match = StackFrames.V8.exec(line) ?? (/^\s+at /.test(line) ? null : StackFrames.AT_SIGN.exec(line));
      if (match) {
        const [, async, functionName, url, row, column] = match;
        frames.push({
          path: decodeSourceUrl(url), functionName: functionName ?? '', line: Number(row), column: Number(column ?? 0), async: Boolean(async),
        });
      }
    }
    return frames;
  }
}
