// tests/doctor/doctor.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  checkFfmpeg,
  checkGit,
  checkHyperframes,
  checkNeuralTts,
  checkNode,
  formatDoctorReport,
  runDoctor,
} from "../../scripts/doctor.mjs";

test("checkNode verifies Node.js version boundary", () => {
  const pass = checkNode("v24.13.0");
  assert.equal(pass.ok, true);
  assert.equal(pass.required, true);

  const exact = checkNode("v22.0.0");
  assert.equal(exact.ok, true);

  const fail = checkNode("v20.10.0");
  assert.equal(fail.ok, false);
  assert.match(fail.remediation, /Node\.js >= 22\.0\.0 is required/);
});

test("checkGit verifies Git version and command failure", () => {
  // Successful git execution
  const mockRunnerPass = (cmd, args) => ({
    status: 0,
    stdout: "git version 2.40.1.windows.1\n",
  });
  const resPass = checkGit(mockRunnerPass);
  assert.equal(resPass.ok, true);
  assert.equal(resPass.version, "2.40.1");

  // Outdated git
  const mockRunnerOld = () => ({
    status: 0,
    stdout: "git version 2.20.0\n",
  });
  const resOld = checkGit(mockRunnerOld);
  assert.equal(resOld.ok, false);
  assert.match(resOld.remediation, /Git >= 2\.30\.0 required/);

  // Missing git
  const mockRunnerMissing = () => ({
    status: 127,
    stdout: "",
  });
  const resMissing = checkGit(mockRunnerMissing);
  assert.equal(resMissing.ok, false);
  assert.match(resMissing.remediation, /Git executable not found/);
});

test("checkFfmpeg verifies presence of both ffmpeg and ffprobe", () => {
  const mockRunnerBoth = (cmd) => ({
    status: 0,
    stdout: `${cmd} version 6.1.1 Copyright (c) 2000-2023`,
  });
  const resBoth = checkFfmpeg(mockRunnerBoth);
  assert.equal(resBoth.ok, true);
  assert.equal(resBoth.details.ffmpeg.ok, true);
  assert.equal(resBoth.details.ffprobe.ok, true);

  const mockRunnerFfmpegOnly = (cmd) => {
    if (cmd === "ffmpeg") return { status: 0, stdout: "ffmpeg version 6.0" };
    return { status: 127, stdout: "" };
  };
  const resMissingProbe = checkFfmpeg(mockRunnerFfmpegOnly);
  assert.equal(resMissingProbe.ok, false);
  assert.match(resMissingProbe.remediation, /FFmpeg and ffprobe are required/);
});

test("checkHyperframes inspects installed package", () => {
  const res = checkHyperframes(process.cwd());
  assert.equal(res.ok, true);
  assert.equal(res.name, "Hyperframes & Chromium");
  assert.ok(res.details.hyperframesVersion);
});

test("checkNeuralTts marks neural TTS as optional", () => {
  const res = checkNeuralTts(process.cwd());
  assert.equal(res.category, "optional");
  assert.equal(res.name, "Neural Voiceover (Kokoro ONNX)");
});

test("runDoctor and formatDoctorReport produce actionable output", () => {
  const report = runDoctor();
  assert.equal(typeof report.allRequiredPass, "boolean");
  assert.ok(Array.isArray(report.checks));
  assert.equal(report.checks.length, 9);

  const formatted = formatDoctorReport(report);
  assert.match(formatted, /ShipShow Environment Doctor/);
  assert.match(formatted, /Node\.js/);
  assert.match(formatted, /Git/);
  assert.match(formatted, /FFmpeg & ffprobe/);
  assert.match(formatted, /Schemas & Pipeline Scripts/);
  assert.match(formatted, /Disk Health & Free Space/);
});

