// Records the Sightline demo video as a scripted, repeatable walk through the production build.
// Run `npm run build`, then start the server in aggregate mode (no local GRID data):
//   SIGHTLINE_DATA_DIR=.no-grid-cache npx next start -p 3914
// Then: node scripts/demo/record-demo.mjs   (set VOICE_DIR=artifacts/voice-me to pace scenes to the narration)
// Output: artifacts/demo/raw.webm, artifacts/demo/offsets.json.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";

const core =
  process.env.PLAYWRIGHT_CORE ??
  join(process.env.APPDATA ?? "", "npm/node_modules/@playwright/cli/node_modules/playwright-core");
const { chromium } = await import(pathToFileURL(join(core, "index.mjs")).href);

const base = process.env.DEMO_URL ?? "http://localhost:3914";
const out = "artifacts/demo";
const tmp = join(out, "take");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

const voiceDir = process.env.VOICE_DIR ?? "";
const timing = voiceDir && existsSync(join(voiceDir, "timing.json")) ? JSON.parse(readFileSync(join(voiceDir, "timing.json"), "utf8")) : null;

const SERIES = "grid:flyquest-red:haven";
const PERIOD = "Game Changers NA - Split 1 2026";

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  colorScheme: "dark",
  recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } },
});
// Recorded video has no pointer, so draw one that follows the mouse.
await ctx.addInitScript(() => {
  const add = () => {
    if (document.getElementById("demo-cursor") || !document.body) return;
    const dot = document.createElement("div");
    dot.id = "demo-cursor";
    dot.setAttribute(
      "style",
      "position:fixed;left:0;top:0;width:22px;height:22px;margin:-4px 0 0 -4px;z-index:2147483647;pointer-events:none;" +
        "border-radius:50%;background:rgba(0,174,239,.35);border:2px solid #00aeef;transition:transform 40ms linear"
    );
    document.body.append(dot);
    window.addEventListener("mousemove", (e) => {
      dot.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
    });
  };
  document.addEventListener("DOMContentLoaded", add);
  window.addEventListener("load", add);
});
const page = await ctx.newPage();

const t0 = Date.now();
const marks = {};
// A scene starts its narration line first and runs the on-screen actions while it plays, so a slow click
// never leaves dead air; the scene lasts at least as long as the line plus a short pause.
async function scene(id, minMs, actions = async () => {}) {
  if (timing && !(id in timing)) throw new Error(`no narration line "${id}"`);
  marks[id] = Date.now() - t0;
  const speech = timing ? Math.round(timing[id] * 1000) + 700 : 0;
  const timer = page.waitForTimeout(Math.max(minMs, speech));
  await actions();
  await timer;
}
const pause = (ms) => page.waitForTimeout(ms);

async function moveTo(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 28 });
}
async function click(locator) {
  await moveTo(locator);
  await pause(180);
  await locator.click();
}

// A full-screen card. `spec` is a tree: { text, size, color, weight } | { src, width } | { row: [...] } | { col: [...] }.
async function card(spec) {
  await page.evaluate((tree) => {
    document.getElementById("demo-card")?.remove();
    if (!tree) return;
    const build = (node) => {
      if (node.row || node.col) {
        const box = document.createElement("div");
        box.setAttribute(
          "style",
          node.row
            ? "display:flex;gap:36px;align-items:flex-start;justify-content:center"
            : "display:flex;flex-direction:column;align-items:center;gap:14px;max-width:900px"
        );
        for (const child of node.row ?? node.col) box.append(build(child));
        return box;
      }
      if (node.src) {
        const img = document.createElement("img");
        img.src = node.src;
        img.setAttribute("style", `width:${node.width}px;border:1px solid #2d4263;border-radius:6px`);
        return img;
      }
      const div = document.createElement("div");
      div.textContent = node.text;
      div.setAttribute(
        "style",
        `font-size:${node.size}px;font-weight:${node.weight ?? 500};color:${node.color ?? "#fff"};max-width:1500px;line-height:1.3`
      );
      return div;
    };
    const el = document.createElement("div");
    el.id = "demo-card";
    el.setAttribute(
      "style",
      "position:fixed;inset:0;z-index:2147483000;background:#070b12;color:#fff;display:flex;flex-direction:column;" +
        "align-items:center;justify-content:center;gap:22px;text-align:center;padding:48px"
    );
    for (const node of Array.isArray(tree) ? tree : [tree]) el.append(build(node));
    document.body.append(el);
  }, spec);
}
const line = (text, size, color = "#fff", weight = 500) => ({ text, size, color, weight });

async function smoothScroll(selector, top, ms) {
  await page.evaluate(
    ([sel, y]) => document.querySelector(sel)?.scrollBy({ top: y, behavior: "smooth" }),
    [selector, top]
  );
  await pause(ms);
}

await page.goto(base, { waitUntil: "networkidle" });
await page.locator("#series-select").selectOption(SERIES);
await page.waitForLoadState("networkidle");
await page.getByRole("button", { name: "defense", exact: true }).click();

