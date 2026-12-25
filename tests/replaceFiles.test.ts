import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { replaceFiles } from "@/data/grid/replaceFiles";

const NAMES = ["profiles", "catalog.json"];

describe("replaceFiles", () => {
  let root: string;
  let source: string;
  let target: string;

  const write = (dir: string, text: string) => {
    mkdirSync(path.join(dir, "profiles"), { recursive: true });
    writeFileSync(path.join(dir, "profiles", "a.json"), text);
    writeFileSync(path.join(dir, "catalog.json"), text);
  };
  const read = (dir: string) => [
    readFileSync(path.join(dir, "profiles", "a.json"), "utf8"),
    readFileSync(path.join(dir, "catalog.json"), "utf8"),
  ];
  const failOnCall = (n: number, until = n) => {
    let calls = 0;
    return (from: string, to: string) => {
      calls += 1;
      if (calls >= n && calls <= until) throw new Error("EPERM");
      renameSync(from, to);
    };
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "sightline-replace-"));
    source = path.join(root, "new");
    target = path.join(root, "out");
    write(source, "new");
    write(target, "old");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("replaces every entry and leaves no backup behind", () => {
    replaceFiles(source, target, NAMES);
    expect(read(target)).toEqual(["new", "new"]);
    expect(readdirSync(root).sort()).toEqual(["new", "out"]);
  });

  it("creates a target that does not exist yet", () => {
    rmSync(target, { recursive: true });
    replaceFiles(source, target, NAMES);
    expect(read(target)).toEqual(["new", "new"]);
  });

  it.each([1, 2, 3, 4])("keeps both complete sets when move %i fails", (n) => {
    expect(() => replaceFiles(source, target, NAMES, failOnCall(n))).toThrow("back in place");
    expect(read(target)).toEqual(["old", "old"]);
    expect(read(source)).toEqual(["new", "new"]);
  });

  it("names the backup folder when the old files cannot be put back", () => {
    let message = "";
    try {
      replaceFiles(source, target, NAMES, failOnCall(3, 99));
    } catch (err) {
      message = (err as Error).message;
    }
    const backup = /previous files are in (.+)\.$/.exec(message)?.[1] ?? "";
    expect(existsSync(path.join(backup, "catalog.json"))).toBe(true);
    expect(read(backup)).toEqual(["old", "old"]);
  });
});
