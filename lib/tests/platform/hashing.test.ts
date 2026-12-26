import { describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { sha1, sha256 } from "../../platform/hashing.js";
import { nodePlatform } from "../../platform/node.js";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

describe("the hashes a browser computes", () => {
  it("are the published ones", () => {
    expect(sha1("abc")).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect(hex(sha256("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("are Node's, at every length around a block's end", () => {
    const bytes = randomBytes(1_000);
    for (const length of [...Array(200).keys(), 1_000]) {
      const part = bytes.subarray(0, length);
      expect(sha1(part)).toBe(createHash("sha1").update(part).digest("hex"));
      expect(hex(sha256(part))).toBe(createHash("sha256").update(part).digest("hex"));
    }
  });

  it("are Node's for a large file, and for bytes that start inside their buffer", () => {
    const bytes = randomBytes(1_000_003);
    for (const part of [bytes, bytes.subarray(7)]) {
      expect(sha1(part)).toBe(nodePlatform.sha1(part));
      expect(hex(sha256(part))).toBe(hex(nodePlatform.sha256(part)));
    }
  });

  it("are Node's for text, half a surrogate pair included", () => {
    for (const text of ["", "größe ✓ 🧊", "a\0b", "broken \uD83E pair", "\uFEFFmarked"]) {
      expect(sha1(text)).toBe(nodePlatform.sha1(text));
      expect(hex(sha256(text))).toBe(hex(nodePlatform.sha256(text)));
    }
  });
});