// Sync marker: one white frame the mix script finds in the video to align the narration, then trims away.
marks.sync = Date.now() - t0;
await page.evaluate(() => {
  const d = document.createElement("div");
  d.id = "demo-sync";
  d.setAttribute("style", "position:fixed;inset:0;background:#fff;z-index:2147483647");
  document.body.append(d);
});
await pause(450);
await page.evaluate(() => document.getElementById("demo-sync")?.remove());

// Opening hold on the title.
await card([line("Sightline", 96, "#00aeef", 700), line("Scouting workbench for VALORANT and Game Changers", 34, "#9bb0c9")]);
await pause(1600);
await card(null);
await pause(500);

// 1. Hook
await scene("hook1", 3200, () => moveTo(page.locator("canvas").first()));
await scene("hook2", 5200);

// 2. The data behind the profile
await scene("data", 7000, () => moveTo(page.getByText("FlyQuest Red").locator("visible=true").first()));

// 3. Side and economy
await scene("slice", 7500, async () => {
  await click(page.getByRole("button", { name: "defense", exact: true }));
  await page.locator("#economy-select").selectOption("full_buy");
});

// 4. Period filter, then back to the full history
await scene("period", 5800, async () => {
  await moveTo(page.locator("#period-select"));
  await page.locator("#period-select").selectOption(PERIOD);
});
await page.locator("#period-select").selectOption("all");
await page.locator("#economy-select").selectOption("full_buy");

// 5. Signature setups
await scene("setups", 7000, async () => {
  await click(page.getByRole("button", { name: /Setups/ }));
  await pause(400);
  await click(page.locator("button.rounded-md.border.p-3").first());
});

// 6. Operator profile
await scene("operator", 7500, async () => {
  await click(page.getByRole("button", { name: /^Operator/ }));
  await pause(400);
  await click(page.locator("button.rounded-md.border.p-3").first());
});

// 7. Counter-smoke
await scene("counter", 8000, async () => {
  await click(page.getByRole("button", { name: /Counter/ }).first());
  await pause(400);
  await click(page.getByRole("button", { name: /Auto-Counter Top Op/ }));
});

// 8. Scouting report
await scene("report", 5800, async () => {
  await click(page.getByRole("button", { name: /Coach Briefing/ }));
  await page.getByRole("dialog", { name: "Scouting report" }).waitFor();
  await pause(2200);
  await smoothScroll('[role="dialog"] .overflow-y-auto', 380, 1500);
  await smoothScroll('[role="dialog"] .overflow-y-auto', 460, 1200);
});

// 9. A thin slice carries a warning
await scene("thin", 6000, async () => {
  await click(page.getByRole("button", { name: "Close briefing dialog" }));
  await page.locator("#economy-select").selectOption("pistol");
  await pause(400);
  await click(page.getByRole("button", { name: /Coach Briefing/ }));
  await page.getByTestId("report-warnings").waitFor();
});

// 10. Export buttons
await scene("export", 4500, async () => {
  await moveTo(page.getByRole("button", { name: /Copy Markdown/ }));
  await pause(500);
  await moveTo(page.getByRole("button", { name: /Download \.md/ }));
  await pause(500);
  await moveTo(page.getByRole("button", { name: /Print/ }));
});

// 11. Limits of the online build
await scene("limits", 7500, async () => {
  await click(page.getByRole("button", { name: "Close briefing dialog" }));
  await page.locator("#economy-select").selectOption("all");
  await moveTo(page.getByText(/Aggregate build: side, economy and period are live/));
});

// 12. JetBrains evidence: the two Junie sessions from AI_SHOWCASE.md
const shot = (name) => `data:image/jpeg;base64,${readFileSync(join("docs/screenshots", name)).toString("base64")}`;
await scene("tools", 8500, () =>
  card({
    row: [
      {
        col: [
          line("Raycast edge-case tests", 30, "#00aeef", 700),
          { src: shot("junie-air-task1.jpg"), width: 880 },
          line("Junie Lite in WebStorm: +48 lines, test and typecheck pass", 22, "#9bb0c9"),
        ],
      },
      {
        col: [
          line("JSONL validation tests", 30, "#00aeef", 700),
          { src: shot("junie-air-task2.jpg"), width: 880 },
          line("Junie Lite in WebStorm: +40 lines, test, lint and typecheck pass", 22, "#9bb0c9"),
        ],
      },
    ],
  })
);

// 13. Closing
await scene("closing", 6500, () =>
  card([
    line("Sightline", 96, "#00aeef", 700),
    line("Open source, MIT license", 40),
    line("github.com/saintzak/sightline-c9", 32, "#cbd5e1"),
    line("sightline-c9.vercel.app", 32, "#cbd5e1"),
    line("Data from GRID, shown as aggregates. Not endorsed by Riot Games.", 26, "#9bb0c9"),
  ])
);
await pause(1200);

writeFileSync(join(out, "offsets.json"), JSON.stringify(marks, null, 2));

await ctx.close();
await browser.close();
const file = readdirSync(tmp).find((f) => f.endsWith(".webm"));
renameSync(join(tmp, file), join(out, "raw.webm"));
rmSync(tmp, { recursive: true, force: true });
console.log("recorded", join(out, "raw.webm"));
console.log(JSON.stringify(marks));
