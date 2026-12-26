// Records the Sightline demo video as a scripted, broadcast-style walk through the production build.
// Run `npm run build`, then start the server in aggregate mode (no local GRID data):
//   SIGHTLINE_DATA_DIR=.no-grid-cache npx next start -p 3914
// Then: VOICE_DIR=artifacts/voice-me-v6 node scripts/demo/record-demo.mjs
// Output: artifacts/demo/raw.webm, artifacts/demo/offsets.json.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";

const candidates = [
  process.env.PLAYWRIGHT_CORE,
  join(process.env.APPDATA ?? "", "npm/node_modules/@playwright/cli/node_modules/playwright-core"),
  "D:/ClaudeCGV/.claude/tools/node_modules/playwright-core",
].filter(Boolean);
const core = candidates.find((p) => existsSync(join(p, "index.mjs")));
if (!core) throw new Error("playwright-core not found; set PLAYWRIGHT_CORE");
const { chromium } = await import(pathToFileURL(join(core, "index.mjs")).href);

const base = process.env.DEMO_URL ?? "http://localhost:3914";
const out = "artifacts/demo";
const tmp = join(out, "take");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

const voiceDir = process.env.VOICE_DIR ?? "";
const timing =
  voiceDir && existsSync(join(voiceDir, "timing.json"))
    ? JSON.parse(readFileSync(join(voiceDir, "timing.json"), "utf8"))
    : null;

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  colorScheme: "dark",
  permissions: ["clipboard-read", "clipboard-write"],
  recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } },
});

// Inject custom broadcast cursor, animated click ripple, spotlight ring, and chapter pill.
await ctx.addInitScript(() => {
  const initOverlay = () => {
    if (document.getElementById("demo-cursor") || !document.body) return;
    document.documentElement.style.overflow = "hidden";

    const style = document.createElement("style");
    style.textContent =
      "@keyframes demoRipple { 0% { transform: translate(-50%,-50%) scale(0.35); opacity: 0.95; } " +
      "100% { transform: translate(-50%,-50%) scale(2.1); opacity: 0; } } " +
      // Enlarge the app, not the overlays, so small labels stay readable in a 1080p video.
      "body > :not([id^='demo-']) { zoom: 1.18; }";
    document.head.append(style);

    const cursor = document.createElement("div");
    cursor.id = "demo-cursor";
    cursor.setAttribute(
      "style",
      "position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;z-index:2147483646;" +
        "pointer-events:none;border-radius:50%;background:rgba(56,189,248,0.28);border:2px solid #38bdf8;" +
        "box-shadow:0 0 12px rgba(56,189,248,0.45);transform:translate(960px,540px)"
    );
    document.body.append(cursor);

    const spotlight = document.createElement("div");
    spotlight.id = "demo-spotlight";
    spotlight.setAttribute(
      "style",
      "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483500;pointer-events:none;opacity:0;" +
        "border-radius:8px;border:2px solid #38bdf8;box-shadow:0 0 0 4px rgba(56,189,248,0.16);" +
        "transition:opacity 200ms ease, left 220ms ease, top 220ms ease, width 220ms ease, height 220ms ease"
    );
    document.body.append(spotlight);

    const chapter = document.createElement("div");
    chapter.id = "demo-chapter";
    chapter.setAttribute(
      "style",
      "position:fixed;left:18px;bottom:16px;z-index:2147483550;pointer-events:none;opacity:0;" +
        "display:flex;align-items:center;gap:10px;padding:7px 14px;border-radius:6px;" +
        "background:rgba(10,11,14,0.92);border:1px solid #2a303e;font-family:monospace;font-size:13px;" +
        "letter-spacing:0.06em;color:#edf1f7;transition:opacity 200ms ease"
    );
    document.body.append(chapter);

    window.addEventListener("mousemove", (e) => {
      cursor.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
    });
    window.addEventListener("mousedown", (e) => {
      const ring = document.createElement("div");
      ring.setAttribute(
        "style",
        `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:24px;height:24px;border-radius:50%;` +
          "border:2px solid #38bdf8;z-index:2147483645;pointer-events:none;animation:demoRipple 420ms ease-out forwards"
      );
      document.body.append(ring);
      setTimeout(() => ring.remove(), 440);
    });
  };
  document.addEventListener("DOMContentLoaded", initOverlay);
  window.addEventListener("load", initOverlay);
});

const page = await ctx.newPage();
const t0 = Date.now();
const marks = {};
let curX = 960;
let curY = 540;

