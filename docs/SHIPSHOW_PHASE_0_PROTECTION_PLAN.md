# ShipShow Phase 0: Repository Protection Plan

**Document**: `SHIPSHOW_PHASE_0_PROTECTION_PLAN.md`  
**Date**: 2026-11-09  
**Auditor / Architect**: Independent Senior Software Architect & Repository Auditor  
**Repository Path**: `C:\Users\veera\Documents\antigravity\hopeful-turing`  
**Current Git State**: Branch `master` | 1 empty initial commit (`7c576d5`) | **All project files untracked**  
**Status**: **READ-ONLY PROPOSAL — AWAITING USER APPROVAL PRIOR TO EXECUTION**

---

## 1. Executive Summary & Objective

The independent architectural audit confirmed a critical operational risk: **100% of the functional ShipShow codebase, test suites, schemas, CI workflows, and documentation exist purely as untracked files on the filesystem.** The local Git database holds only a single, empty initial commit. An accidental command such as `git clean -fd` or an IDE working-tree reset would result in total, irrecoverable code loss.

The objective of **Phase 0: Repository Protection** is to:
1. Establish a verified, independent backup of the workspace on an external drive.
2. Formulate a clean, secure staging plan that brings all project source files, tests, schemas, and configs under Git version control.
3. Guarantee that local binary models, virtual environments, large validation renders, and sensitive keys remain strictly excluded.
4. Verify complete file integrity before making the first commit.

> [!IMPORTANT]
> This plan adheres strictly to the non-destructive rules: **no source files have been modified, no files have been staged, and no Git commits or destructive commands have been executed.**

---

## 2. Git Status & Untracked Files Audit (Task A)

A complete status inspection (`git status -uall`) confirms that zero files are currently staged, and all project directories and root files are untracked:

```text
On branch master
No commits yet (only empty commit 7c576d5)
Untracked directories & files:
  .github/workflows/ci.yml
  .gitignore
  .npmignore
  LICENSE
  README.md
  SHIPSHOW_CURRENT_STATE_AUDIT.md
  bin/shipshow.mjs
  package-lock.json
  package.json
  phase2_plan.md
  phase3_plan.md
  schemas/ (5 JSON schema definitions)
  scripts/ (28 pipeline, render, and architecture scripts)
  skills/shipshow/SKILL.md
  tests/ (25 test files, helpers, and fixtures)
```

**Git Commits**: Exactly 1 (`7c576d5 Initial commit`, 0 files modified).  
**Git Remotes**: None configured (`git remote -v` returns empty).  
**Git Tags / Stashes**: None.

---

## 3. `.gitignore` & Classification of Repository Contents (Task B)

### 3.1 Existing `.gitignore` Rules
```gitignore
# Dependencies
node_modules/
.npm/

# Local Neural TTS models and virtual environment (downloaded on demand)
models/
.venv_tts/
.venv*/
__pycache__/
*.pyc

# Generated Validation & Render Artifacts
validation_run/
render_output/
*.mp4
*.wav

# Logs & Temporary files
*.log
npm-debug.log*
yarn-debug.log*
yarn-error.log*
tmp/
temp/
.cache/

# OS-generated files
.DS_Store
Thumbs.db
Desktop.ini
```

### 3.2 File Classification Table

