# ShipShow: Current State Repository, Architectural, and QA Audit Report

**Audit Date**: 2026-11-09  
**Auditor**: Independent Senior Software Architect, Repository Auditor, and QA Engineer  
**Target Repository**: `ShipShow` (`shipshow@0.1.0`)  
**Workspace Path**: `C:\Users\veera\Documents\antigravity\hopeful-turing`  
**Host Environment**: Windows 11 Pro (x64), Node.js v24.13.0, Git 2.53.0.windows.1, FFmpeg 9.0.1-full_build-www.gyan.dev, Python 3.13.12 (in `.venv_tts`)

---

## 1. Executive Summary

An independent, non-destructive audit of the **ShipShow** repository was conducted on 2026-11-09 to determine its exact current implementation, operational health, and verification baseline.

### Key Audit Findings
1. **Repository Health & Git State (Critical Vulnerability)**:
   - The Git repository contains only **1 commit** (`7c576d5 Initial commit`, dated 2026-10-12), which is an empty commit.
   - **All implementation files, test suites, schemas, CI configurations, scripts, and documentation (over 50 project files) exist purely as untracked files on the filesystem.**
   - No remote repository is configured (`git remote -v` returns empty), and no tags or feature branches exist. An accidental `git clean -fd` would permanently destroy the entire codebase.
2. **Implementation Status (Complete & Verified)**:
   - ShipShow is **fully implemented** across all 12 planned phases up to Phase 12.2.
   - Core functional areas include: Git release analysis, genuine evidence ingestion, evidence-grounded storyboard planning, cryptographic HMAC-SHA256 approval gating with OS-level key lifecycle management, declarative scene layout styling, SVG vector motion animation, neural/SAPI voiceover synthesis, and Hyperframes MP4 video rendering.
3. **Verification Baseline (100% Passing)**:
   - The automated test suite executes **292 tests across 24 test suites (25 test files)** using Node.js's native test runner (`node --test`).
   - Result: **292 passed, 0 failed, 0 skipped, 0 cancelled** (execution time ~36–38 seconds).
   - The environment diagnostic tool (`shipshow doctor`) passes all 6 core dependencies and 3 optional audio synthesis subsystems.
4. **Historical Status Verification (Phase 12.2 Status Remains Valid)**:
   - The repository matches the previously documented Phase 12.2 status (292 tests passing, doctor PASS).
   - In addition, offline pilot rendering validation artifacts from 2026-10-23 (`validation_run/finos-pilot-day-01-v2`) demonstrate real multi-scene MP4 rendering with video, audio, and visual heatmaps.
5. **Faceless Shorts Extension**:
   - Status: **NOT IMPLEMENTED / NOT STARTED**. Zero files or schemas exist for this extension. As instructed, no development has been started.

---

## 2. Repository Health

### 2.1 Git Repository Status
- **Current Branch**: `master`
- **Commit History**:
  ```text
  commit 7c576d584b6e5c3e32adf4fd7f542ab68ee3d4b7
  Author: Manikanta Builds <vgonisetti@gmail.com>
  Date:   Mon Oct 12 21:16:09 2026 +0530

      Initial commit
  ```
  *Evidence*: `git rev-list --count HEAD` outputs `1`. `git show 7c576d5` contains no file changes (empty commit).
- **Working Tree State**:
  - `git status` reveals that **every critical asset is untracked**:
    ```text
    Untracked files:
      .github/
      .gitignore
      .npmignore
      LICENSE
      README.md
      bin/
      package-lock.json
      package.json
      phase2_plan.md
      phase3_plan.md
      schemas/
      scripts/
      skills/
      tests/
    ```
  - **Git Remotes**: None (`git remote -v` returned 0 entries).
  - **Git Tags**: None (`git tag -l` returned 0 entries).
  - **Git Stashes**: None (`git stash list` returned 0 entries).
  - **Ignored Directories**: `.venv_tts/`, `models/`, `node_modules/`, `validation_run/`.

### 2.2 Package Configuration & Dependencies
- **Package Manifest** (`package.json`):
  - Name: `shipshow`
  - Version: `0.1.0`
  - Private: `true` (accidental publication defense)
  - Type: `"module"` (ESM native throughout)
  - Engine requirement: `"node": ">=22"` (Verified: current Node runtime is `v24.13.0`)
  - Dependencies: `"hyperframes": "^0.8.156"`
  - DevDependencies: None declared in `package.json`. Tests rely on Node's built-in `node:test` runner.
- **Dependency Audit**:
  - `npm ls` confirms `hyperframes@0.8.156` is installed.
  - `npm audit` returned: `found 0 vulnerabilities`.
- **Filesystem & Disk Capacity**:
  - Available disk space on `C:` drive: **10.28 GB free** (exceeds the 1.0 GB requirement enforced by `doctor.mjs`).