const pause = (ms) => page.waitForTimeout(ms);

async function scene(id, minMs, actions = async () => {}) {
  if (timing && !(id in timing)) throw new Error(`no narration line "${id}"`);
  marks[id] = Date.now() - t0;
  const speech = timing ? Math.round(timing[id] * 1000) + 500 : 0;
  const timer = page.waitForTimeout(Math.max(minMs, speech));
  await actions();
  await timer;
}

function sceneHoldMs(id, reserveMs, fallbackMs) {
  if (!timing || !(id in timing)) return fallbackMs;
  return Math.max(1200, Math.round(timing[id] * 1000) - reserveMs);
}

// Move along a gentle eased quadratic curve so pointer travel looks natural and unhurried.
async function movePoint(tx, ty, steps = 22) {
  const sx = curX;
  const sy = curY;
  const dx = tx - sx;
  const dy = ty - sy;
  const arcOffset = Math.max(-45, Math.min(45, (dx - dy) * 0.08));
  const cx = (sx + tx) / 2;
  const cy = (sy + ty) / 2 + arcOffset;
  for (let i = 1; i <= steps; i++) {
    const p = i / steps;
    const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const u = 1 - ease;
    const x = u * u * sx + 2 * u * ease * cx + ease * ease * tx;
    const y = u * u * sy + 2 * u * ease * cy + ease * ease * ty;
    await page.mouse.move(x, y);
    await pause(12);
  }
  curX = tx;
  curY = ty;
}

async function moveTo(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  await movePoint(box.x + box.width / 2, box.y + box.height / 2);
}

async function click(locator) {
  await moveTo(locator);
  await pause(140);
  await locator.click();
  await pause(140);
}

async function setChapter(num, label) {
  await page.evaluate(
    ([n, txt]) => {
      const el = document.getElementById("demo-chapter");
      if (!el) return;
      if (!n && !txt) {
        el.style.opacity = "0";
        el.textContent = "";
        return;
      }
      el.replaceChildren();
      const idxSpan = document.createElement("span");
      idxSpan.textContent = n;
      idxSpan.style.color = "#38bdf8";
      idxSpan.style.fontWeight = "700";
      const sepSpan = document.createElement("span");
      sepSpan.textContent = "/";
      sepSpan.style.color = "#525c6e";
      const labelSpan = document.createElement("span");
      labelSpan.textContent = txt;
      el.append(idxSpan, sepSpan, labelSpan);
      el.style.opacity = "1";
    },
    [num, label]
  );
}

async function spotlight(locator, accent = "#38bdf8") {
  const box = await locator.boundingBox();
  if (!box) return;
  await page.evaluate(
    ([b, color]) => {
      const el = document.getElementById("demo-spotlight");
      if (!el) return;
      const pad = 6;
      el.style.left = `${Math.round(b.x - pad)}px`;
      el.style.top = `${Math.round(b.y - pad)}px`;
      el.style.width = `${Math.round(b.width + pad * 2)}px`;
      el.style.height = `${Math.round(b.height + pad * 2)}px`;
      el.style.borderColor = color;
      el.style.boxShadow = `0 0 0 4px ${color}29`;
      el.style.opacity = "1";
    },
    [box, accent]
  );
}

async function clearSpotlight() {
  await page.evaluate(() => {
    const el = document.getElementById("demo-spotlight");
    if (el) el.style.opacity = "0";
  });
}

async function zoomTo(locator, scale = 1.2) {
  const box = await locator.boundingBox();
  if (!box) return;
  await page.evaluate(
    ([b, s]) => {
      const main = document.querySelector("main");
      if (!main) return;
      const mBox = main.getBoundingClientRect();
      const ox = b.x + b.width / 2 - mBox.left;
      const oy = b.y + b.height / 2 - mBox.top;
      main.style.transition = "transform 520ms cubic-bezier(0.22, 1, 0.36, 1)";
      main.style.transformOrigin = `${Math.round(ox)}px ${Math.round(oy)}px`;
      main.style.transform = `scale(${s})`;
    },
    [box, scale]
  );
  await pause(540);
}

async function resetZoom() {
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (!main) return;
    main.style.transition = "transform 400ms cubic-bezier(0.22, 1, 0.36, 1)";
    main.style.transform = "";
  });
  await pause(420);
}