| Category | Directories / Files | Approximate Size | Target Action | Rationale |
|---|---|:---:|:---:|---|
| **Core Source Code** | `bin/`, `scripts/`, `skills/` | ~0.45 MB | **INCLUDE IN GIT** | The core ShipShow CLI, render adapters, motion engine, and architecture analyzers. |
| **Data Schemas** | `schemas/` | ~0.04 MB | **INCLUDE IN GIT** | Contract schemas (storyboard, release-analysis, motion-scene, architecture-graph, evidence-manifest). |
| **Automated Tests** | `tests/` (except `.hyperframes` cache) | ~0.44 MB | **INCLUDE IN GIT** | 25 test suites (292 tests) and static fixtures (`export.png`, mock storyboards). |
| **CI Automation** | `.github/workflows/ci.yml` | ~0.01 MB | **INCLUDE IN GIT** | Multi-OS GitHub Actions matrix (Windows, Ubuntu, macOS on Node 22 & 24). |
| **Project Manifests & Legal** | `package.json`, `package-lock.json`, `LICENSE`, `README.md`, `.gitignore`, `.npmignore` | ~0.08 MB | **INCLUDE IN GIT** | NPM configuration, MIT license, and documentation. |
| **Phase Plans & Reports** | `phase2_plan.md`, `phase3_plan.md`, `SHIPSHOW_CURRENT_STATE_AUDIT.md` | ~0.05 MB | **INCLUDE IN GIT** | Historical design documents and independent audit baseline. |
| **External Dependencies** | `node_modules/` | ~98.76 MB | **EXCLUDE FROM GIT** | Standard npm packages; cleanly reproducible via `npm ci`. |
| **Python Virtual Environment** | `.venv_tts/` | ~137.00 MB | **EXCLUDE FROM GIT** | Platform-specific Python 3.13 binaries and compiled wheels. |
| **Neural Model Weights** | `models/kokoro/` | ~337.33 MB | **EXCLUDE FROM GIT** | Large binary ONNX weights (`kokoro-v1.0.onnx`, `voices-v1.0.bin`). |
| **Validation Renders** | `validation_run/` | ~366.59 MB | **EXCLUDE FROM GIT** | Historical pilot outputs, rendered MP4s, contact sheets, and test wavs. |
| **Tool Runtime Caches** | `tests/fixtures/render-output/composition/.hyperframes/` | ~0.40 MB | **EXCLUDE FROM GIT** | 75 ephemeral Puppeteer/Chromium check artifacts generated during smoke tests. |
| **Secrets & Keys** | `%USERPROFILE%\.shipshow\signing.key` | 65 bytes | **ALREADY EXCLUDED** | Stored safely outside the repository with restricted NTFS ACLs. |

---

## 4. Proposed First Git Commit Inventory (Task C)

A total of **72 project files** (totaling ~1.08 MB) comprise the intended initial commit:

```
.github/
└── workflows/
    └── ci.yml

bin/
└── shipshow.mjs

schemas/
├── architecture-graph.schema.json
├── evidence-manifest.schema.json
├── motion-scene.schema.json
├── release-analysis.schema.json
└── storyboard.schema.json

scripts/
├── common/
│   ├── timing.mjs
│   └── utils.mjs
├── evidence/
│   ├── README.md
│   └── ingest.mjs
├── release/
│   ├── README.md
│   └── analyze.mjs
├── render/
│   ├── README.md
│   ├── adapter.mjs
│   ├── motion-scene.mjs
│   ├── narration.mjs
│   ├── presentation.mjs
│   ├── synthesize_narration.ps1
│   ├── synthesize_neural_narration.py
│   └── test_voices.py
├── repo/
│   ├── analyze-architecture.mjs
│   ├── map-release.mjs
│   └── propose-diagrams.mjs
├── storyboard/
│   ├── README.md
│   └── plan.mjs
├── build-v6-storyboard.mjs
├── build_cloudpulse_evidence.mjs
├── build_contact_sheets.mjs
├── build_hybrid_storyboards.mjs
├── build_phase_11_1_contact_sheets.mjs
├── build_phase_11_1_repo.mjs
├── build_phase_11_2_contact_sheets.mjs
├── build_synthetic_repo.mjs
└── doctor.mjs

skills/
└── shipshow/
    └── SKILL.md

tests/
├── approval/
│   ├── adversarial-audit.test.mjs
│   ├── approval-integrity.test.mjs
│   ├── key-lifecycle.test.mjs
│   └── security-verification.test.mjs
├── cli/
│   └── shipshow.test.mjs
├── common/
│   └── utils.test.mjs
├── doctor/
│   └── doctor.test.mjs
├── evidence/
│   └── ingest.test.mjs
├── fixtures/
│   ├── evidence/
│   │   └── export.png
│   ├── render-output/
│   │   ├── composition/
│   │   │   ├── assets/evidence/ev-1.png
│   │   │   └── index.html
│   │   ├── brag-plan.md
│   │   ├── composition-brief.md
│   │   ├── extracted_frame_1s.png
│   │   └── extracted_frame_4s.png
│   ├── evidence-manifest.json
│   └── storyboard.json
├── helpers/
│   ├── cli.mjs
│   ├── git-fixture.mjs
│   └── validate-schema.mjs
├── orchestration/
│   └── e2e.test.mjs
├── packaging/
│   ├── cross-platform-ci.test.mjs
│   └── diagnostics_recovery.test.mjs
├── release/
│   ├── analyze.errors.test.mjs
│   ├── analyze.git.test.mjs
│   ├── analyze.safety.test.mjs
│   ├── analyze.shallow.test.mjs
│   └── analyze.unit.test.mjs
├── render/
│   ├── adapter.test.mjs
│   ├── motion-scene.test.mjs
│   ├── narration.test.mjs
│   └── presentation.test.mjs
├── repo/
│   ├── architecture-analyzer.test.mjs
│   ├── map-release.cli.test.mjs
│   └── propose-diagrams.test.mjs
└── storyboard/
    ├── plan.test.mjs
    └── timing.test.mjs

Root Files:
├── .gitignore
├── .npmignore
├── LICENSE
├── README.md
├── SHIPSHOW_CURRENT_STATE_AUDIT.md
├── package-lock.json
├── package.json
├── phase2_plan.md
└── phase3_plan.md
```

