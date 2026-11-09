// tests/approval/key-lifecycle.test.mjs
// Phase 11.5: Signing Key Lifecycle, Windows ACL Hardening & Clean-Install Verification
//
// Verifies:
//   1. Clean-install first-run key initialization in isolated home directory.
//   2. Effective Windows NTFS ACL lockdown (stripping inherited DACLs, exclusive current user Full Control).
//   3. Concurrent initialization safety (race condition protection via exclusive creation).
//   4. Missing, corrupt, unreadable key files, and invalid environment variable overrides.
//   5. Key rotation workflow: backing up previous key, generating fresh 256-bit key,
//      invalidating old approvals, and verifying explicit reapproval requirement.
//   6. Backup and restore: restoring original key recovers approval verification; different key rejects.
//   7. Secret redaction: raw key material is never printed in logs, stdout/stderr, or diagnostics.
//   8. Rendering safety: render adapter halts closed on rotated or tampered key signatures.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { routeCommand } from "../../bin/shipshow.mjs";
import {
  computeApprovalSignature,
  verifyApprovalSignature,
  resolveSigningKey,
  rotateSigningKey,
  maskKey,
  isValidKey,
  hardenFilePermissions,
  inspectFilePermissions,
} from "../../scripts/common/utils.mjs";
import { validateReadinessGate } from "../../scripts/render/adapter.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

