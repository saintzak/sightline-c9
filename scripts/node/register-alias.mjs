// Lets Node's built-in TypeScript stripping run scripts that import app code through the
// "@/..." alias from tsconfig.json. Usage: node --import ./scripts/node/register-alias.mjs <script>
import { register } from "node:module";

register("./alias-hooks.mjs", import.meta.url);
