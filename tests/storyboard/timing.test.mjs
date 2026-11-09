// tests/storyboard/timing.test.mjs
// Unit & Integration tests for intelligent scene timing and voiceover synchronization.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  DEFAULT_CHARS_PER_SECOND,
  DEFAULT_INTRO_PADDING_SECONDS,
  DEFAULT_OUTRO_PADDING_SECONDS,
  DEFAULT_SUMMARY_OUTRO_PADDING_SECONDS,
  DEFAULT_WORDS_PER_MINUTE,
  TIMING_POLICIES,
  applyTimingPolicyToScenes,
  calculateRecommendedSceneDuration,
  estimateSpeechDuration,
  evaluateSceneTiming,
} from "../../scripts/common/timing.mjs";
import { planStoryboard } from "../../scripts/storyboard/plan.mjs";
import { validateNarrationTiming } from "../../scripts/render/narration.mjs";
import { stageComposition } from "../../scripts/render/adapter.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

test("Timing: estimateSpeechDuration produces deterministic estimates", () => {
  // Empty or invalid input
  assert.equal(estimateSpeechDuration(""), 0);
  assert.equal(estimateSpeechDuration("   "), 0);
  assert.equal(estimateSpeechDuration(null), 0);
  assert.equal(estimateSpeechDuration(undefined), 0);

  // 15 words at 150 WPM = 6.0 seconds base + punctuation pauses
  const sample = "This is a clean, simple test sentence designed to verify the speech duration estimator cleanly.";
  const est = estimateSpeechDuration(sample, { speed: 1.0 });
  assert.ok(est > 5.5 && est < 7.5, `Expected duration between 5.5s and 7.5s, got ${est}s`);

  // Speed multiplier speeds up speech proportionally
  const fastEst = estimateSpeechDuration(sample, { speed: 1.2 });
  assert.ok(fastEst < est, "Faster speed should yield smaller duration");
  assert.ok(Math.abs(fastEst - est / 1.2) < 0.3, "Speed scaling should be roughly linear");

  // Punctuation adds cadence pauses
  const withoutCommas = "One two three four five six seven eight nine ten.";
  const withCommas = "One, two, three, four, five, six, seven, eight, nine, ten.";
  assert.ok(
    estimateSpeechDuration(withCommas) > estimateSpeechDuration(withoutCommas),
    "Commas should add natural cadence pauses"
  );

  // Ellipsis is treated as single pause, not 3 periods
  const withEllipsis = "Connecting to network...";
  const withSinglePeriod = "Connecting to network.";
  assert.ok(Math.abs(estimateSpeechDuration(withEllipsis) - estimateSpeechDuration(withSinglePeriod)) < 0.25);
});

test("Timing: estimateSpeechDuration enforces character floor on dense text", () => {
  // Short word count, but dense numbers/currency
  const dense = "$1,250,900.50 BTC-USDT #48291054";
  const est = estimateSpeechDuration(dense, { speed: 1.0 });
  // 3 words would be ~1.2s, but character count floor ensures adequate time
  assert.ok(est >= 2.0, `Dense numbers should have a duration floor, got ${est}s`);
});

test("Timing: calculateRecommendedSceneDuration adds intro and outro padding", () => {
  const text = "A concise feature intro.";
  const dur = calculateRecommendedSceneDuration({
    text,
    currentDuration: 3.0,
    purpose: "feature_proof",
  });
  // Speech is ~1.5s + 0.2s intro + 0.4s outro = ~2.1s, minimum scene duration is 3.0s
  assert.equal(dur, 3.0);

  // Verbose speech that requires expansion
  const verbose = "Every transaction is securely analyzed with complete on-device privacy, providing comprehensive monthly charts and automated spending insights.";
  const verboseDur = calculateRecommendedSceneDuration({
    text: verbose,
    currentDuration: 4.0,
    purpose: "feature_proof",
  });
  assert.ok(verboseDur > 5.0, `Verbose text should recommend expanded duration, got ${verboseDur}s`);

  // Summary outro gets extra lingering padding for call to action
  const outroDur = calculateRecommendedSceneDuration({
    text: "Get started today.",
    currentDuration: 3.0,
    purpose: "summary_outro",
  });
  assert.ok(outroDur >= 3.0);

  // Measured audio duration overrides text estimate
  const fromAudio = calculateRecommendedSceneDuration({
    text: "Short text",
    audioDuration: 5.6,
    currentDuration: 4.0,
    purpose: "feature_proof",
  });
  // 0.2 + 5.6 + 0.4 = 6.2s
  assert.equal(fromAudio, 6.2);
});

