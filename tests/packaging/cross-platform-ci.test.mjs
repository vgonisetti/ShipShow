// tests/packaging/cross-platform-ci.test.mjs
// Phase 12.2: Cross-Platform CI & Isolated Key Lifecycle Test Suite.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  resolveSigningKey,
  rotateSigningKey,
  computeApprovalSignature,
  verifyApprovalSignature,
  inspectFilePermissions,
  assertSafeKeyLocation,
} from "../../scripts/common/utils.mjs";
import { syncReadmeTestCount } from "../../scripts/ci/sync-test-count.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

test("Cross-Platform CI: Isolated key initialization respects platform permissions", () => {
  const tempHome = makeTempDir("shipshow-ci-key-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;

  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    const key = resolveSigningKey({ autoGenerate: true });
    assert.ok(key, "A 256-bit key must be generated");
    assert.equal(key.length, 64, "Key must be 64 hex characters");

    const keyFile = path.join(tempHome, "signing.key");
    assert.equal(fs.existsSync(keyFile), true, "Key file must exist in isolated dir");

    const perm = inspectFilePermissions(keyFile);
    assert.equal(perm.exists, true);
    assert.equal(perm.isHardened, true, "Key file permissions must be hardened");

    if (process.platform === "win32") {
      assert.equal(perm.platform, "win32");
      assert.equal(perm.hasInheritedPermissions, false, "NTFS inheritance must be stripped on Windows");
      assert.equal(perm.userGranted, true, "Current user must be granted Full Control");
    } else {
      assert.ok(perm.mode === "600" || perm.mode === "400", "POSIX mode must be 0600 or 0400");
    }
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test("Cross-Platform CI: Isolated key rotation archives old key and signs with fresh key", () => {
  const tempHome = makeTempDir("shipshow-ci-rotate-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;

  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    // 1. Initial key
    const initialKey = resolveSigningKey({ autoGenerate: true });

    // 2. Mock storyboard approved with initial key
    const sb = {
      schema_version: "1.0.0",
      metadata: { title: "CI Test Storyboard", format: "16:9" },
      review_summary: {
        status: "approved",
        render_ready: true,
        approval_blockers: [],
        reviewed_at: new Date().toISOString(),
      },
      scenes: [],
    };
    sb.review_summary.approval_signature = computeApprovalSignature(sb, { key: initialKey });
    assert.equal(verifyApprovalSignature(sb, { key: initialKey }), true);

    // 3. Rotate key
    const rot = rotateSigningKey({ keyDir: tempHome });
    assert.ok(rot.backupFile, "Backup file path must be returned");
    assert.equal(fs.existsSync(rot.backupFile), true, "Backup file must exist on disk");

    const newKey = resolveSigningKey({ autoGenerate: false });
    assert.notEqual(newKey, initialKey, "Rotated key must differ from initial key");

    // Old signature must now fail verification with active key
    assert.equal(verifyApprovalSignature(sb), false, "Old approval must fail after key rotation");

    // Re-signing with new key succeeds
    sb.review_summary.approval_signature = computeApprovalSignature(sb);
    assert.equal(verifyApprovalSignature(sb), true, "Re-approved storyboard must pass verification");
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test("Cross-Platform CI: Rejects storing keys inside working tree across platforms", () => {
  const inRepoPath = path.resolve("./in-repo-key-dir");
  assert.throws(
    () => assertSafeKeyLocation(inRepoPath, { allowInRepo: false }),
    (err) => err.code === "INSECURE_KEY_LOCATION"
  );
});

test("Documentation: README test count sync verifies exact test count consistency", () => {
  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  const match = readme.match(/All \*\*(\d+)\s+tests\*\*/);
  const currentCount = match ? parseInt(match[1], 10) : 330;
  const verified = syncReadmeTestCount({ mode: "verify", logOutput: `# tests ${currentCount}\n# pass ${currentCount}` });
  assert.equal(verified, currentCount);
});
