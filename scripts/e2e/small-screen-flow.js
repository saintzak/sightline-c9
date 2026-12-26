// Small-screen setup-to-map navigation. Run against a running app:
//   playwright-cli open http://localhost:3914 -s=coach
//   playwright-cli run-code --filename=scripts/e2e/small-screen-flow.js -s=coach
async (page) => {
  const url = "http://localhost:3914";
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
  };
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 768, height: 1024 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(url, { waitUntil: "networkidle" });
    const firstCard = page.getByTestId("setup-card").first();
    await firstCard.waitFor();
    await firstCard.scrollIntoViewIfNeeded();
    const scrollBeforeSelect = await page.evaluate(() => window.scrollY);
    await firstCard.click();
    check(
      (await page.evaluate(() => window.scrollY)) === scrollBeforeSelect,
      `${viewport.width}: selecting a setup scrolled the page automatically`
    );

    const selectedCard = page.locator('[data-testid="setup-card"][aria-pressed="true"]');
    const viewButton = page.getByTestId("view-setup-on-map");
    const map = page.getByTestId("tactical-canvas-wrap");
    await viewButton.click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="tactical-canvas-wrap"]');
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    const mapBox = await map.boundingBox();
    check(
      mapBox !== null && mapBox.y >= 0 && mapBox.y + mapBox.height <= viewport.height,
      `${viewport.width}: the entire map is not in the viewport`
    );
    check(Boolean(await map.getAttribute("data-highlight")), `${viewport.width}: setup is not highlighted`);

    await page.getByTestId("back-to-setups").click();
    await page.waitForFunction(() => {
      const card = document.querySelector('[data-testid="setup-card"][aria-pressed="true"]');
      if (!card || document.activeElement !== card) return false;
      const rect = card.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    check((await page.getByTestId("back-to-setups").count()) === 0, `${viewport.width}: Back to setups remains`);
    check(
      (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
      `${viewport.width}: horizontal overflow after setup/map navigation (${await overflow()}px)`
    );
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url, { waitUntil: "networkidle" });
  const desktopCard = page.getByTestId("setup-card").first();
  await desktopCard.waitFor();
  await desktopCard.click();
  check(
    !(await page.getByTestId("view-setup-on-map").isVisible()),
    "1440: View on map is visible after selecting a setup"
  );
  check(
    (await page.getByTestId("back-to-setups").count()) === 0,
    "1440: Back to setups is present after selecting a setup"
  );

  if (failures.length > 0) throw new Error(`small-screen flow FAILED:\n- ${failures.join("\n- ")}`);
  return "small-screen flow PASS (375, 768 and desktop 1440 setup/map navigation)";
}