// Turns artifacts/demo/raw.webm into the narrated video and a matching subtitle file.
// Usage: VOICE_DIR=artifacts/voice-me node scripts/demo/mix-voice.mjs
// Needs artifacts/demo/raw.webm and offsets.json (scripts/demo/record-demo.mjs run with the same VOICE_DIR) and
// <VOICE_DIR>/<id>.mp3 + timing.json (make-voice-clone.mjs).
// Steps: find the white sync frame, trim the video to just after it, delay each narration line to its scene,
// normalise the mix, end 1.5 s after the last word, and write captions.srt from the same timings.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const dir = "artifacts/demo";
const voiceDir = process.env.VOICE_DIR ?? "artifacts/voice-me";
const offsets = JSON.parse(readFileSync(`${dir}/offsets.json`, "utf8"));
const timing = JSON.parse(readFileSync(`${voiceDir}/timing.json`, "utf8"));
const narration = Object.fromEntries(JSON.parse(readFileSync("scripts/narration.json", "utf8")).segments.map((s) => [s.id, s.text]));
const ids = Object.keys(timing).filter((id) => id in offsets);
if (ids.length !== Object.keys(timing).length) throw new Error("offsets.json is missing narration lines: record with the same VOICE_DIR");
if (!("sync" in offsets)) throw new Error("offsets.json has no sync mark");

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${(r.stderr || "").trim().split("\n").slice(-3).join(" | ")}`);
  return r;
}

// 1. Brightness per frame over the first 15 s; the sync marker is the run of near-white frames.
const probe = run("ffmpeg", ["-v", "error", "-i", `${dir}/raw.webm`, "-t", "15", "-vf", "fps=25,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"]);
const lines = `${probe.stdout}\n${probe.stderr}`.split("\n");
const frames = lines.flatMap((l, i) => {
  const t = l.match(/pts_time:([0-9.]+)/);
  const y = lines[i + 1]?.match(/YAVG=([0-9.]+)/);
  return t && y ? [{ t: Number(t[1]), y: Number(y[1]) }] : [];
});
const bright = frames.filter((f) => f.y > 200);
if (bright.length < 3) throw new Error("could not find the white sync frame in the first 15 s");
const markerStart = bright[0].t;
const markerEnd = bright.at(-1).t + 0.04;
const lag = markerStart - offsets.sync / 1000; // video time minus script time, in seconds
const trim = markerEnd + 0.02;
console.log(`sync frame at ${markerStart.toFixed(2)}s in the video, script clock lag ${lag.toFixed(2)}s, trimming ${trim.toFixed(2)}s`);

// 2. Narration start in the trimmed video, per line.
const start = Object.fromEntries(ids.map((id) => [id, offsets[id] / 1000 + lag - trim]));
for (const id of ids) if (start[id] < 0) throw new Error(`narration line ${id} would start before the video`);
const endSeconds = Math.max(...ids.map((id) => start[id] + timing[id])) + 1.5;

const args = ["-y", "-v", "error", "-ss", trim.toFixed(3), "-i", `${dir}/raw.webm`];
for (const id of ids) args.push("-i", `${voiceDir}/${id}.mp3`);
const delays = ids.map((id, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(start[id] * 1000)}:all=1[a${i}]`);
const mix = `${ids.map((_, i) => `[a${i}]`).join("")}amix=inputs=${ids.length}:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11[voice]`;
args.push(
  "-filter_complex", [...delays, mix].join(";"),
  "-map", "0:v", "-map", "[voice]",
  "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", "-t", endSeconds.toFixed(2), "-movflags", "+faststart",
  `${dir}/sightline-demo.mp4`
);
run("ffmpeg", args);
console.log(`wrote ${dir}/sightline-demo.mp4 (${endSeconds.toFixed(1)} s)`);

// 3. Subtitles from the same timings.
const stamp = (sec) => {
  const ms = Math.round(sec * 1000);
  const p = (n, w) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000), 2)}:${p(Math.floor(ms / 60000) % 60, 2)}:${p(Math.floor(ms / 1000) % 60, 2)},${p(ms % 1000, 3)}`;
};
const srt = ids
  .slice()
  .sort((a, b) => start[a] - start[b])
  .map((id, i) => `${i + 1}\n${stamp(start[id])} --> ${stamp(start[id] + timing[id])}\n${narration[id]}\n`)
  .join("\n");
writeFileSync(`${dir}/captions.srt`, srt);
console.log(`wrote ${dir}/captions.srt`);