### 2.3 Python & Speech Synthesis Environment
- **Virtual Environment**: `.venv_tts` (Python 3.13.12).
- **Installed Packages**:
  - `kokoro-onnx` (0.6.1)
  - `soundfile` (0.14.0)
  - `onnxruntime` (1.31.0)
  - `numpy` (2.5.4)
- **Local Model Weights** in `models/kokoro/`:
  - `kokoro-v1.0.onnx` (325,505,369 bytes)
  - `voices-v1.0.bin` (28,214,398 bytes)
- **Windows SAPI**:
  - 2 SAPI voices installed and active (`Microsoft David Desktop`, `Microsoft Zira Desktop`).

---

## 3. Implementation Inventory

| Module / Subsystem | Primary Files | Classification | Implementation & Verification Status |
|---|---|---|---|
| **Unified CLI Dispatcher** | `bin/shipshow.mjs` | **COMPLETE** | Dispatches 9 core commands, normalizes argument aliases, enforces path safety, provides unified `--help` and `--version`. Verified in `tests/cli/shipshow.test.mjs`. |
| **Environment Doctor** | `scripts/doctor.mjs` | **COMPLETE** | Inspects Node.js, Git, FFmpeg/ffprobe, Hyperframes, Schemas, Disk space, Python, Kokoro TTS, and Windows SAPI. Supports `--json`. Verified in `tests/doctor/doctor.test.mjs`. |
| **Release Commit & Diff Analyzer** | `scripts/release/analyze.mjs`, `schemas/release-analysis.schema.json` | **COMPLETE** | Parses local git commit range without reading file contents or checking out code. Categorizes changes, extracts candidate features, redacts sensitive paths/emails/tokens. Verified in `tests/release/*.test.mjs`. |
| **Genuine Evidence Ingestion** | `scripts/evidence/ingest.mjs`, `schemas/evidence-manifest.schema.json` | **COMPLETE** | Scans designated evidence folders, verifies magic bytes (PNG, JPEG, WebP, MP4, WebM), extracts SHA-256 hashes, deduplicates identical assets, extracts dimensions/duration. Verified in `tests/evidence/ingest.test.mjs`. |
| **Storyboard Planner & Scoping** | `scripts/storyboard/plan.mjs`, `schemas/storyboard.schema.json` | **COMPLETE** | Binds candidate features to genuine evidence, distinguishes facts from creative suggestions, implements Gate B scoping (`--features`), Gate C brand/brief overrides, and Gate D blocker auditing. Verified in `tests/storyboard/plan.test.mjs`. |
| **Cryptographic HMAC Approval Gate** | `scripts/common/utils.mjs`, `bin/shipshow.mjs approve` | **COMPLETE** | Calculates HMAC-SHA256 signature over canonicalized storyboard and evidence hashes. Rejects unapproved or tampered storyboards (`TAMPERED_APPROVAL`). Constant-time signature verification. Verified in `tests/approval/*.test.mjs`. |
| **Key Lifecycle & OS Permissions** | `scripts/common/utils.mjs`, `bin/shipshow.mjs rotate-key` | **COMPLETE** | Generates 256-bit cryptographically secure keys outside repository (`~/.shipshow/signing.key`). Windows: strips NTFS inheritance via `icacls` and grants exclusive SID rights. POSIX: enforces `0600`/`0700`. Key rotation archives timestamped backup. Verified in `tests/approval/key-lifecycle.test.mjs` & `tests/packaging/cross-platform-ci.test.mjs`. |
| **Architecture Parser & Mapper** | `scripts/repo/analyze-architecture.mjs`, `schemas/architecture-graph.schema.json` | **COMPLETE** | Parses Docker Compose services/networks, JS/TS routes/imports/clients, and Go modules/routes/DB calls into an architecture graph. Guards against false runtime flows. Verified in `tests/repo/architecture-analyzer.test.mjs`. |
| **Evidence-Grounded Diagram Generator** | `scripts/repo/propose-diagrams.mjs`, `scripts/repo/map-release.mjs` | **COMPLETE** | Transforms architecture graph into candidate motion scenes (component dependency, event flow, impact map). Enforces node complexity limit ($\le 7$) and bounds checking. Verified in `tests/repo/propose-diagrams.test.mjs`. |
| **SVG Vector Motion Engine** | `scripts/render/motion-scene.mjs`, `schemas/motion-scene.schema.json` | **COMPLETE** | Pure SVG animation generator (nodes, directed edges, stroke-dashoffset drawing, traveling flow indicators, staggered scaling, highlights, callouts). Zero external fonts or web dependencies. Verified in `tests/render/motion-scene.test.mjs`. |
| **Declarative Scene Presentation** | `scripts/render/presentation.mjs` | **COMPLETE** | Decouples visual layouts (`mobile_portrait`, `desktop_landscape`, `browser_window`, `frameless`), motion styles (`static`, `scroll`, `swipe`, `zoom`, `drift`), focus highlights (`halo`, `glow`, `pulse`, `border`), and sensitive region masks. Verified in `tests/render/presentation.test.mjs`. |
| **Speech Timing & Duration Bounding** | `scripts/common/timing.mjs` | **COMPLETE** | Deterministic WPM speech duration estimation, character-density floor calculation, intro/outro padding, and timing policies (`warn`, `expand`, `strict`). Verified in `tests/storyboard/timing.test.mjs`. |
| **Voiceover Coordinator** | `scripts/render/narration.mjs`, `bin/shipshow.mjs voiceover` | **COMPLETE** | Extracts voiceover cues from approved storyboards, routes to Kokoro ONNX or Windows SAPI, caches generated `.wav` files, detects overlong audio cues, supports `--no-audio`. Verified in `tests/render/narration.test.mjs`. |
| **Rendering Adapter & Stage Coordinator** | `scripts/render/adapter.mjs` | **COMPLETE** | Independent gatekeeper: verifies disk evidence, checks HMAC approval seal, stages isolated HTML composition, invokes Hyperframes (`npx hyperframes render`), validates MP4 stream via `ffprobe`, cleans up partial renders on failure. Verified in `tests/render/adapter.test.mjs`. |
| **Multi-OS CI Automation** | `.github/workflows/ci.yml` | **COMPLETE** | GitHub Actions matrix workflow covering Windows, Ubuntu, and macOS on Node 22.x & 24.x. Configures FFmpeg installation, runs doctor, runs 292 tests, and tests `npm pack` consumer installation. Verified via unit and workflow checks. |
| **BRAG Agent Skill** | `skills/shipshow/SKILL.md` | **COMPLETE** | Comprehensive skill documentation defining system requirements, unified CLI invocation, input schemas, and 5-stage orchestration workflow. Untouched and verified. |
| **Faceless Shorts Extension** | N/A | **NOT IMPLEMENTED** | No files, schemas, or scripts exist. Zero development has commenced. |

