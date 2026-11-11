// tests/render/narration.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  extractStoryboardNarration,
  checkExistingNarrationCues,
  getAvailableTtsEngine,
  validateNarrationTiming,
  synthesizeVoiceover,
  NarrationError,
  main as runVoiceoverMain,
  countSyllables,
  segmentWordIndices,
  alignSpeechApproximateSyllable,
  alignSpeech,
  generateSpeechCuesForStoryboard,
} from "../../scripts/render/narration.mjs";
import { validate } from "../helpers/validate-schema.mjs";
import { STORYBOARD_SCHEMA } from "../helpers/cli.mjs";
import { stageComposition } from "../../scripts/render/adapter.mjs";
import { routeCommand } from "../../bin/shipshow.mjs";

test("Narration: extracts cues from arbitrary valid storyboard", () => {
  const storyboard = {
    metadata: { title: "Arbitrary Project" },
    scenes: [
      {
        id: "scene-1",
        suggested_duration_seconds: 4.5,
        creative_proposal: {
          headline: "Welcome",
          voiceover_suggestion: "Welcome to the next generation platform.",
        },
      },
      {
        id: "scene-2",
        suggested_duration_seconds: 6.0,
        creative_proposal: {
          headline: "Deep Dive",
          voiceover_suggestion: "Analyze complex workflows in real time.",
        },
      },
    ],
  };

  const cues = extractStoryboardNarration(storyboard);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].sceneId, "scene-1");
  assert.equal(cues[0].text, "Welcome to the next generation platform.");
  assert.equal(cues[0].fileName, "scene-1.wav");
  assert.equal(cues[0].sceneDuration, 4.5);

  assert.equal(cues[1].sceneId, "scene-2");
  assert.equal(cues[1].text, "Analyze complex workflows in real time.");
  assert.equal(cues[1].fileName, "scene-2.wav");
  assert.equal(cues[1].sceneDuration, 6.0);
});

test("Narration: rejects invalid, missing, or empty voiceover text with actionable errors", () => {
  // 1. Not an object
  assert.throws(
    () => extractStoryboardNarration(null),
    (err) => err instanceof NarrationError && err.code === "INVALID_STORYBOARD"
  );

  // 2. Empty scenes
  assert.throws(
    () => extractStoryboardNarration({ scenes: [] }),
    (err) => err instanceof NarrationError && err.code === "EMPTY_SCENES"
  );

  // 3. Missing creative_proposal
  assert.throws(
    () => extractStoryboardNarration({
      scenes: [{ id: "scene-1", suggested_duration_seconds: 3 }],
    }),
    (err) => err instanceof NarrationError && err.code === "MISSING_CREATIVE_PROPOSAL"
  );

  // 4. Missing voiceover_suggestion (null)
  assert.throws(
    () => extractStoryboardNarration({
      scenes: [
        {
          id: "scene-1",
          suggested_duration_seconds: 3,
          creative_proposal: { voiceover_suggestion: null },
        },
      ],
    }),
    (err) => err instanceof NarrationError && err.code === "MISSING_VOICEOVER" && err.message.includes("--no-audio")
  );

  // 5. Empty string or whitespace
  assert.throws(
    () => extractStoryboardNarration({
      scenes: [
        {
          id: "scene-1",
          suggested_duration_seconds: 3,
          creative_proposal: { voiceover_suggestion: "   \n\t  " },
        },
      ],
    }),
    (err) => err instanceof NarrationError && err.code === "MISSING_VOICEOVER"
  );
});

test("Narration: stable cue naming and scene matching", () => {
  const storyboard = {
    scenes: [
      { id: "scene-1", suggested_duration_seconds: 3, creative_proposal: { voiceover_suggestion: "Intro" } },
      { id: "scene-2", suggested_duration_seconds: 4, creative_proposal: { voiceover_suggestion: "Middle" } },
      { id: "scene-3", suggested_duration_seconds: 5, creative_proposal: { voiceover_suggestion: "End" } },
    ],
  };

  const cues = extractStoryboardNarration(storyboard);
  const expectedFiles = ["scene-1.wav", "scene-2.wav", "scene-3.wav"];
  assert.deepEqual(cues.map((c) => c.fileName), expectedFiles);
  assert.deepEqual(cues.map((c) => c.sceneId), ["scene-1", "scene-2", "scene-3"]);
});

