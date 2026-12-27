// What a coach sees when something goes wrong. Run against a running app:
//   playwright-cli open http://localhost:3914 -s=errors
//   playwright-cli run-code --filename=scripts/e2e/error-flow.js -s=errors
// Screenshots go to e2e-output/ (gitignored), relative to where playwright-cli runs.
async (page) => {
  const base = "http://localhost:3914";
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
  };
  const FLYQUEST = "grid:flyquest-red:haven";
  const G2 = "grid:g2-esports:haven";
  const open = (params) =>
    page.goto(`${base}/?${new URLSearchParams(params)}`, { waitUntil: "networkidle" });
  const mainText = async () => (await page.locator("main").textContent()) || "";
  const headerAlert = async () =>
    (await page.locator("header").getByRole("alert").allTextContents()).join(" | ");
  const loaded = (id) =>
    page.waitForFunction(
      (x) => document.querySelector("main")?.getAttribute("data-loaded-series") === x,
      id
    );
  // Buttons fade between states; a screenshot taken mid-fade shows the old one.
  const shot = async (name) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: `e2e-output/${name}.png` });
  };
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  const pickerIsUsable = async (label) => {
    const box = await page.locator("#series-select").boundingBox();
    const width = page.viewportSize().width;
    check(
      box !== null && box.width >= Math.min(280, width - 40),
      `${label}: a header message squeezes the team picker to ${box ? Math.round(box.width) : 0}px`
    );
    check((await overflow()) <= 0, `${label}: a header message overflows the page`);
  };
  const blockClipboard = () =>
    page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: () => Promise.reject(new Error("denied")) },
        configurable: true,
      });
    });

  page.setDefaultTimeout(8000);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });

    // The opponent does not load: say so, offer a retry, and never export the wrong report.
    await open({ p: "grid:cloud9:haven" });
    await page.route("**/api/series/**", (route) => route.fulfill({ status: 429, body: "{}" }));
    await page.getByRole("button", { name: /Coach Briefing/ }).click();
    await page.getByTestId("tab-match-prep").click();
    const panel = page.getByTestId("match-prep-panel");
    await panel.getByRole("alert").waitFor();
    check(
      /Too many requests/.test((await panel.getByRole("alert").textContent()) || ""),
      `${width}: rate limit is not explained`
    );
    for (const name of ["Copy Markdown", "Download .md", "Print / Save PDF"]) {
      check(
        await page.getByRole("button", { name }).isDisabled(),
        `${width}: "${name}" works without a plan`
      );
    }
    check((await overflow()) <= 0, `${width}: overflow with the opponent error open`);
    await shot(`opponent-error-${width}`);
    await page.unrouteAll();
    await panel.getByRole("button", { name: "Try again" }).click();
    await page.getByTestId("copy-discord-btn").waitFor();
    await page.getByRole("button", { name: "Close briefing dialog" }).click();

    // A profile does not load: the board stays as it was, and the message leaves with the next pick.
    await open({ p: G2, side: "defense", eco: "full_buy", pins: "s:0.500,0.500,10" });
    await page.route("**/api/series/**", (route) => route.fulfill({ status: 429, body: "{}" }));
    await page.locator("#series-select").selectOption(FLYQUEST);
    await page.locator("header").getByRole("alert").waitFor();
    await pickerIsUsable(`${width}, rate limit`);
    await shot(`profile-error-${width}`);
    check(
      /Placed pins \(1\)/.test(await mainText()) &&
        (await page.locator("#economy-select").inputValue()) === "full_buy",
      `${width}: a failed load wiped the pins or filters`
    );
    await page.unrouteAll();
    await page.locator("#series-select").selectOption(FLYQUEST);
    await loaded(FLYQUEST);
    check((await headerAlert()) === "", `${width}: old error stays after a good load`);

    // The browser blocks the clipboard.
    await blockClipboard();
    await page.getByTestId("share-link-btn").click();
    await page.locator("header").getByRole("alert").waitFor();
    check(/Copy was blocked/.test(await headerAlert()), `${width}: a blocked Share copy is silent`);
    await pickerIsUsable(`${width}, blocked copy`);

    // A link names a stage this profile does not have.
    await open({ p: G2, event: "Renamed Cup" });
    check(/Linked stage not found/.test(await headerAlert()), `${width}: unknown stage is silent`);
    check((await overflow()) <= 0, `${width}: overflow with the stage message`);
    await shot(`unknown-stage-${width}`);

    // A stage is withheld on this side: Shift must name it.
    const withheld = "Game Changers NA - Split 2 2026";
    await open({ p: FLYQUEST, side: "defense", event: withheld, tab: "shift" });
    const note = page.getByTestId("shift-stage-unavailable");
    check(
      (await note.count()) === 1 && ((await note.textContent()) || "").includes(withheld),
      `${width}: Shift does not say that it compares other stages`
    );
    await shot(`shift-withheld-${width}`);

    // A slice without published numbers is named in the menu, and a link to one shows no zeros.
    await open({ p: "grid:cloud9:haven", side: "defense", eco: "pistol", tab: "operator" });
    const pistol = page.locator('#economy-select option[value="pistol"]');
    check(
      (await pistol.isDisabled()) && /not published/.test((await pistol.textContent()) || ""),
      `${width}: the menu offers Pistol as if it had numbers`
    );
    check(
      !(await page.locator('#economy-select option[value="full_buy"]').isDisabled()),
      `${width}: Full Buy cannot be picked`
    );
    check((await page.getByTestId("slice-not-published").count()) === 1, `${width}: a withheld slice has no banner`);
    const withheldText = await mainText();
    check(!/\b0 of 0|\b0 duels|0% \(0\/0\)/.test(withheldText), `${width}: a withheld slice shows zeros`);
    for (const id of ["utility", "operator"]) {
      const badge = (await page.locator(`#analysis-tab-${id}`).textContent()) || "";
      check(!/0/.test(badge), `${width}: the tab of a withheld slice reads "${badge}"`);
    }
    await shot(`slice-withheld-${width}`);

    // The same with a smoke on the board, which survives a change of side.
    await open({ p: "grid:cloud9:haven", side: "defense", eco: "pistol", tab: "counter", pins: "s:0.500,0.500,10" });
    check(
      !/Op Corridors Smoked|\b0 duels|No Operator anchors/.test(await mainText()) && /Placed pins \(1\)/.test(await mainText()),
      `${width}: a smoke on a withheld slice gets a score of zero`
    );
    await page.getByRole("button", { name: /Coach Briefing/ }).click();
    check(
      !/\b0 of \d+ rounds/.test((await page.getByRole("dialog").textContent()) || ""),
      `${width}: the report of a withheld slice names zero rounds`
    );
    await page.getByRole("button", { name: "Close briefing dialog" }).click();

    // A stage withheld on this side cannot be picked.
    await open({ p: FLYQUEST, side: "defense" });
    check(
      await page.locator(`#period-select option[value="${withheld}"]`).isDisabled(),
      `${width}: the menu offers a withheld stage`
    );

    // Peeks just after the timer still leave a time for the smoke: card, report and slider agree.
    await open({ p: "grid:nrg:corrode", side: "attack" });
    await page.getByTestId("kpi-auto-counter").click();
    await page.getByTestId("smoke-window-bar").waitFor();
    check(
      (await page.getByTestId("post-plant-note").count()) === 0 && (await page.locator("#smoke-deploy-slider").count()) === 1,
      `${width}: a smoke at 0:03 has no timing card`
    );

    // Peeks after the round timer have no clock time.
    await open({ p: "grid:cloud9:lotus", side: "attack" });
    await page.getByTestId("kpi-auto-counter").click();
    await page.getByTestId("post-plant-note").waitFor();
    check(/smoke near [^,]+, post-plant/.test(await mainText()), `${width}: the post-plant smoke still shows a clock`);
    check((await overflow()) <= 0, `${width}: overflow with the post-plant note`);
    await shot(`post-plant-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Space presses the focused button and does not start a clock that is not on screen.
  await open({ p: FLYQUEST, side: "defense" });
  await page.getByTestId("kpi-auto-counter").focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  check(/7 of 32 duel lines cut/.test(await mainText()), "Space does not press Auto-Counter");
  await open({ p: FLYQUEST, side: "defense" });
  await page.locator("body").press("Space");
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Smoke", exact: true }).click();
  await page.locator("canvas").first().click();
  await page.waitForTimeout(150);
  check(/ at 1:30/.test(await mainText()), "Space shifted the time of the next smoke");

  // On a profile with a timeline, Space still plays the round.
  await open({ p: "sim-haven-demo" });
  await page.locator("body").press("Space");
  await page.getByRole("button", { name: "Pause round timeline" }).waitFor();

  // A clock left running must not follow the coach to a team without a timeline.
  await page.locator("#series-select").selectOption(FLYQUEST);
  await loaded(FLYQUEST);
  await page.getByRole("button", { name: "Smoke", exact: true }).click();
  await page.locator("canvas").first().click();
  await page.waitForTimeout(150);
  check(/ at 1:30/.test(await mainText()), "a running clock shifted the time of the next smoke");

  // No useful smoke in front of the Operator: the position is smoked and the card says why.
  await open({ p: "grid:sentinels:bind", side: "defense" });
  await page.getByTestId("kpi-auto-counter").click();
  await page.getByTestId("position-smoke-note").waitFor();
  check(!/Op Corridors Smoked(?:Clear)?0%/.test(await mainText()), "Auto-Counter still offers 0%");
  await shot("position-fallback-1440");

  // A slow team: nothing done on the old board may follow the coach to the new one. Raw coordinates,
  // because a locator click waits for the board to be usable and would act on the new team.
  await page.unrouteAll();
  const slowLoad = async () => {
    await page.route("**/api/series/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue().catch(() => {});
    });
    await page.locator("#series-select").selectOption(FLYQUEST);
  };
  const centerOf = async (locator) => {
    const box = await locator.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const lateActions = {
    "Auto-Counter": () => page.getByTestId("kpi-auto-counter"),
    "2-Smoke Plan": () => page.getByRole("button", { name: "2-Smoke Plan" }),
    "a smoke placed by hand": () => page.getByTestId("tactical-canvas-wrap"),
  };
  for (const [name, target] of Object.entries(lateActions)) {
    await open({ p: "grid:cloud9:haven", side: "defense", tab: "counter" });
    await page.getByRole("button", { name: "Smoke", exact: true }).click();
    const [x, y] = await centerOf(target());
    await slowLoad();
    await page.mouse.click(x, y);
    await loaded(FLYQUEST);
    await page.waitForTimeout(200);
    check(!page.url().includes("pins="), `${name}, pressed during a load, puts a pin on the next team: ${page.url()}`);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
  await open({ p: "grid:cloud9:haven", side: "defense", tab: "operator" });
  const [cardX, cardY] = await centerOf(page.getByTestId("anchor-card").first());
  await slowLoad();
  await page.mouse.click(cardX, cardY);
  await loaded(FLYQUEST);
  check(
    (await page.locator('[data-testid="anchor-card"][aria-pressed="true"]').count()) === 0,
    "a position selected during a load is selected on the next team"
  );
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // The link and the report are about the team that was picked, not the one still on the board.
  await open({ p: "grid:cloud9:haven", side: "defense", pins: "s:0.500,0.500,10" });
  await slowLoad();
  await page.waitForFunction(() => document.querySelector("main")?.getAttribute("aria-busy") === "true");
  const linkedTeam = await page.evaluate(() => new URLSearchParams(location.search).get("p"));
  check(linkedTeam === FLYQUEST, `during a load the link names ${linkedTeam}`);
  await page.getByRole("button", { name: /Coach Briefing/ }).click();
  const earlyReport = (await page.getByRole("dialog").textContent()) || "";
  check(!/Cloud9 on Haven/.test(earlyReport), "a report opened during a load is about the old team");
  check(
    await page.getByRole("button", { name: "Copy Markdown" }).isDisabled(),
    "a report can be copied before its team has loaded"
  );
  await loaded(FLYQUEST);
  await page.getByRole("dialog").getByText("Scouting report: FlyQuest Red on Haven").waitFor();
  check(
    await page.getByRole("button", { name: "Copy Markdown" }).isEnabled(),
    "a loaded report cannot be copied"
  );
  await page.keyboard.press("Escape");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Closing the report during a load gives the focus to a control that can take it.
  await open({ p: G2, us: "grid:cloud9:haven", vs: G2 });
  await page.route("**/api/series/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue().catch(() => {});
  });
  // By keyboard: not every browser focuses a button on a mouse click.
  await page.getByTestId("back-to-plan-btn").focus();
  await page.keyboard.press("Enter");
  await page.locator("#matchprep-opponent").selectOption("grid:sentinels:haven");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const focused = await page.evaluate(() => document.activeElement?.tagName);
  check(focused === "BUTTON", `closing the report during a load leaves the focus on ${focused}`);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // The network drops: say so in plain words, keep the board, and keep it usable.
  await open({ p: "grid:cloud9:haven", side: "defense" });
  await page.route("**/api/series/**", (route) => route.abort());
  await page.locator("#series-select").selectOption(FLYQUEST);
  await page.locator("header").getByRole("alert").waitFor();
  check(
    (await headerAlert()) === "Could not load this team. Check your connection.",
    `a dropped network reads "${await headerAlert()}"`
  );
  await page.getByTestId("kpi-auto-counter").click();
  await page.waitForFunction(() => location.search.includes("pins="));
  await page.unrouteAll();
  await open({ p: "grid:sentinels:bind", side: "defense" });

  // The same block inside the report.
  await blockClipboard();
  await page.getByRole("button", { name: /Coach Briefing/ }).click();
  await page.getByRole("button", { name: "Copy Markdown" }).click();
  await page.waitForTimeout(150);
  check(
    /Copy was blocked/.test((await page.getByRole("dialog").textContent()) || ""),
    "a blocked report copy is silent"
  );

  // A load that never ends fails after 30 s and gives the board back.
  await page.clock.install();
  await open({ p: "grid:cloud9:haven", side: "defense", pins: "s:0.500,0.500,10" });
  await page.route("**/api/series/**", () => {});
  await page.locator("#series-select").selectOption(FLYQUEST);
  await page.waitForFunction(() => document.querySelector("main")?.getAttribute("aria-busy") === "true");
  await page.clock.fastForward(31_000);
  await page.locator("header").getByRole("alert").waitFor();
  check(
    /Placed pins \(1\)/.test(await mainText()) && !(await page.locator("main").evaluate((el) => el.inert)),
    "a load that never ends keeps the board blocked"
  );
  // The address follows the board one render later.
  const namesOldTeam = () => new URLSearchParams(location.search).get("p") === "grid:cloud9:haven";
  await page.waitForFunction(namesOldTeam, null, { timeout: 3000 }).catch(() => {});
  check(await page.evaluate(namesOldTeam), "after a failed load the link does not name the team on the board");

  // The same for the other team of a plan, which can then be asked for again.
  await page.getByRole("button", { name: /Coach Briefing/ }).click();
  await page.getByTestId("tab-match-prep").click();
  await page.getByText("Loading opponent telemetry...").waitFor();
  await page.clock.fastForward(31_000);
  const retry = page.getByRole("button", { name: "Try again" });
  await retry.waitFor({ timeout: 5000 }).catch(() => {});
  check((await retry.count()) === 1, "a plan whose opponent never loads waits for ever");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  if (failures.length > 0) throw new Error(`error flow FAILED:\n- ${failures.join("\n- ")}`);
  return "error flow PASS (1440, 390)";
}
