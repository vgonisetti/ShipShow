#!/usr/bin/env node
// Storyboard Planner module: combines release analysis and genuine evidence manifest
// into a reviewable, structured storyboard for future video generation.
//
// Safety properties:
//   * Processing is strictly local: no network calls, no AI service transmissions.
//   * Strictly non-destructive: does not modify or delete any inputs or source code.
//   * Distinguishes observed facts from proposed creative copy.
//   * Enforces explicit approval: storyboards default to unapproved and render_ready: false.
//   * Never matches evidence based on filename keyword guessing alone.
//   * Path validation and untrusted input sanitization.
//
// Output format: schemas/storyboard.schema.json (schema_version 1.0.0).
// Documentation: scripts/storyboard/README.md

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_MIN_SCENE_DURATION_SECONDS,
  TIMING_POLICIES,
  calculateRecommendedSceneDuration,
  evaluateSceneTiming,
} from "../common/timing.mjs";
import { computeApprovalSignature } from "../common/utils.mjs";

export const TOOL_NAME = "storyboard-planner";
export const TOOL_VERSION = "0.1.0";
export const SCHEMA_VERSION = "1.0.0";

export const EXIT = Object.freeze({ OK: 0, INTERNAL: 1, USAGE: 2, ERROR: 3 });

export class StoryboardError extends Error {
  constructor(code, message, exitCode = EXIT.ERROR) {
    super(message);
    this.name = "StoryboardError";
    this.code = code;
    this.exitCode = exitCode;
  }
}
const usageError = (code, message) => new StoryboardError(code, message, EXIT.USAGE);
const dataError = (code, message) => new StoryboardError(code, message, EXIT.ERROR);

export const USAGE = `Usage: node scripts/storyboard/plan.mjs [options]

Options:
  --release <file>        Path to release-analysis.json (required).
  --evidence <file>       Path to evidence-manifest.json (required).
  --brief <file>          Optional creative brief JSON file.
  --brand <file>          Optional brand profile JSON file.
  --features <list>       Comma-separated candidate feature IDs to include (e.g. cf-1,cf-4).
  --timing-policy <policy> Timing policy: warn (default), expand, or strict.
  --speed <float>         Speech rate multiplier for duration estimation (default: 1.05).
  --out <file>            Write storyboard JSON to this file instead of stdout.
  --allow-out-in-repo     Permit --out inside the current working tree.
  --approve               Set storyboard status to approved if there are no blockers.
  --help                  Show this help message.

Exit codes: 0 ok, 1 internal error, 2 invalid arguments, 3 plan/input error.
`;

const VALUE_OPTIONS = new Set([
  "release",
  "evidence",
  "brief",
  "brand",
  "features",
  "out",
  "timing-policy",
  "speed",
]);
const FLAG_OPTIONS = new Set(["approve", "allow-out-in-repo", "help"]);

export function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw usageError("INVALID_ARGUMENT", `Unexpected argument "${arg}".`);
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (FLAG_OPTIONS.has(name)) {
      if (eq !== -1) throw usageError("INVALID_ARGUMENT", `Option --${name} does not take a value.`);
      if (name in raw) throw usageError("INVALID_ARGUMENT", `Option --${name} given more than once.`);
      raw[name] = true;
      continue;
    }
    if (VALUE_OPTIONS.has(name)) {
      if (name in raw) throw usageError("INVALID_ARGUMENT", `Option --${name} given more than once.`);
      let val;
      if (eq !== -1) {
        val = arg.slice(eq + 1);
      } else {
        if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
          throw usageError("INVALID_ARGUMENT", `Option --${name} requires a value.`);
        }
        val = argv[++i];
      }
      if (val === "") throw usageError("INVALID_ARGUMENT", `Option --${name} cannot be empty.`);
      raw[name] = val;
      continue;
    }
    throw usageError("INVALID_ARGUMENT", `Unknown option "--${name}".`);
  }
  return raw;
}

export function sanitizeText(str) {
  if (typeof str !== "string") return "";
  // Strip control characters, bidi overrides, null bytes
  return str
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .trim();
}

