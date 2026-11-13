// scripts/render/video.mjs
// Gate C: Rendering & Video Validation.
// Invokes Hyperframes, validates output video streams and durations with ffprobe,
// handles BGM ducking passes, and manages legacy output aliases with deprecation notices.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { AdapterError, renderError } from "./gate.mjs";
import { AudioProductionError, compositeVideoWithBgm } from "./audio.mjs";

export function computeCompositionHash(compDir) {
  const hash = createHash("sha256");
  const indexPath = path.join(compDir, "index.html");
  if (existsSync(indexPath)) {
    hash.update(readFileSync(indexPath));
  }
  const assetsDir = path.join(compDir, "assets");
  if (existsSync(assetsDir)) {
    const scanDir = (dir) => {
      const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full);
        } else if (entry.isFile()) {
          hash.update(path.relative(compDir, full).replace(/\\/g, "/"));
          hash.update(readFileSync(full));
        }
      }
    };
    scanDir(assetsDir);
  }
  return hash.digest("hex");
}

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
  cacheDir = null,
  useCache = runner ? false : true,
  exportGif = false,
  exportWebm = false,
}) {
  const videoOutput = path.join(outputDir, "shipshow.mp4");
  const legacyVideoOutput = path.join(outputDir, "brag.mp4");

  const resolvedCacheDir = cacheDir || process.env.SHIPSHOW_CACHE_DIR || path.join(os.homedir(), ".shipshow", "cache");
  const compHash = computeCompositionHash(compDir);
  const cacheKey = `${compHash}_${quality}`;
  const cachedVideoPath = path.join(resolvedCacheDir, `${cacheKey}.mp4`);

  let cacheHit = false;
  if (useCache && existsSync(cachedVideoPath)) {
    try {
      copyFileSync(cachedVideoPath, videoOutput);
      copyFileSync(cachedVideoPath, legacyVideoOutput);
      process.stdout.write(`Info (CACHE_HIT): Reused cached video render (hash: ${compHash.slice(0, 12)}).\n`);
      cacheHit = true;
    } catch {
      cacheHit = false;
    }
  }

  if (!cacheHit) {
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

    // Save rendered video to cache
    if (useCache && resolvedCacheDir) {
      try {
        mkdirSync(resolvedCacheDir, { recursive: true });
        copyFileSync(videoOutput, cachedVideoPath);
      } catch {
        // Cache write failure does not break the render
      }
    }
  }

  // Maintain backward-compatible legacy alias: brag.mp4 (deprecated, removed in v0.2.0)
  try {
    copyFileSync(videoOutput, legacyVideoOutput);
    process.stderr.write("Warning (DEPRECATED): Writing legacy alias 'brag.mp4'. This alias is deprecated and will be removed in ShipShow v0.2.0. Please update scripts to consume 'shipshow.mp4'.\n");
  } catch {}

  // Optional GIF Export
  let gifOutput = null;
  if (exportGif) {
    gifOutput = path.join(outputDir, "shipshow.gif");
    const gifArgs = [
      "-y",
      "-i", videoOutput,
      "-vf", "fps=15,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
      gifOutput,
    ];
    const gifRes = ffmpegRunner
      ? ffmpegRunner(gifArgs)
      : spawnSync("ffmpeg", gifArgs, { encoding: "utf8", windowsHide: true });
    if (gifRes.status === 0 && existsSync(gifOutput)) {
      process.stdout.write(`Generated animated GIF: "${gifOutput}"\n`);
    } else {
      process.stderr.write(`Warning (GIF_EXPORT_FAILED): Could not generate GIF: ${gifRes.stderr || "ffmpeg error"}\n`);
    }
  }

  // Optional WebM Export
  let webmOutput = null;
  if (exportWebm) {
    webmOutput = path.join(outputDir, "shipshow.webm");
    const webmArgs = [
      "-y",
      "-i", videoOutput,
      "-c:v", "libvpx-vp9",
      "-b:v", "0",
      "-crf", "32",
      "-c:a", "libopus",
      webmOutput,
    ];
    const webmRes = ffmpegRunner
      ? ffmpegRunner(webmArgs)
      : spawnSync("ffmpeg", webmArgs, { encoding: "utf8", windowsHide: true });
    if (webmRes.status === 0 && existsSync(webmOutput)) {
      process.stdout.write(`Generated WebM video: "${webmOutput}"\n`);
    } else {
      process.stderr.write(`Warning (WEBM_EXPORT_FAILED): Could not generate WebM: ${webmRes.stderr || "ffmpeg error"}\n`);
    }
  }

  const finalStat = statSync(videoOutput);
  return { videoOutput, legacyVideoOutput, sizeBytes: finalStat.size, gifOutput, webmOutput, cacheHit };
}
