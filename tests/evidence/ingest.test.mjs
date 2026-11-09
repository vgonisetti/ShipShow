import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  MODULE_PATH,
  SUPPORTED_EXTENSIONS,
  detectMagicBytes,
  parseJpegDimensions,
  parsePngDimensions,
  parseWebpDimensions,
  sanitizeText,
} from "../../scripts/evidence/ingest.mjs";
import { EVIDENCE_SCHEMA, ingestEvidenceOk, runEvidenceCli } from "../helpers/cli.mjs";
import { makeTempDir, removeDir } from "../helpers/git-fixture.mjs";
import { findUnsupportedKeywords, validate } from "../helpers/validate-schema.mjs";

// Minimal valid PNG buffer: 1x1 8-bit RGBA
function createMinimalPng(width = 1, height = 1) {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type (RGBA)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const ihdrChunk = Buffer.concat([
    Buffer.from([0, 0, 0, 13]), // length
    Buffer.from("IHDR"),
    ihdr,
    Buffer.alloc(4), // crc stub
  ]);

  const iendChunk = Buffer.from([
    0, 0, 0, 0,
    0x49, 0x45, 0x4e, 0x44, // IEND
    0xae, 0x42, 0x60, 0x82,
  ]);

  return Buffer.concat([header, ihdrChunk, iendChunk]);
}

// Minimal valid JPEG header with SOF0 marker for width/height
function createMinimalJpeg(width = 10, height = 20) {
  const soi = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00]);
  const sof0 = Buffer.alloc(17);
  sof0[0] = 0xff;
  sof0[1] = 0xc0; // SOF0 marker
  sof0.writeUInt16BE(15, 2); // chunk length
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // 3 components
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, sof0, eoi]);
}

// Minimal valid WebP buffer with VP8 header
function createMinimalWebp(width = 30, height = 40) {
  const riffHeader = Buffer.alloc(30);
  riffHeader.write("RIFF", 0, "ascii");
  riffHeader.writeUInt32LE(22, 4);
  riffHeader.write("WEBP", 8, "ascii");
  riffHeader.write("VP8 ", 12, "ascii");
  riffHeader.writeUInt32LE(10, 16);
  riffHeader[20] = 0xd0;
  riffHeader[21] = 0x01;
  riffHeader[22] = 0x00;
  riffHeader[23] = 0x9d;
  riffHeader[24] = 0x01;
  riffHeader[25] = 0x2a;
  riffHeader.writeUInt16LE(width, 26);
  riffHeader.writeUInt16LE(height, 28);
  return riffHeader;
}

// Minimal valid MP4 ftyp box
function createMinimalMp4() {
  const buf = Buffer.alloc(32);
  buf.writeUInt32BE(32, 0); // box size
  buf.write("ftyp", 4, "ascii");
  buf.write("isom", 8, "ascii");
  buf.writeUInt32BE(512, 12);
  buf.write("isom", 16, "ascii");
  buf.write("mp42", 20, "ascii");
  return buf;
}

// Minimal valid WebM EBML header
function createMinimalWebm() {
  return Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x1f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01]);
}

describe("Evidence Schema Compatibility", () => {
  it("uses only keywords supported by the schema test validator", () => {
    assert.deepEqual(findUnsupportedKeywords(EVIDENCE_SCHEMA), []);
  });
});

describe("Unit: Binary & Magic Byte Parsers", () => {
  it("detects valid image & video magic signatures", () => {
    assert.deepEqual(detectMagicBytes(createMinimalPng()), { format: "png", media_type: "image" });
    assert.deepEqual(detectMagicBytes(createMinimalJpeg()), { format: "jpeg", media_type: "image" });
    assert.deepEqual(detectMagicBytes(createMinimalWebp()), { format: "webp", media_type: "image" });
    assert.deepEqual(detectMagicBytes(createMinimalMp4()), { format: "mp4", media_type: "video" });
    assert.deepEqual(detectMagicBytes(createMinimalWebm()), { format: "webm", media_type: "video" });
    assert.equal(detectMagicBytes(Buffer.from("Hello world plain text")), null);
  });

  it("extracts PNG dimensions from IHDR", () => {
    const png = createMinimalPng(640, 480);
    assert.deepEqual(parsePngDimensions(png), { width: 640, height: 480 });
  });

  it("extracts WebP dimensions from VP8 header", () => {
    const webp = createMinimalWebp(320, 240);
    assert.deepEqual(parseWebpDimensions(webp), { width: 320, height: 240 });
  });

  it("sanitizes descriptions properly", () => {
    assert.equal(sanitizeText("Normal description"), "Normal description");
    assert.equal(sanitizeText("Evil \u202e text \u0007 here"), "Evil  text  here");
    assert.equal(sanitizeText(null), "");
  });
});

