// tests/approval/ed25519-seal.test.mjs
// Verification of Ed25519 asymmetric approval seals, key fingerprinting, and tamper-resistance.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";

import {
  computeApprovalSignature,
  verifyApprovalSignature,
  resolveSigningKeyPair,
  computePublicKeyFingerprint,
} from "../../scripts/common/utils.mjs";

test("Ed25519: generates keypair and computes valid 128-char asymmetric signature", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-"));
  try {
    const pair = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    assert.ok(pair, "Keypair must be generated");
    assert.ok(fs.existsSync(path.join(tmpDir, "reviewer.ed25519")), "Private key must exist");
    assert.ok(fs.existsSync(path.join(tmpDir, "reviewer.pub")), "Public key must exist");
    assert.equal(pair.fingerprint.length, 64, "Fingerprint must be 64-hex chars");

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "lead-reviewer@shipshow.dev",
      key_fingerprint: pair.fingerprint,
      public_key: pair.publicKeyPem,
    };

    const sig = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "lead-reviewer@shipshow.dev",
    });

    assert.equal(sig.length, 128, "Ed25519 signature must be 128 hex characters");
    sb.review_summary.approval_signature = sig;

    const isValid = verifyApprovalSignature(sb, { keyDir: tmpDir });
    assert.equal(isValid, true, "Valid Ed25519 signature must verify successfully");

    // Verification with only the public key (no private key needed)
    const verifyPublicOnly = verifyApprovalSignature(sb, { publicKey: pair.publicKey });
    assert.equal(verifyPublicOnly, true, "Public key alone must verify Ed25519 approval signature");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: tampering with reviewer identity invalidates signature", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-"));
  try {
    const pair = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "genuine@example.com",
      key_fingerprint: pair.fingerprint,
      public_key: pair.publicKeyPem,
    };

    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "genuine@example.com",
    });

    assert.equal(verifyApprovalSignature(sb, { publicKey: pair.publicKey }), true);

    // Attacker modifies self-asserted reviewer string
    sb.review_summary.reviewer = "attacker@example.com";
    assert.equal(verifyApprovalSignature(sb, { publicKey: pair.publicKey }), false, "Tampered reviewer must fail verification");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: swapping public key or fingerprint invalidates signature", () => {
  const tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-a-"));
  const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-b-"));
  try {
    const pairA = resolveSigningKeyPair({ keyDir: tmpDirA, autoGenerate: true });
    const pairB = resolveSigningKeyPair({ keyDir: tmpDirB, autoGenerate: true });

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "alice@example.com",
      key_fingerprint: pairA.fingerprint,
      public_key: pairA.publicKeyPem,
    };

    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDirA,
      reviewer: "alice@example.com",
    });

    // Valid under key A
    assert.equal(verifyApprovalSignature(sb, { publicKey: pairA.publicKey }), true);

    // Invalid under key B
    assert.equal(verifyApprovalSignature(sb, { publicKey: pairB.publicKey }), false);

    // Swapping key_fingerprint to key B while leaving signature from key A fails
    sb.review_summary.key_fingerprint = pairB.fingerprint;
    assert.equal(verifyApprovalSignature(sb, { publicKey: pairA.publicKey }), false);
  } finally {
    fs.rmSync(tmpDirA, { recursive: true, force: true });
    fs.rmSync(tmpDirB, { recursive: true, force: true });
  }
});