---

## 4. Phase-Wise Implementation Status

ShipShow was built iteratively across 12 major engineering phases. The current codebase reflects complete realization of all 12 phases:

```
[Phase 1: Release Analyzer] ──> [Phase 2: Evidence Ingester] ──> [Phase 3: Storyboard Planner]
         │                                   │                                  │
         └───────────────────────────────────┼──────────────────────────────────┘
                                             ▼
[Phase 4: Render Adapter] ──> [Phase 5: Neural Voiceover] ──> [Phase 6: Scoping & Gate B/C/D]
         │                                   │                                  │
         └───────────────────────────────────┼──────────────────────────────────┘
                                             ▼
[Phase 7: Timing Policies] ──> [Phase 8: Presentation System] ──> [Phase 9: Real Hyperframes Render]
         │                                   │                                  │
         └───────────────────────────────────┼──────────────────────────────────┘
                                             ▼
[Phase 10: SVG Motion Engine] ──> [Phase 11: Architecture-to-Anim & HMAC] ──> [Phase 12: CI & Doctor]
```

- **Phase 1: Git Release Analyzer (`analyze.mjs`)**: Complete. Parses commits and diffstats; outputs `release-analysis.schema.json`.
- **Phase 2: Evidence Ingestion (`ingest.mjs`)**: Complete. Media validation via magic bytes, SHA-256 deduplication; outputs `evidence-manifest.schema.json`.
- **Phase 3: Evidence-Backed Storyboard Planner (`plan.mjs`)**: Complete. Strict fact vs. creative copy separation, no hallucinated associations; outputs `storyboard.schema.json`.
- **Phase 4: Hyperframes Rendering Adapter (`adapter.mjs`)**: Complete. Composition staging, evidence hash re-verification, HTML code injection prevention.
- **Phase 5: Storyboard-Driven Voiceover (`narration.mjs`)**: Complete. Kokoro ONNX neural TTS with SAPI fallback and audio caching.
- **Phase 6: Scoping, Marketing Overrides & Capability Deduplication**: Complete. Implements `--features` filtering (Gate B), brief copy overrides (Gate C), and capability-level attribution.
- **Phase 7: Scene Timing & Speech Duration Policy**: Complete. WPM speech estimation, overlong audio detection, `warn|expand|strict` policies.
- **Phase 8: Declarative Visual Presentations (`presentation.mjs`)**: Complete. Decouples layouts (`mobile_portrait`, `desktop_landscape`, etc.), motion types, masks, and highlights.
- **Phase 9: End-to-End Real Rendering Validation**: Complete. Validated across multiple synthetic and real projects (FinOS Pro v1–v6).
- **Phase 10: Vector Motion Graphics Engine (`motion-scene.mjs`)**: Complete. Standalone SVG animation system with 8 animation primitives and configurable themes.
- **Phase 11: Architecture Mapping & HMAC Cryptographic Security Gate**: Complete. Docker/JS/Go AST analysis (`map-release.mjs`), HMAC-SHA256 storyboard signing, key lifecycle management (`rotate-key`), and NTFS/POSIX ACL enforcement.
- **Phase 12: Packaging, Environment Doctor & Multi-OS CI**: Complete. Unified CLI (`bin/shipshow.mjs`), `doctor` subcommand, `.github/workflows/ci.yml`, and clean consumer packaging audits.

