// Upload checks: an upload never replaces a profile, opens on a side with rounds, and reports bad files.
// Usage: with `next start` on port 3914 and an open playwright-cli session:
//   playwright-cli run-code --filename=scripts/e2e/import-flow.js

async (page) => {
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
  };
  const round = (roundNumber, extra = {}) =>
    JSON.stringify({
      eventType: "round_meta", seriesId: "grid:cloud9:haven", teamName: "Night Scrim", mapId: "haven", roundNumber,
      side: "attack", economy: "full_buy", teamCredits: 22000, won: true, operatorBought: false, ...extra,
    });
  const dialog = page.getByRole("dialog", { name: "Import GRID Esports JSONL Telemetry" });
  const upload = async (payload) => {
    await page.locator("#import-btn").click();
    if (payload) await page.locator("#grid-jsonl-input").fill(payload);
    await page.getByRole("button", { name: /Validate & Load Series/ }).click();
  };
  const shown = () => page.locator("main").getAttribute("data-loaded-series");
  // The board follows the closed dialog one render later. A wrong id still fails the check below.
  const settle = (id) =>
    page
      .waitForFunction((want) => document.querySelector("main")?.dataset.loadedSeries === want, id, { timeout: 5000 })
      .catch(() => {});
  const options = (value) => page.locator(`#series-select option[value^="${value}"]`).count();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("http://localhost:3914/");
  await page.locator("main[data-loaded-series]").waitFor();
  const cloud9Before = await options("grid:cloud9:");

  // Attack rounds only, under the id of a real profile.
  await upload([1, 2, 3].map((n) => round(n)).join("\n"));
  await dialog.waitFor({ state: "detached" });
  await settle("upload:1");
  check((await shown()) === "upload:1", `the upload opened as ${await shown()}`);
  check((await options("grid:cloud9:")) === cloud9Before, "the upload replaced a real profile");
  check(/3\/3/.test((await page.locator("main").textContent()) || ""), "an attack-only upload opens without rounds");
  await page.screenshot({ path: "e2e-output/upload-attack-1440.png" });

  // The sample, twice: both stay in the list.
  for (const id of ["upload:2", "upload:3"]) {
    await upload();
    await dialog.waitFor({ state: "detached" });
    await settle(id);
    check((await shown()) === id, `expected ${id}, got ${await shown()}`);
  }
  check((await options("upload:")) === 3, `${await options("upload:")} uploads in the list instead of 3`);

  await page.getByTestId("quick-scout-chip").filter({ hasText: "Cloud9 · Haven" }).click();
  await page.waitForFunction(() => document.querySelector("main")?.dataset.loadedSeries === "grid:cloud9:haven");
  check(/594/.test((await page.locator("main").textContent()) || ""), "the Cloud9 chip does not open the real profile");

  // A missing Operator flag is an error with its line number.
  await upload(`${round(1)}\n${round(2, { operatorBought: undefined })}`);
  await dialog.getByRole("alert").waitFor();
  check(/Line 2 \(operatorBought\)/.test((await dialog.getByRole("alert").textContent()) || ""), "a missing Operator flag is accepted");
  check((await dialog.getByTestId("coordinate-frame").count()) === 1, "the dialog does not explain the coordinates");
  await page.screenshot({ path: "e2e-output/upload-error-1440.png" });
  await page.keyboard.press("Escape");

  // A round that is playing stops: the upload opens with all of its rounds.
  await page.keyboard.press("Escape");
  await page.locator("#series-select").selectOption("sim-haven-demo");
  await settle("sim-haven-demo");
  await page.getByRole("button", { name: "Play round timeline" }).click();
  await page.getByRole("button", { name: "Pause round timeline" }).waitFor();
  await upload();
  await dialog.waitFor({ state: "detached" });
  await settle("upload:4");
  check(
    (await page.getByRole("button", { name: "Pause round timeline" }).count()) === 0,
    "an upload opens with the clock of the last team running"
  );
  await page.getByTestId("quick-scout-chip").filter({ hasText: "Cloud9 · Haven" }).click();
  await settle("grid:cloud9:haven");

  // Closing the dialog during the check cancels the upload.
  const uploadsBefore = await options("upload:");
  await page.route("**/api/grid/import", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue().catch(() => {});
  });
  await upload();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForTimeout(1600);
  check((await shown()) === "grid:cloud9:haven", `a cancelled upload opened as ${await shown()}`);
  check((await options("upload:")) === uploadsBefore, "a cancelled upload is in the list");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  if (failures.length > 0) throw new Error(`import flow FAILED:\n- ${failures.join("\n- ")}`);
  return "import flow PASS (own ids, side with rounds, Operator flag, cancel)";
}