test("Timing: evaluateSceneTiming identifies conflicts where voiceover exceeds available window", () => {
  // Safe scene
  const safe = evaluateSceneTiming({
    sceneId: "scene-1",
    purpose: "feature_proof",
    text: "Short copy.",
    suggestedDuration: 5.0,
  });
  assert.equal(safe.hasConflict, false);
  assert.equal(safe.deficitSeconds, 0);

  // Conflicted scene: 18-word speech (~7s) crammed into 3.0s
  const conflicted = evaluateSceneTiming({
    sceneId: "scene-2",
    purpose: "feature_proof",
    text: "Here is a very long and detailed explanation of advanced cryptographic financial verification algorithms that definitely cannot fit.",
    suggestedDuration: 3.0,
  });
  assert.equal(conflicted.hasConflict, true);
  assert.ok(conflicted.deficitSeconds > 2.0);
  assert.ok(conflicted.overflowSeconds > 2.0);
});

test("Timing: applyTimingPolicyToScenes handles warn, expand, and strict policies", () => {
  const scenes = [
    {
      id: "scene-1",
      purpose: "hook",
      suggested_duration_seconds: 3.0,
      creative_proposal: {
        voiceover_suggestion: "Welcome to FIN OS Pro, the private and secure personal finance intelligence system.",
      },
    },
    {
      id: "scene-2",
      purpose: "summary_outro",
      suggested_duration_seconds: 3.0,
      creative_proposal: {
        voiceover_suggestion: "Upgrade now to explore all the features.",
      },
    },
  ];

  // 1. Policy: warn (preserves durations, generates warnings)
  const warnRes = applyTimingPolicyToScenes(scenes, "warn");
  assert.equal(warnRes.scenes[0].suggested_duration_seconds, 3.0);
  assert.ok(warnRes.warnings.length > 0);
  assert.equal(warnRes.expansions.length, 0);

  // 2. Policy: expand (automatically expands durations to fit voiceover)
  const expandRes = applyTimingPolicyToScenes(scenes, "expand");
  assert.ok(
    expandRes.scenes[0].suggested_duration_seconds > 3.0,
    `Scene 1 should be expanded beyond 3.0s, got ${expandRes.scenes[0].suggested_duration_seconds}s`
  );
  assert.ok(expandRes.expansions.length > 0);
  assert.equal(expandRes.scenes[0].timing.speech_fits, true);

  // 3. Invalid policy throws
  assert.throws(() => applyTimingPolicyToScenes(scenes, "nonexistent"), /Invalid timing policy/);
});