---

## 5. CLI Command Inventory

All 9 commands are accessible via `node bin/shipshow.mjs <command>` (and as `npm run <command>` scripts):

### 1. `shipshow doctor`
- **Purpose**: Diagnostics and readiness verification of local tools, libraries, model files, and disk space.
- **Options**: `--json` (machine-readable report), `--help`.
- **Input**: Host environment state.
- **Output**: Formatted console health report or JSON object. Exit 0 if all core requirements pass.
- **Verified Output**: All 6 core checks PASS; 3 optional speech checks PASS.

### 2. `shipshow analyze`
- **Purpose**: Compare two commits/refs in a local Git repository and extract candidate features.
- **Options**: `--from <ref>` (required), `--to <ref>` (default: `HEAD`), `--repo <dir>` (default: current dir), `--out <file>`, `--allow-out-in-repo`, `--max-commits <n>`, `--max-files <n>`.
- **Input**: Local `.git` commit graph.
- **Output**: JSON adhering to `schemas/release-analysis.schema.json`.

### 3. `shipshow ingest`
- **Purpose**: Validate, hash, and catalogue media files into a verified evidence manifest.
- **Options**: `--dir <dir>`, `--recursive`, `--files <list>`, `--meta <file>`, `--out <file>`, `--allow-out-in-repo`, `--skip-ffprobe`.
- **Input**: Directory of PNG, JPEG, WebP, MP4, or WebM files.
- **Output**: JSON adhering to `schemas/evidence-manifest.schema.json`.

### 4. `shipshow plan`
- **Purpose**: Synthesize release analysis and evidence into an evidence-backed storyboard.
- **Options**: `--release <file>` (required), `--evidence <file>` (required), `--brief <file>`, `--brand <file>`, `--features <list>`, `--timing-policy <warn|expand|strict>`, `--speed <float>`, `--out <file>`, `--allow-out-in-repo`, `--approve`.
- **Input**: `release-analysis.json`, `evidence-manifest.json`, optional user brief and brand configs.
- **Output**: JSON adhering to `schemas/storyboard.schema.json`.

### 5. `shipshow approve`
- **Purpose**: Convenience command to validate and cryptographically sign a clean storyboard for rendering.
- **Options**: `shipshow approve <storyboard.json>`, `--allow-out-in-repo`.
- **Input**: Unapproved or modified `storyboard.json`.
- **Processing**: Derives all blockers (ungrounded claims, missing evidence, orientation mismatch). If clean, signs with active HMAC-SHA256 key, sets `review_summary.status: "approved"` and `render_ready: true`.
- **Output**: Updated `storyboard.json` with valid `approval_signature`. Exit code 3 if blockers exist (`APPROVAL_BLOCKED`).

### 6. `shipshow rotate-key`
- **Purpose**: Rotate local HMAC signing key used to approve storyboards.
- **Options**: `--key-dir <path>`, `--help`.
- **Processing**: Backs up existing key to `signing.key.prev` (or timestamped `.bak`), generates fresh 256-bit key, hardens OS ACLs.
- **Output**: Confirmation with masked key fingerprints.

### 7. `shipshow voiceover`
- **Purpose**: Synthesize neural (Kokoro) or Windows SAPI narration audio from approved storyboard scenes.
- **Options**: `--storyboard <file>` (required), `--output-dir <dir>`, `--voice <code|name>`, `--engine <auto|kokoro|sapi>`, `--speed <0.8-1.3>`, `--timing-policy <warn|strict>`, `--force`.
- **Input**: Approved `storyboard.json`.
- **Output**: Set of `.wav` audio files (`scene-1.wav`, `scene-2.wav`, ...) and metadata manifest.

### 8. `shipshow render`
- **Purpose**: Stage composition and render MP4 marketing video using Hyperframes.
- **Options**: `--storyboard <file>` (required), `--evidence-manifest <file>` (required), `--evidence-dir <dir>`, `--output-dir <dir>` (required), `--voice <voice>`, `--narration-dir <dir>`, `--timing-policy <warn|strict>`, `--no-audio`, `--force-voiceover`, `--speed <float>`, `--tts-engine <auto|kokoro|sapi>`, `--skip-render`, `--quality <draft|high>`, `--allow-out-in-repo`, `--force-overwrite`.
- **Input**: Approved storyboard, evidence manifest, physical evidence media files.
- **Output**: Staged composition directory (`composition/index.html`), `composition-brief.md`, `brag-plan.md`, and final rendered video `brag.mp4`.

