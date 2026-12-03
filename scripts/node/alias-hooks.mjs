import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const CANDIDATE_SUFFIXES = [".ts", ".tsx", path.join(path.sep, "index.ts")];

function withExtension(base) {
  if (path.extname(base) && existsSync(base)) return base;
  return CANDIDATE_SUFFIXES.map((suffix) => base + suffix).find((candidate) => existsSync(candidate)) ?? null;
}

/** Maps "@/x" to src/x(.ts) and extensionless relative imports inside src to their .ts file. */
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const file = withExtension(path.join(SRC_DIR, specifier.slice(2)));
    if (file) return nextResolve(pathToFileURL(file).href, context);
  } else if (specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !path.extname(specifier)) {
    const file = withExtension(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier));
    if (file) return nextResolve(pathToFileURL(file).href, context);
  }
  return nextResolve(specifier, context);
}