function loadJsonFile(filePath, label) {
  if (!existsSync(filePath)) {
    throw dataError("FILE_NOT_FOUND", `${label} file does not exist: "${filePath}"`);
  }
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) {
      throw dataError("NOT_A_FILE", `${label} path is not a file: "${filePath}"`);
    }
    const raw = readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err instanceof StoryboardError) throw err;
    throw dataError("INVALID_JSON", `Failed to parse ${label} JSON from "${filePath}": ${err.message}`);
  }
}

function validateReleaseAnalysis(data) {
  if (!data || typeof data !== "object") throw dataError("INVALID_RELEASE", "Release analysis must be an object.");
  if (typeof data.schema_version !== "string" || !data.schema_version.startsWith("1.")) {
    throw dataError("INCOMPATIBLE_SCHEMA", `Unsupported release analysis schema version: ${data.schema_version}`);
  }
  if (!Array.isArray(data.candidate_features)) {
    throw dataError("INVALID_RELEASE", "Release analysis must contain candidate_features array.");
  }
  return data;
}

function validateEvidenceManifest(data) {
  if (!data || typeof data !== "object") throw dataError("INVALID_EVIDENCE", "Evidence manifest must be an object.");
  if (typeof data.schema_version !== "string" || !data.schema_version.startsWith("1.")) {
    throw dataError("INCOMPATIBLE_SCHEMA", `Unsupported evidence manifest schema version: ${data.evidence_version || data.schema_version}`);
  }
  if (!Array.isArray(data.items)) {
    throw dataError("INVALID_EVIDENCE", "Evidence manifest must contain items array.");
  }
  return data;
}

