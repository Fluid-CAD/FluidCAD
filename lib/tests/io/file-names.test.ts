import { describe, it, expect } from "vitest";
import { FileNames } from "../../io/file-names.js";

describe("FileNames.distinct", () => {
  it("leaves names no two files share as they are", () => {
    expect(FileNames.distinct([])).toEqual([]);
    expect(FileNames.distinct(["tray", "lid", "tray-2"])).toEqual(["tray", "lid", "tray-2"]);
  });

  it("numbers every file after the first that asks for a name", () => {
    expect(FileNames.distinct(["plate", "lid", "plate", "plate"])).toEqual(["plate", "lid", "plate-2", "plate-3"]);
  });

  it("never gives a number that makes the name another file asks for, before or after it", () => {
    expect(FileNames.distinct(["plate", "plate", "plate-2"])).toEqual(["plate", "plate-3", "plate-2"]);
    expect(FileNames.distinct(["plate-2", "plate", "plate", "plate"])).toEqual(["plate-2", "plate", "plate-3", "plate-4"]);
    expect(FileNames.distinct(["plate", "plate", "plate-2", "plate-2"])).toEqual(["plate", "plate-3", "plate-2", "plate-2-2"]);
  });

  it("takes names that differ only by case as one, as macOS and Windows do", () => {
    expect(FileNames.distinct(["Plate", "plate", "PLATE-2"])).toEqual(["Plate", "plate-3", "PLATE-2"]);
  });

  it("puts the number where the caller says", () => {
    expect(FileNames.distinct(["a.svg", "a.svg"], (name, n) => name.replace(".svg", `-${n}.svg`))).toEqual(["a.svg", "a-2.svg"]);
  });
});
