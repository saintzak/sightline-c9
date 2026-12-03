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

    // 1. Pick an opponent profile backed by real data (aggregate or GRID), not the simulated set.
    const series = page.locator("#series-select");
    await series.waitFor();
    const realOption = await series.evaluate((el) => {
      const opts = Array.from(el.querySelectorAll("option"));
      const pick = opts.find((o) => !/simulated/i.test(o.textContent || ""));
      return pick ? pick.value : null;
    });
    check(realOption !== null, `${vp.name}: no real-data profile in the picker`);
    if (realOption) {
      await series.selectOption(realOption);
      await page.waitForLoadState("networkidle");
    }
    const seriesBox = await series.boundingBox();
    check(seriesBox !== null && seriesBox.width >= Math.min(300, vp.width - 40),
      `${vp.name}: series picker collapsed (${seriesBox ? Math.round(seriesBox.width) : 0}px)`);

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

    check((await overflow()) <= 0, `${vp.name}: horizontal overflow on workbench (${await overflow()}px)`);
    await page.screenshot({ path: `${out}/workbench-${vp.name}.png`, fullPage: false });

    // 4. Open the scouting report and check what a coach relies on.
    await page.getByRole("button", { name: /Coach Briefing/ }).click();
    const dialog = page.getByRole("dialog", { name: "Scouting report" });
    await dialog.waitFor();
    const scope = (await page.getByTestId("report-scope").textContent()) || "";
    check(/Defense side/.test(scope) && /\d+ of \d+ rounds/.test(scope),
      `${vp.name}: scope line missing filters or sample: "${scope}"`);
    if (periodName) {
      check(scope.includes(periodName), `${vp.name}: scope line missing period "${periodName}": "${scope}"`);
      const reportText = (await dialog.textContent()) || "";
      check(reportText.includes(`Events: ${periodName}.`), `${vp.name}: report events line is not the chosen period`);
    } else {
      check(/full-buy/i.test(scope), `${vp.name}: scope line missing economy: "${scope}"`);
    }
    const text = (await dialog.textContent()) || "";
    check(/Source: /.test(text), `${vp.name}: no source line in report`);
    check(!/sightline mitigation|corridor occluded/i.test(text), `${vp.name}: old metric wording in report`);
    check((await overflow()) <= 0, `${vp.name}: horizontal overflow with report open`);
    await page.screenshot({ path: `${out}/report-${vp.name}.png`, fullPage: false });

    if (vp.name === "1440") {
      await page.emulateMedia({ media: "print" });
      await page.screenshot({ path: `${out}/report-print.png`, fullPage: true });
      await page.emulateMedia({ media: "screen" });
    }
    await page.getByRole("button", { name: "Close briefing dialog" }).click();
  }

  check(consoleErrors.length === 0, `console errors: ${consoleErrors.slice(0, 3).join(" | ")}`);
  if (failures.length > 0) throw new Error(`coach flow FAILED:\n- ${failures.join("\n- ")}`);
  return "coach flow PASS (1440, 768, 390)";
}
