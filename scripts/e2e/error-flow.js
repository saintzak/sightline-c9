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

  // The same block inside the report.
  await blockClipboard();
  await page.getByRole("button", { name: /Coach Briefing/ }).click();
  await page.getByRole("button", { name: "Copy Markdown" }).click();
  await page.waitForTimeout(150);
  check(
    /Copy was blocked/.test((await page.getByRole("dialog").textContent()) || ""),
    "a blocked report copy is silent"
  );

  if (failures.length > 0) throw new Error(`error flow FAILED:\n- ${failures.join("\n- ")}`);
  return "error flow PASS (1440, 390)";
}
