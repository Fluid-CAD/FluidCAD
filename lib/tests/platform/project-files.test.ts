import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemoryFiles } from "../../platform/memory-files.js";
import { NodeFiles } from "../../platform/node.js";
import { FileTooLargeError, type ProjectFiles } from "../../platform/project-files.js";

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fluidcad-project-files-")));
let made = 0;

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** An empty project directory on the disk. */
function onDisk(): { files: ProjectFiles; root: string } {
  const root = path.join(scratch, String(made++));
  fs.mkdirSync(root);
  return { files: new NodeFiles(), root: root.replace(/\\/g, "/") };
}

function inMemory(): { files: ProjectFiles; root: string } {
  const files = new MemoryFiles();
  files.makeDirectory("/project");
  return { files, root: "/project" };
}

/** The `code` of what `act` throws; "none" when it throws nothing. */
function codeOf(act: () => unknown): string {
  try {
    act();
    return "none";
  } catch (err) {
    return (err as { code?: string }).code ?? "no code";
  }
}

function named<T extends { name: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => (a.name < b.name ? -1 : 1));
}

describe.each([["on the disk", onDisk], ["in memory", inMemory]])("project files %s", (_where, open) => {
  let files: ProjectFiles;
  let root: string;

  beforeEach(() => {
    ({ files, root } = open());
  });

  describe("reading", () => {
    it("reads back text and bytes as they were written", () => {
      files.write(`${root}/a.txt`, "größe ✓");
      files.write(`${root}/b.bin`, new Uint8Array([0, 255, 128, 10]));

      expect(files.readText(`${root}/a.txt`)).toBe("größe ✓");
      expect([...files.readBytes(`${root}/a.txt`)]).toEqual([...new TextEncoder().encode("größe ✓")]);
      expect([...files.readBytes(`${root}/b.bin`)]).toEqual([0, 255, 128, 10]);
    });

    it("keeps a byte order mark, and reads bytes that are not UTF-8 as replacement characters", () => {
      files.write(`${root}/bom.json`, "\uFEFF{}");
      files.write(`${root}/latin.txt`, new Uint8Array([0x67, 0xf6]));

      expect(files.readText(`${root}/bom.json`)).toBe("\uFEFF{}");
      expect(files.readText(`${root}/latin.txt`)).toBe("g\uFFFD");
    });

    it("shares no bytes with a caller, who may change or give away what it wrote or read", () => {
      const written = new Uint8Array([1, 2, 3]);
      files.write(`${root}/a.bin`, written);
      written[0] = 9;
      files.readBytes(`${root}/a.bin`)[1] = 9;

      expect([...files.readBytes(`${root}/a.bin`)]).toEqual([1, 2, 3]);
    });

    it("says why a file cannot be read", () => {
      files.write(`${root}/a.txt`, "");

      expect(codeOf(() => files.readText(`${root}/missing.txt`))).toBe("ENOENT");
      expect(codeOf(() => files.readBytes(`${root}/missing/a.txt`))).toBe("ENOENT");
      expect(codeOf(() => files.readText(`${root}/a.txt/b.txt`))).toBe("ENOTDIR");
      expect(codeOf(() => files.readText(root))).toBe("EISDIR");
      expect(() => files.readText(`${root}/missing.txt`)).toThrow(`ENOENT: no such file or directory, open '${root}/missing.txt'`);
    });

    it("answers later as it answers at once", async () => {
      files.write(`${root}/a.txt`, "text");
      files.makeDirectory(`${root}/sub`);

      expect(await files.readTextLater(`${root}/a.txt`)).toBe("text");
      expect([...await files.readBytesLater(`${root}/a.txt`)]).toEqual([...files.readBytes(`${root}/a.txt`)]);
      expect([...await files.readBytesLater(`${root}/a.txt`, { followLinks: false })]).toEqual([...files.readBytes(`${root}/a.txt`)]);
      expect(named(await files.listLater(root))).toEqual([{ name: "a.txt", kind: "file" }, { name: "sub", kind: "directory" }]);
      await expect(files.readTextLater(`${root}/missing.txt`)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(files.readBytesLater(`${root}/missing.txt`)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(files.listLater(`${root}/missing`)).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  describe("reading no more than asked", () => {
    it("reads a file up to its limit, and refuses a larger one with its size", async () => {
      files.write(`${root}/a.txt`, "12345");

      expect(await files.readBytesLater(`${root}/a.txt`, { maxBytes: 5 })).toHaveLength(5);
      expect(await files.readBytesLater(`${root}/a.txt`, { maxBytes: 5, followLinks: false })).toHaveLength(5);
      const refusal = await files.readBytesLater(`${root}/a.txt`, { maxBytes: 4 }).catch((err: unknown) => err);
      expect(refusal).toBeInstanceOf(FileTooLargeError);
      expect(refusal).toMatchObject({ code: "EFBIG", size: 5 });
    });

    it("says why it cannot be read, as without a limit", async () => {
      await expect(files.readBytesLater(`${root}/missing.txt`, { maxBytes: 4 })).rejects.toMatchObject({ code: "ENOENT" });
      await expect(files.readBytesLater(root, { maxBytes: 4 })).rejects.toMatchObject({ code: "EISDIR" });
      await expect(files.readBytesLater(root)).rejects.toMatchObject({ code: "EISDIR" });
    });
  });

  describe("asking", () => {
    it("tells a file from a directory and from nothing", () => {
      files.write(`${root}/a.txt`, "größe");

      expect(files.stat(`${root}/a.txt`)).toMatchObject({ kind: "file", size: 7 });
      expect(files.stat(root)).toMatchObject({ kind: "directory" });
      expect(files.stat(`${root}/a.txt`, { followLinks: false })).toMatchObject({ kind: "file", size: 7 });
      expect(files.stat(`${root}/missing`)).toBeNull();
      expect(files.stat(`${root}/missing`, { followLinks: false })).toBeNull();
      expect(files.stat(`${root}/a.txt/under-a-file`)).toBeNull();

      expect(files.exists(`${root}/a.txt`)).toBe(true);
      expect(files.exists(root)).toBe(true);
      expect(files.exists(`${root}/missing`)).toBe(false);
      expect(files.exists(`${root}/a.txt/under-a-file`)).toBe(false);
      expect(files.exists("")).toBe(false);
    });

    it("permits its own files to be read and written, and nothing where there is none", () => {
      files.write(`${root}/a.txt`, "");

      for (const access of ["read", "write"] as const) {
        expect(files.permits(`${root}/a.txt`, access)).toBe(true);
        expect(files.permits(root, access)).toBe(true);
        expect(files.permits(`${root}/missing`, access)).toBe(false);
      }
    });

    it("dates a file by its last write, and answers the same time until the next", () => {
      const before = Date.now();
      files.write(`${root}/a.txt`, "1");
      const { mtimeMs } = files.stat(`${root}/a.txt`)!;

      // A file system may keep whole ticks or seconds only.
      expect(mtimeMs).toBeGreaterThan(before - 2_500);
      expect(mtimeMs).toBeLessThan(Date.now() + 2_500);
      files.readText(`${root}/a.txt`);
      expect(files.stat(`${root}/a.txt`)!.mtimeMs).toBe(mtimeMs);
    });

    it("lists what is directly in a directory", () => {
      files.write(`${root}/b.txt`, "");
      files.write(`${root}/.hidden`, "");
      files.makeDirectory(`${root}/sub/deeper`);
      files.write(`${root}/sub/c.txt`, "");

      expect(named(files.list(root))).toEqual([
        { name: ".hidden", kind: "file" }, { name: "b.txt", kind: "file" }, { name: "sub", kind: "directory" },
      ]);
      expect(files.list(`${root}/sub/deeper`)).toEqual([]);
      expect(codeOf(() => files.list(`${root}/missing`))).toBe("ENOENT");
      expect(codeOf(() => files.list(`${root}/b.txt`))).toBe("ENOTDIR");
    });

    it("answers one spelling per path, and only for what is there", () => {
      files.makeDirectory(`${root}/sub`);
      files.write(`${root}/a.txt`, "");

      expect(files.canonical(`${root}/sub/.././a.txt`).replace(/\\/g, "/")).toBe(`${root}/a.txt`);
      expect(files.canonical(`${root}/sub/`).replace(/\\/g, "/")).toBe(`${root}/sub`);
      expect(codeOf(() => files.canonical(`${root}/missing`))).toBe("ENOENT");
    });

    it("knows one file under two spellings from two files alike", () => {
      files.makeDirectory(`${root}/sub`);
      files.write(`${root}/a.txt`, "same");
      files.write(`${root}/b.txt`, "same");

      expect(files.sameFile(`${root}/a.txt`, `${root}/sub/../a.txt`)).toBe(true);
      expect(files.sameFile(`${root}/a.txt`, `${root}/b.txt`)).toBe(false);
      expect(files.sameFile(`${root}/missing`, `${root}/missing`)).toBe(false);
    });
  });

  describe("writing", () => {
    it("replaces a file, in place or atomically", () => {
      files.write(`${root}/a.txt`, "a longer first text");
      files.write(`${root}/a.txt`, "second");
      expect(files.readText(`${root}/a.txt`)).toBe("second");

      files.write(`${root}/a.txt`, new Uint8Array([0x33]), { atomic: true });
      files.write(`${root}/new.txt`, "new", { atomic: true });
      expect(files.readText(`${root}/a.txt`)).toBe("3");
      expect(files.readText(`${root}/new.txt`)).toBe("new");
      expect(named(files.list(root)).map((entry) => entry.name)).toEqual(["a.txt", "new.txt"]);
    });

    it("makes an exclusive file only where nothing is", () => {
      files.write(`${root}/a.txt`, "mine", { exclusive: true });
      files.makeDirectory(`${root}/sub`);

      expect(codeOf(() => files.write(`${root}/a.txt`, "theirs", { exclusive: true }))).toBe("EEXIST");
      expect(codeOf(() => files.write(`${root}/sub`, "theirs", { exclusive: true }))).toBe("EEXIST");
      expect(files.readText(`${root}/a.txt`)).toBe("mine");
    });

    it("appends to a file without touching what it holds, and makes one that is missing", () => {
      files.write(`${root}/latin.txt`, new Uint8Array([0x67, 0xf6, 10]));
      files.append(`${root}/latin.txt`, "ö");
      files.append(`${root}/new.txt`, "one");
      files.append(`${root}/new.txt`, " two");
      files.append(`${root}/bytes.bin`, new Uint8Array([0, 255]));
      files.append(`${root}/bytes.bin`, new Uint8Array([7, 8, 9]).subarray(1));

      expect([...files.readBytes(`${root}/latin.txt`)]).toEqual([0x67, 0xf6, 10, 0xc3, 0xb6]);
      expect(files.readText(`${root}/new.txt`)).toBe("one two");
      expect([...files.readBytes(`${root}/bytes.bin`)]).toEqual([0, 255, 8, 9]);
      expect(codeOf(() => files.append(`${root}/missing/a.txt`, "a"))).toBe("ENOENT");
      expect(codeOf(() => files.append(root, "a"))).toBe("EISDIR");
    });

    it("says why a file cannot be written", () => {
      files.write(`${root}/a.txt`, "");

      expect(codeOf(() => files.write(`${root}/missing/b.txt`, ""))).toBe("ENOENT");
      expect(codeOf(() => files.write(`${root}/missing/b.txt`, "", { atomic: true }))).toBe("ENOENT");
      expect(codeOf(() => files.write(`${root}/a.txt/b.txt`, ""))).toBe("ENOTDIR");
      expect(codeOf(() => files.write(root, ""))).toBe("EISDIR");
    });

    it("makes a directory with its parents, and minds none that is there", () => {
      files.makeDirectory(`${root}/a/b/c`);
      files.write(`${root}/a/b/kept.txt`, "kept");
      files.makeDirectory(`${root}/a/b`);

      expect(files.stat(`${root}/a/b/c`)?.kind).toBe("directory");
      expect(files.readText(`${root}/a/b/kept.txt`)).toBe("kept");
    });

    it("tells a file in a directory's place from one in its path", () => {
      files.write(`${root}/a.txt`, "");

      expect(codeOf(() => files.makeDirectory(`${root}/a.txt`))).toBe("EEXIST");
      expect(codeOf(() => files.makeDirectory(`${root}/a.txt/b`))).toBe("ENOTDIR");
    });
  });

  describe("moving and copying", () => {
    it("moves a file, over another too, and keeps its time", () => {
      files.write(`${root}/a.txt`, "a");
      files.write(`${root}/b.txt`, "b");
      const { mtimeMs } = files.stat(`${root}/a.txt`)!;
      files.move(`${root}/a.txt`, `${root}/b.txt`);

      expect(files.exists(`${root}/a.txt`)).toBe(false);
      expect(files.readText(`${root}/b.txt`)).toBe("a");
      expect(files.stat(`${root}/b.txt`)!.mtimeMs).toBe(mtimeMs);
    });

    it("moves a directory with what it holds, over an empty one but not a full one", () => {
      files.makeDirectory(`${root}/tree/sub`);
      files.write(`${root}/tree/sub/a.txt`, "a");
      files.makeDirectory(`${root}/full`);
      files.write(`${root}/full/b.txt`, "b");

      // Windows refuses it with EPERM.
      expect(["ENOTEMPTY", "EEXIST", "EPERM"]).toContain(codeOf(() => files.move(`${root}/tree`, `${root}/full`)));
      expect(files.readText(`${root}/full/b.txt`)).toBe("b");

      files.move(`${root}/tree`, `${root}/moved`);
      expect(files.readText(`${root}/moved/sub/a.txt`)).toBe("a");
      expect(files.exists(`${root}/tree`)).toBe(false);
    });

    it("says why a move cannot be made, and leaves the source", () => {
      files.write(`${root}/a.txt`, "a");
      files.makeDirectory(`${root}/tree`);

      expect(codeOf(() => files.move(`${root}/missing`, `${root}/b`))).toBe("ENOENT");
      expect(codeOf(() => files.move(`${root}/a.txt`, `${root}/missing/a.txt`))).toBe("ENOENT");
      expect(codeOf(() => files.move(`${root}/a.txt`, `${root}/tree`))).not.toBe("none");
      expect(codeOf(() => files.move(`${root}/tree`, `${root}/tree/inside`))).not.toBe("none");
      expect(files.readText(`${root}/a.txt`)).toBe("a");
      expect(files.list(`${root}/tree`)).toEqual([]);
    });

    it("moves a file onto itself without losing it", () => {
      files.write(`${root}/a.txt`, "a");
      files.move(`${root}/a.txt`, `${root}/a.txt`);

      expect(files.readText(`${root}/a.txt`)).toBe("a");
    });

    it("copies a tree, which is its own from then on", () => {
      files.makeDirectory(`${root}/tree/sub`);
      files.makeDirectory(`${root}/tree/empty`);
      files.write(`${root}/tree/sub/a.bin`, new Uint8Array([0, 255]));
      files.copyTree(`${root}/tree`, `${root}/made/for/it`);
      files.write(`${root}/tree/sub/a.bin`, "changed");

      expect([...files.readBytes(`${root}/made/for/it/sub/a.bin`)]).toEqual([0, 255]);
      expect(files.list(`${root}/made/for/it/empty`)).toEqual([]);
      expect(codeOf(() => files.copyTree(`${root}/missing`, `${root}/b`))).toBe("ENOENT");
    });
  });

  describe("removing", () => {
    it("removes one file, and says when there is none", () => {
      files.write(`${root}/a.txt`, "");
      files.makeDirectory(`${root}/sub`);
      files.removeFile(`${root}/a.txt`);

      expect(files.exists(`${root}/a.txt`)).toBe(false);
      expect(codeOf(() => files.removeFile(`${root}/a.txt`))).toBe("ENOENT");
      // EPERM on macOS and Windows.
      expect(["EISDIR", "EPERM"]).toContain(codeOf(() => files.removeFile(`${root}/sub`)));
      expect(files.exists(`${root}/sub`)).toBe(true);
    });

    it("removes a directory only once it is empty", () => {
      files.makeDirectory(`${root}/sub`);
      files.write(`${root}/sub/a.txt`, "");

      expect(codeOf(() => files.removeEmptyDirectory(`${root}/sub`))).toBe("ENOTEMPTY");
      files.removeFile(`${root}/sub/a.txt`);
      files.removeEmptyDirectory(`${root}/sub`);
      expect(files.exists(`${root}/sub`)).toBe(false);
      expect(codeOf(() => files.removeEmptyDirectory(`${root}/sub`))).toBe("ENOENT");
    });

    it("removes a tree with its read-only files, a single file, and nothing", () => {
      files.makeDirectory(`${root}/tree/sub`);
      files.write(`${root}/tree/sub/a.txt`, "a");
      files.makeReadOnly(`${root}/tree/sub/a.txt`);
      files.write(`${root}/b.txt`, "");
      expect(files.readText(`${root}/tree/sub/a.txt`)).toBe("a");

      files.removeTree(`${root}/tree`);
      files.removeTree(`${root}/b.txt`);
      files.removeTree(`${root}/missing`);
      expect(files.list(root)).toEqual([]);
    });
  });
});

describe("project files on the disk, where links and permissions are", () => {
  let files: ProjectFiles;
  let root: string;

  beforeAll(() => {
    ({ files, root } = onDisk());
    files.makeDirectory(`${root}/real`);
    files.write(`${root}/real/a.txt`, "a");
  });

  it.skipIf(process.platform === "win32")("follows links unless told not to", async () => {
    fs.symlinkSync(`${root}/real`, `${root}/linked`);
    fs.symlinkSync(`${root}/real/a.txt`, `${root}/a-link.txt`);
    fs.symlinkSync(`${root}/gone`, `${root}/dangling`);

    expect(files.stat(`${root}/linked`)?.kind).toBe("directory");
    expect(files.stat(`${root}/linked`, { followLinks: false })?.kind).toBe("link");
    expect(files.exists(`${root}/dangling`)).toBe(false);
    expect(files.stat(`${root}/dangling`)).toBeNull();
    expect(files.stat(`${root}/dangling`, { followLinks: false })?.kind).toBe("link");
    expect(named(files.list(root))).toEqual([
      { name: "a-link.txt", kind: "link" }, { name: "dangling", kind: "link" }, { name: "linked", kind: "link" }, { name: "real", kind: "directory" },
    ]);
    expect(files.canonical(`${root}/linked/a.txt`)).toBe(`${root}/real/a.txt`);
    expect(files.sameFile(`${root}/a-link.txt`, `${root}/real/a.txt`)).toBe(true);
    await expect(files.readBytesLater(`${root}/a-link.txt`, { followLinks: false })).rejects.toThrow();
    await expect(files.readBytesLater(`${root}/a-link.txt`, { followLinks: false, maxBytes: 9 })).rejects.toThrow();
    expect(await files.readBytesLater(`${root}/a-link.txt`)).toHaveLength(1);

    files.removeTree(`${root}/linked`);
    files.removeFile(`${root}/a-link.txt`);
    expect(files.readText(`${root}/real/a.txt`)).toBe("a");
  });

  // Root is permitted everything.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("permits what a file's permissions do", () => {
    files.write(`${root}/locked.txt`, "");
    fs.symlinkSync(`${root}/locked.txt`, `${root}/locked-link.txt`);
    fs.chmodSync(`${root}/locked.txt`, 0o444);

    expect(files.permits(`${root}/locked-link.txt`, "read")).toBe(true);
    expect(files.permits(`${root}/locked-link.txt`, "write")).toBe(false);
    fs.chmodSync(`${root}/locked.txt`, 0o200);
    expect(files.permits(`${root}/locked.txt`, "read")).toBe(false);
    expect(files.permits(`${root}/locked.txt`, "write")).toBe(true);
  });

  it.skipIf(process.platform !== "linux")("refuses a device, which has no size to hold it to", async () => {
    await expect(files.readBytesLater("/dev/zero", { maxBytes: 9 })).rejects.toMatchObject({ code: "EINVAL" });
  });

  it.skipIf(process.platform === "win32")("keeps a file's permissions through an atomic write", () => {
    files.write(`${root}/run.sh`, "one");
    fs.chmodSync(`${root}/run.sh`, 0o750);
    files.write(`${root}/run.sh`, "two", { atomic: true });

    expect(fs.statSync(`${root}/run.sh`).mode & 0o777).toBe(0o750);
    files.makeReadOnly(`${root}/run.sh`);
    expect(fs.statSync(`${root}/run.sh`).mode & 0o222).toBe(0);
  });
});

describe("a project in memory", () => {
  it("records every change, in order, until it is taken", () => {
    const files = new MemoryFiles();
    files.load("/project/plate.part.js", "loaded", 1_000);
    expect(files.takeChanges()).toEqual([]);

    files.makeDirectory("/project/a/b");
    files.write("/project/./a/one.txt", "1");
    files.move("/project/a/one.txt", "/project/a/two.txt");
    files.copyTree("/project/a", "/project/c");
    files.removeEmptyDirectory("/project/a/b");
    files.removeFile("/project/a/two.txt");
    files.removeTree("/project/c");
    files.removeTree("/project/never-there");
    files.readText("/project/plate.part.js");

    const changes = files.takeChanges();
    expect(changes.map((change) => (change.kind === "write"
      ? { kind: change.kind, path: change.path, text: new TextDecoder().decode(change.bytes) }
      : change))).toEqual([
      { kind: "make-directory", path: "/project/a" },
      { kind: "make-directory", path: "/project/a/b" },
      { kind: "write", path: "/project/a/one.txt", text: "1" },
      { kind: "move", from: "/project/a/one.txt", to: "/project/a/two.txt" },
      { kind: "make-directory", path: "/project/c" },
      { kind: "make-directory", path: "/project/c/b" },
      { kind: "write", path: "/project/c/two.txt", text: "1" },
      { kind: "remove", path: "/project/a/b", recursive: false },
      { kind: "remove", path: "/project/a/two.txt", recursive: false },
      { kind: "remove", path: "/project/c", recursive: true },
    ]);
    expect(files.takeChanges()).toEqual([]);
  });

  it("records a file appended to in pieces as one change, with all of it", () => {
    const files = new MemoryFiles();
    files.load("/project/a.txt", "a");
    files.append("/project/a.txt", "b");
    files.append("/project/./a.txt", "c");
    files.write("/project/b.txt", "b");
    files.append("/project/a.txt", "d");

    expect(files.takeChanges().map((change) => (change.kind === "write"
      ? [change.path, new TextDecoder().decode(change.bytes)]
      : change))).toEqual([
      ["/project/a.txt", "abc"],
      ["/project/b.txt", "b"],
      ["/project/a.txt", "abcd"],
    ]);
  });

  it("records nothing for a change that failed or changed nothing", () => {
    const files = new MemoryFiles();
    files.load("/project/a.txt", "a");
    expect(codeOf(() => files.write("/project/a.txt", "b", { exclusive: true }))).toBe("EEXIST");
    expect(codeOf(() => files.write("/project/missing/a.txt", "b"))).toBe("ENOENT");
    expect(codeOf(() => files.move("/project/a.txt", "/project/missing/a.txt"))).toBe("ENOENT");
    expect(codeOf(() => files.removeFile("/project"))).toBe("EISDIR");
    files.makeDirectory("/project");
    files.move("/project/a.txt", "/project/a.txt");

    expect(files.takeChanges()).toEqual([]);
  });

  it("gives every write a later time, within one tick of the clock and after a store's own", () => {
    const files = new MemoryFiles();
    const ahead = Date.now() + 60_000;
    files.load("/project/a.txt", "a", ahead);
    expect(files.stat("/project/a.txt")!.mtimeMs).toBe(ahead);

    files.write("/project/a.txt", "b");
    const second = files.stat("/project/a.txt")!.mtimeMs;
    files.write("/project/a.txt", "c");
    expect(second).toBeGreaterThan(ahead);
    expect(files.stat("/project/a.txt")!.mtimeMs).toBeGreaterThan(second);
  });

  it("holds an empty directory its store loaded", () => {
    const files = new MemoryFiles();
    files.loadDirectory("/project/parts");

    expect(files.list("/project")).toEqual([{ name: "parts", kind: "directory" }]);
    expect(files.list("/project/parts")).toEqual([]);
    expect(files.takeChanges()).toEqual([]);
  });

  it("tells its store of each change as it is made, when the files are as it left them", () => {
    const files = new MemoryFiles();
    files.load("/project/a.txt", "a");
    const told: unknown[] = [];
    const stop = files.onChange(() => {
      const [change, ...more] = files.takeChanges();
      told.push([change.kind, more.length, files.exists("/project/a.txt"), files.exists("/project/b/c.txt")]);
    });

    files.makeDirectory("/project/b");
    files.move("/project/a.txt", "/project/b/c.txt");
    files.append("/project/b/c.txt", "c");
    files.load("/project/d.txt", "d");
    expect(told).toEqual([
      ["make-directory", 0, true, false],
      ["move", 0, false, true],
      ["write", 0, false, true],
    ]);

    stop();
    files.write("/project/a.txt", "a");
    expect(told).toHaveLength(3);
    expect(files.takeChanges()).toHaveLength(1);
  });

  it("lets go of what its store no longer holds, unrecorded", () => {
    const files = new MemoryFiles();
    files.load("/project/a/b.txt", "b");
    files.load("/project/c.txt", "c");
    files.unload("/project/a");
    files.unload("/project/a/b.txt");
    files.unload("/project/c.txt");

    expect(files.list("/project")).toEqual([]);
    expect(files.takeChanges()).toEqual([]);
  });

  it("makes the changes of another its own, times included, whatever of them is there already", () => {
    const [from, to] = [new MemoryFiles(), new MemoryFiles()];
    for (const files of [from, to]) {
      files.load("/project/a.js", "a", 1000);
      files.load("/project/parts/b.js", "b", 1000);
      files.takeChanges();
    }
    from.write("/project/a.js", "more");
    from.makeDirectory("/project/empty");
    from.move("/project/parts", "/project/pieces");
    from.write("/project/pieces/c.js", "c");
    from.removeFile("/project/pieces/b.js");
    const changes = from.takeChanges();
    changes.forEach((change) => to.replay(change));
    expect(to.list("/project")).toEqual(from.list("/project"));
    expect(to.readText("/project/pieces/c.js")).toBe("c");
    expect(to.stat("/project/a.js")!.mtimeMs).toBe(from.stat("/project/a.js")!.mtimeMs);
    expect(to.takeChanges()).toEqual(changes);

    to.replay({ kind: "make-directory", path: "/project/empty" });
    to.replay({ kind: "remove", path: "/project/never.js", recursive: false });
    to.replay({ kind: "write", path: "/project/not/there/yet.js", bytes: new Uint8Array([1]), mtimeMs: 5 });
    expect(to.readBytes("/project/not/there/yet.js")).toEqual(new Uint8Array([1]));
    to.replay({ kind: "remove", path: "/project/not/there", recursive: false });
    expect(to.exists("/project/not/there/yet.js")).toBe(true);
    to.write("/project/a.js", "later");
    expect(to.stat("/project/a.js")!.mtimeMs).toBeGreaterThan(from.stat("/project/a.js")!.mtimeMs);
    expect(() => to.replay({ kind: "move", from: "/project/gone", to: "/project/here" })).toThrow();
  });
});
