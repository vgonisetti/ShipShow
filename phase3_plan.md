# Phase 3 Plan: Evidence-Backed Storyboard Planner

## 1. Verified Baseline State
- **Phase 1 (Release Analyzer):** `scripts/release/analyze.mjs`, `schemas/release-analysis.schema.json` (1.0.0), unit/git/error/shallow/safety tests.
- **Phase 2 (Evidence Ingestion):** `scripts/evidence/ingest.mjs`, `schemas/evidence-manifest.schema.json` (1.0.0), unit/integration/security tests.
- **Verification:** All 93 existing tests executed cleanly and passed (`93 pass, 0 fail`).
- **Original BRAG skill:** Untouched.

---

## 2. Objective & Architecture

Build `scripts/storyboard/plan.mjs` and its versioned schema `schemas/storyboard.schema.json` (v1.0.0).

The planner combines:
1. `release-analysis.json` (analyzed commits, candidate features `cf-1...`, areas, file categories)
2. `evidence-manifest.json` (ingested genuine media `ev-1...`, hashes, formats, dimensions, optional `related_release`)
3. Optional `brief.json` (custom user title, tone, target duration, audience, specific angle)
4. Optional `brand.json` (primary/accent colors, font names)

And outputs a deterministic, evidence-backed storyboard:
- Every scene distinguishes **observed facts** (feature claims, commits, paths, real evidence assets) from **proposed creative copy** (on-screen text suggestions, hook phrasing, tone, visual pacing).
- Explicit evidence associations are preferred.
- No hallucinated evidence: scenes requiring evidence without genuine evidence are flagged `insufficient_evidence` and marked `requires_review`.
- Storyboards default to `review_status: "pending_review"` and `render_ready: false` until an explicit approval workflow approves all required items.

---

## 3. Schema Design (`schemas/storyboard.schema.json`)

Top-level fields:
- `schema_version`: `"1.0.0"`
- `tool`: `{ name: "storyboard-planner", version: "0.1.0" }`
- `metadata`: `{ title, target_duration_seconds, estimated_duration_seconds, tone, format, brand }`
- `review_summary`:
  - `status`: `"pending_review"` | `"approved"` | `"rejected"`
  - `render_ready`: `boolean`
  - `total_scenes`: `number`
  - `scenes_with_evidence`: `number`
  - `unresolved_evidence_count`: `number`
  - `unsupported_claims_count`: `number`
  - `approval_blockers`: `string[]`
- `scenes`: array of `scene` objects:
  - `id`: `"scene-1"`, `"scene-2"`, ...
  - `purpose`: `"hook" | "feature_reveal" | "feature_proof" | "workflow_highlight" | "summary_outro"`
  - `suggested_duration_seconds`: number (e.g. 2.0 to 6.0)
  - `visual_source`: `"genuine_evidence" | "recreated_ui" | "motion_graphic" | "text_card"`
  - `evidence_refs`: array of `{ evidence_id, path, sha256, relation_type: "explicit_match" | "supporting_signal" | "unverified" }`
  - `related_features`: array of `{ candidate_feature_id, title, commit_shas }`
  - `claims`: array of `{ claim_id, text, source_type: "release_commit" | "user_brief" | "creative_copy", source_ref, is_grounded: boolean }`
  - `creative_proposal`:
    - `headline`: string
    - `on_screen_text`: string[]
    - `voiceover_suggestion`: string | null
    - `visual_treatment`: string
    - `motion_style`: string
  - `evidence_sufficiency`: `"sufficient" | "insufficient" | "not_required"`
  - `scene_review_status`: `"approved" | "pending_review" | "flagged"`
- `unresolved_items`: array of `{ item_id, type: "missing_evidence" | "unsupported_claim" | "ambiguous_match", message, scene_id }`
- `warnings`: array of `{ code, severity, message }`

---

## 4. Evidence Matching & Claim Grounding Rules

1. **Explicit Matching:**
   If an evidence item in `evidence-manifest.json` has `related_release.candidate_feature_id === feature.id`, that evidence is bound directly to the feature's proof scene as an `"explicit_match"`.
2. **Supporting Signals vs Proof:**
   If evidence shares a file path mentioned in feature paths, it is noted only as a `"supporting_signal"` with a warning that manual visual verification is required.
3. **No Filename Assumption:**
   Never assume `screenshot-export.png` proves `cf-1: Add CSV Export` simply by string matching. Filename similarity alone does *not* create an evidence bind.
4. **Distinction between Facts & Creative Proposals:**
   - Facts: Candidate feature title, commit SHAs, file paths, and exact evidence hashes.
   - Creative suggestions: Voiceover lines, headlines, pacing descriptions. These are isolated in `creative_proposal`.
5. **Approval Enforcement:**
   `render_ready` can only be `true` if `--approve` flag is passed AND all scenes have either sufficient evidence or visual_source not requiring evidence, with zero unresolved blockers.

---

## 5. Planned Files

1. `schemas/storyboard.schema.json`: JSON Schema (2020-12).
2. `scripts/storyboard/plan.mjs`: CLI and exported planner module.
3. `scripts/storyboard/README.md`: Documentation for storyboard planning and review.
4. `tests/storyboard/plan.test.mjs`: Full test suite covering all requirements and edge cases.
5. `tests/helpers/cli.mjs`: Helper for running planner CLI with schema validation.
