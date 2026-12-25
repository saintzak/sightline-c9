// Read-only check of a running Sightline server, local or deployed.
// Usage: node scripts/e2e/smoke-deploy.mjs <baseUrl> [--expect aggregate|simulated]
// `aggregate` is the demo during the hackathon; `simulated` is what it must show after the GRID
// license ends. Exits 1 if anything differs.
const [baseArg, flag, expected = "aggregate"] = process.argv.slice(2);
if (!baseArg || (flag && flag !== "--expect") || !["aggregate", "simulated"].includes(expected)) {
  console.error("Usage: node scripts/e2e/smoke-deploy.mjs <baseUrl> [--expect aggregate|simulated]");
  process.exit(1);
}
const base = baseArg.replace(/\/+$/, "");
const failures = [];
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failures.push(label);
};
const get = (path, init) => fetch(base + path, { signal: AbortSignal.timeout(20_000), ...init });
const post = (path, body) =>
  get(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const REQUIRED_HEADERS = ["x-content-type-options", "x-frame-options", "content-security-policy", "referrer-policy", "permissions-policy"];

try {
  const page = await get("/");
  check(page.status === 200, "page answers 200", String(page.status));
  const missing = REQUIRED_HEADERS.filter((h) => !page.headers.get(h));
  check(missing.length === 0, "page sends the security headers", `missing ${missing.join(", ")}`);

  const { catalog } = await (await get("/api/grid/import")).json();
  const count = (source) => catalog.filter((e) => e.source === source).length;
  check(count("grid") === 0, "no raw GRID profile is listed", String(count("grid")));
  check(
    expected === "aggregate" ? count("aggregate") >= 100 : count("aggregate") === 0,
    `catalog matches "${expected}"`,
    `${count("aggregate")} aggregate profiles`
  );

  const first = catalog.find((e) => e.source === expected);
  const profile = await get(`/api/series/${encodeURIComponent(first?.seriesId ?? "none")}`);
  check(profile.status === 200, "first profile loads", String(profile.status));
  check((await profile.json()).kind === (expected === "aggregate" ? "snapshot" : "series"), "profile has the expected kind");

  const featured = await get("/api/series/grid%3Acloud9%3Ahaven");
  check(featured.status === (expected === "aggregate" ? 200 : 404), "Cloud9 Haven matches the mode", String(featured.status));

  const unknown = await get("/api/series/%25");
  check(unknown.status === 404 && Boolean((await unknown.json()).error), "unknown profile answers 404 with a reason", String(unknown.status));
  const invalid = await post("/api/scout", { seriesId: first?.seriesId, side: "north" });
  check(invalid.status === 400, "invalid filter answers 400", String(invalid.status));
  const briefing = await post("/api/briefing", { seriesId: first?.seriesId, side: "all" });
  check(briefing.status === 200 && (await briefing.json()).keyTakeaways?.length > 0, "briefing has takeaways", String(briefing.status));
} catch (err) {
  check(false, "server is reachable and answers JSON", err instanceof Error ? err.message : String(err));
}
console.log(failures.length === 0 ? "PASS" : `FAIL (${failures.length})`);
process.exitCode = failures.length === 0 ? 0 : 1;
