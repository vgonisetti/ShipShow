// tests/evidence/capture.test.mjs
// Tests for automated evidence capture (shipshow capture) and metadata.json generation.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import {
  captureEvidence,
  createMinimalPngBuffer,
  findSystemBrowser,
  routeToFilename,
} from "../../scripts/evidence/capture.mjs";
import { ingestEvidence, parsePngDimensions } from "../../scripts/evidence/ingest.mjs";

test("routeToFilename converts arbitrary route strings to safe filenames", () => {
  assert.equal(routeToFilename("/", 0), "screen-01-index.png");
  assert.equal(routeToFilename("/dashboard/analytics", 1), "screen-02-dashboard-analytics.png");
  assert.equal(routeToFilename("http://localhost:3000/settings?tab=general", 2), "screen-03-settings-tab-general.png");
  assert.equal(routeToFilename("api/v1/users", 3, "webp"), "screen-04-api-v1-users.webp");
});

test("createMinimalPngBuffer creates a valid PNG with correct dimensions", () => {
  const buf = createMinimalPngBuffer(1280, 720);
  // PNG signature
  assert.equal(buf[0], 0x89);
  assert.equal(buf[1], 0x50);
  assert.equal(buf[2], 0x4e);
  assert.equal(buf[3], 0x47);

  const dims = parsePngDimensions(buf);
  assert.equal(dims.width, 1280);
  assert.equal(dims.height, 720);
});

test("findSystemBrowser returns browser path or null without crashing", () => {
  const browser = findSystemBrowser();
  if (browser) {
    assert.equal(typeof browser, "string");
  } else {
    assert.equal(browser, null);
  }
});

test("captureEvidence generates valid screenshots and companion metadata.json", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capture-test-"));
  try {
    const result = await captureEvidence({
      url: "http://localhost:3000",
      routes: "/,/features,/pricing",
      out: tmpDir,
      viewport: "1920x1080",
      format: "png",
      mock: true,
      allowOutInRepo: true,
    });

    assert.equal(result.count, 3);
    assert.equal(result.capturedFiles.length, 3);
    assert.ok(fs.existsSync(result.metadataPath));

    // Inspect files
    for (const f of result.capturedFiles) {
      assert.ok(fs.existsSync(f.fullPath));
      const buf = fs.readFileSync(f.fullPath);
      const dims = parsePngDimensions(buf);
      assert.equal(dims.width, 1920);
      assert.equal(dims.height, 1080);
    }

    // Inspect metadata.json
    const meta = JSON.parse(fs.readFileSync(result.metadataPath, "utf8"));
    assert.equal(meta.length, 3);
    assert.equal(meta[0].path, "screen-01-index.png");
    assert.equal(meta[0].related_release.candidate_feature_id, "cf-1");

    // Integration test: Verify output immediately ingests via ingestEvidence
    const manifest = ingestEvidence({
      dir: tmpDir,
      meta: result.metadataPath,
    });

    assert.equal(manifest.schema_version, "1.0.0");
    assert.equal(manifest.items.length, 3);
    assert.equal(manifest.totals.valid_items, 3);
    assert.equal(manifest.totals.images, 3);
    for (const item of manifest.items) {
      assert.ok(item.sha256);
      assert.equal(item.sha256.length, 64);
      assert.equal(item.media_type, "image");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI: shipshow capture argument validation and path safety", () => {
  const cliPath = path.resolve("bin/shipshow.mjs");

  // 1. --help
  const resHelp = spawnSync(process.execPath, [cliPath, "capture", "--help"], { encoding: "utf8" });
  assert.equal(resHelp.status, 0);
  assert.ok(resHelp.stdout.includes("Usage: shipshow capture"));

  // 2. Missing required --url
  const resNoUrl = spawnSync(process.execPath, [cliPath, "capture", "--out", "/tmp/captures"], { encoding: "utf8" });
  assert.equal(resNoUrl.status, 2);
  assert.ok(resNoUrl.stderr.includes("MISSING_ARGUMENT"));

  // 3. Missing required --out
  const resNoOut = spawnSync(process.execPath, [cliPath, "capture", "--url", "http://localhost:3000"], { encoding: "utf8" });
  assert.equal(resNoOut.status, 2);
  assert.ok(resNoOut.stderr.includes("MISSING_ARGUMENT"));
});
