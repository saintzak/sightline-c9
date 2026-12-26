import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postBriefing } from "@/app/api/briefing/route";
import { POST as postCounterSim } from "@/app/api/counter-sim/route";
import { GET as getImport, POST as postImport } from "@/app/api/grid/import/route";
import { POST as postScout } from "@/app/api/scout/route";
import { GET as getSeries } from "@/app/api/series/[seriesId]/route";
import * as repository from "@/data/seriesRepository";

const SERIES = "sim-ascent-demo";
const post = (body: unknown) =>
  new Request("http://localhost/api", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const series = (seriesId: string) =>
  getSeries(new Request("http://localhost/api/series/x"), { params: Promise.resolve({ seriesId }) });
const pins = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, kind: "smoke", x: 0.5, y: 0.5 }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/series/:seriesId", () => {
  it("returns a known profile", async () => {
    const res = await series(SERIES);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { entry: { seriesId: string } }).entry.seriesId).toBe(SERIES);
  });

  it.each(["%", "abc%zz", "../../package.json", "nope"])("answers 404 with an error body for %j", async (id) => {
    const res = await series(id);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: `Unknown seriesId: ${id}` });
  });
});

describe("request limits", () => {
  it.each([
    ["counter-sim", postCounterSim],
    ["briefing", postBriefing],
  ])("%s accepts 12 pins and rejects 13", async (_name, handler) => {
    expect((await handler(post({ seriesId: SERIES, pins: pins(12) }))).status).toBe(200);
    expect((await handler(post({ seriesId: SERIES, pins: pins(13) }))).status).toBe(400);
  });

  it("gives up on an endless streamed body that has no Content-Length", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1_000_000).fill(32));
      },
    });
    const res = await postScout(
      new Request("http://localhost/api/scout", { method: "POST", body, duplex: "half" } as RequestInit)
    );
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(15);
  });

  it("rejects malformed JSON and over-long identifiers", async () => {
    expect((await postScout(post("{"))).status).toBe(400);
    expect((await postScout(post({ seriesId: "x".repeat(121) }))).status).toBe(400);
  });

  it("keeps the import error response small for a file full of bad lines", async () => {
    const res = await postImport(post({ format: "jsonl", payload: "x\n".repeat(250_000) }));
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text.length).toBeLessThan(20_000);
    expect(JSON.parse(text)).toMatchObject({ truncated: true });
  });

  it("accepts a body that starts with a byte order mark", async () => {
    expect((await postScout(post(`\uFEFF${JSON.stringify({ seriesId: SERIES })}`))).status).toBe(200);
  });

  it("applies the import size limit to Series State payloads too", async () => {
    const res = await postImport(post({ format: "series_state", payload: { id: "1", note: "x".repeat(600_000) } }));
    expect(res.status).toBe(413);
  });

  it("accepts an import whose quotes double in size when escaped", async () => {
    const line = '{"eventType":"round_meta","mapId":"ascent","roundNumber":1,"side":"attack","economy":"eco","teamCredits":1,"won":true,"operatorBought":false}';
    const payload = line + " ".repeat(10) + "\n".repeat(510_000 - line.length);
    expect((await postImport(post({ format: "jsonl", payload }))).status).toBe(200);
  });
});

describe("unknown stage", () => {
  beforeEach(() => vi.stubEnv("SIGHTLINE_AGGREGATE_DIR", path.resolve("src", "data", "aggregates")));
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["scout", postScout],
    ["counter-sim", postCounterSim],
    ["briefing", postBriefing],
  ])("%s answers 400 and lists the stages of the profile", async (_name, handler) => {
    const known = "VCT Americas - Stage 1 2025";
    const res = await handler(post({ seriesId: "grid:cloud9:haven", pins: [], event: "no such stage" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: "Unknown event for this profile: no such stage",
      events: expect.arrayContaining([known]) as string[],
    });
    expect((await handler(post({ seriesId: "grid:cloud9:haven", pins: [], event: known }))).status).toBe(200);
  });
});

describe("unexpected failures", () => {
  it("answers 500 with a generic body and logs the cause", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(repository, "listSeriesCatalog").mockImplementation(() => {
      throw new Error("secret path C:/data");
    });
    const res = await getImport();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error." });
    expect(log).toHaveBeenCalledOnce();
  });

  it("does not report whether a GRID API key is configured", async () => {
    expect(Object.keys((await (await getImport()).json()) as object)).toEqual(["catalog"]);
  });
});
