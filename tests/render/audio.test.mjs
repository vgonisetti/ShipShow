// tests/render/audio.test.mjs
// Phase 13.5: Audio production subsystem, sidechain ducking, volume controls,
// fade envelopes, loudness bounds, and duration validation.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  AudioProductionError,
  DEFAULT_SHORTS_BGM_CONFIG,
  normalizeBgmConfig,
  buildSidechainDuckingFiltergraph,
  probeMediaAudio,
  measurePeakVolumeDb,
  compositeVideoWithBgm,
} from "../../scripts/render/audio.mjs";
import { validateShortsConfig } from "../../scripts/render/presentation.mjs";
import { renderAndValidateVideo } from "../../scripts/render/adapter.mjs";

function makeTempDir(prefix = "shipshow-audio-test-") {
  return path.join(os.tmpdir(), `${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
}

test("Phase 13.5: normalizeBgmConfig applies deterministic defaults for all independent controls", () => {
  const normEmpty = normalizeBgmConfig({});
  assert.equal(normEmpty.track, null);
  assert.equal(normEmpty.base_volume, 0.35);
  assert.equal(normEmpty.ducking_threshold, 0.08);
  assert.equal(normEmpty.ducking_ratio, 6.0);
  assert.equal(normEmpty.attack_ms, 50);
  assert.equal(normEmpty.release_ms, 350);
  assert.equal(normEmpty.fade_in_seconds, 0.5);
  assert.equal(normEmpty.fade_out_seconds, 1.5);
  assert.equal(normEmpty.narration_volume, 1.0);

  const custom = normalizeBgmConfig({
    track: "audio/track.wav",
    base_volume: 0.2,
    ducking_threshold: 0.12,
    ducking_ratio: 8.0,
    attack_ms: 25,
    release_ms: 400,
    fade_in_seconds: 1.0,
    fade_out_seconds: 2.0,
    narration_volume: 1.2,
  });
  assert.equal(custom.track, "audio/track.wav");
  assert.equal(custom.base_volume, 0.2);
  assert.equal(custom.ducking_threshold, 0.12);
  assert.equal(custom.ducking_ratio, 8.0);
  assert.equal(custom.attack_ms, 25);
  assert.equal(custom.release_ms, 400);
  assert.equal(custom.fade_in_seconds, 1.0);
  assert.equal(custom.fade_out_seconds, 2.0);
  assert.equal(custom.narration_volume, 1.2);
});

test("Phase 13.5: validateShortsConfig validates all independent BGM audio controls", () => {
  // Valid config
  assert.doesNotThrow(() => {
    validateShortsConfig({
      platform_profile: "youtube_shorts",
      bgm: {
        track: "assets/audio/ambient_subtle.wav",
        base_volume: 0.3,
        ducking_threshold: 0.1,
        ducking_ratio: 5,
        attack_ms: 40,
        release_ms: 300,
        fade_in_seconds: 0.5,
        fade_out_seconds: 1.0,
        narration_volume: 1.1,
      },
    });
  });

  // Out of range base_volume (> 1.0)
  assert.throws(
    () => validateShortsConfig({ bgm: { base_volume: 1.5 } }),
    /bgm\.base_volume must be a number between 0 and 1\.0/
  );

  // Negative base_volume (< 0)
  assert.throws(
    () => validateShortsConfig({ bgm: { base_volume: -0.1 } }),
    /bgm\.base_volume must be a number between 0 and 1\.0/
  );

  // Invalid ducking_ratio (< 1)
  assert.throws(
    () => validateShortsConfig({ bgm: { ducking_ratio: 0.5 } }),
    /bgm\.ducking_ratio must be a number >= 1/
  );

  // Invalid attack_ms (< 0)
  assert.throws(
    () => validateShortsConfig({ bgm: { attack_ms: -10 } }),
    /bgm\.attack_ms must be a non-negative number/
  );

  // Invalid release_ms (< 0)
  assert.throws(
    () => validateShortsConfig({ bgm: { release_ms: -50 } }),
    /bgm\.release_ms must be a non-negative number/
  );

  // Invalid fade_in_seconds (< 0)
  assert.throws(
    () => validateShortsConfig({ bgm: { fade_in_seconds: -1 } }),
    /bgm\.fade_in_seconds must be a non-negative number/
  );

  // Invalid narration_volume (< 0)
  assert.throws(
    () => validateShortsConfig({ bgm: { narration_volume: -0.5 } }),
    /bgm\.narration_volume must be a non-negative number/
  );
});

test("Phase 13.5: buildSidechainDuckingFiltergraph produces deterministic FFmpeg filter with voiceover", () => {
  const filter = buildSidechainDuckingFiltergraph(
    {
      base_volume: 0.3,
      ducking_threshold: 0.09,
      ducking_ratio: 5.5,
      attack_ms: 60,
      release_ms: 320,
      fade_in_seconds: 0.75,
      fade_out_seconds: 2.0,
      narration_volume: 1.1,
    },
    { hasVoiceover: true, videoDuration: 20.0 }
  );

  assert.match(filter, /\[1:a\]volume=0\.300\[bgm_base\]/);
  assert.match(filter, /sidechaincompress=threshold=0\.09:ratio=5\.5:attack=60:release=320\[bgm_ducked\]/);
  assert.match(filter, /afade=t=in:st=0:d=0\.75,afade=t=out:st=18\.00:d=2\[bgm_faded\]/);
  assert.match(filter, /\[0:a\]volume=1\.100\[voice_norm\]/);
  assert.match(filter, /amix=inputs=2:duration=first:normalize=0\[mixed\]/);
  assert.match(filter, /alimiter=limit=0\.891/);
});

test("Phase 13.5: buildSidechainDuckingFiltergraph handles voiceover-free (silent) video", () => {
  const filter = buildSidechainDuckingFiltergraph(
    { base_volume: 0.4, fade_in_seconds: 1.0, fade_out_seconds: 1.5 },
    { hasVoiceover: false, videoDuration: 10.0 }
  );

  assert.match(filter, /\[1:a\]volume=0\.400\[bgm_base\]/);
  assert.match(filter, /afade=t=in:st=0:d=1,afade=t=out:st=8\.50:d=1\.5\[bgm_faded\]/);
  assert.doesNotMatch(filter, /sidechaincompress/);
  assert.doesNotMatch(filter, /amix/);
  assert.match(filter, /alimiter=limit=0\.891/);
});

test("Phase 13.5: probeMediaAudio accurately inspects duration and media streams", () => {
  const tmpDir = makeTempDir("probe-test-");
  try {
    mkdirSync(tmpDir, { recursive: true });
    const audioFile = path.join(tmpDir, "test_audio.wav");

    // Generate 2.5s test tone
    const res = spawnSync("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2.5",
      audioFile,
    ], { encoding: "utf8", windowsHide: true });
    assert.equal(res.status, 0);

    const probe = probeMediaAudio(audioFile);
    assert.equal(probe.hasAudio, true);
    assert.equal(probe.hasVideo, false);
    assert.ok(Math.abs(probe.duration - 2.5) < 0.1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 13.5: compositeVideoWithBgm loops short BGM and gates output to exact video duration", () => {
  const tmpDir = makeTempDir("composite-test-");
  try {
    mkdirSync(tmpDir, { recursive: true });
    const videoFile = path.join(tmpDir, "input_vid.mp4");
    const bgmFile = path.join(tmpDir, "short_bgm.wav");
    const outFile = path.join(tmpDir, "output_composite.mp4");

    // Generate 4s test video with 440Hz narration tone
    const vRes = spawnSync("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=duration=4:size=320x240:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
      "-c:v", "libx264", "-c:a", "aac",
      videoFile,
    ], { encoding: "utf8", windowsHide: true });
    assert.equal(vRes.status, 0);

    // Generate 1.2s short BGM tone (must loop to cover 4s video)
    const bRes = spawnSync("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=220:duration=1.2",
      bgmFile,
    ], { encoding: "utf8", windowsHide: true });
    assert.equal(bRes.status, 0);

    const result = compositeVideoWithBgm({
      inputVideoPath: videoFile,
      bgmTrackPath: bgmFile,
      bgmConfig: {
        base_volume: 0.3,
        ducking_threshold: 0.08,
        ducking_ratio: 6.0,
        fade_in_seconds: 0.5,
        fade_out_seconds: 1.0,
      },
      outputVideoPath: outFile,
      videoDuration: 4.0,
    });

    assert.equal(result.outputVideoPath, outFile);
    assert.ok(result.sizeBytes > 1000);

    // Verify probe properties
    const probe = probeMediaAudio(outFile);
    assert.equal(probe.hasAudio, true);
    assert.equal(probe.hasVideo, true);
    assert.ok(Math.abs(probe.duration - 4.0) < 0.1, `Duration ${probe.duration}s should match 4.0s`);

    // Acceptance Gate 5: verify audio does not clip (peak <= -1.0 dBFS)
    const peakDb = measurePeakVolumeDb(outFile);
    assert.ok(peakDb !== null, "Peak volume must be measurable");
    assert.ok(peakDb <= -1.0, `Peak volume (${peakDb} dBFS) must be <= -1.0 dBFS`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 13.5: compositeVideoWithBgm fails safely when input files are missing", () => {
  const tmpDir = makeTempDir("missing-err-");
  try {
    mkdirSync(tmpDir, { recursive: true });
    const nonExistentVid = path.join(tmpDir, "none.mp4");
    const nonExistentBgm = path.join(tmpDir, "none.wav");
    const out = path.join(tmpDir, "out.mp4");

    assert.throws(
      () => compositeVideoWithBgm({
        inputVideoPath: nonExistentVid,
        bgmTrackPath: nonExistentBgm,
        outputVideoPath: out,
      }),
      (err) => err instanceof AudioProductionError && err.code === "INPUT_VIDEO_MISSING"
    );

    // Create a dummy video file to test missing BGM
    writeFileSync(nonExistentVid, Buffer.from("dummy video content"));
    assert.throws(
      () => compositeVideoWithBgm({
        inputVideoPath: nonExistentVid,
        bgmTrackPath: nonExistentBgm,
        outputVideoPath: out,
      }),
      (err) => err instanceof AudioProductionError && err.code === "BGM_FILE_NOT_FOUND" && err.message.includes("Actionable")
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 13.5: renderAndValidateVideo handles BGM ducking pass and respects missing tracks", () => {
  const tmpDir = makeTempDir("adapter-bgm-test-");
  try {
    mkdirSync(tmpDir, { recursive: true });
    const compDir = path.join(tmpDir, "composition");
    mkdirSync(compDir, { recursive: true });

    // Video output created by hyperframes (shipshow.mp4 with legacy brag.mp4 alias)
    const fakeVideoOutput = path.join(tmpDir, "shipshow.mp4");
    const legacyVideoOutput = path.join(tmpDir, "brag.mp4");

    // Case 1: Storyboard specifies non-existent BGM track -> throws BGM_FILE_NOT_FOUND
    const storyboardMissingBgm = {
      metadata: {
        shorts_config: {
          bgm: {
            track: "non_existent_lofi.wav",
          },
        },
      },
    };

    assert.throws(
      () => renderAndValidateVideo({
        compDir,
        outputDir: tmpDir,
        durationExpected: 5,
        runner: () => {
          writeFileSync(fakeVideoOutput, Buffer.from("fake mp4 content > 0"));
          return { status: 0 };
        },
        storyboard: storyboardMissingBgm,
      }),
      (err) => err.code === "BGM_FILE_NOT_FOUND" && err.message.includes("non_existent_lofi.wav")
    );

    // Case 2: Storyboard without BGM -> skips BGM pass cleanly
    const storyboardNoBgm = {
      metadata: {
        format: "9:16",
      },
    };

    const res = renderAndValidateVideo({
      compDir,
      outputDir: tmpDir,
      durationExpected: 5,
      runner: () => {
        writeFileSync(fakeVideoOutput, Buffer.from("valid video file"));
        return { status: 0 };
      },
      storyboard: storyboardNoBgm,
    });
    assert.equal(res.videoOutput, fakeVideoOutput);
    assert.ok(existsSync(legacyVideoOutput));
    assert.ok(res.sizeBytes > 0);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 13.5: Bundled ambient track exists, is valid audio, and has documented licensing", () => {
  const assetPath = path.resolve("assets/audio/ambient_subtle.wav");
  const licensePath = path.resolve("assets/audio/LICENSE.md");

  assert.equal(existsSync(assetPath), true, "Bundled ambient track must exist at assets/audio/ambient_subtle.wav");
  assert.equal(existsSync(licensePath), true, "Bundled audio LICENSE.md must exist");

  const licenseContent = readFileSync(licensePath, "utf8");
  assert.match(licenseContent, /CC0 1\.0 Universal/i);
  assert.match(licenseContent, /ambient_subtle\.wav/);

  const probe = probeMediaAudio(assetPath);
  assert.equal(probe.hasAudio, true, "Bundled track must contain an audio stream");
  assert.ok(probe.duration >= 4.0, "Bundled track must have positive duration");
});