// Full-screen Obsidian Graphite presentation cards (`spec` node tree).
async function card(spec) {
  await page.evaluate((tree) => {
    document.getElementById("demo-card")?.remove();
    const cursor = document.getElementById("demo-cursor");
    if (!tree) {
      if (cursor) cursor.style.opacity = "1";
      return;
    }
    if (cursor) cursor.style.opacity = "0";
    const build = (node) => {
      if (node.row || node.col) {
        const box = document.createElement("div");
        box.setAttribute(
          "style",
          node.row
            ? "display:flex;gap:34px;align-items:center;justify-content:center;width:100%;max-width:1740px"
            : "display:flex;flex-direction:column;align-items:center;gap:12px"
        );
        for (const child of node.row ?? node.col) box.append(build(child));
        return box;
      }
      if (node.src) {
        const img = document.createElement("img");
        img.src = node.src;
        const extraStyle = node.imgStyle ?? "";
        img.setAttribute(
          "style",
          `width:${node.width}px;border:1px solid #262c38;border-radius:8px;box-shadow:0 20px 56px rgba(0,0,0,0.55);${extraStyle}`
        );
        return img;
      }
      const div = document.createElement("div");
      div.textContent = node.text;
      div.setAttribute(
        "style",
        `font-size:${node.size}px;font-weight:${node.weight ?? 500};color:${node.color ?? "#edf1f7"};` +
          `max-width:${node.maxWidth ?? 1500}px;line-height:1.3;font-family:${node.mono ? "monospace" : "system-ui, -apple-system, sans-serif"};` +
          (node.tracking ? `letter-spacing:${node.tracking}` : "")
      );
      return div;
    };
    const el = document.createElement("div");
    el.id = "demo-card";
    el.setAttribute(
      "style",
      "position:fixed;inset:0;z-index:2147483000;background:#0a0b0e;color:#edf1f7;display:flex;flex-direction:column;" +
        "align-items:center;justify-content:center;gap:20px;text-align:center;padding:44px"
    );
    for (const node of Array.isArray(tree) ? tree : [tree]) el.append(build(node));
    document.body.append(el);
  }, spec);
}

const line = (text, size, color = "#edf1f7", weight = 500, extra = {}) => ({
  text,
  size,
  color,
  weight,
  ...extra,
});

async function smoothScroll(selector, top, ms) {
  await page.evaluate(
    ([sel, y]) => document.querySelector(sel)?.scrollBy({ top: y, behavior: "smooth" }),
    [selector, top]
  );
  await pause(ms);
}

// Launch straight on default Cloud9 on Haven (Self-Scout).
await page.goto(base, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts?.ready);
await page.waitForTimeout(200);

// Sync marker: brief white frame mix-voice.mjs finds and trims cleanly before narration starts.
marks.sync = Date.now() - t0;
await page.evaluate(() => {
  const d = document.createElement("div");
  d.id = "demo-sync";
  d.setAttribute("style", "position:fixed;inset:0;background:#fff;z-index:2147483647");
  document.body.append(d);
});
await pause(450);
await page.evaluate(() => document.getElementById("demo-sync")?.remove());

// Brief opening title card.
await card([
  line("VALORANT & GAME CHANGERS", 18, "#38bdf8", 700, { mono: true, tracking: "0.14em" }),
  line("SIGHTLINE", 96, "#edf1f7", 800),
  line("Test counter-smokes against real GRID Operator duels", 34, "#b8c2d1", 500),
  line("120 team and map profiles  |  13 maps  |  sample counts on every rate", 20, "#34d399", 600, { mono: true }),
]);
await pause(1500);
await card(null);
await pause(300);

// 1. Problem & live default workbench (Cloud9 on Haven)
await scene("hook", 6500, async () => {
  await setChapter("01", "PROBLEM & LIVE WORKBENCH");
  const canvasBox = await page.getByTestId("tactical-canvas-wrap").boundingBox();
  if (canvasBox) {
    await movePoint(canvasBox.x + canvasBox.width * 0.28, canvasBox.y + canvasBox.height * 0.55);
    await pause(300);
    await movePoint(canvasBox.x + canvasBox.width * 0.68, canvasBox.y + canvasBox.height * 0.42);
  }
});

// 2. Self-Scout telemetry KPIs
await scene("selfscout", 7000, async () => {
  const telemetry = page
    .getByText("Op Counter-Smoke")
    .locator("xpath=ancestor::div[contains(@class,'grid-cols-2')][1]");
  await spotlight(telemetry, "#38bdf8");
  await moveTo(telemetry);
  await pause(sceneHoldMs("selfscout", 1400, 3500));
  await clearSpotlight();
});