### 9. `shipshow map-release`
- **Purpose**: Map repository architecture (Docker, JS/TS, Go) to candidate animation diagrams and a draft storyboard.
- **Options**: `--from <ref>` (required), `--to <ref>`, `--repo <dir>`, `--out <dir>` (required), `--format <16:9|9:16>`, `--allow-out-in-repo`.
- **Input**: Local source code repository and Git diff range.
- **Output**: `architecture-graph.json`, candidate scene JSONs (`component_dependency.json`, `event_flow.json`, `impact_map.json`), and `storyboard-draft.json`.

---

## 6. Test Execution Results

### 6.1 Test Suite Summary
- **Execution Command**: `npm test` (`node --test "tests/**/*.test.mjs"`)
- **Total Test Files**: 25
- **Total Test Suites**: 24
- **Total Tests Executed**: **292**
- **Passing**: **292**
- **Failing**: **0**
- **Skipped**: **0**
- **Cancelled**: **0**
- **Duration**: **36.37 seconds**

### 6.2 Per-File Breakdown

```
| #  | Test File Path                                     | Tests | Status | Key Coverage |
|----|----------------------------------------------------|:-----:|:------:|--------------|
| 1  | tests/approval/adversarial-audit.test.mjs          |  11   |  PASS  | Symlink attacks, dir spoofing, in-repo keys, ACL hardening, corrupted keys |
| 2  | tests/approval/approval-integrity.test.mjs         |   8   |  PASS  | 8 adversarial scenarios: derived blockers, forged seals, evidence tampering |
| 3  | tests/approval/key-lifecycle.test.mjs              |   9   |  PASS  | Clean-install key generation, concurrency, corrupt key files, key rotation |
| 4  | tests/approval/security-verification.test.mjs      |   6   |  PASS  | HMAC unforgeability, key isolation, timestamp tampering, SHIPSHOW_SIGNING_KEY |
| 5  | tests/cli/shipshow.test.mjs                        |   8   |  PASS  | CLI flags, version, usage help, subcommand argument normalization, doctor |
| 6  | tests/common/utils.test.mjs                        |   5   |  PASS  | computeSha256, safePathResolve, traversal checks, text sanitization, HTML escaping |
| 7  | tests/doctor/doctor.test.mjs                       |   6   |  PASS  | Node version boundaries, Git checks, FFmpeg detection, Hyperframes, TTS |
| 8  | tests/evidence/ingest.test.mjs                     |  11   |  PASS  | Magic byte parsers (PNG, JPEG, WebP, MP4, WebM), deduplication, CLI ingestion |
| 9  | tests/orchestration/e2e.test.mjs                   |   2   |  PASS  | Full pipeline e2e with Windows paths containing spaces; missing evidence halts |
| 10 | tests/packaging/cross-platform-ci.test.mjs         |   3   |  PASS  | Cross-platform isolated key handling, NTFS ACL vs POSIX 0600 modes |
| 11 | tests/packaging/diagnostics_recovery.test.mjs      |   9   |  PASS  | 9 doctor dependencies, disk checks, partial MP4 cleanup, audio cache reuse |
| 12 | tests/release/analyze.errors.test.mjs              |  26   |  PASS  | Invalid CLI args, bad commit refs, missing git, corrupt repo handling |
| 13 | tests/release/analyze.git.test.mjs                 |  10   |  PASS  | Real Git commits parsing, multi-author handling, binary files, rename tracking |
| 14 | tests/release/analyze.safety.test.mjs              |   4   |  PASS  | Secret redaction (API keys, tokens, emails), traversal safety, in-repo safety |
| 15 | tests/release/analyze.shallow.test.mjs             |   4   |  PASS  | Detection of shallow clone boundaries and actionable error guidance |
| 16 | tests/release/analyze.unit.test.mjs                |  38   |  PASS  | Pure unit parsing of diffstat, status lines, authors, categories, SHAs |
| 17 | tests/render/adapter.test.mjs                      |  15   |  PASS  | Readiness gate, asset staging, HTML composition generation, ffprobe probe |
| 18 | tests/render/motion-scene.test.mjs                 |  56   |  PASS  | SVG motion engine: 8 animations, 5 shapes, node layout, flow indicators, bounds |
| 19 | tests/render/narration.test.mjs                    |   8   |  PASS  | Cue extraction, Kokoro/SAPI synthesis routing, cache hit reuse, silent mode |
| 20 | tests/render/presentation.test.mjs                 |   8   |  PASS  | Declarative layouts (4 templates), motion types, masks, focus halos, coords |
| 21 | tests/repo/architecture-analyzer.test.mjs          |   9   |  PASS  | Docker Compose parser, JS/TS parser, Go parser, false flow prevention |
| 22 | tests/repo/map-release.cli.test.mjs                |   7   |  PASS  | map-release CLI parsing, required flags, output safety, synthetic repo test |
| 23 | tests/repo/propose-diagrams.test.mjs               |   7   |  PASS  | Diagram complexity cap (MAX_NODES=7), 9:16 portrait bounds, draft storyboard |
| 24 | tests/storyboard/plan.test.mjs                     |  14   |  PASS  | Deterministic matching, no filename guessing, scoping (--features), overrides |
| 25 | tests/storyboard/timing.test.mjs                   |   8   |  PASS  | WPM speech duration estimation, character floor, timing policies (warn/expand) |
|----|----------------------------------------------------|:-----:|:------:|--------------|
| **TOTAL** | **25 Files**                               | **292** | **100% PASS** | **0 Failures, 0 Skipped** |
```

