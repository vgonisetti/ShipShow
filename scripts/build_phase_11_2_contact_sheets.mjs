// scripts/build_phase_11_2_contact_sheets.mjs
// Extracts scene frames and compiles contact sheets and metadata for Phase 11.2 acceptance.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const baseDir = path.resolve("validation_run/phase_11_2");
const landscapeVideo = path.join(baseDir, "render_landscape/brag.mp4");
const portraitVideo = path.join(baseDir, "render_portrait/brag.mp4");

const framesLandDir = path.join(baseDir, "frames_landscape");
const framesPortDir = path.join(baseDir, "frames_portrait");
fs.mkdirSync(framesLandDir, { recursive: true });
fs.mkdirSync(framesPortDir, { recursive: true });

const sceneTimestamps = [
  { name: "scene-1-arch-map.png", time: "2.5", label: "Scene 1: System Architecture Map (6 Components)" },
  { name: "scene-2-runtime-flow.png", time: "7.5", label: "Scene 2: Runtime Flow (Result Service querying DB)" },
  { name: "scene-3-release-impact.png", time: "12.5", label: "Scene 3: Release Impact Map (Port changes)" },
];

console.log("Extracting landscape frames...");
for (const s of sceneTimestamps) {
  const outPath = path.join(framesLandDir, s.name);
  spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", s.time, "-i", landscapeVideo, "-frames:v", "1", "-update", "1", outPath]);
}

console.log("Extracting portrait frames...");
for (const s of sceneTimestamps) {
  const outPath = path.join(framesPortDir, s.name);
  spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", s.time, "-i", portraitVideo, "-frames:v", "1", "-update", "1", outPath]);
}

// Generate landscape contact sheet (3 scenes horizontal)
const landSheet = path.join(baseDir, "contact_sheet_landscape.jpg");
console.log("Generating landscape contact sheet...");
const landInputs = sceneTimestamps.flatMap((t) => ["-i", path.join(framesLandDir, t.name)]);
spawnSync("ffmpeg", [
  "-v",
  "error",
  "-y",
  ...landInputs,
  "-filter_complex",
  "hstack=inputs=3,scale=1920:-1",
  "-q:v",
  "3",
  landSheet,
]);

// Generate portrait contact sheet (3 scenes horizontal)
const portSheet = path.join(baseDir, "contact_sheet_portrait.jpg");
console.log("Generating portrait contact sheet...");
const portInputs = sceneTimestamps.flatMap((t) => ["-i", path.join(framesPortDir, t.name)]);
spawnSync("ffmpeg", [
  "-v",
  "error",
  "-y",
  ...portInputs,
  "-filter_complex",
  "hstack=inputs=3,scale=1620:-1",
  "-q:v",
  "3",
  portSheet,
]);

// Write video metadata summary
const getProbe = (p) => {
  const res = spawnSync("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-print_format", "json", p], {
    encoding: "utf8",
  });
  return JSON.parse(res.stdout);
};

const metadata = {
  project: "Docker Example Voting App Real-World Audit",
  repository: "dockersamples/example-voting-app",
  release_range: "1df1971..63e9150",
  landscape: {
    video_path: "validation_run/phase_11_2/render_landscape/brag.mp4",
    contact_sheet: "validation_run/phase_11_2/contact_sheet_landscape.jpg",
    probe: getProbe(landscapeVideo),
  },
  portrait: {
    video_path: "validation_run/phase_11_2/render_portrait/brag.mp4",
    contact_sheet: "validation_run/phase_11_2/contact_sheet_portrait.jpg",
    probe: getProbe(portraitVideo),
  },
  scenes: sceneTimestamps,
};

fs.writeFileSync(path.join(baseDir, "video_metadata.json"), JSON.stringify(metadata, null, 2), "utf8");
console.log("Phase 11.2 contact sheets and metadata written successfully!");