describe("Integration: Evidence Ingestion CLI", () => {
  let tempDir;
  before(() => {
    tempDir = makeTempDir("evidence-test-");
  });
  after(() => {
    removeDir(tempDir);
  });

  it("ingests images and videos deterministically and produces schema-valid manifest", () => {
    const shot1 = path.join(tempDir, "01-shot.png");
    const shot2 = path.join(tempDir, "02-shot.jpg");
    const shot3 = path.join(tempDir, "03-clip.mp4");
    const shot4 = path.join(tempDir, "04-clip.webm");
    const shot5 = path.join(tempDir, "05-graphic.webp");

    writeFileSync(shot1, createMinimalPng(800, 600));
    writeFileSync(shot2, createMinimalJpeg(1024, 768));
    writeFileSync(shot3, createMinimalMp4());
    writeFileSync(shot4, createMinimalWebm());
    writeFileSync(shot5, createMinimalWebp(400, 300));

    const manifest = ingestEvidenceOk("--dir", tempDir);
    assert.equal(manifest.schema_version, "1.0.0");
    assert.equal(manifest.items.length, 5);
    assert.equal(manifest.totals.valid_items, 5);
    assert.equal(manifest.totals.images, 3);
    assert.equal(manifest.totals.videos, 2);
    assert.equal(manifest.totals.duplicate_items, 0);

    const pngItem = manifest.items.find((i) => i.path === "01-shot.png");
    assert.equal(pngItem.media_type, "image");
    assert.equal(pngItem.format, "png");
    assert.equal(pngItem.width, 800);
    assert.equal(pngItem.height, 600);
    assert.equal(pngItem.review_status, "unreviewed");
    assert.equal(pngItem.contains_sensitive_data_reviewed, false);

    const jpegItem = manifest.items.find((i) => i.path === "02-shot.jpg");
    assert.equal(jpegItem.width, 1024);
    assert.equal(jpegItem.height, 768);

    const mp4Item = manifest.items.find((i) => i.path === "03-clip.mp4");
    assert.equal(mp4Item.media_type, "video");
    assert.equal(mp4Item.format, "mp4");

    // Re-run to assert determinism
    const manifest2 = ingestEvidenceOk("--dir", tempDir);
    assert.deepEqual(manifest, manifest2);
  });

  it("detects and flags duplicates with stable IDs and SHA-256", () => {
    const subDir = path.join(tempDir, "dupes");
    mkdirSync(subDir, { recursive: true });
    const original = path.join(subDir, "original.png");
    const copy = path.join(subDir, "copy.png");
    const content = createMinimalPng(200, 200);

    writeFileSync(original, content);
    writeFileSync(copy, content);

    const manifest = ingestEvidenceOk("--dir", subDir);
    assert.equal(manifest.items.length, 2);
    assert.equal(manifest.totals.duplicate_items, 1);

    const first = manifest.items[0];
    const second = manifest.items[1];
    assert.equal(first.sha256, second.sha256);
    assert.equal(first.is_duplicate, false);
    assert.equal(second.is_duplicate, true);
    assert.equal(second.duplicate_of, first.id);
  });

  it("attaches companion metadata and release links correctly", () => {
    const metaDir = path.join(tempDir, "meta-test");
    mkdirSync(metaDir, { recursive: true });
    writeFileSync(path.join(metaDir, "feature-demo.png"), createMinimalPng(100, 100));

    const metaFile = path.join(metaDir, "meta.json");
    writeFileSync(
      metaFile,
      JSON.stringify({
        "feature-demo.png": {
          description: "New export dialog \u202e sanitized",
          related_release: {
            candidate_feature_id: "cf-1",
            commit_shas: ["0123456789abcdef0123456789abcdef01234567"],
            file_paths: ["src/export.js"],
          },
        },
      })
    );

    const manifest = ingestEvidenceOk("--dir", metaDir, "--meta", metaFile);
    assert.equal(manifest.items.length, 1);
    const item = manifest.items[0];
    assert.equal(item.description, "New export dialog  sanitized");
    assert.deepEqual(item.related_release, {
      candidate_feature_id: "cf-1",
      commit_shas: ["0123456789abcdef0123456789abcdef01234567"],
      file_paths: ["src/export.js"],
    });
  });

  it("handles unsupported extensions, empty files, and format mismatches gracefully", () => {
    const badDir = path.join(tempDir, "bad-files");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(path.join(badDir, "notes.txt"), "This is text");
    writeFileSync(path.join(badDir, "empty.png"), Buffer.alloc(0));
    writeFileSync(path.join(badDir, "fake.png"), Buffer.from("I am not a PNG"));

    const manifest = ingestEvidenceOk("--dir", badDir);
    assert.equal(manifest.items.length, 0);
    assert.ok(manifest.warnings.some((w) => w.code === "UNSUPPORTED_FORMAT"));
    assert.ok(manifest.warnings.some((w) => w.code === "ZERO_BYTE_FILE"));
    assert.ok(manifest.warnings.some((w) => w.code === "FORMAT_MISMATCH"));
  });

  it("rejects path traversal attempts and missing files", () => {
    const safeDir = path.join(tempDir, "safe");
    mkdirSync(safeDir, { recursive: true });
    writeFileSync(path.join(safeDir, "test.png"), createMinimalPng());

    // Path traversal attempt via explicit --files
    const r1 = runEvidenceCli(["--dir", safeDir, "--files", "../escape.png"]);
    assert.equal(r1.status, 2);
    assert.match(r1.stderr, /PATH_TRAVERSAL/);

    // Missing file
    const r2 = runEvidenceCli(["--dir", safeDir, "--files", "non-existent.png"]);
    assert.equal(r2.status, 3);
    assert.match(r2.stderr, /FILE_NOT_FOUND/);
  });

  it("does not mutate or alter source evidence files", () => {
    const testFile = path.join(tempDir, "immutable.png");
    const data = createMinimalPng(50, 50);
    writeFileSync(testFile, data);
    const hashBefore = createHash("sha256").update(readFileSync(testFile)).digest("hex");
    const statBefore = statSync(testFile).mtimeMs;

    ingestEvidenceOk("--dir", tempDir, "--files", "immutable.png");

    const hashAfter = createHash("sha256").update(readFileSync(testFile)).digest("hex");
    const statAfter = statSync(testFile).mtimeMs;
    assert.equal(hashBefore, hashAfter);
    assert.equal(statBefore, statAfter);
  });
});
