# Phase 2 Plan: Evidence Ingestion and Scene Manifest

## 1. Context & Architecture Linkage

In Phase 1, `scripts/release/analyze.mjs` was established with versioned output (`schemas/release-analysis.schema.json`).
Phase 2 builds the second foundational pillar: genuine product evidence ingestion (`scripts/evidence/ingest.mjs` and `schemas/evidence-manifest.schema.json`).

### Module Decoupling & Association
- **Loose Coupling:** The evidence manifest does *not* depend on a release analysis to be created. Assets can be ingested independently.
- **Associative Linking:** An asset entry in `evidence-manifest.json` can optionally specify `related_release_items`:
  - `candidate_feature_id` (e.g. `cf-1` matching Phase 1 output)
  - `commit_shas` (array of commit SHAs)
  - `file_paths` (relative paths in source code)
- Alternatively, users can pass `--analysis <path-to-release-analysis.json>` or an optional companion metadata file (e.g. `evidence.meta.json` or CLI flags) to attach context. If no link is provided, it remains `null` or omitted without failing.
- **Review Status:** Every newly ingested item starts with `review_status: "unreviewed"` and `contains_sensitive_data_reviewed: false`.

---

## 2. Input Handling & Format Detection

### Designated Evidence Directory
- Evidence must be ingested from an explicitly specified evidence directory (`--dir <evidence-dir>`), or explicitly passed individual files (`--files <file1> <file2>...`).
- **No recursive full-repo media crawling.** Scanning only occurs within the targeted evidence directory.

### Format Support & Magic Byte Validation
Supported formats:
- **Images:** PNG (`image/png`), JPEG (`image/jpeg`), WebP (`image/webp`)
- **Videos:** MP4 (`video/mp4`), WebM (`video/webm`)

To avoid blind extension trust:
- Validate magic bytes:
  - PNG: `89 50 4E 47 0D 0A 1A 0A`
  - JPEG: `FF D8 FF`
  - WebP: `RIFF....WEBP`
  - MP4: `....ftyp` (box type at offset 4)
  - WebM: `1A 45 DF A3` (EBML header)
- Check that the extension matches the detected magic format.

### Metadata Extraction (Zero External Dependency + Optional ffprobe Enrichment)
- Core metadata extracted with pure Node.js standard library (`node:fs`, `node:crypto`):
  - Size in bytes
  - SHA-256 hash (`sha256`)
  - Image dimensions (width, height) parsed via pure binary headers for PNG, JPEG, WebP.
- For video files:
  - If `ffprobe` is present on PATH, safely probe for duration (`seconds`), width, height, and codec without transcoding.
  - If `ffprobe` is absent, video still ingests cleanly with duration/dimensions recorded as `null` and a recorded notice/warning in manifest.
- Source files are strictly opened read-only; never overwritten or modified.

### Duplicate & Collision Detection
- Checksum deduplication: if multiple files share the exact same SHA-256 hash, mark the secondary as `duplicate_of: <original-id>` or group by content while logging a notice, preventing phantom scenes.
- Stable ID generation: deterministic ID prefix based on content or sorted order, e.g. `ev-1`, `ev-2`.

---

## 3. Security, Privacy & Untrusted Input

- **Path Traversal Protection:** Relative source paths are resolved relative to the evidence directory and verified to remain inside the designated directory (`isInside` check).
- **No Absolute Paths in Output:** Manifest only stores relative posix-normalized paths (e.g. `screenshots/export-modal.png`).
- **Untrusted User Text:** Optional user descriptions are stripped of control chars and bidi overrides (`redactText` conventions from Phase 1).
- **No Network / No AI:** Strictly local execution.

---

## 4. Planned Files

1. `schemas/evidence-manifest.schema.json`: Versioned (1.0.0) JSON Schema with `additionalProperties: false`.
2. `scripts/evidence/ingest.mjs`: CLI & exported module for evidence ingestion.
3. `scripts/evidence/README.md`: Documentation on supplying and reviewing evidence.
4. `tests/evidence/ingest.test.mjs`: Comprehensive fixture-based unit & integration tests.
5. `tests/helpers/cli.mjs`: Update or add evidence schema validation helper.

---

## 5. Acceptance Criteria & Test Cases

1. **Deterministic Manifest:** Ingesting a set of valid image and video fixtures produces deterministic, schema-valid JSON.
2. **Checksum & Stable ID:** Each asset has a calculated SHA-256 and stable identifier.
3. **Invalid & Unsupported Handling:** Corrupt files, unsupported formats (e.g. `.txt`, `.gif`), and non-existent paths produce clear errors or warnings without crashing.
4. **Duplicate Detection:** Duplicate files (same SHA-256) are recognized and flagged.
5. **Path Traversal Prevention:** Attempts to reference files outside `--dir` via `../` are rejected.
6. **No Mutation:** Source evidence files remain completely unmodified.
7. **Regression:** All 82 Phase 1 tests continue to pass.
