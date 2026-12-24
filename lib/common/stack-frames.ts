import { parse as parseStackTrace } from "stacktrace-parser";

/** One frame of a captured stack that names a file and a line, its file read as a path. */
export type StackFrame = {
  filePath: string;
  line: number;
  column: number;
};

/**
 * Reads the frames of a stack that name a file and a line, innermost first,
 * each file the path of the module it was loaded from. A frame of the engine
 * may be left out. Best read one by one, as they are asked for: most callers
 * want the first few of a deep stack.
 */
export type StackFrameReader = (stack: string) => Iterable<StackFrame>;

/**
 * Reading the frames of a JavaScript stack: what attributes a statement to
 * its line in a script (`captureSourceLocation`) and a `load()` or a
 * `.font()` to the file that wrote the call (`AssetRoots`).
 *
 * A scene host that loads modules under names of its own installs the reader
 * that knows them ({@link use}): Safari gives evaluated code no file or line,
 * so a script is loaded there from a Blob URL, and only the host knows which
 * file each URL is.
 */
export class StackFrames {
  /**
   * The stack depth a capture reads. V8 keeps 10 frames by default, and a
   * statement reached through helper modules, a part body and an insert from
   * an assembly can sit deeper than that: its script frame would be cut off
   * and the object would get no location — no unit, no part, no way back to
   * its line.
   */
  static readonly CAPTURE_LIMIT = 50;

  /**
   * The depth that nearly every statement's script frame is within: seven for
   * a call in the script itself, and a few for the helpers it is made
   * through. Every statement of a render captures a stack, and a deep one
   * takes V8 several times as long to write out; a miss costs both.
   */
  private static readonly NEAR_LIMIT = 10;

  private static readonly VIRTUAL_PREFIX = 'virtual:live-render:';

  /**
   * A frame as Firefox and Safari write it, `name@file:line:column`, the name
   * empty for a module's own body. The first `@` ends the name: a scoped
   * package's directory puts another in the path.
   */
  private static readonly AT_SIGN_FRAME = /^[^@]*@((?:\/|[a-z][a-z\d+.-]*:).*?):(\d+)(?::(\d+))?\s*$/i;

  private static reader: StackFrameReader | null = null;

  /** Install the scene host's reader (null: stacks are read here); answers the one it replaces. */
  static use(reader: StackFrameReader | null): StackFrameReader | null {
    const previous = StackFrames.reader;
    StackFrames.reader = reader;
    return previous;
  }

  /**
   * The stack where this is called, {@link CAPTURE_LIMIT} frames deep, or
   * null on an engine that gives none. The limit is raised for this one
   * capture only: every other error keeps the limit the host chose. Engines
   * without the knob (Firefox) leave it undefined.
   */
  static capture(): string | null {
    return StackFrames.captureWithin(Error.stackTraceLimit < StackFrames.CAPTURE_LIMIT ? StackFrames.CAPTURE_LIMIT : null);
  }

  /**
   * The innermost frame that `test` accepts of the stack where this is
   * called, or null: the one it would find in {@link capture}'s, looked for
   * in the nearest frames first. Where the host's own limit is a deep one
   * (Safari's is 100) that is left as it is, and so is the depth.
   */
  static find(test: (frame: StackFrame) => boolean): StackFrame | null {
    if (Error.stackTraceLimit < StackFrames.CAPTURE_LIMIT) {
      const near = StackFrames.captureWithin(StackFrames.NEAR_LIMIT);
      const found = near && StackFrames.findIn(near, test);
      if (found) {
        return found;
      }
    }
    const stack = StackFrames.capture();
    return stack ? StackFrames.findIn(stack, test) : null;
  }

  /** The innermost frame of `stack` that `test` accepts, or null; no frame below it is read. */
  static findIn(stack: string, test: (frame: StackFrame) => boolean): StackFrame | null {
    for (const frame of StackFrames.read(stack)) {
      if (test(frame)) {
        return frame;
      }
    }
    return null;
  }

  /**
   * The frames of `stack` that name a file and a line, innermost first, each
   * file read as a path: the scene host's reading when it installed one, else
   * {@link parseText}'s.
   */
  static parse(stack: string): StackFrame[] {
    return [...StackFrames.read(stack)];
  }

  /** The frames as the stack's own text names them, each file read by {@link filePath}. */
  static parseText(stack: string): StackFrame[] {
    return [...StackFrames.readText(stack)];
  }

  /** {@link parseText}, a frame at a time. */
  static *readText(stack: string): Generator<StackFrame> {
    for (const text of stack.split('\n')) {
      const atSign = /^\s*at /.test(text) ? null : StackFrames.AT_SIGN_FRAME.exec(text);
      if (atSign) {
        const [, file, line, column] = atSign;
        yield { filePath: StackFrames.filePath(file), line: Number(line), column: Number(column ?? 0) };
        continue;
      }
      for (const frame of parseStackTrace(text)) {
        if (!frame.file || frame.lineNumber == null) {
          continue;
        }
        yield { filePath: StackFrames.filePath(frame.file), line: frame.lineNumber, column: frame.column ?? 0 };
      }
    }
  }

  private static read(stack: string): Iterable<StackFrame> {
    return StackFrames.reader ? StackFrames.reader(stack) : StackFrames.readText(stack);
  }

  /** The stack where this is called, `limit` frames deep where the engine lets one say so. */
  private static captureWithin(limit: number | null): string | null {
    const before = Error.stackTraceLimit;
    if (limit !== null) {
      Error.stackTraceLimit = limit;
    }
    try {
      return new Error().stack || null;
    } finally {
      if (limit !== null) {
        Error.stackTraceLimit = before;
      }
    }
  }

  /**
   * A frame's file as the path it names: the live editor buffer's
   * `virtual:live-render:` overlay and a `file://` URL's scheme dropped, the
   * percent-encoding undone, and backslashes turned forward. A script frame's
   * path arrives percent-encoded — `file://` URLs always are, and the server
   * encodes the `sourceURL` it hands V8 because V8 drops one holding
   * whitespace (a project under `My Projects`). A path that is not valid
   * percent-encoding is kept as it came.
   */
  static filePath(file: string): string {
    let filePath = file;
    const virtualIdx = filePath.lastIndexOf(StackFrames.VIRTUAL_PREFIX);
    if (virtualIdx !== -1) {
      filePath = filePath.slice(virtualIdx + StackFrames.VIRTUAL_PREFIX.length);
    }
    if (filePath.startsWith('file:///')) {
      filePath = filePath.slice('file:///'.length);
      if (!/^[A-Za-z]:/.test(filePath)) {
        filePath = '/' + filePath;
      }
    }
    try {
      filePath = decodeURIComponent(filePath);
    } catch {
      // Not percent-encoding: kept as it came.
    }
    return filePath.replace(/\\/g, '/');
  }
}
