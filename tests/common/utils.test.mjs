// tests/common/utils.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  COMMON_EXIT,
  ShipShowError,
  computeSha256,
  escapeHtml,
  safePathResolve,
  sanitizeText,
} from "../../scripts/common/utils.mjs";

test("computeSha256 handles Buffer and file paths", (t) => {
  const content = "Hello ShipShow";
  const expectedHash = "30a62361486aceb484e0de3fac22877e3797e5d1dd358788d39a923b13d35999";

  const buf = Buffer.from(content, "utf8");
  assert.equal(computeSha256(buf), expectedHash);

  const tmpFile = path.join(os.tmpdir(), `shipshow-sha-test-${Date.now()}.txt`);
  fs.writeFileSync(tmpFile, content, "utf8");
  try {
    assert.equal(computeSha256(tmpFile), expectedHash);
  } finally {
    fs.unlinkSync(tmpFile);
  }

  assert.throws(() => computeSha256(12345), /expects a string/);
});

test("safePathResolve prevents directory traversal and symlink escape", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-safe-path-"));
  const subFile = path.join(tmpDir, "evidence.png");
  fs.writeFileSync(subFile, "fake-png-data");

  try {
    // Valid relative path
    const resolved = safePathResolve(tmpDir, "evidence.png");
    assert.equal(resolved, fs.realpathSync(subFile));

    // Traversal attempts
    assert.throws(
      () => safePathResolve(tmpDir, "../escape.png"),
      (err) => err.code === "PATH_TRAVERSAL"
    );
    assert.throws(
      () => safePathResolve(tmpDir, ".."),
      (err) => err.code === "PATH_TRAVERSAL"
    );

    // Absolute path rejection
    const absPath = path.resolve(tmpDir, "evidence.png");
    assert.throws(
      () => safePathResolve(tmpDir, absPath),
      (err) => err.code === "PATH_TRAVERSAL"
    );

    // Missing file when mustExist is true
    assert.throws(
      () => safePathResolve(tmpDir, "missing.png", { mustExist: true }),
      (err) => err.code === "FILE_NOT_FOUND"
    );

    // Missing file when mustExist is false
    const allowedMissing = safePathResolve(tmpDir, "missing.png", { mustExist: false });
    assert.equal(allowedMissing, path.resolve(tmpDir, "missing.png"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("sanitizeText removes control characters and bidi overrides", () => {
  const dirty = "Title\u0000with\u202Ereversed\u202Ctext\u0007!";
  const clean = sanitizeText(dirty);
  assert.equal(clean, "Titlewithreversedtext!");

  assert.equal(sanitizeText(null), "");
  assert.equal(sanitizeText(undefined), "");
});

test("escapeHtml prevents HTML injection", () => {
  const raw = `<script>alert("XSS & 'quotes'")</script>`;
  const escaped = escapeHtml(raw);
  assert.equal(escaped, "&lt;script&gt;alert(&quot;XSS &amp; &#39;quotes&#39;&quot;)&lt;/script&gt;");

  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(""), "");
});

test("ShipShowError preserves code and exitCode", () => {
  const err = new ShipShowError("TEST_CODE", "Test message", COMMON_EXIT.USAGE);
  assert.equal(err.code, "TEST_CODE");
  assert.equal(err.exitCode, 2);
  assert.equal(err.message, "Test message");
});
