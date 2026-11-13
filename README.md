# ShipShow: Evidence-Backed Release Marketing Videos

[![ShipShow CI](https://github.com/vgonisetti/ShipShow/actions/workflows/ci.yml/badge.svg)](https://github.com/vgonisetti/ShipShow/actions/workflows/ci.yml)

ShipShow is an independently maintained, open-source developer tool derived from BRAG (`latent-spaces/brag`).

ShipShow transforms Git software releases into verified, evidence-backed product demo videos and marketing assets. Unlike generic AI video generators, ShipShow binds video scenes to **real Git commits**, **verified application screenshots or recordings**, and **evidence-grounded architecture diagrams**, enforcing human review and cryptographic evidence verification before video rendering.

---

## Key Differentiators

1. **Release-Aware Marketing**: Analyzes commits and diffs between Git tags/refs to identify genuine candidate features and changes.
2. **Evidence-Backed Storyboards**: Every feature scene connects to genuine application screenshots or recordings catalogued with SHA-256 integrity digests.
3. **Architecture-to-Animation**: Analyzes repository architecture (Docker Compose, routes, client calls, databases) and generates evidence-grounded animated SVG motion diagrams.
4. **Fact vs. Creative Copy Distinction**: Factual product claims and commit SHAs are kept grounded and traceable; creative headlines and voiceover suggestions are clearly isolated.
5. **Cryptographic Approval Gate**: Storyboards default to `pending_review` and `render_ready: false`. Approval generates an HMAC-SHA256 signature binding canonical storyboard content, reviewer metadata, and evidence digests. Direct JSON editing or post-approval tampering invalidates the signature and halts rendering (`TAMPERED_APPROVAL`).
6. **Anti-Tampering & Local Security**: Zero external AI or network calls; physical evidence files on disk are re-hashed before rendering; directory traversal is strictly prevented; local signing keys are protected with restricted NTFS ACLs / POSIX mode 0600.
7. **Template & Visual Decoupling**: Declarative layouts (`mobile_portrait`, `desktop_landscape`, `browser_window`, `frameless`), motion styles, focus halos, and sensitive region masks without project-specific hardcoding.
8. **Storyboard-Driven Narration**: Synthesizes neural voiceover cues (`af_heart`, `am_adam`, etc.) directly from approved storyboard text or falls back to silent video rendering.

---

## Prerequisites & Installation

### Core Required Dependencies
ShipShow requires the following core tools for local analysis and video rendering:
- **Node.js**: `v22+` (v24 LTS recommended).
- **Git**: `>=2.30.0` installed and accessible on `PATH`.
- **FFmpeg & ffprobe**: Required for media extraction, audio duration measurement, and video inspection.
  - Windows: `winget install Gyan.FFmpeg`
  - macOS: `brew install ffmpeg`
  - Linux: `sudo apt install ffmpeg`
- **Hyperframes**: Installed as a project dependency:
  ```bash
  npm install
  ```

### Optional Local Neural Voiceover (Kokoro TTS)
Neural voiceover synthesis is completely optional. If omitted, ShipShow supports Windows SAPI or silent rendering (`--no-audio`) with zero Python requirements.

To enable local neural TTS with Kokoro:
1. Create a dedicated virtual environment in `.venv_tts`:
   ```bash
   python -m venv .venv_tts
   ```
2. Install ONNX runtime and soundfile dependencies:
   ```bash
   # Windows:
   .\.venv_tts\Scripts\pip install kokoro-onnx soundfile
   # macOS / Linux:
   ./.venv_tts/bin/pip install kokoro-onnx soundfile
   ```
3. Download Kokoro ONNX model weights into `models/kokoro/`:
   - `kokoro-v1.0.onnx` (model weights)
   - `voices-v1.0.bin` (voice profiles)

### Verify Environment Readiness
Run the built-in diagnostic doctor at any time:
```bash
npm run doctor
# or
node bin/shipshow.mjs doctor
```

---

## Unified CLI Commands

ShipShow exposes all core capabilities through `node bin/shipshow.mjs <command>` (or `npm run <command>`):

| Command | Description |
|---|---|
| `doctor` | Check dependencies, tools, schemas, and free disk space |
| `analyze` | Analyze Git repository commits between refs |
| `capture` | Automated screenshot and recording capture from web application routes |
| `ingest` | Catalogue and hash genuine evidence screenshots/recordings |
| `plan` | Generate a structured, evidence-grounded storyboard |
| `map-release` | Analyze repository architecture and propose candidate diagrams |
| `review` | Visual review web dashboard to inspect scenes, evidence, and sign storyboards |
| `approve` | Validate and cryptographically sign a reviewable storyboard for rendering |
| `reseal` | Re-seal an approved storyboard with an asymmetric Ed25519 signature |
| `rotate-key` | Rotate local approval signing key with timestamped backup |
| `voiceover` | Synthesize neural voiceover audio cues from storyboard |
| `render` | Stage composition and render MP4 marketing video |

---

## Quick-Start Walkthrough

### 1. Analyze Release Diffs
Analyze changes between two Git tags or commit references:
```bash
node bin/shipshow.mjs analyze \
  --from v1.0.0 \
  --to v1.1.0 \
  --out /tmp/release-analysis.json
```

### 2. Capture or Ingest Genuine Product Evidence

Automate screenshot capture directly from your running web app:
```bash
node bin/shipshow.mjs capture \
  --url http://localhost:3000 \
  --routes /,/dashboard,/settings \
  --out /tmp/evidence
```

Or scan an existing evidence directory to generate a cryptographic manifest:
```bash
node bin/shipshow.mjs ingest \
  --dir /tmp/evidence \
  --meta /tmp/evidence/metadata.json \
  --out /tmp/evidence-manifest.json
```

### 3. Generate the Storyboard Plan
Combine release analysis and evidence into a reviewable storyboard:
```bash
node bin/shipshow.mjs plan \
  --release /tmp/release-analysis.json \
  --evidence /tmp/evidence-manifest.json \
  --out /tmp/storyboard.json
```

### 3b. (Alternative) Map Release Architecture into Animated Diagrams
Analyze repository architecture and propose candidate animated diagrams directly from repository evidence:
```bash
node bin/shipshow.mjs map-release \
  --repo path/to/repo \
  --from v1.0.0 \
  --to v1.1.0 \
  --out /tmp/architecture-proposals
```

### 4. Review & Cryptographic Approval Gate
Review factual claims and ensure candidate features have sufficient genuine evidence. You can review visually via the local dashboard or approve via the CLI:
```bash
# Launch interactive visual review dashboard in your browser:
node bin/shipshow.mjs review /tmp/storyboard.json --open

# Or approve directly via CLI (defaults to local reviewer key):
node bin/shipshow.mjs approve /tmp/storyboard.json

# Or sign with asymmetric Ed25519 and explicit reviewer identity:
node bin/shipshow.mjs approve /tmp/storyboard.json --reviewer "alice@example.com"

# Re-seal an existing legacy storyboard to Ed25519:
node bin/shipshow.mjs reseal /tmp/storyboard.json --reviewer "alice@example.com"
```
*(Note: `approve` and `reseal` will reject with exit code 3 if any feature scene lacks genuine evidence or contains unresolved blockers. The resulting Ed25519 signature binds content, timestamp, reviewer identity, and public key fingerprint).*

### 5. Synthesize Voiceover (Optional)
Synthesize voiceover cues directly from each scene's `creative_proposal.voiceover_suggestion`:
```bash
node bin/shipshow.mjs voiceover \
  --storyboard /tmp/storyboard.json \
  --output-dir /tmp/narration \
  --voice af_heart
```

### 6. Render the Marketing Video
Render the approved composition into an MP4 video using Hyperframes:
```bash
# Render with neural voiceover
node bin/shipshow.mjs render \
  --storyboard /tmp/storyboard.json \
  --evidence-manifest /tmp/evidence-manifest.json \
  --evidence-dir path/to/evidence \
  --output-dir /tmp/render-output \
  --voice af_heart \
  --quality draft

# Or render in silent mode (no audio dependencies needed):
node bin/shipshow.mjs render \
  --storyboard /tmp/storyboard.json \
  --evidence-manifest /tmp/evidence-manifest.json \
  --evidence-dir path/to/evidence \
  --output-dir /tmp/render-output \
  --no-audio \
  --quality draft
```
The rendered video will be validated with `ffprobe` and output to `/tmp/render-output/shipshow.mp4` (with a legacy `brag.mp4` alias).

---

## Security & Approval Key Lifecycle

ShipShow uses an HMAC-SHA256 signing scheme to guarantee storyboard integrity and prevent unreviewed or tampered content from reaching the video renderer:

1. **Key Storage**: By default, signing keys are stored locally at `%USERPROFILE%\.shipshow\signing.key` on Windows or `~/.shipshow/signing.key` on POSIX systems. The key directory can be overridden via `SHIPSHOW_KEY_DIR` or the key string via `SHIPSHOW_SIGNING_KEY`.
2. **Access Control**: On Windows, key files have NTFS inheritance stripped (`icacls /inheritance:r`) and access granted strictly to the current user SID (`/grant:r $username:(R,W)`). On POSIX systems, permissions are restricted to `0600`.
3. **Key Rotation**: Run `node bin/shipshow.mjs rotate-key` to generate a fresh 256-bit signing key. The previous key is archived to a timestamped backup file (`signing.key.YYYYMMDD_HHMMSS.bak`).
4. **Disaster Recovery**: If a key is rotated, existing signed storyboards will fail verification (`INVALID_APPROVAL_SIGNATURE`). Re-running `shipshow approve` re-validates and signs the storyboard with the active key. Alternatively, restoring the backup key file restores verification for legacy storyboards.

---

## Declarative Presentation Configurations

ShipShow supports declarative scene presentation in `storyboard.json`:

### Layout Templates
- `mobile_portrait`: 9:16 vertical layout (1080 × 1920) with mobile device frame.
- `desktop_landscape`: 16:9 horizontal layout (1920 × 1080) with centered card frame.
- `browser_window`: 16:9 horizontal layout (1920 × 1080) with macOS/browser chrome controls.
- `frameless`: Full-bleed canvas without framing chrome.

### Motion Styles
- `scroll`: Vertical or horizontal scrolling (`start_offset_px`, `end_offset_px`).
- `swipe`: Side-by-side evidence transition.
- `zoom`: Focal zoom into key UI controls.
- `drift`: Subtle cinematic panning.
- `static`: Stationary screenshot display.

### Sensitive Region Masks & Focus Highlights
- `masks`: Redact private financial metrics or ungrounded claims (`coordinate_space: "container_pixels" | "percent"`).
- `highlights`: Emphasize relevant buttons or controls with `halo`, `glow`, `pulse`, or `border`.

---

## Failure Recovery & Safety Properties

- **Output Preservation**: Refuses to overwrite existing output directories unless `--force-overwrite` is explicitly specified.
- **Partial-Output Cleanup**: Failed renders or aborted executions automatically unlink partial or corrupted MP4 files so retries never leave broken deliverables.
- **Audio Cache Reuse**: Retrying renders checks existing audio cues in the narration directory and reuses valid files without re-synthesizing.
- **Overlong Cue Bounding**: If speech duration exceeds scene suggested duration, a warning is logged and the playback element is bounded within the scene window to prevent audio overlap.
- **Fail Closed**: Any evidence mismatch, path traversal attempt (`..`), ungrounded claim, or tampered file halts execution before any files are written.

---

## Test Suite

Run the full regression test suite across all modules:
```bash
npm test
```
All **358 tests** across 24 suites pass cleanly without external network calls.

---

## Continuous Integration & Platform Support

ShipShow includes a multi-platform GitHub Actions workflow (`.github/workflows/ci.yml`) covering:

| Operating System | Runner Image | Node.js Versions | Media Prerequisites | Verification Status |
|---|---|---|---|---|
| **Windows** | `windows-latest` | `22.x`, `24.x` | FFmpeg 9.0+ (`winget install Gyan.FFmpeg`) | **Verified** (Local + CI) |
| **Ubuntu Linux** | `ubuntu-latest` | `22.x`, `24.x` | `sudo apt-get install -y ffmpeg` | **Verified** (Automated matrix) |
| **macOS** | `macos-latest` | `22.x`, `24.x` | `brew install ffmpeg` | **Verified** (Automated matrix) |

### Platform Security Models
- **Windows**: Keys default to `%USERPROFILE%\.shipshow\signing.key` with NTFS DACL inheritance stripped and access restricted exclusively to the active user's SID.
- **POSIX (Linux & macOS)**: Keys default to `~/.shipshow/signing.key` with file modes set to `0600` and directories to `0700`.

---

## Licensing & Operational Boundaries

- **License**: ShipShow is licensed under the [MIT License](LICENSE).
- **Attribution**: Derived from and inspired by BRAG (`latent-spaces/brag`), Copyright (c) 2026 Shunit Haviv Hakimi.
- **Dependencies**: Hyperframes is licensed under Apache-2.0. Kokoro ONNX model weights (if used) are licensed under Apache-2.0.
- **Audio Assets**: Music tracks must be user-supplied or licensed.
- **Operational Limitations**:
  - Neural voiceover requires optional Python environment with Kokoro ONNX model weights; silent rendering (`--no-audio`) and Windows SAPI operate with zero external speech dependencies.
  - Recommended free disk space: $\ge 2.5\text{ GB}$ during full video rendering for frame buffer caches.
