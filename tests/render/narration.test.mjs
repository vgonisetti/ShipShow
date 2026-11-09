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
} from "../../scripts/render/narration.mjs";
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
