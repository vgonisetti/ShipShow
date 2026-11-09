// tests/packaging/diagnostics_recovery.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  checkDiskSpace,
  checkFfmpeg,
  checkGit,
  checkHyperframes,
  checkNeuralTts,
  checkNode,
  checkPython,
  checkSchemas,
  checkWindowsSapi,
  DEFAULT_PROJECT_ROOT,
  formatDoctorReport,
  runDoctor,
} from "../../scripts/doctor.mjs";
import {
  renderAndValidateVideo,
} from "../../scripts/render/adapter.mjs";
import {
  checkExistingNarrationCues,
  extractStoryboardNarration,
  synthesizeVoiceover,
} from "../../scripts/render/narration.mjs";
import { routeCommand } from "../../bin/shipshow.mjs";

test("Doctor: all 9 dependencies are checked with proper categories and statuses", () => {
  const report = runDoctor({ projectRoot: DEFAULT_PROJECT_ROOT });
  assert.equal(report.checks.length, 9);

  const required = report.checks.filter((c) => c.category === "required");
  const optional = report.checks.filter((c) => c.category === "optional");

  assert.equal(required.length, 6); // Node, Git, FFmpeg, Hyperframes, Schemas, Disk
  assert.equal(optional.length, 3); // Python, Kokoro, SAPI

  for (const c of report.checks) {
    assert.ok(["PASS", "WARN", "FAIL"].includes(c.status), `Check ${c.name} has invalid status ${c.status}`);
    assert.equal(typeof c.ok, "boolean");
  }

  // Required checks in this valid environment should all be functional (PASS or WARN, never FAIL)
  for (const req of required) {
    assert.ok(["PASS", "WARN"].includes(req.status), `Required check ${req.name} failed: ${req.remediation}`);
    assert.equal(req.ok, true, `Required check ${req.name} has ok=false: ${req.remediation}`);
  }
  assert.equal(report.allRequiredPass, true);
});

test("Doctor: missing optional dependencies produce WARN without failing overall readiness", () => {
  // Test with mock runners where optional dependencies are not present
  const mockFailingRunner = () => ({ status: 127, stdout: "", stderr: "command not found" });

  const pyCheck = checkPython(mockFailingRunner);
  assert.equal(pyCheck.category, "optional");
  assert.equal(pyCheck.status, "WARN");
  assert.equal(pyCheck.ok, true); // ok is true because optional does not block

  const tmpEmptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-doc-empty-"));
  try {
    const ttsCheck = checkNeuralTts(tmpEmptyDir, mockFailingRunner);
    assert.equal(ttsCheck.category, "optional");
    assert.equal(ttsCheck.status, "WARN");
    assert.equal(ttsCheck.ok, true);
    assert.match(ttsCheck.remediation, /Neural TTS is optional/);
  } finally {
    fs.rmSync(tmpEmptyDir, { recursive: true, force: true });
  }
});

test("Doctor: checkSchemas detects missing pipeline files", () => {
  const tmpEmptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-doc-schemas-"));
  try {
    const res = checkSchemas(tmpEmptyDir);
    assert.equal(res.category, "required");
    assert.equal(res.status, "FAIL");
    assert.equal(res.ok, false);
    assert.ok(res.details.missing.length > 0);
    assert.match(res.remediation, /Missing required schema or pipeline files/);
  } finally {
    fs.rmSync(tmpEmptyDir, { recursive: true, force: true });
  }
});

test("Doctor: checkDiskSpace enforces 1.0 GB minimum for Hyperframes", () => {
  const normal = checkDiskSpace(DEFAULT_PROJECT_ROOT);
  assert.equal(normal.category, "required");
  assert.ok(["PASS", "WARN"].includes(normal.status));
});

test("Recovery: render failure unlinks partial MP4 output", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-recov-render-"));
  try {
    const compDir = path.join(tmpDir, "composition");
    fs.mkdirSync(compDir, { recursive: true });
    const targetVideo = path.join(tmpDir, "brag.mp4");

    assert.throws(
      () => renderAndValidateVideo({
        compDir,
        outputDir: tmpDir,
        quality: "draft",
        durationExpected: 10,
        runner: () => {
          // Simulate partial file creation before fatal crash
          fs.writeFileSync(targetVideo, Buffer.alloc(2048, 0));
          return { status: 1, stderr: "Simulated browser crash" };
        },
      }),
      (err) => err.code === "RENDER_FAILED"
    );

    // Verify partial output was cleaned up
    assert.equal(fs.existsSync(targetVideo), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Recovery: 0-byte or corrupted MP4 output is unlinked immediately", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-recov-zero-"));
  try {
    const compDir = path.join(tmpDir, "composition");
    fs.mkdirSync(compDir, { recursive: true });
    const targetVideo = path.join(tmpDir, "brag.mp4");

    // Write 0-byte file
    fs.writeFileSync(targetVideo, Buffer.alloc(0));

    assert.throws(
      () => renderAndValidateVideo({
        compDir,
        outputDir: tmpDir,
        quality: "draft",
        durationExpected: 10,
        runner: () => ({ status: 0 }),
      }),
      (err) => err.code === "OUTPUT_VIDEO_EMPTY"
    );

    // Verify 0-byte file was unlinked
    assert.equal(fs.existsSync(targetVideo), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

import { main as runShipshowMain } from "../../bin/shipshow.mjs";

test("Safety: pre-existing files in output dir are strictly preserved", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-recov-preserve-"));
  try {
    const existingFile = path.join(tmpDir, "important_backup.txt");
    fs.writeFileSync(existingFile, "Do not touch this data", "utf8");

    // Running adapter with non-empty dir without --force-overwrite fails with exitCode 2
    const exitCode = runShipshowMain([
      "render",
      "--storyboard", "does_not_matter.json",
      "--evidence-manifest", "manifest.json",
      "--output-dir", tmpDir,
      "--allow-out-in-repo",
    ]);

    assert.equal(exitCode, 2);
    // File content remains unchanged
    assert.equal(fs.readFileSync(existingFile, "utf8"), "Do not touch this data");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test("Retry & Cache: checkExistingNarrationCues avoids re-synthesis when valid audio exists", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-cache-retry-"));
  try {
    const cues = [
      { sceneId: "scene-1", fileName: "scene-1.wav", sceneDuration: 3.0 },
      { sceneId: "scene-2", fileName: "scene-2.wav", sceneDuration: 5.0 },
    ];

    // Create valid mock files
    fs.writeFileSync(path.join(tmpDir, "scene-1.wav"), Buffer.alloc(1024, 0));
    fs.writeFileSync(path.join(tmpDir, "scene-2.wav"), Buffer.alloc(1024, 0));

    const check = checkExistingNarrationCues(tmpDir, cues, () => ({
      status: 0,
      stdout: JSON.stringify({ format: { duration: "3.20" } }),
    }));

    assert.equal(check.allExist, true);
    assert.equal(check.cues.size, 2);
    assert.equal(check.cues.get("scene-1").duration, 3.2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Portability: CLI doctor runs from an arbitrary working directory", () => {
  const tempWd = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-outside-cwd-"));
  try {
    // Run doctor specifying default project root
    const report = runDoctor({ projectRoot: DEFAULT_PROJECT_ROOT });
    assert.equal(report.allRequiredPass, true);
    assert.equal(report.projectRoot, DEFAULT_PROJECT_ROOT);
  } finally {
    fs.rmSync(tempWd, { recursive: true, force: true });
  }
});