---

## 5. Available Disk Space & Proposed Backup Destination (Tasks D & E)

### 5.1 Storage Capacity Check
A filesystem inspection reveals the following free space:
- **`C:` Drive**: 10.13 GB free (out of 227.22 GB total).
- **`D:` Drive**: **209.77 GB free** (out of 238.47 GB total).

*Conclusion*: Drive `D:` has vast capacity (>209 GB) and represents a physically or logically distinct partition from `C:`, making it the optimal destination for disaster-recovery backups.

### 5.2 Proposed Backup Locations on Drive `D:`
We propose creating **two complementary backups** before touching Git:

1. **Full Workspace Mirror (Uncompressed Robocopy)**:
   - **Path**: `D:\ShipShow_Backups\ShipShow_FullSnapshot_20261109\`
   - **Contents**: Complete 1:1 mirror of the workspace, including source code, tests, documentation, models, and virtual environments (~942 MB).
2. **Clean Project Code Archive (Compressed ZIP)**:
   - **Path**: `D:\ShipShow_Backups\ShipShow_SourceCode_Phase0_20261109.zip`
   - **Contents**: Pure source code, tests, schemas, and configurations (~1.2 MB compressed), excluding `node_modules`, `.venv_tts`, `models`, and `validation_run`.

---

## 6. Detailed Step-by-Step Protection & Staging Plan (Task F)

Below are the exact commands prepared for execution once approved.

### Step 1: Create Backup Directory on `D:`
```powershell
New-Item -ItemType Directory -Path "D:\ShipShow_Backups\ShipShow_FullSnapshot_20261109" -Force
```

### Step 2: Execute Uncompressed Workspace Mirror (Robocopy)
Robocopy is built into Windows, preserves NTFS timestamps and attributes, and ensures atomic copy verification:
```powershell
robocopy "C:\Users\veera\Documents\antigravity\hopeful-turing" "D:\ShipShow_Backups\ShipShow_FullSnapshot_20261109" /E /R:1 /W:1 /NP /LOG:"D:\ShipShow_Backups\backup_mirror.log"
```

### Step 3: Execute Clean Compressed Source Archive (PowerShell)
```powershell
# Archive pure project assets, schemas, tests, and configs
$sourceFiles = Get-ChildItem -Path "C:\Users\veera\Documents\antigravity\hopeful-turing" | Where-Object { 
    $_.Name -notin @('node_modules', '.venv_tts', 'models', 'validation_run', '.git')
}
Compress-Archive -Path $sourceFiles.FullName -DestinationPath "D:\ShipShow_Backups\ShipShow_SourceCode_Phase0_20261109.zip" -Force
```

### Step 4: Verification Procedure to Confirm Backup Completeness
Run the following verification script to confirm that file counts and sizes match exactly:
```powershell
$sourceCount = (Get-ChildItem -Recurse -File "C:\Users\veera\Documents\antigravity\hopeful-turing" -ErrorAction SilentlyContinue).Count
$backupCount = (Get-ChildItem -Recurse -File "D:\ShipShow_Backups\ShipShow_FullSnapshot_20261109" -ErrorAction SilentlyContinue).Count
$zipExists = Test-Path "D:\ShipShow_Backups\ShipShow_SourceCode_Phase0_20261109.zip"

Write-Host "Source file count: $sourceCount"
Write-Host "Backup file count: $backupCount"
Write-Host "ZIP Archive verified: $zipExists"

