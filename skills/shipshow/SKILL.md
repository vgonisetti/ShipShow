---
name: shipshow
description: "Turn Git releases into genuine, evidence-backed product demo videos and marketing assets using local release analysis and Hyperframes."
---

# ShipShow: Evidence-Backed Release Marketing Videos

ShipShow transforms software releases into genuine product demo videos. Unlike generic AI video generators, ShipShow binds video scenes to **real code commits** and **verified application screenshots or recordings**, enforcing strict human review before rendering.

---

## 1. System Requirements & Environment Doctor

ShipShow requires only standard local tools and operates 100% offline.

- **Node.js**: `v22+` (v24 LTS recommended).
- **Git**: `>=2.30.0` installed and available on `PATH`.
- **FFmpeg & ffprobe**: Required for media ingestion, video probing, and rendering.
- **Hyperframes**: `v0.8+` (included in project dependencies, or installed via npm).
- **Neural Voiceover (Optional)**: Kokoro ONNX model weights and runtime for natural offline narration (gracefully falls back if absent).

### Run Environment Diagnostics
Verify all local prerequisites at any time:
```bash
# Using the unified CLI:
node bin/shipshow.mjs doctor

# Or via npm script:
npm run doctor

# Machine-readable JSON output:
node bin/shipshow.mjs doctor --json
```

---

## 2. Unified CLI Interface

ShipShow provides a unified CLI entry point at `bin/shipshow.mjs` (registered in `package.json` as `shipshow`):

```bash
shipshow <command> [options]
```

Available subcommands:
- `doctor`: Inspect local dependencies and environment readiness.
- `analyze`: Analyze Git repository commits between refs and identify candidate features.
- `capture`: Capture automated screenshots and recordings of web application routes with companion metadata.
- `ingest`: Catalogue and verify genuine product screenshots and screen recordings.
- `plan`: Generate a reviewable storyboard combining release analysis and evidence (`--timing-policy warn|expand|strict`).
- `review`: Launch local visual review UI to inspect scenes, evidence, claims, and cryptographically approve (`--reviewer <id>`, `--open`).
- `approve`: Validate and mark a reviewable storyboard as approved for rendering (`--reviewer <id>`).
- `reseal`: Re-seal an approved storyboard with an asymmetric Ed25519 cryptographic seal (`--reviewer <id>`).
- `rotate-key`: Rotate local approval signing key and backup existing key.
- `voiceover`: Generate neural (Kokoro) or SAPI narration audio from approved storyboard (`--timing-policy warn|strict`).
- `render`: Stage composition and render MP4 marketing video with Hyperframes (`--timing-policy warn|strict`, `--authorized-keys <file>`, `--require-reviewer <id>`).
- `map-release`: Analyze repository architecture, extract components/flows, and propose candidate motion diagram scenes.

---

## 3. Inputs Required

To run a complete ShipShow workflow, gather:
1. **Target Repository**: Local Git directory with release tags or commit history.
2. **Release Range**: `--from <tag/SHA>` and optional `--to <tag/SHA>` (defaults to `HEAD`).
3. **Product Evidence**: Directory containing real PNG, JPEG, WebP screenshots or MP4/WebM screen recordings.
4. **Optional Companion Metadata**: JSON mapping evidence files to candidate feature IDs (`related_release.candidate_feature_id`).
5. **Optional Creative Brief & Brand Config**:
   - `brief.json`: `{ "title": "Release 2.0", "tone": "energetic", "format": "16:9", "target_duration_seconds": 20 }`
   - `brand.json`: `{ "name": "MyApp", "primary_color": "#4F46E5", "accent_color": "#06B6D4", "font": "Inter, sans-serif" }`
6. **Output Directory**: Target directory outside the working tree (or use `--allow-out-in-repo` when testing).

---

## 4. End-to-End Orchestrated Workflow

```text
Git Release Diffs          Genuine Screenshots & Recordings
       │                                   │
       ▼                                   ▼
 [shipshow analyze]                  [shipshow ingest]
       │                                   │
       ▼                                   ▼
 release-analysis.json             evidence-manifest.json
       │                                   │
       └─────────────────┬─────────────────┘
                         ▼
                  [shipshow plan]
                         │
                         ▼
                  storyboard.json
                         │
          ┌──────────────┴──────────────┐
          │   HUMAN APPROVAL GATE       │
          │   Review Grounded Claims    │
          │   Resolve Missing Evidence  │
          └──────────────┬──────────────┘
                         │ (shipshow approve)
                         ▼
                 [shipshow render]
                         │
                         ▼
        Staged Hyperframes Composition & MP4 Video
```

### Stage 1: Analyze the Release
Analyze commits, categorize changed files, and extract candidate features:
```bash
node bin/shipshow.mjs analyze \
  --repo <repo-dir> \
  --from <base-ref> \
  --to <target-ref> \
  --source git \
  --out <artifacts-dir>/release-analysis.json
```
- **Context sources**: `--source git` (default, local heuristics) or `--source github` (enriches features with PR metadata via `gh` CLI).
- **Direct script alternative**: `node scripts/release/analyze.mjs ...`
- **Fails if**: Refs do not exist, repository is corrupted, or range contains zero commits.
- **Output**: `release-analysis.json` conforming to `schemas/release-analysis.schema.json`.

