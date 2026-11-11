// tests/orchestration/phase13-shorts-acceptance.test.mjs
// Phase 13.6: Five Acceptance Gates for Faceless Shorts Extension (v0.2.0)
//
// Gates:
//   Gate 1: Existing 16:9 output remains unchanged unless explicitly configured otherwise.
//   Gate 2: Existing 9:16 rendering remains backward-compatible without regression.
//   Gate 3: No caption or visual may introduce an unsupported factual claim.
//   Gate 4: Modifying any signed Shorts configuration or rendering-critical caption data invalidates approval.
//   Gate 5: Audio and video remain synchronized, with no unexpected truncation, clipping or excessive loudness.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  computeApprovalSignature,
  verifyApprovalSignature,
  deriveApprovalBlockers,
} from "../../scripts/common/utils.mjs";
import {
  generateHyperframesIndexHtml,
  stageComposition,
  validateReadinessGate,
} from "../../scripts/render/adapter.mjs";
import {
  compositeVideoWithBgm,
  measurePeakVolumeDb,
  probeMediaAudio,
} from "../../scripts/render/audio.mjs";
import { generateSpeechCuesForStoryboard } from "../../scripts/render/alignment.mjs";

function makeTempDir(prefix = "shipshow-accept-") {
  return path.join(os.tmpdir(), `${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
}

function baseEvidenceManifest() {
  return {
    schema_version: "1.0.0",
    generated_at: "2026-10-18T20:00:00.000Z",
    evidence: [],
  };
}

// ─── Gate 1: Existing 16:9 Output Unchanged ──────────────────────────────────

test("Acceptance Gate 1: Existing 16:9 output remains unchanged unless configured otherwise", () => {
  const sb16x9 = {
    schema_version: "1.0.0",
    tool: { name: "shipshow", version: "0.2.0" },
    metadata: {
      title: "16:9 Baseline Release",
      target_duration_seconds: 10,
      estimated_duration_seconds: 10,
      tone: "technical",
      format: "16:9",
      brand: { name: "DevPulse", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: "2026-10-18T20:00:00.000Z",
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 10,
        visual_source: "title_card",
        creative_proposal: {
          headline: "Cloud-Native Microservices",
          visual_treatment: "bold_typography",
          motion_style: "subtle_drift",
          voiceover_suggestion: "Deploy scalable systems with ease.",
        },
      },
    ],
  };

  const html = generateHyperframesIndexHtml(sb16x9, new Map());

  // Must have 1920x1080 canvas
  assert.match(html, /data-width="1920"/);
  assert.match(html, /data-height="1080"/);

  // Must NOT have safe-zone wrapper or caption overlay container element
  assert.doesNotMatch(html, /class="has-safe-zone"/);
  assert.doesNotMatch(html, /<div class="[^"]*caption-container/);
  assert.doesNotMatch(html, /--safe-top:\s*\d+px/);
});

// ─── Gate 2: Existing 9:16 Backward-Compatibility ────────────────────────────

test("Acceptance Gate 2: Existing 9:16 rendering remains backward-compatible without regression", () => {
  const sb9x16Legacy = {
    schema_version: "1.0.0",
    tool: { name: "shipshow", version: "0.2.0" },
    metadata: {
      title: "Legacy 9:16 Release",
      target_duration_seconds: 8,
      estimated_duration_seconds: 8,
      tone: "technical",
      format: "9:16",
      brand: { name: "DevPulse", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: "2026-10-18T20:00:00.000Z",
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 8,
        visual_source: "title_card",
        creative_proposal: {
          headline: "Mobile First Architecture",
          visual_treatment: "bold_typography",
          motion_style: "subtle_drift",
          voiceover_suggestion: "Built for mobile performance.",
        },
      },
    ],
  };

  const html = generateHyperframesIndexHtml(sb9x16Legacy, new Map());

  // 1080x1920 portrait dimensions
  assert.match(html, /data-width="1080"/);
  assert.match(html, /data-height="1920"/);

  // When shorts_config is omitted, safe_zone is null -> no safe-zone container
  assert.doesNotMatch(html, /class="has-safe-zone"/);
  assert.doesNotMatch(html, /<div class="[^"]*caption-container/);
});

// ─── Gate 3: No Caption or Visual May Introduce Unsupported Claims ───────────

test("Acceptance Gate 3: Captions are grounded strictly in approved claims and voiceover", () => {
  const sbWithClaims = {
    schema_version: "1.0.0",
    tool: { name: "shipshow", version: "0.2.0" },
    metadata: {
      title: "Grounded Shorts Release",
      target_duration_seconds: 6,
      estimated_duration_seconds: 6,
      tone: "energetic",
      format: "9:16",
      brand: { name: "DevPulse", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
      shorts_config: {
        platform_profile: "youtube_shorts",
        caption_style: "kinetic_pop",
        caption_position: "center",
      },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: "2026-10-18T20:00:00.000Z",
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_proof",
        suggested_duration_seconds: 6,
        visual_source: "evidence_render",
        evidence_refs: [{ evidence_id: "ev-1", relation_type: "primary_proof", sha256: "0".repeat(64) }],
        claims: [
          {
            claim_id: "claim-latency",
            text: "Reduces response time by 45%.",
            source_type: "benchmark_result",
            source_ref: "benchmark.json#/latency",
            is_grounded: true,
          },
        ],
        creative_proposal: {
          headline: "45% Lower Latency",
          visual_treatment: "split_view",
          motion_style: "linear_scrub",
          voiceover_suggestion: "Reduces response time by forty five percent.",
        },
      },
    ],
  };

  // 1. Generate speech cues from approved voiceover
  const manifest = generateSpeechCuesForStoryboard(sbWithClaims);
  const cues = manifest.scenes["scene-1"];
  assert.ok(cues && cues.length > 0, "Scene 1 should have generated cues");
  for (const cue of cues) {
    assert.deepEqual(cue.claim_ids, ["claim-latency"]);
    assert.equal(cue.alignment_method, "approximate_syllable");
  }

  // 2. Render HTML and verify data attributes
  const html = generateHyperframesIndexHtml(sbWithClaims, new Map());
  assert.match(html, /data-claim-ids="claim-latency"/);
  assert.match(html, /data-alignment="approximate_syllable"/);

  // 3. Attempting to introduce an unsupported/ungrounded claim ID blocks approval
  const ungroundedSb = JSON.parse(JSON.stringify(sbWithClaims));
  ungroundedSb.scenes[0].caption_cues[0].claim_ids = ["claim-hallucinated-10x"];
  const blockers = deriveApprovalBlockers(ungroundedSb);
  assert.ok(
    blockers.some((b) => b.includes("references ungrounded or non-existent claim")),
    "Ungrounded claim reference in captions must generate an approval blocker"
  );
});

// ─── Gate 4: Tamper Invalidation on Shorts Config & Captions ──────────────────

test("Acceptance Gate 4: Modifying signed Shorts config or caption cues invalidates approval seal", () => {
  const signingKey = "feedbeefcafebabe11223344556677889900aabbccddeeff0011223344556677";

  const approvedSb = {
    schema_version: "1.0.0",
    tool: { name: "shipshow", version: "0.2.0" },
    metadata: {
      title: "Approved Shorts Storyboard",
      target_duration_seconds: 15,
      estimated_duration_seconds: 15,
      tone: "energetic",
      format: "9:16",
      brand: { name: "DevPulse", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
      shorts_config: {
        platform_profile: "tiktok",
        caption_style: "kinetic_pop",
        caption_position: "lower_third",
        bgm: {
          track: "assets/audio/ambient_subtle.wav",
          base_volume: 0.35,
          ducking_threshold: 0.08,
          ducking_ratio: 6.0,
        },
      },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: "2026-10-18T21:00:00.000Z",
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 15,
        visual_source: "title_card",
        creative_proposal: {
          headline: "Production Velocity",
          visual_treatment: "bold_typography",
          motion_style: "subtle_drift",
          voiceover_suggestion: "Ship faster with zero compromises.",
        },
        caption_cues: [
          { text: "Ship", start: 0.0, end: 0.4, alignment_method: "approximate_syllable", segment_id: "seg_1" },
          { text: "faster", start: 0.4, end: 0.9, alignment_method: "approximate_syllable", segment_id: "seg_1" },
        ],
      },
    ],
  };

  // Compute valid cryptographic seal
  const sig = computeApprovalSignature(approvedSb, { key: signingKey });
  approvedSb.review_summary.approval_signature = sig;
  assert.equal(verifyApprovalSignature(approvedSb, { key: signingKey }), true);

  // Tamper 1: modify platform_profile post-approval
  const tamperProfile = JSON.parse(JSON.stringify(approvedSb));
  tamperProfile.metadata.shorts_config.platform_profile = "instagram_reels";
  assert.equal(verifyApprovalSignature(tamperProfile, { key: signingKey }), false);

  // Tamper 2: modify ducking_ratio post-approval
  const tamperDucking = JSON.parse(JSON.stringify(approvedSb));
  tamperDucking.metadata.shorts_config.bgm.ducking_ratio = 2.0;
  assert.equal(verifyApprovalSignature(tamperDucking, { key: signingKey }), false);

  // Tamper 3: modify caption text post-approval
  const tamperText = JSON.parse(JSON.stringify(approvedSb));
  tamperText.scenes[0].caption_cues[1].text = "1000x faster";
  assert.equal(verifyApprovalSignature(tamperText, { key: signingKey }), false);

  // Tamper 4: modify caption timestamp post-approval
  const tamperTiming = JSON.parse(JSON.stringify(approvedSb));
  tamperTiming.scenes[0].caption_cues[1].start = 1.2;
  assert.equal(verifyApprovalSignature(tamperTiming, { key: signingKey }), false);
});

// ─── Gate 5: Audio/Video Sync, Timeline Clamping & Loudness Ceiling ────────────

test("Acceptance Gate 5: Audio and video remain synchronized; duration is strictly clamped; audio does not clip", () => {
  const tmpDir = makeTempDir("accept-gate5-");
  try {
    mkdirSync(tmpDir, { recursive: true });
    const videoFile = path.join(tmpDir, "gate5_vid.mp4");
    const bgmFile = path.join(tmpDir, "gate5_bgm.wav");
    const outFile = path.join(tmpDir, "gate5_out.mp4");

    // Generate 3.0s synthetic portrait video with 440Hz voiceover
    const vRes = spawnSync("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=duration=3.0:size=270x480:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3.0",
      "-c:v", "libx264", "-c:a", "aac",
      videoFile,
    ], { encoding: "utf8", windowsHide: true });
    assert.equal(vRes.status, 0);

    // Generate 10.0s long BGM file (must be truncated to exact 3.0s timeline)
    const bRes = spawnSync("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=220:duration=10.0",
      bgmFile,
    ], { encoding: "utf8", windowsHide: true });
    assert.equal(bRes.status, 0);

    const result = compositeVideoWithBgm({
      inputVideoPath: videoFile,
      bgmTrackPath: bgmFile,
      bgmConfig: {
        base_volume: 0.35,
        ducking_threshold: 0.08,
        ducking_ratio: 6.0,
        fade_in_seconds: 0.5,
        fade_out_seconds: 1.0,
      },
      outputVideoPath: outFile,
      videoDuration: 3.0,
    });

    assert.equal(result.outputVideoPath, outFile);

    // 1. A/V Sync and exact timeline duration
    const probe = probeMediaAudio(outFile);
    assert.equal(probe.hasAudio, true, "Composite must have an audio stream");
    assert.equal(probe.hasVideo, true, "Composite must have a video stream");
    assert.ok(Math.abs(probe.duration - 3.0) < 0.1, `Output duration (${probe.duration}s) must match 3.0s`);

    // 2. Peak loudness ceiling: must not clip (peak <= -1.0 dBFS)
    const peakDb = measurePeakVolumeDb(outFile);
    assert.ok(peakDb !== null, "Peak volume must be measurable");
    assert.ok(peakDb <= -1.0, `Peak volume (${peakDb} dBFS) must be <= -1.0 dBFS to prevent clipping`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