---

## 7. Rendering Capability Assessment

### 7.1 Hyperframes Integration
- **Engine**: `hyperframes@0.8.156` using bundled Headless Chromium.
- **Workflow**:
  1. Adapter verifies all evidence hashes and HMAC approval signature.
  2. Staged composition created at `<out>/composition/index.html` with localized asset copies.
  3. Hyperframes renders video: `npx hyperframes render --output <out>/brag.mp4 --quality <draft|high>`.
  4. Post-render validation probes `brag.mp4` with `ffprobe` for valid H.264 video stream, positive duration, and non-zero byte size.
  5. If render fails or produces 0-byte output, the adapter unlinks the broken output immediately (`partial-output cleanup`).

### 7.2 Audio & Speech Synthesis
- **Neural Voiceover (Kokoro ONNX)**:
  - Synthesizes 24kHz studio-quality `.wav` audio cues (`models/kokoro/kokoro-v1.0.onnx`).
  - Supports multiple voice profiles: `af_heart` (default), `am_adam`, `af_bella`, `am_michael`, `af_sarah`.
  - Performs acoustic silence trimming (`-42dB` threshold with 70ms padding) and peak normalization (`-1.0dB`).
  - Speed bounds enforced: `[0.8, 1.3]` (default: 1.05).
- **Windows SAPI Fallback**:
  - `scripts/render/synthesize_narration.ps1` provides automated zero-dependency speech synthesis on Windows using Microsoft Desktop voices.
- **Silent Rendering**:
  - `--no-audio` flag stages zero audio tags and renders completely silent videos without Python or SAPI requirements.
- **Audio Cache**:
  - Retrying renders checks existing `.wav` files in `narration-dir` and reuses matching audio cues without re-synthesizing.

### 7.3 Motion Graphics & SVG Animation
- **Engine**: Pure SVG and CSS keyframe generator in `scripts/render/motion-scene.mjs`.
- **Primitives**:
  - Nodes: rectangles, rounded boxes, pills, circles, diamonds.
  - Edges: straight and cubic Bezier paths with arrowheads.
  - Animations: `fade_in`, `scale_in`, `draw_edge` (via `stroke-dashoffset`), `flow_indicator` (circles traveling along paths), `node_highlight`, `title_reveal`, `callout_appear`.
  - Zero external fonts: uses system font stack (`Outfit, Inter, system-ui, sans-serif`).

### 7.4 Layouts & Formats
- **Portrait (9:16)**:
  - Canvas: $1080 \times 1920$. Template: `mobile_portrait`. Reference viewport: $780 \times 1510$.
  - Coordinate bounds enforced: all nodes, badges, headlines, and callouts strictly stay within canvas boundaries.
- **Landscape (16:9)**:
  - Canvas: $1920 \times 1080$. Templates: `desktop_landscape` ($1600 \times 900$ card), `browser_window` ($1540 \times 880$ chrome), and `frameless` ($1920 \times 1080$).
- **Verified Render Output Samples on Disk**:
  - Multiple full MP4 video renders exist in `validation_run/` (e.g. `fin-os-pro-ad-v6.mp4` at 6,275,091 bytes, `tests/fixtures/render-output/brag.mp4` at 35,824 bytes, 1920x1080 H.264 30fps).

---

## 8. Architecture Diagram

