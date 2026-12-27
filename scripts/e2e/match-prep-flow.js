// Match Prep flow, end to end: the matchup survives a look at the map, every map button marks
// something, and a shared link opens the same plan. Run against a running app:
//   playwright-cli open http://localhost:3914 -s=coach
//   playwright-cli run-code --filename=scripts/e2e/match-prep-flow.js -s=coach
// Screenshots go to e2e-output/ (gitignored), relative to where playwright-cli runs.
async (page) => {
  const out = "e2e-output";
  const url = "http://localhost:3914";
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
  };
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const panel = page.getByTestId("match-prep-panel");
  const planTitle = async () => {
    await panel.waitFor();
    await page.getByTestId("plan-source").waitFor();
    return (await panel.locator("h3").first().textContent())?.trim();
  };
  const wrap = page.getByTestId("tactical-canvas-wrap");

  await page.setViewportSize({ width: 1440, height: 900 });

  const pairs = [
    { chip: null, opponent: "grid:g2-esports:haven", title: "Match Prep: Cloud9 vs G2 Esports on Haven" },
    {
      chip: "FlyQuest Red · Haven",
      loaded: "grid:flyquest-red:haven",
      opponent: "grid:g2-esports:haven",
      title: "Match Prep: FlyQuest Red vs G2 Esports on Haven",
    },
  ];

  for (const pair of pairs) {
    await page.goto(url, { waitUntil: "networkidle" });
    if (pair.chip) {
      await page.getByTestId("quick-scout-chip").filter({ hasText: pair.chip }).click();
      await page.waitForFunction(
        (id) => document.querySelector("main")?.getAttribute("data-loaded-series") === id,
        pair.loaded
      );
    }
    await page.getByRole("button", { name: /Coach Briefing/ }).click();
    await page.getByTestId("tab-match-prep").click();
    await page.locator("#matchprep-opponent").selectOption(pair.opponent);
    const firstTitle = await planTitle();
    check(firstTitle === pair.title, `plan title is "${firstTitle}", expected "${pair.title}"`);

    const source = (await page.getByTestId("plan-source").textContent()) || "";
    check(
      (source.match(/GRID team aggregates|GRID match data/g) || []).length === 2 &&
        /Generated \d{4}-\d{2}-\d{2}/.test(source),
      `${pair.title}: source line is incomplete: "${source}"`
    );
    const economyCall = panel.locator("li").filter({ hasText: "attack Operator" });
    check((await economyCall.count()) === 1, `${pair.title}: expected one call about the attack Operator`);
    check(
      (await economyCall.getByTestId("show-on-map-btn").count()) === 0,
      `${pair.title}: a call without a place offers a map button`
    );

    const buttons = panel.getByTestId("show-on-map-btn");
    const count = await buttons.count();
    check(count > 0, `${pair.title}: no map buttons`);
    for (let i = 0; i < count; i += 1) {
      const callTitle = await buttons
        .nth(i)
        .evaluate((el) => (el.closest("li")?.querySelector(".text-sm")?.textContent || "").replace(/^\d+\.\s*/, ""));
      await buttons.nth(i).click();
      await page.getByTestId("shown-call").waitFor();
      check(
        Boolean(await wrap.getAttribute("data-highlight")),
        `${pair.title}: "${callTitle}" marks nothing on the map`
      );
      const zone = await wrap.getAttribute("data-highlight");
      const labels = JSON.parse((await wrap.getAttribute("data-labels")) || "[]");
      check(
        labels.some((label) => label === zone),
        `${pair.title}: "${callTitle}" marks ${zone}, but the map does not name it`
      );
      check(
        (await page.getByTestId("shown-call").textContent()) === callTitle,
        `${pair.title}: the board does not name the call "${callTitle}"`
      );
      check(page.url().includes("vs="), `${pair.title}: the address lost the opponent`);
      await page.waitForTimeout(100);
      if (!pair.chip) await page.screenshot({ path: `${out}/match-prep-call-${i + 1}.png` });
      await page.getByTestId("back-to-plan-btn").click();
      const titleAfter = await planTitle();
      check(titleAfter === pair.title, `${pair.title}: became "${titleAfter}" after "${callTitle}"`);
    }

    // The header button has to come back to the same plan too.
    await buttons.first().click();
    await page.getByRole("button", { name: /Coach Briefing/ }).click();
    const reopened = await planTitle();
    check(reopened === pair.title, `${pair.title}: the header button opened "${reopened}"`);

    // The address of the open plan is the link that Copy for Discord hands out.
    const link = page.url();
    check(link.includes("view=prep"), `${pair.title}: plan link has no view: ${link}`);
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(link, { waitUntil: "networkidle" });
      const linkedTitle = await planTitle();
      check(linkedTitle === pair.title, `${viewport.width}: shared link opened "${linkedTitle}"`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(overflow <= 0, `${viewport.width}: horizontal overflow with the plan open (${overflow}px)`);
      if (!pair.chip) await page.screenshot({ path: `${out}/match-prep-link-${viewport.width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Picking another opponent while the board still shows the old one: nothing of the old one may stay.
    await panel.getByTestId("show-on-map-btn").first().click();
    await page.getByTestId("back-to-plan-btn").click();
    await page.locator("#matchprep-opponent").selectOption("grid:sentinels:haven");
    const newTitle = pair.title.replace("G2 Esports", "Sentinels");
    await page.waitForFunction((title) => document.title.includes(title), newTitle.replace("Match Prep: ", ""));
    check((await planTitle()) === newTitle, `${pair.title}: another opponent gave "${await planTitle()}"`);
    check((await page.getByTestId("shown-call").count()) === 0, `${pair.title}: the old opponent's call is still named`);
    const newLink = page.url();
    check(!newLink.includes("g2-esports"), `${pair.title}: the link still names the old opponent: ${newLink}`);
    await page.goto(newLink, { waitUntil: "networkidle" });
    check((await planTitle()) === newTitle, `${pair.title}: the link after a change of opponent opens another plan`);
  }

  // A plan opened while the picked team is still loading is about that team.
  await page.goto(url, { waitUntil: "networkidle" });
  await page.route("**/api/series/**flyquest-red**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.getByTestId("quick-scout-chip").filter({ hasText: "FlyQuest Red" }).click();
  await page.getByRole("button", { name: /Coach Briefing/ }).click();
  await page.getByTestId("tab-match-prep").click();
  await page.waitForFunction(
    () => document.querySelector("main")?.getAttribute("data-loaded-series") === "grid:flyquest-red:haven"
  );
  const lateTitle = await planTitle();
  check(/^Match Prep: FlyQuest Red vs /.test(lateTitle || ""), `plan opened during a load is "${lateTitle}"`);
  // The address follows the board one render later.
  await page
    .waitForFunction(() => new URLSearchParams(location.search).get("p") === "grid:flyquest-red:haven", null, { timeout: 8000 })
    .catch(() => {});
  check(page.url().includes("p=grid%3Aflyquest-red") || page.url().includes("p=grid:flyquest-red"), "late plan has another team in its link");
  await page.unroute("**/api/series/**flyquest-red**");

  await page.goto(`${url}/?p=grid:cloud9:haven&side=defense&vs=grid:nobody:haven&view=prep`, {
    waitUntil: "networkidle",
  });
  check((await page.getByRole("dialog").count()) === 0, "a link with an unknown opponent opened a dialog");
  check(
    /game plan not found/i.test((await page.locator("header [role=alert]").textContent()) || ""),
    "a link with an unknown opponent shows no notice"
  );
  await page.goto(`${url}/?p=grid:cloud9:haven&side=defense&vs=grid:g2-esports:haven`, { waitUntil: "networkidle" });
  check((await page.getByRole("dialog").count()) === 0, "a link without a view opened a dialog");

  check(consoleErrors.length === 0, `console errors: ${consoleErrors.slice(0, 3).join(" | ")}`);
  if (failures.length > 0) throw new Error(`match prep flow FAILED:\n- ${failures.join("\n- ")}`);
  return "match prep flow PASS (2 matchups, every map button, shared link at 1440 and 375, change of opponent, plan during a load)";
}