// 3. Controlled camera zoom onto Takeaway #1 and the Auto-Counter button
await scene("takeaway", 7500, async () => {
  const takeaways = page.getByTestId("workbench-takeaways");
  try {
    await zoomTo(takeaways, 1.18);
    await spotlight(takeaways, "#34d399");
    await pause(sceneHoldMs("takeaway", 2600, 3200));
    await clearSpotlight();
  } finally {
    await resetZoom();
  }
  const cta = page.getByTestId("kpi-auto-counter");
  await spotlight(cta, "#10b981");
  await moveTo(cta);
  await pause(900);
  await clearSpotlight();
});

// 4. Quick Scout: G2 Esports on Haven flips to Opponent-Scout
await scene("quickscout", 5800, async () => {
  await setChapter("02", "QUICK SCOUT & STAGE STABILITY");
  const g2Chip = page.getByTestId("quick-scout-chip").filter({ hasText: "G2" }).first();
  await click(g2Chip);
  await page.waitForFunction(
    () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:g2-esports:haven"
  );
  await pause(220);
  await spotlight(page.getByTestId("workbench-takeaways"), "#f43f5e");
  await pause(sceneHoldMs("quickscout", 1600, 2600));
  await clearSpotlight();
});

// 5. Shift tab: setups that repeat across two compared stages
await scene("shift", 7500, async () => {
  await click(page.getByRole("button", { name: /^Shift/ }));
  const shiftPanel = page.getByTestId("stage-shift-panel");
  await shiftPanel.waitFor();
  await pause(250);
  await spotlight(shiftPanel, "#10b981");
  await pause(sceneHoldMs("shift", 1500, 4200));
  await clearSpotlight();
});

// 6. Setups tab: FlyQuest Red on Haven
await scene("setups", 7200, async () => {
  await setChapter("03", "UTILITY & OPERATOR PROFILER");
  const fqChip = page.getByTestId("quick-scout-chip").filter({ hasText: "FlyQuest Red" }).first();
  await click(fqChip);
  await page.waitForFunction(
    () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:flyquest-red:haven"
  );
  await click(page.getByRole("button", { name: /^Setups/ }));
  await pause(250);
  const firstSetup = page.locator('[data-testid="setup-card"]').first();
  await click(firstSetup);
  await spotlight(firstSetup, "#38bdf8");
  await pause(sceneHoldMs("setups", 2000, 2600));
  await clearSpotlight();
});

// 7. Operator tab: sniper duel anchors & wall-occluded cones
await scene("operator", 7500, async () => {
  await click(page.getByRole("button", { name: /^Operator/ }));
  await pause(250);
  const firstAnchor = page.locator('[data-testid="anchor-card"]').first();
  await click(firstAnchor);
  await spotlight(page.getByTestId("tactical-canvas-wrap"), "#f43f5e");
  await pause(sceneHoldMs("operator", 1600, 3200));
  await clearSpotlight();
});

// 8. Crossing Auto-Counter smoke + 2-Smoke Plan + controlled zoom
await scene("counter", 8500, async () => {
  await setChapter("04", "CROSSING SMOKE & 2-SMOKE PLAN");
  await click(page.getByRole("button", { name: /^Counter/ }).first());
  await click(page.getByRole("button", { name: /Auto-Counter Top Op/ }));
  await pause(1200);
  const canvasWrap = page.getByTestId("tactical-canvas-wrap");
  try {
    await zoomTo(canvasWrap, 1.14);
    await spotlight(canvasWrap, "#10b981");
    await pause(sceneHoldMs("counter", 8000, 2800));
  } finally {
    await clearSpotlight();
    await resetZoom();
  }
  const twoSmoke = page.getByTestId("two-smoke-plan-btn");
  await click(twoSmoke);
  await spotlight(canvasWrap, "#38bdf8");
  await pause(1400);
  await clearSpotlight();
});

// 9. Stage holdout: the smoke planned on earlier stages, scored on a later one next to a midpoint smoke
await scene("backtest", 6500, async () => {
  await setChapter("05", "DOES IT HOLD UP LATER?");
  const holdout = page.getByTestId("holdout-backtest-card");
  await holdout.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await pause(700);
  try {
    await zoomTo(holdout, 1.35);
    await spotlight(holdout, "#38bdf8");
    await pause(sceneHoldMs("backtest", 2400, 3600));
  } finally {
    await clearSpotlight();
    await resetZoom();
  }
});