```mermaid
flowchart TD
    subgraph S1["Stage 1: Discovery & Release Analysis"]
        GitRepo["Local Git Repository\n(Refs: from...to)"] --> Analyzer["scripts/release/analyze.mjs\n(shipshow analyze)"]
        Analyzer --> ReleaseJSON["release-analysis.json\n(Candidate Features cf-1...)"]
    end

    subgraph S2["Stage 2: Architecture & Genuine Evidence"]
        SourceCode["Repo Source Code\n(Docker, JS/TS, Go)"] --> ArchMapper["scripts/repo/map-release.mjs\n(shipshow map-release)"]
        ArchMapper --> ArchGraph["architecture-graph.json\n+ SVG Motion Scenes"]
        
        MediaFiles["Screenshots & Recordings\n(PNG, JPEG, WebP, MP4)"] --> Ingester["scripts/evidence/ingest.mjs\n(shipshow ingest)"]
        Ingester --> EvidenceJSON["evidence-manifest.json\n(Asset SHA-256 Digests)"]
    end

    subgraph S3["Stage 3: Evidence-Grounded Planning"]
        ReleaseJSON --> Planner["scripts/storyboard/plan.mjs\n(shipshow plan)"]
        EvidenceJSON --> Planner
        ArchGraph -.-> Planner
        BriefConfig["brief.json & brand.json\n(Optional Overrides)"] --> Planner
        Planner --> StoryboardDraft["storyboard.json\n(status: pending_review,\nrender_ready: false)"]
    end

    subgraph S4["Stage 4: Security Approval Gate"]
        StoryboardDraft --> Approver["bin/shipshow.mjs approve\n(Gate Evaluator)"]
        SigningKey["~/.shipshow/signing.key\n(256-bit HMAC Key\nRestricted NTFS/POSIX ACL)"] --> Approver
        Approver -->|Valid Claims & Evidence| StoryboardApproved["storyboard.json\n(status: approved,\nrender_ready: true,\napproval_signature: HMAC-SHA256)"]
        Approver -->|Ungrounded or Missing| BlockerHalt["Exit Code 3\nAPPROVAL_BLOCKED"]
    end

    subgraph S5["Stage 5: Audio Narration & Rendering"]
        StoryboardApproved --> Narration["scripts/render/narration.mjs\n(shipshow voiceover)"]
        Narration -->|Kokoro ONNX / SAPI| AudioWavs["WAV Audio Cues\n(scene-1.wav...)"]
        
        StoryboardApproved --> Adapter["scripts/render/adapter.mjs\n(shipshow render)"]
        EvidenceJSON --> Adapter
        AudioWavs --> Adapter
        
        Adapter --> Composition["composition/index.html\n+ Staged Media Assets"]
        Composition --> Hyperframes["Hyperframes Engine\n(npx hyperframes render)"]
        Hyperframes --> RawMP4["brag.mp4"]
        RawMP4 --> ProbeValidate["ffprobe Stream & Duration Check"]
        ProbeValidate --> VerifiedDeliverable["Final Verified Video\n(brag.mp4)"]
    end
```

---

## 9. Security and Reliability Findings

### 9.1 Strengths & Defensive Controls
1. **Cryptographic Approval Gate (HMAC-SHA256)**:
   - Approval creates a deterministic HMAC-SHA256 signature binding canonicalized storyboard content, reviewer timestamps, and evidence SHA-256 hashes.
   - Any manual edit to JSON after approval (e.g. flipping `"render_ready": true` or altering voiceover text) invalidates the signature (`TAMPERED_APPROVAL`), halting rendering immediately.
   - Uses Node's `crypto.timingSafeEqual` to prevent timing side-channel attacks during signature verification.
2. **Key Storage & ACL Hardening**:
   - `assertSafeKeyLocation` strictly forbids storing signing keys inside the repository working tree.
   - On Windows: Keys default to `%USERPROFILE%\.shipshow\signing.key`. NTFS inheritance is stripped (`icacls /inheritance:r`), and access is granted exclusively to the active user's SID (`/grant:r $username:(R,W)`).
   - On POSIX: Files are chmodded to `0600`, directories to `0700`.
   - Key strings are masked in logs and reports (`maskKey`: e.g. `a1b2...c3d4 (64 chars)`).
3. **No External Network Leaks / 100% Offline Operation**:
   - Zero telemetry, zero external AI calls, zero remote package fetching during execution. All operations execute strictly locally.
4. **Path Traversal & Injection Prevention**:
   - `safePathResolve` enforces that all relative paths stay inside the root directory and forbids symlink directory escapes.
   - Untrusted Git commit messages, PR titles, and user strings are stripped of Unicode directional overrides (bidi spoofing) and ASCII control characters via `sanitizeText`, and escaped via `escapeHtml` before rendering into HTML.
5. **Accidental Package Publication Defense**:
   - `package.json` contains `"private": true`, preventing accidental `npm publish`.
   - `.github/workflows/ci.yml` enforces read-only token permissions: `permissions: contents: read`.

### 9.2 Reliability & Fault Tolerance
- **Atomic Cleanup on Failure**:
  If Hyperframes rendering crashes, times out, or produces a 0-byte or corrupted MP4 file, `adapter.mjs` unlinks the partial output file immediately. Retries never encounter corrupted leftovers.
- **Audio Cache Idempotency**:
  Generated audio cues are hashed and cached; re-running render does not re-synthesize existing valid cues.
- **Overlong Cue Bounding**:
  When speech duration exceeds scene suggested duration, a warning is logged (`DURATION_EXCEEDED`), and playback is bounded within the scene window to prevent audio overlapping into the subsequent scene.

---

## 10. Known Bugs and Technical Debt

1. **Untracked Working Tree (Highest Critical Risk)**:
   - **Severity**: **CRITICAL**
   - **File**: Entire working tree (`.github/`, `bin/`, `scripts/`, `schemas/`, `tests/`, `README.md`, etc.).
   - **Details**: As identified in Section 2, only the initial empty commit (`7c576d5`) is tracked in Git. The entire functional codebase is untracked. A developer or script running `git clean -fd` would wipe out the entire repository with zero ability to recover from Git history.
