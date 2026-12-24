import { afterEach, describe, expect, it } from "vitest";
import { StackFrames } from "../../common/stack-frames.js";
import { captureSourceLocation, extractErrorSourceLocation, extractSourceLocation } from "../../index.js";
import { AssetRoots } from "../../io/asset-roots.js";

describe("a stack as Firefox writes it", () => {
  it("reads the path, line and column of each frame, a name or none before the @", () => {
    const stack = "captureSourceLocation@https://app.test/engine.js:10:15\n"
      + "sketch/build<@/project/parts/plate.part.js:12:3\n"
      + "async*@/project/rig.assembly.js:4:1\n";
    expect(StackFrames.parse(stack)).toEqual([
      { filePath: "https://app.test/engine.js", line: 10, column: 15 },
      { filePath: "/project/parts/plate.part.js", line: 12, column: 3 },
      { filePath: "/project/rig.assembly.js", line: 4, column: 1 },
    ]);
  });

  it("decodes a percent-encoded path", () => {
    expect(StackFrames.parse("body@/My%20Projects/100%25/a%40b%28c%29.part.js:12:3")).toEqual([
      { filePath: "/My Projects/100%/a@b(c).part.js", line: 12, column: 3 },
    ]);
    expect(StackFrames.parse("body@file:///C:/My%20Projects/plate.part.js:12:3")).toEqual([
      { filePath: "C:/My Projects/plate.part.js", line: 12, column: 3 },
    ]);
  });

  it("keeps a scoped package's directory in the path, whatever the scope", () => {
    for (const scope of ["@acme", "@webpack", "@filekit"]) {
      expect(StackFrames.parse(`body@/project/packages/${scope}/kit/1.0.0/kit.part.js:12:3`)).toEqual([
        { filePath: `/project/packages/${scope}/kit/1.0.0/kit.part.js`, line: 12, column: 3 },
      ]);
    }
  });

  it("leaves out a frame with no place", () => {
    expect(StackFrames.parse("forEach@[native code]\neval code@\n@")).toEqual([]);
  });

  it("gives a thrown error its line, though its message is found in a frame", () => {
    const error = new Error("plate");
    error.stack = "plate@/project/plate.part.js:12:3\n@/project/rig.assembly.js:4:1";
    expect(extractErrorSourceLocation(error)).toEqual({ filePath: "/project/plate.part.js", line: 12, column: 3 });
  });
});

// Safari loads a script from a Blob URL, and only the host that made the URL
// knows the file.
describe("a scene host's stack reader", () => {
  const blobReader = (stack: string) => [...stack.matchAll(/blob:plate:(\d+):(\d+)/g)]
    .map(([, line, column]) => ({ filePath: "/project/plate.part.js", line: Number(line), column: Number(column) }));

  afterEach(() => {
    StackFrames.use(null);
    AssetRoots.use(null);
  });

  it("reads every stack while it is installed", () => {
    expect(extractSourceLocation("body@blob:plate:12:3")).toBeNull();
    expect(StackFrames.use(blobReader)).toBeNull();
    expect(extractSourceLocation("body@blob:plate:12:3")).toEqual({ filePath: "/project/plate.part.js", line: 12, column: 3 });

    const error = new Error("no such face");
    error.stack = "body@blob:plate:7:1";
    expect(extractErrorSourceLocation(error)).toEqual({ filePath: "/project/plate.part.js", line: 7, column: 1 });

    expect(StackFrames.use(null)).toBe(blobReader);
    expect(extractSourceLocation("body@blob:plate:12:3")).toBeNull();
  });

  it("is handed the stack of the statement being made", () => {
    StackFrames.use(() => [{ filePath: "/project/plate.part.js", line: 5, column: 2 }]);
    expect(captureSourceLocation()).toEqual({ filePath: "/project/plate.part.js", line: 5, column: 2 });
  });

  it("does not have a script taken for the engine's own module when it leaves the engine's frames out", () => {
    (AssetRoots as unknown as { engineDir: string | null | undefined }).engineDir = undefined;
    StackFrames.use(() => [{ filePath: "/project/parts/plate.part.js", line: 5, column: 2 }]);
    expect(AssetRoots.callerFile()).toBe("/project/parts/plate.part.js");
  });
});

// Every statement of a render looks for its script in a stack of its own, so
// no more of the stack is written out and read than it takes to find it.
describe("looking for one frame of the stack", () => {
  const isScript = ({ filePath }: { filePath: string }) => filePath === "/project/plate.part.js";

  afterEach(() => {
    StackFrames.use(null);
  });

  it("finds the innermost one, near or far, as the whole stack has it", () => {
    const helper = new Function("find", "depth", "const deeper = (n) => n === 0 ? find() : deeper(n - 1);\nreturn deeper(depth);\n//# sourceURL=/project/helper.js");
    const script = new Function("helper", "find", "depth", "return helper(find, depth);\n//# sourceURL=/project/plate.part.js");
    for (const depth of [0, 3, 6, 20, 40]) {
      let whole: string | null = null;
      const found = script(helper, () => {
        whole = StackFrames.capture();
        return StackFrames.find(isScript);
      }, depth);
      expect(found, `${depth} calls below`).toMatchObject({ filePath: "/project/plate.part.js" });
      expect(found, `${depth} calls below`).toEqual(StackFrames.parse(whole!).find(isScript));
    }
  });

  it("answers null when the stack has none, and leaves the host's limit alone", () => {
    const before = Error.stackTraceLimit;
    expect(StackFrames.find(() => false)).toBeNull();
    expect(Error.stackTraceLimit).toBe(before);
  });

  it("does not touch the limit of a host that keeps deep stacks of its own, as Safari does", () => {
    const own = Object.getOwnPropertyDescriptor(Error, "stackTraceLimit")!;
    const set: unknown[] = [];
    Object.defineProperty(Error, "stackTraceLimit", { configurable: true, get: () => 100, set: (value) => set.push(value) });
    try {
      StackFrames.find(() => false);
      StackFrames.capture();
    } finally {
      Object.defineProperty(Error, "stackTraceLimit", own);
    }
    expect(set).toEqual([]);
  });

  it("reads no frame below the one it finds", () => {
    const read: number[] = [];
    StackFrames.use(function* () {
      for (let line = 1; line <= 9; line++) {
        read.push(line);
        yield { filePath: line < 3 ? "/project/helper.js" : "/project/plate.part.js", line, column: 1 };
      }
    });
    expect(StackFrames.find(isScript)).toEqual({ filePath: "/project/plate.part.js", line: 3, column: 1 });
    expect(read).toEqual([1, 2, 3]);
  });
});