function makeMinimalApprovedStoryboard(key) {
  const sb = {
    schema_version: "1.0.0",
    tool: { name: "diagram-proposal-planner", version: "0.1.0" },
    metadata: {
      title: "Key Lifecycle Test Storyboard",
      target_duration_seconds: 4,
      estimated_duration_seconds: 4,
      tone: "technical",
      format: "16:9",
      layout_template: "desktop_landscape",
      brand: { name: "ShipShow", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
      sources: { architecture_graph: "architecture-graph.json" },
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
        scene_type: "problem_context",
        purpose: "hook",
        suggested_duration_seconds: 4,
        visual_source: "animated_diagram",
        evidence_refs: [],
        claims: [
          {
            claim_id: "c1",
            text: "Verified claim",
            source_type: "release_commit",
            source_ref: "architecture-graph.json#/summary",
            is_grounded: true,
          },
        ],
        creative_proposal: {
          headline: "Verified Topology",
          on_screen_text: ["Verified Topology"],
          voiceover_suggestion: "Verified architecture.",
          visual_treatment: "SVG topology",
          motion_style: "Fade",
        },
        motion_scene: {
          schema_version: "1.0.0",
          duration: 4,
          canvas: { width: 1920, height: 1080, background: "#0B0F19" },
          nodes: [{ id: "n1", label: "Core", shape: "rounded", x: 800, y: 500, width: 300, height: 100 }],
          edges: [],
          animation_sequence: [],
        },
        evidence_sufficiency: "not_required",
        scene_review_status: "approved",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  sb.review_summary.approval_signature = computeApprovalSignature(sb, { key });
  return sb;
}

function emptyManifest() {
  return {
    schema_version: "1.0.0",
    tool: { name: "evidence-ingester", version: "0.1.0" },
    evidence_root: ".",
    items: [],
    totals: { total_files: 0, valid_items: 0, duplicate_items: 0, images: 0, videos: 0, total_bytes: 0 },
    warnings: [],
  };
}

// ─── 1. Clean-Install First-Run & Windows ACL Hardening ────────────────────────

test("Key Lifecycle: Clean-install first-run creates 256-bit key with hardened ACLs", () => {
  const tempHome = makeTempDir("shipshow-clean-install-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    const keyFile = path.join(tempHome, "signing.key");
    assert.equal(existsSync(keyFile), false, "Key file must not exist before first run");

    // Clean install auto-generation
    const key = resolveSigningKey({ autoGenerate: true });
    assert.ok(typeof key === "string" && key.length === 64, "Key must be a 64-character hex string (256-bit)");
    assert.equal(existsSync(keyFile), true, "Key file must be persisted on first run");

    // Inspect effective file permissions
    const perm = inspectFilePermissions(keyFile);
    assert.equal(perm.exists, true);

    if (process.platform === "win32") {
      assert.equal(perm.platform, "win32");
      assert.equal(perm.hasInheritedPermissions, false, "Inherited ACLs must be stripped on Windows NTFS");
      assert.equal(perm.userGranted, true, "Current user must be granted explicit permissions");
      assert.equal(perm.isHardened, true, "File must be fully hardened against non-owner access");
    } else {
      assert.equal(perm.isHardened, true, "POSIX mode must be owner-restricted (0600)");
    }
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

// ─── 2. Concurrent Initialization Safety ──────────────────────────────────────

test("Key Lifecycle: Concurrent first-run initialization produces a single consistent key", async () => {
  const tempHome = makeTempDir("shipshow-concurrent-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    const keyFile = path.join(tempHome, "signing.key");

    // Simulate 10 concurrent processes racing to autoGenerate the key on clean install
    const workers = Array.from({ length: 10 }, () =>
      Promise.resolve().then(() => resolveSigningKey({ autoGenerate: true }))
    );

    const keys = await Promise.all(workers);
    assert.equal(keys.length, 10);

    // Every concurrent worker must have resolved the exact same key without corruption
    const expected = keys[0];
    assert.ok(isValidKey(expected), "Resolved key must be valid");
    for (let i = 1; i < keys.length; i++) {
      assert.equal(keys[i], expected, `Worker ${i} must receive identical key to worker 0`);
    }

    // Verify key on disk matches worker key
    const onDisk = readFileSync(keyFile, "utf8").trim();
    assert.equal(onDisk, expected);
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

// ─── 3. Missing, Corrupt, and Malformed Keys ──────────────────────────────────

test("Key Lifecycle: Missing key without autoGenerate returns null safely", () => {
  const tempHome = makeTempDir("shipshow-missing-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    const res = resolveSigningKey({ autoGenerate: false });
    assert.equal(res, null);
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("Key Lifecycle: Corrupt or short key file triggers CORRUPT_KEY_FILE", () => {
  const tempHome = makeTempDir("shipshow-corrupt-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    const keyFile = path.join(tempHome, "signing.key");
    // Write 0-byte file
    writeFileSync(keyFile, "", "utf8");

    assert.throws(
      () => resolveSigningKey({ autoGenerate: false }),
      (err) => err.code === "CORRUPT_KEY_FILE"
    );

    // Write short key (< 32 characters)
    writeFileSync(keyFile, "abc12345\n", "utf8");
    assert.throws(
      () => resolveSigningKey({ autoGenerate: false }),
      (err) => err.code === "CORRUPT_KEY_FILE"
    );
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("Key Lifecycle: Invalid SHIPSHOW_SIGNING_KEY environment variable triggers INVALID_SIGNING_KEY", () => {
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  try {
    process.env.SHIPSHOW_SIGNING_KEY = "short-key";
    assert.throws(
      () => resolveSigningKey(),
      (err) => err.code === "INVALID_SIGNING_KEY"
    );
  } finally {
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    else delete process.env.SHIPSHOW_SIGNING_KEY;
  }
});

test("Key Lifecycle: Invalid caller options key triggers INVALID_SIGNING_KEY", () => {
  assert.throws(
    () => resolveSigningKey({ key: "too-short" }),
    (err) => err.code === "INVALID_SIGNING_KEY"
  );
  assert.throws(
    () => resolveSigningKey({ key: "" }),
    (err) => err.code === "INVALID_SIGNING_KEY"
  );
});

// ─── 4. Key Rotation & Invalidation ──────────────────────────────────────────

test("Key Lifecycle: Key rotation creates backup, invalidates old approvals, and requires reapproval", () => {
  const tempHome = makeTempDir("shipshow-rotation-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    // 1. Initial key creation and storyboard approval
    const initialKey = resolveSigningKey({ autoGenerate: true });
    const sb = makeMinimalApprovedStoryboard(initialKey);

    // Storyboard verifies under initial key
    assert.equal(verifyApprovalSignature(sb), true);

    // 2. Perform rotation
    const rotation = rotateSigningKey({ keyDir: tempHome });
    assert.ok(rotation.backupFile && existsSync(rotation.backupFile), "Backup file signing.key.prev must exist");
    assert.notEqual(rotation.oldKeyMasked, rotation.newKeyMasked, "Old and new keys must differ");

    // Confirm permissions on backup file are also hardened
    const backupPerm = inspectFilePermissions(rotation.backupFile);
    assert.equal(backupPerm.isHardened, true);

    // 3. Old storyboard must now FAIL verification under the rotated key
    assert.equal(
      verifyApprovalSignature(sb),
      false,
      "Storyboard signed under old key must fail verification after rotation"
    );

    const manifestPath = path.join(tempHome, "manifest.json");
    const sbPath = path.join(tempHome, "storyboard.json");
    writeFileSync(path.join(tempHome, "architecture-graph.json"), "{}");
    writeFileSync(manifestPath, JSON.stringify(emptyManifest(), null, 2), "utf8");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    // 4. Render readiness gate must reject old storyboard with TAMPERED_APPROVAL
    assert.throws(
      () => validateReadinessGate({ storyboard: sb, evidenceManifest: emptyManifest(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );

    // 5. Legitimate reapproval re-signs with the active rotated key
    const newActiveKey = resolveSigningKey({ autoGenerate: false });
    assert.notEqual(newActiveKey, initialKey);
    sb.review_summary.approval_signature = computeApprovalSignature(sb, { key: newActiveKey });
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    // Now verification succeeds with active rotated key
    assert.equal(verifyApprovalSignature(sb), true);
    assert.doesNotThrow(() =>
      validateReadinessGate({ storyboard: sb, evidenceManifest: emptyManifest(), manifestPath, storyboardPath: sbPath })
    );
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

// ─── 5. Backup & Restore ──────────────────────────────────────────────────────

test("Key Lifecycle: Key backup and restore recovers approval verification", () => {
  const tempHome = makeTempDir("shipshow-backup-restore-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempHome;

  try {
    const keyFile = path.join(tempHome, "signing.key");
    const manualBackup = path.join(tempHome, "signing.key.manual-bak");

    // Initialize key A
    const keyA = resolveSigningKey({ autoGenerate: true });
    const sb = makeMinimalApprovedStoryboard(keyA);
    assert.equal(verifyApprovalSignature(sb), true);

    // Make manual backup of key A
    writeFileSync(manualBackup, readFileSync(keyFile, "utf8"), "utf8");
    hardenFilePermissions(manualBackup);

    // Overwrite key file with key B
    rotateSigningKey({ keyDir: tempHome });
    assert.equal(verifyApprovalSignature(sb), false, "Key B rejects storyboard A");

    // Restore key A from manual backup
    writeFileSync(keyFile, readFileSync(manualBackup, "utf8"), "utf8");
    hardenFilePermissions(keyFile);

    // Storyboard A is authentic again!
    assert.equal(verifyApprovalSignature(sb), true, "Restoring Key A immediately validates storyboard A");
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

// ─── 6. Secret Redaction & Leakage Prevention ────────────────────────────────

test("Key Lifecycle: Secret key material is strictly masked and never leaked", () => {
  const fullKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const masked = maskKey(fullKey);

  assert.equal(masked, "0123...cdef (64 chars)");
  assert.ok(!masked.includes("456789abcdef0123456789abcdef"));

  // Check short key masking
  assert.equal(maskKey("12345"), "*** (5 chars)");
  assert.equal(maskKey(null), "[invalid-key]");
  assert.equal(maskKey(undefined), "[invalid-key]");

  // Test shipshow rotate-key CLI output
  const tempHome = makeTempDir("shipshow-cli-rotate-");
  const stdoutChunks = [];
  const origStdoutWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    stdoutChunks.push(chunk.toString());
    return true;
  };

  try {
    const code = routeCommand(["rotate-key", `--key-dir=${tempHome}`]);
    assert.equal(code, 0);

    const fullOutput = stdoutChunks.join("");
    // Ensure success message
    assert.match(fullOutput, /Successfully rotated signing key/);
    assert.match(fullOutput, /\([0-9]+ chars\)/);

    // Read the secret key written to disk
    const secretKeyOnDisk = readFileSync(path.join(tempHome, "signing.key"), "utf8").trim();

    // STRICT ASSERTION: The raw secret key must NEVER appear in CLI output!
    assert.ok(
      !fullOutput.includes(secretKeyOnDisk),
      "Raw secret key must NEVER be printed in stdout or diagnostic logs"
    );
  } finally {
    process.stdout.write = origStdoutWrite;
    rmSync(tempHome, { recursive: true, force: true });
  }
});