// 10. Match Prep (Cloud9 vs G2 Esports: up to 3 + 3 calls, Discord copy, map image)
await scene("matchprep", 8200, async () => {
  await setChapter("06", "MATCH PREP");
  const c9Chip = page.getByTestId("quick-scout-chip").filter({ hasText: "Cloud9" }).first();
  await click(c9Chip);
  await page.waitForFunction(
    () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:cloud9:haven"
  );
  await click(page.getByRole("button", { name: /Coach Briefing/ }));
  await page.getByRole("dialog", { name: "Scouting report" }).waitFor();
  await click(page.getByTestId("tab-match-prep"));
  const prepPanel = page.getByTestId("match-prep-panel");
  await prepPanel.waitFor();
  await page.locator("#matchprep-opponent").selectOption("grid:g2-esports:haven");
  await pause(550);
  await spotlight(prepPanel, "#10b981");
  await pause(sceneHoldMs("matchprep", 3000, 2800));
  await clearSpotlight();
  await moveTo(page.getByTestId("copy-discord-btn"));
  await pause(450);
});

// 11. Full-state shareable URL
await scene("share", 6200, async () => {
  await click(page.getByRole("button", { name: "Close briefing dialog" }));
  await setChapter("07", "SHARE & SAMPLE CHECKS");
  await click(page.getByTestId("kpi-auto-counter"));
  const shareBtn = page.getByTestId("share-link-btn");
  await spotlight(shareBtn, "#38bdf8");
  await click(shareBtn);
  await pause(sceneHoldMs("share", 3200, 2800));
  await clearSpotlight();
});

// 12. Small-sample warning: Cloud9 on Pearl, both sides, 12 pistol rounds
await scene("thin", 6500, async () => {
  await page.locator("#series-select").selectOption("grid:cloud9:pearl");
  await page.waitForFunction(
    () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:cloud9:pearl"
  );
  await click(page.getByRole("button", { name: "all", exact: true }));
  await page.locator("#economy-select").selectOption("pistol");
  await pause(350);
  await click(page.getByRole("button", { name: /Coach Briefing/ }));
  const warnings = page.getByTestId("report-warnings");
  await warnings.waitFor();
  await spotlight(warnings, "#fbbf24");
  await pause(sceneHoldMs("thin", 2200, 2600));
  await clearSpotlight();
  await click(page.getByRole("button", { name: "Close briefing dialog" }));
});

// 13. JetBrains WebStorm 2026.3, Air plugin and Junie Lite: Task 7 prompt and result
const shot = (name) => {
  const mime = name.endsWith(".png") ? "image/png" : "image/jpeg";
  return `data:${mime};base64,${readFileSync(join("docs/screenshots", name)).toString("base64")}`;
};
await setChapter("", "");
await scene("tools", 9000, () =>
  card([
    line("JETBRAINS WEBSTORM 2026.3  |  AIR PLUGIN + JUNIE LITE  |  7 TASKS", 18, "#38bdf8", 700, { mono: true, tracking: "0.1em" }),
    {
      row: [
        {
          col: [
            line("Task 7 prompt: test the smoke on a later stage", 22, "#edf1f7", 700),
            {
              src: shot("junie-air-task7-prompt.jpg"),
              width: 850,
              imgStyle: "height:620px;object-fit:cover;object-position:100% 50%",
            },
            line("Plan on earlier stages, score on the next, compare with a midpoint smoke", 16, "#9aa3b2", 500, { mono: true }),
          ],
        },
        {
          col: [
            line("Task 7 result: 110 tests passing at 2b07ca4", 22, "#34d399", 700),
            {
              src: shot("junie-air-task7-result.jpg"),
              width: 850,
              imgStyle: "height:620px;object-fit:cover;object-position:100% 50%",
            },
            line("3 files, +628 lines. The project has 217 tests today", 16, "#34d399", 600, { mono: true }),
          ],
        },
      ],
    },
  ])
);

// 14. Clean MIT & GRID closing card
await scene("closing", 6000, () =>
  card([
    line("SIGHTLINE", 96, "#38bdf8", 800),
    line("Open source under the MIT License", 38, "#edf1f7", 600),
    line("sightline-c9.vercel.app  |  github.com/saintzak/sightline-c9", 26, "#cbd5e1", 500, { mono: true }),
    line("Real GRID aggregates across 13 maps. Zero Riot Games artwork.", 22, "#828b9c", 500),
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