2. **Missing `repository` Field in `package.json`**:
   - **Severity**: **LOW**
   - **File**: `package.json`
   - **Details**: `package.json` specifies `"name": "shipshow"`, `"private": true`, and `"version": "0.1.0"`, but omits `"repository": { "type": "git", "url": "..." }`. While private, tools like npm emit minor warnings during packaging.
3. **Doctor CLI Subcommand Argument Handling**:
   - **Severity**: **LOW**
   - **File**: `bin/shipshow.mjs:123` -> `scripts/doctor.mjs`
   - **Details**: Running `node bin/shipshow.mjs doctor --help` executes the full environment diagnostics suite rather than displaying CLI options. While harmless (diagnostics pass cleanly), standard CLI conventions expect `--help` to show options (`--json`, etc.).
4. **Artifact Growth in `validation_run/`**:
   - **Severity**: **LOW**
   - **File**: `validation_run/` (several gigabytes of rendered MP4s, temporary frames, and test directories)
   - **Details**: `validation_run/` contains artifacts from past testing phases. While properly ignored in `.gitignore`, local disk usage could accumulate over time if not periodically cleared.

---

## 11. Missing or Incomplete Functionality

1. **Faceless Shorts Extension**:
   - **Status**: **NOT IMPLEMENTED**
   - **Details**: The requested Faceless Shorts extension (automated short-form vertical video generation with automated captions, stock footage/animations, and voice narration) has not been designed or coded. No files exist in the repository. Per strict instructions, feature development was not initiated.
2. **Remote Git Origin & Continuous Deployment**:
   - **Status**: **INCOMPLETE INFRASTRUCTURE**
   - **Details**: The repository has no remote origin configured (`git remote -v` is empty). While `.github/workflows/ci.yml` is fully designed and locally verified, it has never been pushed to a remote GitHub repository to run on cloud hosted runners.
3. **Publishing Configuration**:
   - **Status**: **INTENTIONALLY BLOCKED**
   - **Details**: `"private": true` is present in `package.json` and no publishing scripts or NPM tokens exist. If ShipShow is intended to be distributed as a public CLI via `npm install -g shipshow`, an open-source release workflow and license clearance review will be required before removing `"private": true`.

---

## 12. Recommended Next Steps (Prioritized by Severity)

### Priority 1: CRITICAL — Commit Untracked Working Tree
- **Action**: Commit the existing codebase to Git immediately:
  ```bash
  git add .github/ .gitignore .npmignore LICENSE README.md bin/ package.json package-lock.json phase2_plan.md phase3_plan.md schemas/ scripts/ skills/ tests/
  git commit -m "feat(shipshow): complete core implementation (Phases 1 through 12.2)"
  git tag v0.1.0
  ```
- **Rationale**: Mitigates the existential risk of catastrophic code loss via `git clean` or directory reset.

### Priority 2: HIGH — Connect Remote Repository & Trigger CI
- **Action**:
  1. Add remote repository: `git remote add origin <repo-url>`.
  2. Push `master` and tags: `git push -u origin master --tags`.
  3. Verify automated matrix execution across Windows, Ubuntu, and macOS runners in GitHub Actions (`.github/workflows/ci.yml`).

### Priority 3: MEDIUM — Enhance Doctor CLI `--help` Handling
- **Action**: Update `scripts/doctor.mjs` to intercept `--help` / `-h` and display usage information (`Usage: shipshow doctor [--json]`) instead of immediately running all dependency diagnostics.

### Priority 4: LOW — Repository Metadata Polish
- **Action**: Add `"repository"`, `"author"`, and `"bugs"` metadata fields to `package.json` to complete standard package hygiene.

### Priority 5: FUTURE — Design & Implement Faceless Shorts Extension
- **Action**: Once the core codebase is securely committed and pushed to remote Git, define an engineering phase plan for the Faceless Shorts extension (vertical 9:16 aspect ratio templates, word-by-word animated caption overlays, and audio track ducking).

---

## Audit Verdict & Sign-Off

| Metric | Measured Baseline | Verdict |
|---|---|---|
| **Repository Integrity** | 1 empty commit; untracked working files | **ACTION REQUIRED (Commit working tree)** |
| **Test Suite** | 292 passing tests across 24 suites | **PASS (100% clean)** |
| **Dependency Health** | Hyperframes 0.8.156 installed, 0 vulnerabilities | **PASS** |
| **Environment Doctor** | All 6 required + 3 optional checks PASS | **PASS** |
| **Cryptographic Security** | HMAC-SHA256 seal + NTFS/POSIX ACLs verified | **PASS** |
| **Video Rendering** | Verified real 16:9 & 9:16 MP4 outputs | **PASS** |
| **Phase 12.2 Baseline** | Unchanged and fully reproducible | **PASS** |

**Signed**:  
*Independent Senior Software Architect, Repository Auditor, and QA Engineer*  
*Date: 2026-11-09*
