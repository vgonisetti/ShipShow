# Rendering Adapter (`scripts/render/adapter.mjs`)

Bridges approved, evidence-backed storyboards (`storyboard.json`, Phase 3) and genuine product evidence (`evidence-manifest.json`, Phase 2) to the Hyperframes video composition renderer.

## Core Security & Architecture Principles

1. **Strict Readiness Gate**:
   - Requires `review_summary.status === "approved"`.
   - Requires `review_summary.render_ready === true`.
   - Rejects non-empty `approval_blockers` or `unresolved_items`.
   - Fails closed immediately before writing any files.
2. **Evidence Integrity & Anti-Tampering**:
   - Re-verifies every referenced evidence ID against `evidence-manifest.json`.
   - Compares storyboard SHA-256 digests with manifest entries.
   - Re-reads and re-hashes physical evidence files on disk prior to staging; detects and rejects corrupted or altered files.
3. **Safe Asset Staging & Path Traversal Protection**:
   - Staged assets are isolated strictly within `render-output/composition/assets/evidence/`.
   - Rejects relative path traversal (`../`) and symlinks pointing outside the evidence root.
   - Refuses to overwrite non-empty output directories unless `--force-overwrite` is supplied.
   - Requires `--allow-out-in-repo` if writing within the current working directory.
4. **HTML & Script Injection Resistance**:
   - Escapes untrusted text (commit subjects, headlines, feature descriptions, metadata) before interpolating into HTML, CSS, or Markdown.
   - Treats all evidence descriptions and release text as untrusted content.
5. **Separation of Facts & Creative Proposals**:
   - Verified factual claims and their source commits are documented in `brag-plan.md` and `composition-brief.md`.
   - Creative proposals (headlines, styling, animations) are clearly isolated.

---

## Directory Structure Generated

```text
render-output/
├── brag-plan.md                    # Structured launch plan with grounded claims
├── composition-brief.md            # Brief with additive "Evidence by Scene" section
└── composition/
    ├── index.html                  # Minimal validated Hyperframes composition entry
    └── assets/
        └── evidence/               # Staged, collision-safe verified media files
            ├── ev-1.png
            └── ev-2.mp4
```

---

## CLI Usage

### Staging Only (`--skip-render`)

Stages composition, copies verified assets, and verifies readiness without invoking video rendering:

```bash
node scripts/render/adapter.mjs \
  --storyboard path/to/storyboard.json \
  --evidence-manifest path/to/evidence-manifest.json \
  --output-dir /tmp/render-output \
  --skip-render
```

### Full Video Render

Renders and validates the resulting MP4 video:

```bash
node scripts/render/adapter.mjs \
  --storyboard path/to/storyboard.json \
  --evidence-manifest path/to/evidence-manifest.json \
  --output-dir /tmp/render-output \
  --quality draft
```

### Options

| Option | Description |
|---|---|
| `--storyboard <file>` | Path to approved `storyboard.json` (required). |
| `--evidence-manifest <file>` | Path to `evidence-manifest.json` (required). |
| `--output-dir <dir>` | Directory where composition and video will be staged (required). |
| `--narration-dir <dir>` | Directory containing scene voiceover files (`scene-1.wav`, etc.) (optional). |
| `--skip-render` | Run full readiness gate and stage composition without rendering. |
| `--quality <draft\|high>` | Rendering quality (default: `draft`). |
| `--force-overwrite` | Allow staging into an existing non-empty directory. |
| `--allow-out-in-repo` | Allow output directory within the current working directory. |
| `--help` | Show usage documentation. |

### Audio & Narration Pipeline

ShipShow supports natural neural voiceover powered by Kokoro TTS (running locally via ONNX Runtime) with automatic fallback to Windows SAPI:
- **Neural Engine**: `scripts/render/synthesize_neural_narration.py` using Kokoro-82M ONNX model (Apache 2.0 license).
- **Windows SAPI Fallback**: `scripts/render/synthesize_narration.ps1` for environments lacking neural TTS models.
- **Audio Staging**: Audio files are verified and isolated under `render-output/composition/assets/audio/` and muxed into a synchronized AAC stereo track.

### Exit Codes

- `0`: Success (staging or render completed and verified).
- `1`: Unexpected internal error.
- `2`: Invalid CLI arguments or options.
- `3`: Readiness gate failed (unapproved, missing evidence, hash mismatch, path traversal).
- `4`: Video render failed or output validation failed.
