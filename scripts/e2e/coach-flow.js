// Coach scouting flow, end to end. Run against a running app:
//   playwright-cli open http://localhost:3914 -s=coach
//   playwright-cli run-code --filename=scripts/e2e/coach-flow.js -s=coach
// Screenshots go to e2e-output/ (gitignored), relative to where playwright-cli runs.
async (page) => {
  const out = "e2e-output";
  const url = "http://localhost:3914";
  const viewports = [
    { name: "1440", width: 1440, height: 900 },
    { name: "768", width: 768, height: 1024 },
    { name: "390", width: 390, height: 844 },
  ];
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
  };
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts?.ready);
    await page.waitForTimeout(150);

    // 0. First-load assertions BEFORE any interaction
    const series = page.locator("#series-select");
    await series.waitFor();
    const initialId = await series.inputValue();
    check(
      initialId === "grid:cloud9:haven",
      `${vp.name}: default series should be grid:cloud9:haven, got "${initialId}"`
    );

    const autoPin = page.getByTestId("kpi-auto-counter");
    check(
      !(await autoPin.isDisabled()),
      `${vp.name}: Auto-Counter should be enabled on initial Cloud9 Haven load`
    );

    const takeaways = page.getByTestId("workbench-takeaways");
    await takeaways.waitFor();
    const takeawayText = (await takeaways.textContent()) || "";
    check(
      takeawayText.trim().length > 20,
      `${vp.name}: workbench takeaways bar is empty`
    );

    // Check no green 0% on default empty counter KPI
    const bodyTextInit = (await page.locator("main").textContent()) || "";
    check(
      bodyTextInit.includes("Place a smoke pin"),
      `${vp.name}: empty counter KPI should prompt "Place a smoke pin"`
    );

    // Check sample-backed canvas anchor badges (zero bare % FK labels without k/n)
    const rawLabelsAttr = await page
      .getByTestId("tactical-canvas-wrap")
      .getAttribute("data-labels");
    const placedLabels = rawLabelsAttr ? JSON.parse(rawLabelsAttr) : [];
    const barePct = placedLabels.filter((lbl) => /·\s*\d+(\.\d+)?%$/.test(lbl));
    check(
      barePct.length === 0,
      `${vp.name}: found canvas badges without sample size: ${barePct.join(", ")}`
    );
    if (vp.name === "1440") {
      check(
        placedLabels.some((lbl) => lbl === "A SITE") && placedLabels.some((lbl) => lbl === "C SITE"),
        `1440: expected verified A SITE and C SITE labels on Haven, got ${placedLabels.join(", ")}`
      );
    }

    // Check setup card labels in DOM are unique
    const setupLabels = await page
      .getByTestId("setup-card")
      .evaluateAll((els) =>
        els.map((el) => el.querySelector(".text-sm")?.textContent?.trim() || "")
      );
    check(
      new Set(setupLabels).size === setupLabels.length,
      `${vp.name}: duplicate setup labels in sidebar: ${setupLabels.join(" | ")}`
    );

    check(
      (await overflow()) <= 0,
      `${vp.name}: horizontal overflow on initial load (${await overflow()}px)`
    );

    if (vp.name === "1440") {
      const tkBox = await takeaways.boundingBox();
      check(
        tkBox !== null && tkBox.y + tkBox.height <= 900,
        `1440: takeaways bar extends below 900px fold (${tkBox ? Math.round(tkBox.y + tkBox.height) : 0}px)`
      );
      const lastLayerBox = await page.locator("label", { hasText: "Counter Pins" }).boundingBox();
      check(
        lastLayerBox !== null && lastLayerBox.y + lastLayerBox.height <= 900,
        `1440: Counter Pins layer checkbox extends below 900px fold (${lastLayerBox ? Math.round(lastLayerBox.y + lastLayerBox.height) : 0}px)`
      );
    } else {
      // Below lg (390 & 768): verify Center Canvas is above filters (in view near top)
      const canvasInitBox = await page.locator("canvas").first().boundingBox();
      check(
        canvasInitBox !== null && canvasInitBox.y < vp.height,
        `${vp.name}: tactical canvas pushed off-screen on initial load (y=${canvasInitBox ? Math.round(canvasInitBox.y) : 0})`
      );
    }

    await page.screenshot({ path: `${out}/default-${vp.name}.png`, fullPage: false });

    // 1. Verify Quick Scout presets and Stage Shift tab on desktop
    if (vp.name === "1440") {
      await page.getByTestId("quick-scout-chip").filter({ hasText: "G2 · Haven" }).click();
      await page.waitForFunction(
        () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:g2-esports:haven"
      );
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${out}/g2-haven-default-1440.png`, fullPage: false });

      await page.getByRole("button", { name: /^Shift/ }).click();
      const shiftPanel = page.getByTestId("stage-shift-panel");
      await shiftPanel.waitFor();
      const shiftText = (await shiftPanel.textContent()) || "";
      check(
        shiftText.includes("Persistent Anti-Strat Targets"),
        `1440: G2 Haven Shift tab missing Persistent Anti-Strat Targets`
      );
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${out}/shift-1440.png`, fullPage: false });

      await page.getByTestId("quick-scout-chip").filter({ hasText: "Cloud9 GC · Lotus" }).click();
      await page.waitForFunction(
        () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:cloud9-gc:lotus"
      );
      const singleStageText = (await shiftPanel.textContent()) || "";
      check(
        singleStageText.includes("Single-stage profile"),
        `1440: Cloud9 GC Lotus should render Single-stage profile cleanly`
      );

      // Return to FlyQuest Red (multi-stage opponent) for full interactive test
      await page.getByTestId("quick-scout-chip").filter({ hasText: "FlyQuest Red · Haven" }).click();
      await page.waitForFunction(
        () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:flyquest-red:haven"
      );
      await page.getByRole("button", { name: /^Setups/ }).click();
    } else {
      if (vp.name === "390") {
        await page.getByTestId("quick-scout-chip").filter({ hasText: "G2 · Haven" }).click();
        await page.waitForFunction(
          () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:g2-esports:haven"
        );
        await page.waitForTimeout(150);
        await page.screenshot({ path: `${out}/g2-haven-default-390.png`, fullPage: false });
      }
      await page.getByTestId("quick-scout-chip").filter({ hasText: "FlyQuest Red · Haven" }).click();
      await page.waitForFunction(
        () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:flyquest-red:haven"
      );
    }

    const seriesBox = await series.boundingBox();
    check(
      seriesBox !== null && seriesBox.width >= Math.min(280, vp.width - 40),
      `${vp.name}: series picker collapsed (${seriesBox ? Math.round(seriesBox.width) : 0}px)`
    );

    // 2. Slice: defense side, full buy.
    await page.getByRole("button", { name: "defense", exact: true }).click();
    await page.locator("#economy-select").selectOption("full_buy");

    // 2b. Period: when the profile spans several stages, pick one and keep it for the report.
    const period = page.locator("#period-select");
    let periodName = null;
    if (await period.count()) {
      periodName = await period.evaluate((el) => {
        const opt = Array.from(el.querySelectorAll("option")).find((o) => o.value !== "all");
        return opt ? opt.value : null;
      });
      if (periodName) {
        await period.selectOption(periodName);
        await page.waitForLoadState("networkidle");
      }
    }

    // 3. Place one smoke counter-pin on the map.
    await page.getByRole("button", { name: "Smoke", exact: true }).click();
    const canvas = page.locator("canvas").first();
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    if (box) await canvas.click({ position: { x: box.width * 0.5, y: box.height * 0.45 } });

    await page.waitForTimeout(150);
    check(
      (await overflow()) <= 0,
      `${vp.name}: horizontal overflow on workbench (${await overflow()}px)`
    );
    await page.screenshot({ path: `${out}/workbench-${vp.name}.png`, fullPage: false });

    if (vp.name === "390") {
      await page.locator("canvas").first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      await page.screenshot({ path: `${out}/workbench-390-scrolled.png`, fullPage: false });
    }

    // 4. Open the scouting report and check what a coach relies on.
    await page.getByRole("button", { name: /Coach Briefing/ }).click();
    const dialog = page.getByRole("dialog", { name: "Scouting report" });
    await dialog.waitFor();

    const reportTakeaways = page.getByTestId("report-takeaways");
    await reportTakeaways.waitFor();
    const rtText = (await reportTakeaways.textContent()) || "";
    check(
      !/KDE|DBSCAN|raycast/i.test(rtText),
      `${vp.name}: report takeaways expose algorithm jargon`
    );

    const scope = (await page.getByTestId("report-scope").textContent()) || "";
    check(
      /Defense side/.test(scope) && /\d+ of \d+ rounds/.test(scope),
      `${vp.name}: scope line missing filters or sample: "${scope}"`
    );
    if (periodName) {
      check(
        scope.includes(periodName),
        `${vp.name}: scope line missing period "${periodName}": "${scope}"`
      );
      const reportText = (await dialog.textContent()) || "";
      check(
        reportText.includes(`Events: ${periodName}.`),
        `${vp.name}: report events line is not the chosen period`
      );
    } else {
      check(
        /full-buy/i.test(scope),
        `${vp.name}: scope line missing economy: "${scope}"`
      );
    }
    const text = (await dialog.textContent()) || "";
    check(/Source: /.test(text), `${vp.name}: no source line in report`);
    check(
      !/sightline mitigation|corridor occluded/i.test(text),
      `${vp.name}: old metric wording in report`
    );
    check((await overflow()) <= 0, `${vp.name}: horizontal overflow with report open`);
    await page.screenshot({ path: `${out}/report-${vp.name}.png`, fullPage: false });

    if (vp.name === "1440") {
      await page.emulateMedia({ media: "print" });
      await page.screenshot({ path: `${out}/report-print.png`, fullPage: true });
      await page.emulateMedia({ media: "screen" });
    }
    await page.getByRole("button", { name: "Close briefing dialog" }).click();
  }

  check(
    consoleErrors.length === 0,
    `console errors: ${consoleErrors.slice(0, 3).join(" | ")}`
  );
  if (failures.length > 0) throw new Error(`coach flow FAILED:\n- ${failures.join("\n- ")}`);
  return "coach flow PASS (1440, 768, 390)";
}
