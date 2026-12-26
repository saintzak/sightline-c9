// Keyboard and screen reader checks: dialogs, tabs, selected states and the copy confirmation.
// Usage: with `next start` on port 3914 and an open playwright-cli session:
//   playwright-cli run-code --filename=scripts/e2e/keyboard-flow.js

async (page) => {
  const base = "http://localhost:3914";
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
  };
  const open = async (query = "") => {
    await page.goto(`${base}/${query}`);
    await page.locator("main[data-loaded-series]").waitFor();
    await page.waitForTimeout(300);
  };
  const isFocusInDialog = () =>
    page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]")));
  const focusedId = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

  await page.setViewportSize({ width: 1440, height: 900 });
  await open();

  const dialogs = [
    { button: "#coach-briefing-btn", name: "Scouting report" },
    { button: "#import-btn", name: "Import GRID Esports JSONL Telemetry" },
  ];
  for (const { button, name } of dialogs) {
    await page.locator(button).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name }).waitFor();
    check(await isFocusInDialog(), `${name}: focus stays behind the dialog`);

    const width = await page.evaluate(() => document.querySelector("main").getBoundingClientRect().width);
    for (const key of ["Tab", "Shift+Tab"]) {
      const stops = new Set();
      for (let i = 0; i < 20; i += 1) {
        await page.keyboard.press(key);
        stops.add(
          await page.evaluate(() => {
            const el = document.activeElement;
            return el?.closest("[role=dialog]") ? el.id || el.getAttribute("aria-label") || el.textContent?.trim() : "OUTSIDE";
          })
        );
      }
      check(!stops.has("OUTSIDE"), `${name}: ${key} leaves the dialog`);
      check(stops.size >= 4, `${name}: ${key} reaches only ${stops.size} controls`);
    }

    await page.mouse.move(5, 450);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(200);
    check((await page.evaluate(() => window.scrollY)) === 0, `${name}: the page behind scrolls`);

    await page.keyboard.press("Escape");
    check((await page.getByRole("dialog").count()) === 0, `${name}: Escape does not close it`);
    check(`#${await focusedId()}` === button, `${name}: focus went to ${await focusedId()} after closing`);
    const after = await page.evaluate(() => document.querySelector("main").getBoundingClientRect().width);
    check(width === after, `${name}: the page moves sideways when the dialog opens (${width} / ${after}px)`);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(200);
    check((await page.evaluate(() => window.scrollY)) > 0, `${name}: the page stays locked after closing`);
    await page.evaluate(() => window.scrollTo(0, 0));
  }

  // Number keys switch map layers on the board, but not behind a dialog.
  const heatmap = page.getByRole("checkbox", { name: /Utility Density/ });
  await page.locator("#coach-briefing-btn").click();
  await page.keyboard.press("2");
  await page.keyboard.press("Escape");
  check(await heatmap.isChecked(), "a number key changed a map layer behind the dialog");
  await page.keyboard.press("2");
  check(!(await heatmap.isChecked()), "a number key no longer changes a map layer");

  // The backdrop closes the report, but not the import dialog, where it would lose pasted text.
  await page.locator("#coach-briefing-btn").click();
  await page.mouse.click(5, 450);
  check((await page.getByRole("dialog").count()) === 0, "a click beside the report does not close it");
  await page.locator("#import-btn").click();
  await page.mouse.click(5, 450);
  check((await page.getByRole("dialog").count()) === 1, "a click beside the import dialog closed it");
  await page.keyboard.press("Escape");

  // A plan link opens the dialog without any button, so focus goes to the one that reopens it.
  await open("?p=grid:cloud9:haven&vs=grid:g2-esports:haven&view=prep");
  check(await isFocusInDialog(), "plan link: focus stays behind the dialog");
  await page.keyboard.press("Escape");
  check((await focusedId()) === "coach-briefing-btn", `plan link: focus went to ${await focusedId()}`);

  // Tabs: one selected, arrow keys move.
  const selectedTabs = (list) => list.locator("[role=tab][aria-selected=true]").allTextContents();
  await open("?p=grid:g2-esports:haven&side=defense");
  const analysis = page.getByRole("tablist", { name: "Analysis" });
  await analysis.getByRole("tab", { name: /^Setups/ }).focus();
  await page.keyboard.press("ArrowRight");
  check(/^Operator/.test((await selectedTabs(analysis)).join("|")), "ArrowRight does not open the Operator tab");
  await page.keyboard.press("End");
  check(/^Shift[^|]*$/.test((await selectedTabs(analysis)).join("|")), "End does not open the Shift tab");
  check((await page.getByRole("tabpanel", { name: /^Shift/ }).count()) === 1, "the Shift tab names no panel");
  await page.locator("#coach-briefing-btn").click();
  const report = page.getByRole("tablist", { name: "Report type" });
  await report.getByRole("tab", { name: "Team report" }).focus();
  await page.keyboard.press("ArrowRight");
  check((await selectedTabs(report)).join("|") === "Match prep", "ArrowRight does not open Match prep");
  await page.getByTestId("match-prep-panel").waitFor();
  await page.keyboard.press("Escape");

  // Exactly one pressed control in each group.
  await analysis.getByRole("tab", { name: /^Setups/ }).click();
  await page.getByTestId("setup-card").first().click();
  const pressed = async (locator) =>
    locator.evaluateAll((els) => els.filter((el) => el.getAttribute("aria-pressed") === "true").length);
  const groups = {
    "Quick Scout": page.getByTestId("quick-scout-chip"),
    Side: page.getByRole("button", { name: /^(defense|attack|all)$/ }),
    Setups: page.getByTestId("setup-card"),
    Tools: page.getByRole("button", { name: /^(Smoke|Flash|Recon)$/ }),
  };
  await page.getByRole("button", { name: "Smoke", exact: true }).click();
  for (const [name, locator] of Object.entries(groups)) {
    const count = await pressed(locator);
    check(count === 1, `${name}: ${count} controls report themselves as selected`);
  }

  // "Smoke the position" also steers the 2-Smoke Plan.
  await analysis.getByRole("tab", { name: /^Counter/ }).click();
  const pins = async () => {
    await page.getByTestId("two-smoke-plan-btn").click();
    await page.waitForTimeout(150);
    return new URL(page.url()).searchParams.get("pins");
  };
  const crossing = await pins();
  await page.getByTestId("counter-mode-on-anchor").click();
  const onPosition = await pins();
  check(Boolean(crossing) && Boolean(onPosition) && crossing !== onPosition, "2-Smoke Plan ignores the smoke mode");
  check((await page.getByTestId("position-smoke-note").count()) === 1, "2-Smoke Plan misses the positions");
  await page.screenshot({ path: "e2e-output/two-smokes-on-position-1440.png" });

  // Copy confirmation: announced everywhere, visible on phones.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  });
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await page.waitForTimeout(2100);
    const top = () => page.evaluate(() => document.querySelector("canvas").getBoundingClientRect().top + window.scrollY);
    const before = await top();
    await page.getByTestId("share-link-btn").click();
    const status = page.locator("header [role=status]", { hasText: "Link copied" });
    await status.waitFor({ state: "attached" });
    const box = await status.boundingBox();
    if (width === 375) {
      check(box !== null && box.width > 40 && box.x >= 0 && box.x + box.width <= width, "375: Link copied is not visible");
      await page.screenshot({ path: "e2e-output/link-copied-375.png" });
    }
    check((await top()) === before, `${width}: the copy message moves the map`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  if (failures.length > 0) throw new Error(`keyboard flow FAILED:\n- ${failures.join("\n- ")}`);
  return "keyboard flow PASS (2 dialogs, 2 tab sets, 4 toggle groups, copy message at 1440 and 375)";
}