export function planStoryboard({
  release,
  evidence,
  brief = null,
  brand = null,
  features = null,
  approve = false,
  timingPolicy = "warn",
  speechSpeed = 1.05,
  sources = null,
}) {
  validateReleaseAnalysis(release);
  validateEvidenceManifest(evidence);

  if (!TIMING_POLICIES.includes(timingPolicy)) {
    throw usageError("INVALID_ARGUMENT", `Invalid --timing-policy "${timingPolicy}". Allowed policies: ${TIMING_POLICIES.join(", ")}`);
  }

  const warnings = [];
  const unresolvedItems = [];
  let unresCount = 0;
  const nextUnresId = () => `unres-${++unresCount}`;

  // Feature Scoping (Gate B & D)
  const candidateFeatures = release.candidate_features || [];
  const availableFeatureIds = new Set(candidateFeatures.map((f) => f.id));

  let includedCandidateFeatures = candidateFeatures;
  let excludedCandidateFeatures = [];

  if (features !== null) {
    let featureList;
    if (typeof features === "string") {
      featureList = features.split(",").map((s) => s.trim());
    } else if (Array.isArray(features)) {
      featureList = features.map((s) => (typeof s === "string" ? s.trim() : ""));
    } else {
      throw usageError("INVALID_ARGUMENT", "Option --features must be a string or array of strings.");
    }

    if (featureList.length === 0 || featureList.some((s) => s === "")) {
      throw usageError("INVALID_ARGUMENT", "Option --features cannot contain empty entries.");
    }

    for (const fid of featureList) {
      if (!availableFeatureIds.has(fid)) {
        throw usageError("UNKNOWN_FEATURE_ID", `Unknown feature ID "${fid}". Available candidate features: ${Array.from(availableFeatureIds).join(", ")}`);
      }
    }

    const includedSet = new Set(featureList);
    includedCandidateFeatures = candidateFeatures.filter((f) => includedSet.has(f.id));
    excludedCandidateFeatures = candidateFeatures.filter((f) => !includedSet.has(f.id));
  }

  // Audit trail for excluded features
  const exclusions = [];
  for (const feat of excludedCandidateFeatures) {
    const customReason = brief?.feature_exclusions?.[feat.id];
    const reason = customReason
      ? sanitizeText(customReason)
      : `Excluded from storyboard scope (--features).`;
    exclusions.push({
      candidate_feature_id: feat.id,
      title: sanitizeText(feat.title),
      reason,
    });
    warnings.push({
      code: "FEATURE_EXCLUDED",
      severity: "info",
      message: `Candidate feature "${feat.id}: ${feat.title}" was excluded from storyboard scope.`,
    });
  }

  // Audit trail for capability-level exclusions (e.g. Shared Spaces announced in cf-1)
  if (Array.isArray(brief?.capability_exclusions)) {
    for (const ce of brief.capability_exclusions) {
      if (ce && ce.candidate_feature_id && ce.title && ce.reason) {
        exclusions.push({
          candidate_feature_id: sanitizeText(ce.candidate_feature_id),
          title: sanitizeText(ce.title),
          reason: sanitizeText(ce.reason),
        });
        warnings.push({
          code: "CAPABILITY_EXCLUDED",
          severity: "info",
          message: `Capability "${ce.title}" from feature "${ce.candidate_feature_id}" was excluded from storyboard scope: ${ce.reason}`,
        });
      }
    }
  }

  // Process brand metadata
  const brandProfile = {
    name: sanitizeText(brand?.name || "ShipShow"),
    primary_color: brand?.primary_color && /^#[0-9a-fA-F]{6}$/.test(brand.primary_color) ? brand.primary_color : "#4F46E5",
    accent_color: brand?.accent_color && /^#[0-9a-fA-F]{6}$/.test(brand.accent_color) ? brand.accent_color : "#06B6D4",
    font: sanitizeText(brand?.font || "Inter, system-ui, sans-serif"),
  };

  // Process brief metadata
  const title = sanitizeText(brief?.title || `What's New: Release Highlights`);
  const targetDuration = typeof brief?.target_duration_seconds === "number" && brief.target_duration_seconds > 0
    ? brief.target_duration_seconds
    : 20;
  const tone = sanitizeText(brief?.tone || "energetic, product-focused");
  const format = ["16:9", "9:16", "1:1"].includes(brief?.format) ? brief.format : "16:9";

  // Build index of evidence
  const validEvidenceItems = evidence.items.filter((item) => !item.is_duplicate);
  const evidenceById = new Map();
  const explicitFeatureEvidence = new Map(); // featureId -> evidenceItem[]
  const pathEvidence = new Map(); // normalized filePath -> evidenceItem[]

  for (const item of validEvidenceItems) {
    evidenceById.set(item.id, item);
    if (item.related_release?.candidate_feature_id) {
      const featId = item.related_release.candidate_feature_id;
      if (!explicitFeatureEvidence.has(featId)) explicitFeatureEvidence.set(featId, []);
      explicitFeatureEvidence.get(featId).push(item);
    }
    if (Array.isArray(item.related_release?.file_paths)) {
      for (const fp of item.related_release.file_paths) {
        const norm = path.posix.normalize(fp.replace(/\\/g, "/"));
        if (!pathEvidence.has(norm)) pathEvidence.set(norm, []);
        pathEvidence.get(norm).push(item);
      }
    }
  }

  // Build scenes
  const scenes = [];
  let sceneIndex = 0;
  let claimIndex = 0;
  const nextClaimId = () => `claim-${++claimIndex}`;

  // 1. Hook Scene
  sceneIndex++;
  const hookSceneId = `scene-${sceneIndex}`;
  const hookOverride = brief?.hook || null;
  const hookTitle = sanitizeText(hookOverride?.headline || title);
  const hookClaims = [
    {
      claim_id: nextClaimId(),
      text: hookTitle,
      source_type: brief?.title || hookOverride?.headline ? "user_brief" : "creative_copy",
      source_ref: brief?.title ? "brief.title" : "hook.headline",
      is_grounded: true,
    },
  ];
  const hookOnScreenText = Array.isArray(hookOverride?.on_screen_text)
    ? hookOverride.on_screen_text.map(sanitizeText)
    : [hookTitle, "Fresh updates and improvements"];
  const hookVoiceover = hookOverride?.voiceover_suggestion
    ? sanitizeText(hookOverride.voiceover_suggestion)
    : `Here is what is new in the latest release of ${brandProfile.name}.`;

  let hookDuration = typeof hookOverride?.suggested_duration_seconds === "number" && hookOverride.suggested_duration_seconds > 0
    ? hookOverride.suggested_duration_seconds
    : 3.0;

  if (timingPolicy === "expand") {
    const recDur = calculateRecommendedSceneDuration({
      text: hookVoiceover,
      currentDuration: hookDuration,
      purpose: "hook",
      options: { speed: speechSpeed },
    });
    if (recDur > hookDuration) {
      warnings.push({
        code: "SCENE_DURATION_EXPANDED",
        severity: "info",
        message: `Scene "${hookSceneId}" duration expanded from ${hookDuration.toFixed(1)}s to ${recDur.toFixed(1)}s to accommodate voiceover.`,
      });
      hookDuration = recDur;
    }
  }

  scenes.push({
    id: hookSceneId,
    purpose: "hook",
    suggested_duration_seconds: hookDuration,
    visual_source: "motion_graphic",
    evidence_refs: [],
    related_features: [],
    claims: hookClaims,
    creative_proposal: {
      headline: hookTitle,
      on_screen_text: hookOnScreenText,
      voiceover_suggestion: hookVoiceover,
      visual_treatment: hookOverride?.visual_treatment
        ? sanitizeText(hookOverride.visual_treatment)
        : "Bold typography animation with brand gradient accent and logo reveal",
      motion_style: hookOverride?.motion_style
        ? sanitizeText(hookOverride.motion_style)
        : "Punchy zoom-in with smooth text slide",
    },
    evidence_sufficiency: "not_required",
    scene_review_status: "pending_review",
  });

  // 2. Candidate Features Scenes (with capability deduplication and brief overrides)
  let scenesWithEvidence = 0;

  // Group candidate features by identical normalized capability title unless separate scenes are requested
  const capabilityGroups = [];
  if (brief?.separate_scenes === true) {
    for (const feat of includedCandidateFeatures) {
      capabilityGroups.push([feat]);
    }
  } else {
    const titleMap = new Map();
    for (const feat of includedCandidateFeatures) {
      const key = sanitizeText(feat.title).toLowerCase();
      if (!titleMap.has(key)) {
        const grp = [feat];
        titleMap.set(key, grp);
        capabilityGroups.push(grp);
      } else {
        titleMap.get(key).push(feat);
      }
    }
  }

  for (const group of capabilityGroups) {
    if (group.length > 1) {
      warnings.push({
        code: "CAPABILITY_CONSOLIDATION",
        severity: "info",
        message: `Candidate features [${group.map((f) => f.id).join(", ")}] share the same capability and were consolidated into a single capability.`,
      });
    }

    const primaryFeat = group[0];
    const allGroupFeatIds = group.map((f) => f.id);
    const relatedFeatures = group.map((f) => ({
      candidate_feature_id: f.id,
      title: sanitizeText(f.title),
      commit_shas: f.commit_shas || [],
    }));
    const allCommitShas = Array.from(new Set(group.flatMap((f) => f.commit_shas || [])));

    // Gather default evidence for the capability group
    const defaultEvidenceRefs = [];
    const seenEvIds = new Set();
    for (const fid of allGroupFeatIds) {
      const explicitMatches = explicitFeatureEvidence.get(fid) || [];
      for (const ev of explicitMatches) {
        if (!seenEvIds.has(ev.id)) {
          seenEvIds.add(ev.id);
          defaultEvidenceRefs.push({
            evidence_id: ev.id,
            path: ev.path,
            sha256: ev.sha256,
            relation_type: "explicit_match",
          });
        }
      }
    }

    // Check supporting file paths if no explicit matches
    if (defaultEvidenceRefs.length === 0) {
      const allPaths = Array.from(new Set(group.flatMap((f) => f.paths || [])));
      for (const featPath of allPaths) {
        const norm = path.posix.normalize(featPath.replace(/\\/g, "/"));
        const matches = pathEvidence.get(norm) || [];
        for (const ev of matches) {
          if (!seenEvIds.has(ev.id)) {
            seenEvIds.add(ev.id);
            defaultEvidenceRefs.push({
              evidence_id: ev.id,
              path: ev.path,
              sha256: ev.sha256,
              relation_type: "supporting_signal",
            });
            warnings.push({
              code: "SUPPORTING_SIGNAL_USED",
              severity: "info",
              message: `Evidence "${ev.id}" linked to capability "${primaryFeat.id}" via supporting path "${featPath}". Visual review recommended.`,
            });
          }
        }
      }
    }

    // Check for brief overrides
    let groupOverride = null;
    for (const fid of allGroupFeatIds) {
      if (brief?.feature_overrides?.[fid]) {
        groupOverride = brief.feature_overrides[fid];
        break;
      }
    }

    const subSceneSpecs = Array.isArray(groupOverride)
      ? groupOverride
      : [groupOverride];

    for (const spec of subSceneSpecs) {
      sceneIndex++;
      const featSceneId = `scene-${sceneIndex}`;
      let evidenceRefs = [];

      if (spec && Array.isArray(spec.evidence_ids)) {
        for (const evId of spec.evidence_ids) {
          const ev = evidenceById.get(evId);
          if (!ev) {
            throw dataError("UNKNOWN_EVIDENCE_ID", `Evidence ID "${evId}" in brief override for feature "${primaryFeat.id}" not found in manifest.`);
          }
          evidenceRefs.push({
            evidence_id: ev.id,
            path: ev.path,
            sha256: ev.sha256,
            relation_type: "explicit_match",
          });
        }
      } else if (spec && spec.evidence_ids === null) {
        evidenceRefs = [];
      } else {
        evidenceRefs = defaultEvidenceRefs;
      }

      let sufficiency = "insufficient";
      if (evidenceRefs.length > 0) {
        sufficiency = "sufficient";
        scenesWithEvidence++;
      } else {
        sufficiency = "insufficient";
        unresolvedItems.push({
          item_id: nextUnresId(),
          type: "missing_evidence",
          message: `Candidate capability "${primaryFeat.id}: ${spec?.headline || primaryFeat.title}" has no verified evidence screenshot or recording.`,
          scene_id: featSceneId,
        });
      }

      // Claims
      const sceneClaims = [];
      if (spec && Array.isArray(spec.claims) && spec.claims.length > 0) {
        for (const cl of spec.claims) {
          const isGrounded = cl.is_grounded !== false;
          const claimText = sanitizeText(cl.text || "");
          const claimId = nextClaimId();
          sceneClaims.push({
            claim_id: claimId,
            text: claimText,
            source_type: cl.source_type && ["release_commit", "user_brief", "creative_copy"].includes(cl.source_type)
              ? cl.source_type
              : "user_brief",
            source_ref: sanitizeText(cl.source_ref || primaryFeat.id),
            is_grounded: isGrounded,
          });
          if (!isGrounded) {
            unresolvedItems.push({
              item_id: nextUnresId(),
              type: "unsupported_claim",
              message: `Claim "${claimText}" in scene "${featSceneId}" is ungrounded.`,
              scene_id: featSceneId,
            });
          }
        }
      } else {
        sceneClaims.push({
          claim_id: nextClaimId(),
          text: sanitizeText(primaryFeat.title),
          source_type: "release_commit",
          source_ref: allCommitShas[0] || primaryFeat.id,
          is_grounded: true,
        });
      }

      const visualSource = evidenceRefs.length > 0 ? "genuine_evidence" : "text_card";
      const primaryEvidence = evidenceRefs[0] ? evidenceById.get(evidenceRefs[0].evidence_id) : null;
      const isVideo = primaryEvidence?.media_type === "video";
      let suggestedDuration = 4.0;
      if (typeof spec?.suggested_duration_seconds === "number" && spec.suggested_duration_seconds > 0) {
        suggestedDuration = spec.suggested_duration_seconds;
      } else if (isVideo && primaryEvidence?.duration_seconds && primaryEvidence.duration_seconds >= 2) {
        suggestedDuration = Math.min(Math.round(primaryEvidence.duration_seconds * 10) / 10, 6.0);
      }

      const headline = sanitizeText(spec?.headline || primaryFeat.title);
      const onScreenText = Array.isArray(spec?.on_screen_text)
        ? spec.on_screen_text.map(sanitizeText)
        : (spec?.supporting_text
          ? [headline, sanitizeText(spec.supporting_text)]
          : [headline]);
      const voiceoverSuggestion = spec?.voiceover_suggestion
        ? sanitizeText(spec.voiceover_suggestion)
        : `Introducing ${headline}.`;

      if (timingPolicy === "expand") {
        const recDur = calculateRecommendedSceneDuration({
          text: voiceoverSuggestion,
          currentDuration: suggestedDuration,
          purpose: sufficiency === "sufficient" ? "feature_proof" : "feature_reveal",
          options: { speed: speechSpeed },
        });
        if (recDur > suggestedDuration) {
          warnings.push({
            code: "SCENE_DURATION_EXPANDED",
            severity: "info",
            message: `Scene "${featSceneId}" duration expanded from ${suggestedDuration.toFixed(1)}s to ${recDur.toFixed(1)}s to accommodate voiceover.`,
          });
          suggestedDuration = recDur;
        }
      }
      const visualTreatment = spec?.visual_treatment
        ? sanitizeText(spec.visual_treatment)
        : (visualSource === "genuine_evidence"
          ? "Showcase genuine product recording with crisp browser frame and subtle shadow"
          : "Highlight feature card with typography and code accent badge (evidence missing)");
      const motionStyle = spec?.motion_style
        ? sanitizeText(spec.motion_style)
        : (visualSource === "genuine_evidence"
          ? (isVideo ? "Playback recording smoothly at 1.0x with subtle focus zoom" : "Slow cinematic pan across interface detail")
          : "Slide in badge with subtle pulse");

      const sceneRelatedFeatures = relatedFeatures.map((rf) => ({
        ...rf,
        ...(spec?.capability ? { capability: sanitizeText(spec.capability) } : {}),
      }));

      scenes.push({
        id: featSceneId,
        purpose: evidenceRefs.length > 0 ? "feature_proof" : "feature_reveal",
        suggested_duration_seconds: suggestedDuration,
        visual_source: visualSource,
        evidence_refs: evidenceRefs,
        related_features: sceneRelatedFeatures,
        claims: sceneClaims,
        creative_proposal: {
          headline,
          on_screen_text: onScreenText,
          voiceover_suggestion: voiceoverSuggestion,
          visual_treatment: visualTreatment,
          motion_style: motionStyle,
        },
        evidence_sufficiency: sufficiency,
        scene_review_status: sufficiency === "sufficient" ? "pending_review" : "flagged",
      });
    }
  }

  // 3. Summary / Outro Scene
  sceneIndex++;
  const outroSceneId = `scene-${sceneIndex}`;
  const outroOverride = brief?.outro || null;
  const outroHeadline = sanitizeText(outroOverride?.headline || "Try it out today");
  const outroClaims = (outroOverride && Array.isArray(outroOverride.claims) && outroOverride.claims.length > 0)
    ? outroOverride.claims.map((cl) => ({
        claim_id: nextClaimId(),
        text: sanitizeText(cl.text),
        source_type: cl.source_type && ["release_commit", "user_brief", "creative_copy"].includes(cl.source_type)
          ? cl.source_type
          : "creative_copy",
        source_ref: sanitizeText(cl.source_ref || "outro_cta"),
        is_grounded: cl.is_grounded !== false,
      }))
    : [
        {
          claim_id: nextClaimId(),
          text: outroHeadline,
          source_type: "creative_copy",
          source_ref: "outro_cta",
          is_grounded: true,
        },
      ];
  const outroOnScreenText = Array.isArray(outroOverride?.on_screen_text)
    ? outroOverride.on_screen_text.map(sanitizeText)
    : [`Get started with ${brandProfile.name}`, "Check the full release notes"];
  const outroVoiceover = outroOverride?.voiceover_suggestion
    ? sanitizeText(outroOverride.voiceover_suggestion)
    : `Upgrade today or read the complete release notes to explore every update.`;

  let outroDuration = typeof outroOverride?.suggested_duration_seconds === "number" && outroOverride.suggested_duration_seconds > 0
    ? outroOverride.suggested_duration_seconds
    : 3.0;

  if (timingPolicy === "expand") {
    const recDur = calculateRecommendedSceneDuration({
      text: outroVoiceover,
      currentDuration: outroDuration,
      purpose: "summary_outro",
      options: { speed: speechSpeed },
    });
    if (recDur > outroDuration) {
      warnings.push({
        code: "SCENE_DURATION_EXPANDED",
        severity: "info",
        message: `Scene "${outroSceneId}" duration expanded from ${outroDuration.toFixed(1)}s to ${recDur.toFixed(1)}s to accommodate voiceover.`,
      });
      outroDuration = recDur;
    }
  }

  scenes.push({
    id: outroSceneId,
    purpose: "summary_outro",
    suggested_duration_seconds: outroDuration,
    visual_source: "motion_graphic",
    evidence_refs: [],
    related_features: [],
    claims: outroClaims,
    creative_proposal: {
      headline: outroHeadline,
      on_screen_text: outroOnScreenText,
      voiceover_suggestion: outroVoiceover,
      visual_treatment: outroOverride?.visual_treatment
        ? sanitizeText(outroOverride.visual_treatment)
        : "Closing brand title screen with call to action and release link",
      motion_style: outroOverride?.motion_style
        ? sanitizeText(outroOverride.motion_style)
        : "Fade to dark accent background with logo pulse",
    },
    evidence_sufficiency: "not_required",
    scene_review_status: "pending_review",
  });

  // Calculate duration totals
  const totalDuration = scenes.reduce((sum, s) => sum + s.suggested_duration_seconds, 0);

  // Review & Approval Blockers Check (Scoped to included features and generated scenes)
  const approvalBlockers = [];
  const unresolvedEvidenceCount = unresolvedItems.filter((u) => u.type === "missing_evidence").length;
  const unsupportedClaimsCount = unresolvedItems.filter((u) => u.type === "unsupported_claim").length;

  if (unresolvedEvidenceCount > 0) {
    approvalBlockers.push(`${unresolvedEvidenceCount} feature scene(s) lack genuine evidence.`);
  }
  if (unsupportedClaimsCount > 0) {
    approvalBlockers.push(`${unsupportedClaimsCount} claim(s) are ungrounded.`);
  }

  // Evaluate timing and voiceover sync for all scenes
  for (const sc of scenes) {
    const text = sc.creative_proposal?.voiceover_suggestion || "";
    const evalRes = evaluateSceneTiming({
      sceneId: sc.id,
      purpose: sc.purpose,
      text,
      suggestedDuration: sc.suggested_duration_seconds,
      options: { speed: speechSpeed },
    });

    sc.timing = {
      estimated_speech_seconds: evalRes.speechDuration,
      intro_padding_seconds: evalRes.introPadding,
      outro_padding_seconds: evalRes.outroPadding,
      speech_fits: !evalRes.hasConflict,
    };

    if (evalRes.hasConflict) {
      if (timingPolicy === "strict") {
        approvalBlockers.push(
          `Scene "${sc.id}" voiceover duration (${evalRes.speechDuration.toFixed(2)}s) exceeds safe duration (${sc.suggested_duration_seconds.toFixed(2)}s) under strict timing policy. Use --timing-policy expand or lengthen scene.`
        );
      } else {
        warnings.push({
          code: "VOICEOVER_DURATION_EXCEEDED",
          severity: "warning",
          message: `Scene "${sc.id}" voiceover duration (${evalRes.speechDuration.toFixed(2)}s) exceeds safe playback window (${(sc.suggested_duration_seconds - evalRes.introPadding).toFixed(2)}s). Narration may be truncated during render. Consider --timing-policy expand.`,
        });
      }
    }
  }

  let reviewStatus = "pending_review";
  let renderReady = false;

  if (approve) {
    if (approvalBlockers.length > 0) {
      throw dataError("APPROVAL_BLOCKED", `Cannot approve storyboard with unresolved blockers:\n- ${approvalBlockers.join("\n- ")}`);
    }
    reviewStatus = "approved";
    renderReady = true;
    for (const sc of scenes) {
      sc.scene_review_status = "approved";
    }
  }

  const result = {
    schema_version: SCHEMA_VERSION,
    tool: {
      name: TOOL_NAME,
      version: TOOL_VERSION,
    },
    metadata: {
      title,
      target_duration_seconds: targetDuration,
      estimated_duration_seconds: Math.round(totalDuration * 10) / 10,
      tone,
      format,
      brand: brandProfile,
      timing_policy: timingPolicy,
      ...(sources && typeof sources === "object" ? { sources } : {}),
    },
    review_summary: {
      status: reviewStatus,
      render_ready: renderReady,
      total_scenes: scenes.length,
      scenes_with_evidence: scenesWithEvidence,
      unresolved_evidence_count: unresolvedEvidenceCount,
      unsupported_claims_count: unsupportedClaimsCount,
      approval_blockers: approvalBlockers,
    },
    scenes,
    unresolved_items: unresolvedItems,
    warnings,
    exclusions,
  };

  if (approve) {
    result.review_summary.reviewed_at = new Date().toISOString();
    result.review_summary.approval_signature = computeApprovalSignature(result);
  }

  return result;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return EXIT.OK;
  }

  if (!args.release) {
    throw usageError("MISSING_ARGUMENT", "Option --release is required.");
  }
  if (!args.evidence) {
    throw usageError("MISSING_ARGUMENT", "Option --evidence is required.");
  }

  const releasePath = path.resolve(args.release);
  const evidencePath = path.resolve(args.evidence);
  const briefPath = args.brief ? path.resolve(args.brief) : null;
  const brandPath = args.brand ? path.resolve(args.brand) : null;

  const releaseData = loadJsonFile(releasePath, "Release analysis");
  const evidenceData = loadJsonFile(evidencePath, "Evidence manifest");
  const briefData = briefPath ? loadJsonFile(briefPath, "Creative brief") : null;
  const brandData = brandPath ? loadJsonFile(brandPath, "Brand profile") : null;

  let features = null;
  if (args.features) {
    const rawList = args.features.split(",").map((s) => s.trim());
    if (rawList.length === 0 || rawList.some((s) => s === "")) {
      throw usageError("INVALID_ARGUMENT", "Option --features cannot contain empty entries.");
    }
    features = rawList;
  }

  const timingPolicy = args["timing-policy"] || "warn";
  const speechSpeed = args.speed ? parseFloat(args.speed) : 1.05;
  if (isNaN(speechSpeed) || speechSpeed < 0.5 || speechSpeed > 2.0) {
    throw usageError("INVALID_ARGUMENT", `Option --speed must be a float between 0.5 and 2.0.`);
  }

  const storyboard = planStoryboard({
    release: releaseData,
    evidence: evidenceData,
    brief: briefData,
    brand: brandData,
    features,
    approve: Boolean(args.approve),
    timingPolicy,
    speechSpeed,
    sources: {
      release_analysis: args.out ? path.relative(path.dirname(path.resolve(args.out)), releasePath).replace(/\\/g, "/") : releasePath,
      evidence_manifest: args.out ? path.relative(path.dirname(path.resolve(args.out)), evidencePath).replace(/\\/g, "/") : evidencePath,
    },
  });

  const outputJson = JSON.stringify(storyboard, null, 2) + "\n";

  if (args.out) {
    const outPath = path.resolve(args.out);
    if (!args["allow-out-in-repo"]) {
      const cwd = process.cwd();
      const rel = path.relative(cwd, outPath);
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
        throw usageError("SAFETY_VIOLATION", `Refusing to write output inside current directory: "${outPath}". Use --allow-out-in-repo to override.`);
      }
    }
    const parentDir = path.dirname(outPath);
    if (!existsSync(parentDir)) {
      throw dataError("PARENT_DIR_MISSING", `Parent directory for --out does not exist: "${parentDir}"`);
    }
    if (existsSync(outPath) && statSync(outPath).isDirectory()) {
      throw dataError("OUT_IS_DIRECTORY", `--out points to a directory: "${outPath}"`);
    }
    writeFileSync(outPath, outputJson, "utf8");
  } else {
    process.stdout.write(outputJson);
  }

  return EXIT.OK;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const code = main();
    process.exit(code);
  } catch (err) {
    if (err instanceof StoryboardError) {
      process.stderr.write(`Error (${err.code}): ${err.message}\n`);
      process.exit(err.exitCode);
    }
    process.stderr.write(`Internal Error: ${err.stack || err.message}\n`);
    process.exit(EXIT.INTERNAL);
  }
}