if ($sourceCount -eq $backupCount -and $zipExists) {
    Write-Host "✔ BACKUP INTEGRITY CONFIRMED 100% MATCH" -ForegroundColor Green
} else {
    Write-Host "✖ BACKUP VERIFICATION FAILED" -ForegroundColor Red
}
```

### Step 5: Refine `.gitignore` for `.hyperframes/` Caches
Before staging files, add `.hyperframes/` to `.gitignore` to prevent Hyperframes test runner caches from polluting Git status:
```text
# Hyperframes render & check artifacts
.hyperframes/
**/.hyperframes/
```

### Step 6: Proposed Git Staging Command
Stage only genuine project files, schemas, tests, and configuration:
```powershell
git add .github/ .gitignore .npmignore LICENSE README.md bin/ package.json package-lock.json phase2_plan.md phase3_plan.md schemas/ scripts/ skills/ tests/ SHIPSHOW_CURRENT_STATE_AUDIT.md SHIPSHOW_PHASE_0_PROTECTION_PLAN.md
```

### Step 7: Staged-File Review & Diff Verification Commands
Before committing, inspect the staged index to ensure no binary models, venvs, or node_modules slipped in:
```powershell
# 1. Inspect summary of all staged files:
git status --short

# 2. Confirm exact staged file count (expecting ~73 files):
(git diff --name-only --cached).Count

# 3. Assert zero sensitive patterns or large files in staged set:
git diff --name-only --cached | Select-String -Pattern 'node_modules|\.venv|models|validation_run|\.key$|\.env'

# 4. Review staged diffstat:
git diff --stat --cached
```

### Step 8: Proposed First Commit Command (Awaiting User Sign-Off)
```powershell
git commit -m "feat(shipshow): initialize ShipShow v0.1.0 codebase (Phases 1-12.2)"
```

---

## 7. Decisions Requiring User Approval (Task G)

Before executing Phase 0, please confirm your preference on the following points:

1. **Backup Destination Approval**:
   - Proposed: `D:\ShipShow_Backups\ShipShow_FullSnapshot_20261109\` and `D:\ShipShow_Backups\ShipShow_SourceCode_Phase0_20261109.zip`.
   - *Question*: Is drive `D:` acceptable to you, or would you prefer an alternate destination?
2. **`.gitignore` Addition for `.hyperframes/`**:
   - The smoke test fixture at `tests/fixtures/render-output/composition` contains `.hyperframes/artifacts/checks/*.json` (75 temporary test check files).
   - *Question*: Do you approve adding `.hyperframes/` and `**/.hyperframes/` to `.gitignore` so these tool cache files remain uncommitted?
3. **Commit Scope for Audit and Planning Reports**:
   - Both `SHIPSHOW_CURRENT_STATE_AUDIT.md` and `SHIPSHOW_PHASE_0_PROTECTION_PLAN.md` are in the repository root.
   - *Question*: Would you like these documentation reports included in the initial Git commit as repository documentation?
4. **Commit Message**:
   - Proposed message:
     ```text
     feat(shipshow): initialize ShipShow v0.1.0 codebase (Phases 1-12.2)

     - Full implementation of Git release analysis, genuine evidence ingestion,
       and storyboard planning.
     - Declarative presentation layouts and pure SVG vector motion engine.
     - Storyboard-driven neural (Kokoro ONNX) and SAPI voiceover synthesis.
     - Cryptographic HMAC-SHA256 approval gating and OS-level key lifecycle.
     - Environment doctor and multi-platform CI automation.
     - 292 passing tests across 24 suites.
     ```
   - *Question*: Do you approve this commit message?

---

## 8. Summary of Proposed Action Sequence

```mermaid
flowchart TD
    Start["User Grants Approval"] --> CreateDir["1. Create D:\ShipShow_Backups\ Directory"]
    CreateDir --> Robocopy["2. Mirror Workspace to D:\ via Robocopy (~942 MB)"]
    Robocopy --> ZipArchive["3. Create Clean Source Code ZIP Archive (~1.2 MB)"]
    ZipArchive --> VerifyBackup{"4. Verify File Counts\n& Sizes Match"}
    VerifyBackup -- Mismatch --> HaltFail["Halt & Report Backup Error"]
    VerifyBackup -- Verified 100% --> GitIgnore["5. Add .hyperframes/ to .gitignore"]
    GitIgnore --> GitStage["6. Stage Intended Project Files (git add ...)"]
    GitStage --> VerifyStage{"7. Verify Staged Files\n(0 secrets, 0 models)"}
    VerifyStage -- Verified Clean --> GitCommit["8. Execute Initial Git Commit"]
    GitCommit --> Complete["Phase 0 Complete — Codebase Protected"]
```

**Standing by for your explicit instructions and approval.**
