// scripts/render/audio.mjs
// Audio production subsystem for ShipShow: background music, sidechain ducking,
// fade envelopes, loudness bounding, and timeline duration clamping.

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, statSync, unlinkSync } from "node:fs";

export class AudioProductionError extends Error {
  constructor(code, message, exitCode = 3) {
    super(message);
    this.name = "AudioProductionError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

/**
 * Baseline default parameters for background music sidechain ducking.
 * Provides explicit, independent controls over base volume, threshold, ratio,
 * attack/release envelopes, fade-in/fade-out, and voiceover volume.
 */
export const DEFAULT_SHORTS_BGM_CONFIG = Object.freeze({
  track: null,
  base_volume: 0.35,
  ducking_threshold: 0.08,
  ducking_ratio: 6.0,
  attack_ms: 50,
  release_ms: 350,
  fade_in_seconds: 0.5,
  fade_out_seconds: 1.5,
  narration_volume: 1.0,
});

/**
 * Normalizes user-supplied BGM configuration with deterministic defaults.
 * @param {object} [rawConfig]
 * @returns {object} Fully resolved BGM configuration.
 */
export function normalizeBgmConfig(rawConfig = {}) {
  const c = typeof rawConfig === "object" && rawConfig !== null ? rawConfig : {};
  return {
    track: typeof c.track === "string" && c.track.trim().length > 0 ? c.track.trim() : null,
    base_volume: typeof c.base_volume === "number" && c.base_volume >= 0 ? c.base_volume : DEFAULT_SHORTS_BGM_CONFIG.base_volume,
    ducking_threshold: typeof c.ducking_threshold === "number" ? c.ducking_threshold : DEFAULT_SHORTS_BGM_CONFIG.ducking_threshold,
    ducking_ratio: typeof c.ducking_ratio === "number" && c.ducking_ratio >= 1 ? c.ducking_ratio : DEFAULT_SHORTS_BGM_CONFIG.ducking_ratio,
    attack_ms: typeof c.attack_ms === "number" && c.attack_ms >= 0 ? c.attack_ms : DEFAULT_SHORTS_BGM_CONFIG.attack_ms,
    release_ms: typeof c.release_ms === "number" && c.release_ms >= 0 ? c.release_ms : DEFAULT_SHORTS_BGM_CONFIG.release_ms,
    fade_in_seconds: typeof c.fade_in_seconds === "number" && c.fade_in_seconds >= 0 ? c.fade_in_seconds : DEFAULT_SHORTS_BGM_CONFIG.fade_in_seconds,
    fade_out_seconds: typeof c.fade_out_seconds === "number" && c.fade_out_seconds >= 0 ? c.fade_out_seconds : DEFAULT_SHORTS_BGM_CONFIG.fade_out_seconds,
    narration_volume: typeof c.narration_volume === "number" && c.narration_volume >= 0 ? c.narration_volume : DEFAULT_SHORTS_BGM_CONFIG.narration_volume,
  };
}

/**
 * Builds an FFmpeg complex filtergraph string that:
 * 1. Attenuates BGM to base_volume.
 * 2. Ducks BGM via sidechain compression against the narration voiceover stream (if present).
 * 3. Applies a fade-in at t=0 and fade-out anchored to the video timeline tail.
 * 4. Normalizes/scales voiceover volume.
 * 5. Mixes both tracks using unattenuated weights (normalize=0).
 * 6. Passes the composite signal through a peak limiter clamped to peakLimitDb (default -1.0 dBFS)
 *    to prevent digital clipping and excessive loudness (Acceptance Gate 5).
 *
 * @param {object} [bgmConfig]
 * @param {object} [options]
 * @param {boolean} [options.hasVoiceover=true] - Whether voiceover track is present in input 0.
 * @param {number} [options.videoDuration=15.0] - Target video duration in seconds.
 * @param {number} [options.peakLimitDb=-1.0] - Clamping ceiling in dBFS (default -1.0).
 * @returns {string} The FFmpeg filtergraph string.
 */
export function buildSidechainDuckingFiltergraph(bgmConfig = {}, options = {}) {
  const norm = normalizeBgmConfig(bgmConfig);
  const {
    hasVoiceover = true,
    videoDuration = 15.0,
    peakLimitDb = -1.0,
  } = options;

  const baseVol = norm.base_volume;
  const thresh = norm.ducking_threshold;
  const ratio = norm.ducking_ratio;
  const attack = norm.attack_ms;
  const release = norm.release_ms;
  const fadeIn = norm.fade_in_seconds;
  const fadeOut = norm.fade_out_seconds;
  const narrationVol = norm.narration_volume;

  const dur = typeof videoDuration === "number" && videoDuration > 0 ? videoDuration : 15.0;
  const fadeOutStart = Math.max(0, dur - fadeOut);

  // Linear limit for alimiter: 10^(dB / 20). For -1.0 dBFS: ~0.89125
  const limitFactor = Math.pow(10, peakLimitDb / 20).toFixed(4);

  if (hasVoiceover) {
    return [
      `[1:a]volume=${baseVol.toFixed(3)}[bgm_base]`,
      `[bgm_base][0:a]sidechaincompress=threshold=${thresh}:ratio=${ratio}:attack=${attack}:release=${release}[bgm_ducked]`,
      `[bgm_ducked]afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOut}[bgm_faded]`,
      `[0:a]volume=${narrationVol.toFixed(3)}[voice_norm]`,
      `[bgm_faded][voice_norm]amix=inputs=2:duration=first:normalize=0[mixed]`,
      `[mixed]alimiter=limit=${limitFactor}:attack=5:release=50[aout]`,
    ].join(";");
  } else {
    return [
      `[1:a]volume=${baseVol.toFixed(3)}[bgm_base]`,
      `[bgm_base]afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOut}[bgm_faded]`,
      `[bgm_faded]alimiter=limit=${limitFactor}:attack=5:release=50[aout]`,
    ].join(";");
  }
}

/**
 * Probes media file with ffprobe to determine duration and stream types.
 * @param {string} filePath
 * @param {Function} [runner]
 * @returns {{ duration: number, hasAudio: boolean, hasVideo: boolean, audioCodec: string|null }}
 */
export function probeMediaAudio(filePath, runner = null) {
  const cmd = "ffprobe";
  const args = [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,codec_name",
    "-of", "json",
    filePath,
  ];

  const res = runner
    ? runner(args, { encoding: "utf8" })
    : spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });

  if (res.status !== 0 || !res.stdout) {
    return { duration: 0, hasAudio: false, hasVideo: false, audioCodec: null };
  }

  try {
    const data = JSON.parse(res.stdout);
    const audioStream = data.streams?.find((s) => s.codec_type === "audio");
    const videoStream = data.streams?.find((s) => s.codec_type === "video");
    const dur = parseFloat(data.format?.duration || "0");

    return {
      duration: !isNaN(dur) && dur > 0 ? Math.round(dur * 1000) / 1000 : 0,
      hasAudio: Boolean(audioStream),
      hasVideo: Boolean(videoStream),
      audioCodec: audioStream?.codec_name || null,
    };
  } catch {
    return { duration: 0, hasAudio: false, hasVideo: false, audioCodec: null };
  }
}

/**
 * Measures maximum audio peak level in dBFS using FFmpeg volumedetect filter.
 * @param {string} filePath
 * @param {Function} [runner]
 * @returns {number|null} Peak volume in dBFS (e.g. -1.0, -12.4), or null if detection fails.
 */
export function measurePeakVolumeDb(filePath, runner = null) {
  const args = ["-i", filePath, "-af", "volumedetect", "-f", "null", "-"];

  const res = runner
    ? runner(args, { encoding: "utf8" })
    : spawnSync("ffmpeg", args, { encoding: "utf8", windowsHide: true });

  const output = (res.stderr || "") + (res.stdout || "");
  const m = output.match(/max_volume:\s*([-\d.]+)\s*dB/);
  if (m) {
    const val = parseFloat(m[1]);
    if (!isNaN(val)) return val;
  }
  return null;
}