test("Narration: emits warning for overlong cues exceeding scene duration window", () => {
  const cues = [
    { sceneId: "scene-1", sceneDuration: 3.0, duration: 4.25 },
    { sceneId: "scene-2", sceneDuration: 5.0, duration: 3.80 },
  ];

  const warnings = [];
  validateNarrationTiming(cues, warnings);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /DURATION_EXCEEDED/);
  assert.match(warnings[0], /scene-1/);
  assert.match(warnings[0], /4\.25s/);
  assert.match(warnings[0], /3\.00s/);
});

test("Narration: checkExistingNarrationCues recognizes cached audio and avoids re-synthesis", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-cache-test-"));
  try {
    const cues = [
      { sceneId: "scene-1", fileName: "scene-1.wav", sceneDuration: 3.0 },
      { sceneId: "scene-2", fileName: "scene-2.wav", sceneDuration: 4.0 },
    ];

    // Initially files don't exist
    const check1 = checkExistingNarrationCues(tmpDir, cues);
    assert.equal(check1.allExist, false);

    // Create fake audio files > 100 bytes
    fs.writeFileSync(path.join(tmpDir, "scene-1.wav"), Buffer.alloc(500, 0));
    fs.writeFileSync(path.join(tmpDir, "scene-2.wav"), Buffer.alloc(500, 0));

    const check2 = checkExistingNarrationCues(tmpDir, cues);
    assert.equal(check2.allExist, true);
    assert.equal(check2.cues.size, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Narration: handles unavailable TTS engine with actionable error", () => {
  const fakeProjectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-fake-root-"));
  try {
    const available = getAvailableTtsEngine(fakeProjectRoot, () => ({ status: 1, stdout: "" }));
    // If not on Windows or fake root has no models, engine should be null or sapi
    if (process.platform !== "win32") {
      assert.equal(available.engine, null);
    }

    const sb = {
      scenes: [
        { id: "scene-1", suggested_duration_seconds: 3, creative_proposal: { voiceover_suggestion: "Hi" } },
      ],
    };

    assert.throws(
      () => synthesizeVoiceover({
        storyboard: sb,
        outputDir: path.join(fakeProjectRoot, "narration"),
        engine: "kokoro",
        projectRoot: fakeProjectRoot,
      }),
      (err) => err instanceof NarrationError && err.code === "TTS_UNAVAILABLE" && err.message.includes(".venv_tts")
    );
  } finally {
    fs.rmSync(fakeProjectRoot, { recursive: true, force: true });
  }
});

test("Narration: CLI routing and error handling for voiceover command", () => {
  // Test missing storyboard
  const exitCode1 = routeCommand(["voiceover"]);
  assert.equal(exitCode1, 2);

  // Test non-existent storyboard
  const exitCode2 = routeCommand(["voiceover", "--storyboard", "does_not_exist_12345.json"]);
  assert.equal(exitCode2, 3);
});

test("Narration: silent rendering (--no-audio) stages composition with zero audio elements", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-silent-test-"));
  try {
    const storyboard = {
      metadata: {
        title: "Silent Test",
        format: "9:16",
        brand: { name: "SilentApp" },
      },
      scenes: [
        {
          id: "scene-1",
          purpose: "hook",
          suggested_duration_seconds: 3,
          visual_source: "motion_graphic",
          creative_proposal: {
            headline: "Silent Hook",
            on_screen_text: ["Silent"],
            voiceover_suggestion: "This should not play.",
            visual_treatment: "Card",
            motion_style: "Fade",
          },
        },
      ],
    };

    // Staging without narrationDir (silent mode)
    const staged = stageComposition({
      storyboard,
      verifiedEvidenceMap: new Map(),
      outputDir: tmpDir,
      narrationDir: null,
    });

    const indexHtml = fs.readFileSync(path.join(tmpDir, "composition", "index.html"), "utf8");
    assert.doesNotMatch(indexHtml, /<audio/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 13.3: countSyllables accurately counts phonetic syllables across varied vocabulary", () => {
  assert.equal(countSyllables("ship"), 1);
  assert.equal(countSyllables("fast"), 1);
  assert.equal(countSyllables("engine"), 2);
  assert.equal(countSyllables("software"), 2);
  assert.equal(countSyllables("release"), 2);
  assert.equal(countSyllables("database"), 3);
  assert.equal(countSyllables("analytics"), 4);
  assert.equal(countSyllables("architecture"), 4);
  assert.ok(countSyllables("50000") >= 2);
});

test("Phase 13.3: segmentWordIndices groups words into 2-4 word readable clusters and honors punctuation", () => {
  const words = ["We", "just", "released", "a", "brand", "new", "query", "engine."];
  const ranges = segmentWordIndices(words, { minWords: 2, maxWords: 4 });

  assert.ok(ranges.length >= 2);
  for (const [start, end] of ranges) {
    const wordCount = end - start + 1;
    assert.ok(wordCount >= 1 && wordCount <= 4, `Word count ${wordCount} must be between 1 and 4`);
  }

  // Punctuation break test
  const sentences = ["Fast", "speed.", "Built", "for", "cloud", "developers."];
  const sentenceRanges = segmentWordIndices(sentences, { minWords: 2, maxWords: 4 });
  // "Fast speed." should be segment 1 because of the period
  assert.deepEqual(sentenceRanges[0], [0, 1]);
});

test("Phase 13.3: alignSpeech explicitly labels approximate_syllable vs measured alignment method", () => {
  const text = "ShipShow generates verified release videos.";
  const dur = 3.0;

  // 1. Fallback / Syllable path (unmeasured)
  const approxCues = alignSpeech({
    text,
    audioDuration: dur,
  });

  assert.equal(approxCues.length, 5);
  for (const cue of approxCues) {
    assert.equal(cue.alignment_method, "approximate_syllable");
    assert.ok(cue.start >= 0, `cue.start (${cue.start}) >= 0`);
    assert.ok(cue.end > cue.start, `cue.end (${cue.end}) > cue.start (${cue.start})`);
    assert.ok(cue.end <= dur, `cue.end (${cue.end}) <= dur (${dur})`);
    assert.ok(cue.segment_id.startsWith("seg-"));
  }

  // Monotonicity check
  for (let i = 0; i < approxCues.length - 1; i++) {
    assert.ok(
      approxCues[i].start <= approxCues[i + 1].start,
      `Cue ${i} start <= Cue ${i + 1} start`
    );
  }

  // 2. Measured path (e.g. from neural TTS forced alignment)
  const measuredWordTimings = [
    { text: "ShipShow", start: 0.12, end: 0.65 },
    { text: "generates", start: 0.70, end: 1.25 },
    { text: "verified", start: 1.30, end: 1.85 },
    { text: "release", start: 1.90, end: 2.30 },
    { text: "videos.", start: 2.35, end: 2.85 },
  ];

  const measuredCues = alignSpeech({
    text,
    audioDuration: dur,
    measuredWordTimings,
    claimIds: ["claim-1"],
  });

  assert.equal(measuredCues.length, 5);
  for (let i = 0; i < measuredCues.length; i++) {
    const cue = measuredCues[i];
    assert.equal(cue.alignment_method, "measured");
    assert.equal(cue.start, measuredWordTimings[i].start);
    assert.equal(cue.end, measuredWordTimings[i].end);
    assert.deepEqual(cue.claim_ids, ["claim-1"]);
    assert.ok(cue.segment_id.startsWith("seg-"));
  }
});

test("Phase 13.3: generateSpeechCuesForStoryboard enforces grounded claim-id linkage and schema conformity", () => {
  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Grounded Shorts",
      target_duration_seconds: 10,
      estimated_duration_seconds: 10,
      tone: "fast",
      format: "9:16",
      brand: {
        name: "Acme",
        primary_color: "#4F46E5",
        accent_color: "#06B6D4",
        font: "Inter, sans-serif",
      },
      shorts_config: {
        platform_profile: "universal",
        caption_style: "kinetic_pop",
      },
    },
    review_summary: {
      status: "pending_review",
      render_ready: false,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 4,
        visual_source: "text_card",
        evidence_refs: [],
        related_features: [],
        claims: [
          { claim_id: "claim-1", text: "Grounded claim", source_type: "release_commit", source_ref: "c#1", is_grounded: true },
          { claim_id: "claim-2", text: "Ungrounded claim", source_type: "user_brief", source_ref: "b#1", is_grounded: false },
        ],
        creative_proposal: {
          headline: "Verified Query Engine",
          on_screen_text: ["Verified Query Engine"],
          voiceover_suggestion: "Verified query engine runs five times faster.",
          visual_treatment: "bold_typography",
          motion_style: "pop",
        },
        evidence_sufficiency: "not_required",
        scene_review_status: "pending_review",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  const audioMap = new Map([["scene-1", { duration: 3.5 }]]);
  const manifest = generateSpeechCuesForStoryboard(storyboard, audioMap);

  assert.ok(storyboard.scenes[0].caption_cues, "scene has caption_cues attached");
  const cues = storyboard.scenes[0].caption_cues;
  assert.ok(cues.length >= 6);

  // Grounded claim check: claim-1 is grounded and linked, claim-2 is ungrounded and strictly omitted
  for (const cue of cues) {
    assert.deepEqual(cue.claim_ids, ["claim-1"]);
  }

  // Full validation against storyboard.schema.json
  const errors = validate(STORYBOARD_SCHEMA, storyboard);
  assert.deepEqual(errors, [], `Storyboard schema violations:\n${errors.join("\n")}`);
});

test("Phase 13.3: generateSpeechCuesForStoryboard writes speech-cues.json manifest with alignment summary", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "speech-manifest-"));
  try {
    const storyboard = {
      schema_version: "1.0.0",
      scenes: [
        {
          id: "scene-1",
          suggested_duration_seconds: 4,
          claims: [{ claim_id: "claim-10", is_grounded: true }],
          creative_proposal: {
            voiceover_suggestion: "ShipShow validates genuine evidence.",
          },
        },
        {
          id: "scene-2",
          suggested_duration_seconds: 5,
          claims: [{ claim_id: "claim-20", is_grounded: true }],
          creative_proposal: {
            voiceover_suggestion: "Never settle for ungrounded claims.",
          },
        },
      ],
    };

    const audioMap = new Map([
      ["scene-1", { duration: 2.8 }],
      ["scene-2", { duration: 3.2 }],
    ]);

    const manifest = generateSpeechCuesForStoryboard(storyboard, audioMap, { outputDir: tmpDir });

    assert.equal(manifest.alignment_summary.total_scenes, 2);
    assert.ok(manifest.alignment_summary.total_cues >= 9);
    assert.equal(manifest.alignment_summary.measured_cues, 0);
    assert.equal(manifest.alignment_summary.approximate_cues, manifest.alignment_summary.total_cues);

    const writtenPath = path.join(tmpDir, "speech-cues.json");
    assert.ok(fs.existsSync(writtenPath), "speech-cues.json file must be written to outputDir");
    const parsed = JSON.parse(fs.readFileSync(writtenPath, "utf8"));
    assert.deepEqual(parsed.alignment_summary, manifest.alignment_summary);
    assert.ok(Array.isArray(parsed.scenes["scene-1"]));
    assert.ok(Array.isArray(parsed.scenes["scene-2"]));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
