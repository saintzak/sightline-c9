import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

type Rename = (from: string, to: string) => void;

const RENAME_ATTEMPTS = 20;
const RETRY_DELAY_MS = 250;

/** Windows refuses to move a folder while a virus scanner or file watcher has one of its files open. */
function renamePatiently(from: string, to: string): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const isLock = ["EPERM", "EACCES", "EBUSY"].includes((err as NodeJS.ErrnoException).code ?? "");
      if (!isLock || attempt === RENAME_ATTEMPTS) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_DELAY_MS);
    }
  }
}

/**
 * Moves `names` from `sourceDir` into `targetDir`. The old entries are set aside first and put back
 * if any move fails, so the target holds either the complete old set or the complete new one. If
 * even putting them back fails, the error names the folder that still holds the old entries.
 */
export function replaceFiles(sourceDir: string, targetDir: string, names: string[], rename: Rename = renamePatiently): void {
  mkdirSync(targetDir, { recursive: true });
  const backupDir = mkdtempSync(path.join(path.dirname(targetDir), ".replaced-"));
  const setAside: string[] = [];
  const placed: string[] = [];
  try {
    for (const name of names) {
      if (!existsSync(path.join(targetDir, name))) continue;
      rename(path.join(targetDir, name), path.join(backupDir, name));
      setAside.push(name);
    }
    for (const name of names) {
      rename(path.join(sourceDir, name), path.join(targetDir, name));
      placed.push(name);
    }
  } catch (cause) {
    try {
      for (const name of placed) rename(path.join(targetDir, name), path.join(sourceDir, name));
      for (const name of setAside) rename(path.join(backupDir, name), path.join(targetDir, name));
    } catch {
      throw new Error(`Replacing ${targetDir} failed half-way. The previous files are in ${backupDir}.`, { cause });
    }
    rmSync(backupDir, { recursive: true, force: true });
    throw new Error(`Replacing ${targetDir} failed. The previous files are back in place.`, { cause });
  }
  rmSync(backupDir, { recursive: true, force: true });
}