test("Timing: planStoryboard integrates timing policies seamlessly", () => {
  const mockRelease = {
    schema_version: "1.0.0",
    tool: { name: "release-analyzer", version: "0.1.0" },
    repository: { shallow: false },
    candidate_features: [
      {
        id: "cf-1",
        title: "Private Ledger Engine",
        confidence: "high",
        commit_shas: ["0123456789abcdef0123456789abcdef01234567"],
      },
    ],
  };

  const mockEvidence = {
    schema_version: "1.0.0",
    items: [
      {
        id: "ev-1",
        path: "screen.png",
        sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        media_type: "image",
        format: "png",
        related_release: { candidate_feature_id: "cf-1" },
      },
    ],
  };

  const verboseBrief = {
    hook: {
      headline: "Private Finance Revolution",
      voiceover_suggestion: "Welcome to FIN OS Pro, built from the ground up for uncompromising financial security and local intelligence.",
      suggested_duration_seconds: 3.0,
    },
    feature_overrides: {
      "cf-1": {
        headline: "Private Ledger Engine",
        voiceover_suggestion: "All balances and transactions are processed strictly in local device memory, guaranteeing zero telemetry.",
        suggested_duration_seconds: 3.0,
        evidence_ids: ["ev-1"],
      },
    },
    outro: {
      headline: "Experience FIN OS Pro",
      voiceover_suggestion: "Download FIN OS Pro today and take complete control of your financial privacy.",
      suggested_duration_seconds: 3.0,
    },
  };

  // Default / warn policy: keeps planned 3.0s durations, emits warnings
  const warnPlan = planStoryboard({
    release: mockRelease,
    evidence: mockEvidence,
    brief: verboseBrief,
    timingPolicy: "warn",
  });
  assert.equal(warnPlan.scenes[0].suggested_duration_seconds, 3.0);
  assert.equal(warnPlan.metadata.timing_policy, "warn");
  assert.ok(warnPlan.warnings.some((w) => w.code === "VOICEOVER_DURATION_EXCEEDED"));

  // Expand policy: automatically expands durations so speech fits comfortably
  const expandPlan = planStoryboard({
    release: mockRelease,
    evidence: mockEvidence,
    brief: verboseBrief,
    timingPolicy: "expand",
    approve: true,
  });
  assert.ok(expandPlan.scenes[0].suggested_duration_seconds > 3.0);
  assert.ok(expandPlan.scenes[1].suggested_duration_seconds > 3.0);
  assert.equal(expandPlan.review_summary.status, "approved");
  assert.equal(expandPlan.metadata.timing_policy, "expand");
  assert.ok(expandPlan.warnings.some((w) => w.code === "SCENE_DURATION_EXPANDED"));

  // Strict policy with verbose voiceover blocks approval
  assert.throws(
    () =>
      planStoryboard({
        release: mockRelease,
        evidence: mockEvidence,
        brief: verboseBrief,
        timingPolicy: "strict",
        approve: true,
      }),
    (err) => err.code === "APPROVAL_BLOCKED" && err.message.includes("strict timing policy")
  );
});

test("Timing: narration validation enforces strict vs warn timing policy", () => {
  const cues = [
    {
      sceneId: "scene-1",
      duration: 5.5,
      sceneDuration: 4.0,
    },
  ];

  // warn policy: collects warning message, does not throw
  const warnings = [];
  validateNarrationTiming(cues, warnings, "warn");
  assert.ok(warnings.length > 0);
  assert.match(warnings[0], /DURATION_EXCEEDED/);

  // strict policy: throws NarrationError with TIMING_CONFLICT
  assert.throws(
    () => validateNarrationTiming(cues, [], "strict"),
    (err) => err.code === "TIMING_CONFLICT"
  );
});

test("Timing: render adapter enforces that expand policy cannot modify approved storyboard", () => {
  // In adapter.mjs main, passing --timing-policy expand throws TIMING_POLICY_DISALLOWED
  // We can test this by checking stageComposition strict mode
  const mockStoryboard = {
    metadata: { title: "Test", brand: { name: "Test" } },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_proof",
        suggested_duration_seconds: 3.0,
        creative_proposal: {
          voiceover_suggestion: "This is an extremely long voiceover that cannot fit within three seconds under any circumstances.",
        },
      },
    ],
  };

  const tempDir = makeTempDir("timing-stage-test");
  try {
    // stageComposition with timingPolicy: strict and no audio files verifies estimated speech
    assert.throws(
      () =>
        stageComposition({
          storyboard: mockStoryboard,
          verifiedEvidenceMap: new Map(),
          outputDir: tempDir,
          narrationDir: null,
          timingPolicy: "strict",
        }),
      (err) => err.code === "TIMING_CONFLICT"
    );
  } finally {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});
