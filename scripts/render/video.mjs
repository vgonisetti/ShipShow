// scripts/render/video.mjs
// Gate C: Rendering & Video Validation.
// Invokes Hyperframes, validates output video streams and durations with ffprobe,
// handles BGM ducking passes, and manages legacy output aliases with deprecation notices.

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  statSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";

import { AdapterError, renderError } from "./gate.mjs";
import { AudioProductionError, compositeVideoWithBgm } from "./audio.mjs";

/**
 * Gate C: Rendering & Video Validation
 */
export function renderAndValidateVideo({
  compDir,
  outputDir,
  quality = "draft",
  durationExpected = 20,
  runner = null,
  storyboard = null,
  ffmpegRunner = null,
}) {
  const videoOutput = path.join(outputDir, "shipshow.mp4");
  const legacyVideoOutput = path.join(outputDir, "brag.mp4");

  // Attempt hyperframes render
  // npx hyperframes render --output ../shipshow.mp4 --quality <draft|high>
  const args = ["hyperframes", "render", "--output", videoOutput, "--quality", quality];
  const isWin = process.platform === "win32";
  const cmd = isWin ? "npx.cmd" : "npx";
  const res = runner
    ? runner(args, { cwd: compDir })
    : spawnSync(cmd, args, {
        cwd: compDir,
        encoding: "utf8",
        windowsHide: true,
        shell: isWin,
      });

  if (res.status !== 0) {
    if (existsSync(videoOutput)) {
      try { unlinkSync(videoOutput); } catch {}
    }
    if (existsSync(legacyVideoOutput)) {
      try { unlinkSync(legacyVideoOutput); } catch {}
    }
    throw renderError("RENDER_FAILED", `Hyperframes render failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }

  // Validate output video file (accept either shipshow.mp4 or legacy brag.mp4)
  const primaryExists = existsSync(videoOutput);
  const legacyExists = existsSync(legacyVideoOutput);
  if (!primaryExists && !legacyExists) {
    throw renderError("OUTPUT_VIDEO_MISSING", `Render reported success but "${videoOutput}" does not exist.`);
  }

  const resolvedVideo = primaryExists ? videoOutput : legacyVideoOutput;
  const stat = statSync(resolvedVideo);
  if (stat.size === 0) {
    try { unlinkSync(videoOutput); } catch {}
    try { unlinkSync(legacyVideoOutput); } catch {}
    throw renderError("OUTPUT_VIDEO_EMPTY", `Rendered video file is 0 bytes.`);
  }

  // Ensure both primary and legacy exist if one was generated
  if (primaryExists && !legacyExists) {
    try { copyFileSync(videoOutput, legacyVideoOutput); } catch {}
  } else if (!primaryExists && legacyExists) {
    try { copyFileSync(legacyVideoOutput, videoOutput); } catch {}
  }

  // Probe with ffprobe if available
  let actualDuration = 0;
  const probeRes = spawnSync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,width,height",
    "-of", "json",
    videoOutput,
  ], { encoding: "utf8", windowsHide: true });

  if (probeRes.status === 0) {
    try {
      const probeJson = JSON.parse(probeRes.stdout);
      const videoStream = probeJson.streams?.find((s) => s.codec_type === "video");
      if (!videoStream) {
        try { unlinkSync(videoOutput); } catch {}
        try { unlinkSync(legacyVideoOutput); } catch {}
        throw renderError("INVALID_VIDEO_STREAM", "Rendered file contains no valid video stream.");
      }
      actualDuration = parseFloat(probeJson.format?.duration || "0");
      if (actualDuration <= 0) {
        try { unlinkSync(videoOutput); } catch {}
        try { unlinkSync(legacyVideoOutput); } catch {}
        throw renderError("INVALID_DURATION", `Rendered video duration is <= 0 (${actualDuration}s).`);
      }
      // Tolerance: duration within ±3 seconds of estimated
      if (Math.abs(actualDuration - durationExpected) > 4.0) {
        process.stderr.write(`Warning (DURATION_TOLERANCE): actual duration ${actualDuration}s differs from expected ${durationExpected}s.\n`);
      }
    } catch (e) {
      if (e instanceof AdapterError) throw e;
    }
  }

  // Shorts BGM & Sidechain Ducking Pass (Phase 13.5)
  const bgmConfig = storyboard?.metadata?.shorts_config?.bgm;
  if (bgmConfig && bgmConfig.track) {
    const rawVideoPath = path.join(outputDir, "shipshow_raw.mp4");
    copyFileSync(videoOutput, rawVideoPath);

    let trackPath = bgmConfig.track;
    if (!path.isAbsolute(trackPath)) {
      const candComp = path.join(compDir, trackPath);
      const candCompAudio = path.join(compDir, "assets", "audio", path.basename(trackPath));
      const candProject = path.resolve(trackPath);
      if (existsSync(candComp)) {
        trackPath = candComp;
      } else if (existsSync(candCompAudio)) {
        trackPath = candCompAudio;
      } else if (existsSync(candProject)) {
        trackPath = candProject;
      }
    }

    if (!existsSync(trackPath)) {
      try { unlinkSync(rawVideoPath); } catch {}
      throw renderError(
        "BGM_FILE_NOT_FOUND",
        `Background music track "${bgmConfig.track}" not found. Actionable: Ensure audio file exists or omit shorts_config.bgm.`
      );
    }

    try {
      compositeVideoWithBgm({
        inputVideoPath: rawVideoPath,
        bgmTrackPath: trackPath,
        bgmConfig,
        outputVideoPath: videoOutput,
        videoDuration: actualDuration > 0 ? actualDuration : durationExpected,
        runner: ffmpegRunner,
      });
    } catch (err) {
      if (err instanceof AudioProductionError) {
        throw renderError(err.code, err.message);
      }
      throw err;
    } finally {
      try { unlinkSync(rawVideoPath); } catch {}
    }
  }

  // Maintain backward-compatible legacy alias: brag.mp4 (deprecated, removed in v0.2.0)
  try {
    copyFileSync(videoOutput, legacyVideoOutput);
    process.stderr.write("Warning (DEPRECATED): Writing legacy alias 'brag.mp4'. This alias is deprecated and will be removed in ShipShow v0.2.0. Please update scripts to consume 'shipshow.mp4'.\n");
  } catch {}

  const finalStat = statSync(videoOutput);
  return { videoOutput, legacyVideoOutput, sizeBytes: finalStat.size };
}