### Stage 2: Ingest Product Evidence
Catalogue application screenshots and recordings with SHA-256 integrity digests:
```bash
node bin/shipshow.mjs ingest \
  --dir <evidence-dir> \
  --meta <evidence-dir>/metadata.json \
  --out <artifacts-dir>/evidence-manifest.json
```
- **Direct script alternative**: `node scripts/evidence/ingest.mjs ...`
- **Fails if**: Media files are corrupted, paths attempt directory traversal, or unsupported extensions are supplied.
- **Output**: `evidence-manifest.json` conforming to `schemas/evidence-manifest.schema.json`.

### Stage 3: Generate Storyboard Plan
Combine release analysis and verified evidence into a structured storyboard:
```bash
node bin/shipshow.mjs plan \
  --release <artifacts-dir>/release-analysis.json \
  --evidence <artifacts-dir>/evidence-manifest.json \
  --brief <brief.json> \
  --brand <brand.json> \
  --out <artifacts-dir>/storyboard.json
```
- **Direct script alternative**: `node scripts/storyboard/plan.mjs ...`
- **Status**: Generated storyboard defaults to `review_summary.status: "pending_review"` and `render_ready: false`.
- **Output**: `storyboard.json` distinguishing grounded facts from proposed creative copy.

### Stage 4: Review and Approval Gate
Inspect the generated storyboard:
1. Verify that all candidate features have sufficient genuine evidence.
2. Confirm that claims are grounded against release commits or user briefs.
3. Once approved by the user, mark as approved using the unified CLI:
```bash
node bin/shipshow.mjs approve <artifacts-dir>/storyboard.json

# Or re-running plan with --approve:
node bin/shipshow.mjs plan \
  --release <artifacts-dir>/release-analysis.json \
  --evidence <artifacts-dir>/evidence-manifest.json \
  --approve \
  --out <artifacts-dir>/storyboard.json
```
- **Fails if**: Any feature scene lacks genuine evidence or contains unresolved blockers (`APPROVAL_BLOCKED`).

### Stage 4b: Narration Voiceover Generation (Optional)
Generate neural or OS narration audio for an approved storyboard:
```bash
# Kokoro neural TTS (auto fallback to SAPI if unavailable):
node bin/shipshow.mjs voiceover \
  --storyboard <artifacts-dir>/storyboard.json \
  --voice af_heart \
  --out-dir <render-output-dir>/audio \
  --timing-policy warn

# Enforce strict timing validation (rejects if voiceover duration exceeds scene):
node bin/shipshow.mjs voiceover \
  --storyboard <artifacts-dir>/storyboard.json \
  --timing-policy strict
```

### Stage 5: Secure Composition Staging & Rendering
Invoke the secure rendering adapter:
```bash
# Staging and verification only:
node bin/shipshow.mjs render \
  --storyboard <artifacts-dir>/storyboard.json \
  --evidence-manifest <artifacts-dir>/evidence-manifest.json \
  --output-dir <render-output-dir> \
  --skip-render

# Full render to MP4 (with audio/narration if present):
node bin/shipshow.mjs render \
  --storyboard <artifacts-dir>/storyboard.json \
  --evidence-manifest <artifacts-dir>/evidence-manifest.json \
  --output-dir <render-output-dir> \
  --voice af_heart \
  --quality draft
```
- **Direct script alternative**: `node scripts/render/adapter.mjs ...`
- **Readiness Gate**: Adapter re-verifies disk files and hashes. Rejects unapproved storyboards or tampered files.
- **Output**: `shipshow-plan.md` (and legacy `brag-plan.md`), `composition-brief.md`, `composition/index.html`, and `shipshow.mp4` (and legacy `brag.mp4`).

### Stage 6: Supplementary Utilities

#### Repository Architecture Mapping (`map-release`)
Analyze repository components, endpoints, and runtime data flows to generate animated SVG diagram scenes:
```bash
node bin/shipshow.mjs map-release \
  --repo <repo-path> \
  --from <base-ref> \
  --to HEAD \
  --format 16:9 \
  --source git \
  --out <artifacts-dir>/diagrams
```
- **Context sources**: `--source git` (default) or `--source github` (queries PRs and links them in `architecture-graph.json` and validation report).

#### Approval Key Lifecycle (`rotate-key`)
Rotate the local HMAC approval signing key with automated backup:
```bash
node bin/shipshow.mjs rotate-key
# Stored securely in ~/.shipshow/signing.key (or $SHIPSHOW_KEY_DIR)
```

---

## 5. Safety & Security Rules

1. **Anti-Tampering**: Editing `"render_ready": true` in JSON without satisfying dependencies will fail at the adapter gate because the adapter independently verifies that all evidence exists on disk and matches SHA-256 hashes.
2. **Path Traversal Prevention**: All evidence files are kept relative to `evidence_root` and staged strictly inside `composition/assets/evidence/`.
3. **HTML / Code Injection Resistance**: Untrusted commit messages and PR titles are strictly escaped before interpolation into HTML/CSS templates.
4. **No External Telemetry or Network Leaks**: Video rendering and release analysis remain 100% local. No assets or repository codes are sent to third-party AI APIs or cloud services.
5. **Asset Licensing**: Bundled music and unverified third-party audio assets are excluded by default.
