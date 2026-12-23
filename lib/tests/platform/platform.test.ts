import { afterEach, describe, expect, it } from "vitest";
import { installPlatform, platform, type Platform } from "../../platform/index.js";
import { nodePlatform } from "../../platform/node.js";

describe("the platform", () => {
  afterEach(() => {
    installPlatform(nodePlatform);
  });

  it("is Node's unless another is installed", () => {
    expect(platform.files).toBe(nodePlatform.files);
    expect(platform.env("PATH")).toBe(process.env.PATH);
    expect(platform.env("FLUIDCAD_NEVER_SET")).toBeUndefined();
  });

  it("is whichever was installed last, for a module that imported it before", () => {
    installPlatform({ ...nodePlatform, env: (name) => `the ${name}`, sha1: () => "a digest" } satisfies Platform);

    expect(platform.env("HOME")).toBe("the HOME");
    expect(platform.sha1("")).toBe("a digest");
    expect(platform.files).toBe(nodePlatform.files);
  });

  it("says so when it is read before one is installed", async () => {
    // A query makes it a module of its own, with nothing installed in it.
    const early: { platform: Platform } = await import(/* @vite-ignore */ "../../platform/platform.js?early" as string);

    expect(() => early.platform.files).toThrow("No platform installed");
    expect(() => early.platform.env("HOME")).toThrow("No platform installed");
  });
});
