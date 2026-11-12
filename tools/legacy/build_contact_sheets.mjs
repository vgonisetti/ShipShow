import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const baseDir = path.resolve("validation_run/phase_10_1");
const landscapeVideo = path.join(baseDir, "landscape_narrated", "brag.mp4");
const portraitVideo = path.join(baseDir, "portrait_silent", "brag.mp4");

const framesLandDir = path.join(baseDir, "frames_landscape");
const framesPortDir = path.join(baseDir, "frames_portrait");
fs.mkdirSync(framesLandDir, { recursive: true });
fs.mkdirSync(framesPortDir, { recursive: true });

const timestamps = [
  { name: "frame_scene1_dashboard_evidence.png", time: "2.0" },
  { name: "frame_scene2_architecture_motion.png", time: "6.5" },
  { name: "frame_scene3_telemetry_evidence.png", time: "11.0" },
  { name: "frame_scene4_remediation_motion.png", time: "15.5" },
  { name: "frame_scene5_cta_closing.png", time: "20.0" },
];

console.log("Extracting landscape frames...");
for (const item of timestamps) {
  const outPath = path.join(framesLandDir, item.name);
  spawnSync("ffmpeg", [
    "-v", "error", "-y",
    "-ss", item.time,
    "-i", landscapeVideo,
    "-frames:v", "1",
    "-update", "1",
    outPath
  ]);
}

console.log("Extracting portrait frames...");
for (const item of timestamps) {
  const outPath = path.join(framesPortDir, item.name);
  spawnSync("ffmpeg", [
    "-v", "error", "-y",
    "-ss", item.time,
    "-i", portraitVideo,
    "-frames:v", "1",
    "-update", "1",
    outPath
  ]);
}

// Generate landscape contact sheet (5 scenes horizontal strip)
const landSheet = path.join(baseDir, "contact_sheet_landscape.jpg");
console.log("Generating landscape contact sheet...");
const landInputs = timestamps.flatMap(t => ["-i", path.join(framesLandDir, t.name)]);
const resL = spawnSync("ffmpeg", [
  "-v", "error", "-y",
  ...landInputs,
  "-filter_complex", "hstack=inputs=5,scale=1920:-1",
  "-q:v", "3",
  landSheet
]);
if (resL.status !== 0) console.error("Landscape sheet error:", resL.stderr);

// Generate portrait contact sheet (5 scenes horizontal strip)
const portSheet = path.join(baseDir, "contact_sheet_portrait.jpg");
console.log("Generating portrait contact sheet...");
const portInputs = timestamps.flatMap(t => ["-i", path.join(framesPortDir, t.name)]);
const resP = spawnSync("ffmpeg", [
  "-v", "error", "-y",
  ...portInputs,
  "-filter_complex", "hstack=inputs=5,scale=1800:-1",
  "-q:v", "3",
  portSheet
]);
if (resP.status !== 0) console.error("Portrait sheet error:", resP.stderr);

console.log("Contact sheets generated successfully:");
console.log("  - " + landSheet + " (" + fs.statSync(landSheet).size + " bytes)");
console.log("  - " + portSheet + " (" + fs.statSync(portSheet).size + " bytes)");