/**
 * Composites background music with video and existing narration via FFmpeg sidechain compression.
 * Enforces strict timeline gating: the output duration is determined by videoDuration / input video,
 * looping BGM if shorter, and truncating if longer.
 *
 * @param {object} params
 * @param {string} params.inputVideoPath - Rendered video file (with or without voiceover audio).
 * @param {string} params.bgmTrackPath - Background music track path (.wav, .mp3, etc.).
 * @param {object} [params.bgmConfig] - Configuration object matching shortsBgmConfig.
 * @param {string} params.outputVideoPath - Target output video path.
 * @param {number} [params.videoDuration] - Desired duration; if omitted, probed from inputVideoPath.
 * @param {Function} [params.runner] - Optional spawnSync runner override for testing.
 * @returns {{ outputVideoPath: string, duration: number, sizeBytes: number }}
 */
export function compositeVideoWithBgm({
  inputVideoPath,
  bgmTrackPath,
  bgmConfig = {},
  outputVideoPath,
  videoDuration = null,
  runner = null,
}) {
  if (!existsSync(inputVideoPath)) {
    throw new AudioProductionError(
      "INPUT_VIDEO_MISSING",
      `Input video "${inputVideoPath}" does not exist.`
    );
  }

  if (!existsSync(bgmTrackPath)) {
    throw new AudioProductionError(
      "BGM_FILE_NOT_FOUND",
      `Background music track "${bgmTrackPath}" not found. Actionable: Ensure the audio asset exists or omit shorts_config.bgm.`
    );
  }

  const probe = probeMediaAudio(inputVideoPath, runner);
  const dur = videoDuration && videoDuration > 0
    ? videoDuration
    : (probe.duration > 0 ? probe.duration : 15.0);

  const filtergraph = buildSidechainDuckingFiltergraph(bgmConfig, {
    hasVoiceover: probe.hasAudio,
    videoDuration: dur,
  });

  const tempOut = `${outputVideoPath}.tmp_bgm.mp4`;
  if (existsSync(tempOut)) {
    try { unlinkSync(tempOut); } catch {}
  }

  const ffmpegArgs = [
    "-v", "error",
    "-y",
    "-i", inputVideoPath,
    "-stream_loop", "-1",
    "-i", bgmTrackPath,
    "-filter_complex", filtergraph,
    "-map", "0:v",
    "-map", "[aout]",
    "-c:v", "copy",
    "-c:a", "aac",
    "-b:a", "192k",
    "-t", dur.toFixed(2),
    tempOut,
  ];

  const res = runner
    ? runner(ffmpegArgs)
    : spawnSync("ffmpeg", ffmpegArgs, {
        encoding: "utf8",
        windowsHide: true,
      });

  if (res.status !== 0) {
    if (existsSync(tempOut)) {
      try { unlinkSync(tempOut); } catch {}
    }
    throw new AudioProductionError(
      "BGM_COMPOSITE_FAILED",
      `FFmpeg BGM audio composite failed (exit ${res.status}):\n${res.stderr || res.stdout}`
    );
  }

  if (!existsSync(tempOut)) {
    throw new AudioProductionError(
      "BGM_COMPOSITE_FAILED",
      `FFmpeg BGM composite completed but "${tempOut}" was not created.`
    );
  }

  const tempStat = statSync(tempOut);
  if (tempStat.size === 0) {
    try { unlinkSync(tempOut); } catch {}
    throw new AudioProductionError(
      "OUTPUT_VIDEO_EMPTY",
      `Composite output video file is 0 bytes.`
    );
  }

  if (existsSync(outputVideoPath) && outputVideoPath !== inputVideoPath) {
    try { unlinkSync(outputVideoPath); } catch {}
  }

  copyFileSync(tempOut, outputVideoPath);
  try { unlinkSync(tempOut); } catch {}

  const finalStat = statSync(outputVideoPath);
  return {
    outputVideoPath,
    duration: dur,
    sizeBytes: finalStat.size,
  };
}
