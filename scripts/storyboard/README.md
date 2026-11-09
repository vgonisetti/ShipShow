# Storyboard Planner (`scripts/storyboard/plan.mjs`)

Combines Git release analysis (`release-analysis.json`, Phase 1) and genuine application evidence (`evidence-manifest.json`, Phase 2) into a structured, reviewable storyboard.

## Key Design Principles

1. **Observed Facts vs. Proposed Creative Copy**:
   - Facts (candidate features, commit SHAs, file paths, and exact SHA-256 evidence digests) are grounded and traceable to source inputs.
   - Creative suggestions (headlines, voiceover suggestions, motion pacing, and visual styling) are isolated inside `creative_proposal`.
2. **Explicit Association Over Guesswork**:
   - The planner links evidence to candidate features via explicit IDs (`related_release.candidate_feature_id`).
   - File path overlap acts as a secondary supporting signal and emits a review warning.
   - The planner **never** guesses associations based on filename keywords alone (e.g., `screenshot-export.png` is never assumed to prove `cf-1: Add Export Feature`).
3. **Strict Approval & Render Readiness**:
   - Storyboards default to `status: "pending_review"` and `render_ready: false`.
   - The `--approve` flag will only transition status to `"approved"` and set `render_ready: true` if there are **zero unresolved blockers** (such as missing evidence for candidate features).
4. **Safety & Zero External Dependencies**:
   - Strictly local execution using Node.js 22+ built-ins.
   - No network calls, AI service calls, or code execution.
   - Read-only on all inputs. Rejects writing inside repository without explicit override.

---

## Usage

```bash
# Basic run with release analysis and evidence manifest
node scripts/storyboard/plan.mjs \
  --release path/to/release-analysis.json \
  --evidence path/to/evidence-manifest.json \
  --out /tmp/storyboard.json

# With optional creative brief and brand configuration
node scripts/storyboard/plan.mjs \
  --release path/to/release-analysis.json \
  --evidence path/to/evidence-manifest.json \
  --brief path/to/brief.json \
  --brand path/to/brand.json \
  --out /tmp/storyboard.json

# Explicit approval (fails if there are unproven features or blockers)
node scripts/storyboard/plan.mjs \
  --release path/to/release-analysis.json \
  --evidence path/to/evidence-manifest.json \
  --approve \
  --out /tmp/storyboard.json
```

### Options

| Option | Description |
|---|---|
| `--release <file>` | Path to `release-analysis.json` (required). |
| `--evidence <file>` | Path to `evidence-manifest.json` (required). |
| `--brief <file>` | Optional JSON specifying custom title, duration, tone, or format. |
| `--brand <file>` | Optional JSON specifying brand name, hex colors, and font. |
| `--out <file>` | Output file path (defaults to stdout). |
| `--approve` | Mark storyboard as approved and render-ready (blocked if issues exist). |
| `--allow-out-in-repo` | Allow writing `--out` inside current working directory. |
| `--help` | Display usage instructions. |

### Exit Codes

- `0`: Success.
- `1`: Unexpected internal error.
- `2`: Invalid CLI arguments or options.
- `3`: Input validation error, schema mismatch, or approval blocked by unresolved items.
