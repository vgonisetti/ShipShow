#!/usr/bin/env node
// Secure Rendering Adapter: transforms an approved, evidence-backed storyboard
// and genuine evidence manifest into a validated Hyperframes composition and renders
// or stages the video assets.
//
// Safety properties:
//   * Strictly local execution: zero network calls, zero unapproved package downloads.
//   * Strict Readiness Gate: enforces review_summary.status === "approved" and render_ready === true.
//   * Evidence Integrity: verifies existence, readability, and SHA-256 integrity on disk for all media.
//   * Path Traversal Prevention: all staged evidence remains inside output-dir/composition/assets/evidence/.
//   * Fail Closed: any schema violation, approval blocker, or file hash mismatch halts execution before writes.
//   * HTML / Code Injection Resistance: all untrusted text from commits/features is strictly escaped.
//   * Output Directory Safety: refuses unsafe overwrites and requires explicit --allow-out-in-repo if needed.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  REFERENCE_VIEWPORTS,
  SUPPORTED_HIGHLIGHT_TYPES,
  SUPPORTED_LAYOUT_TEMPLATES,
  SUPPORTED_MOTION_TYPES,
  resolveSafeZone,
  resolveScenePresentation,
  validateScenePresentation,
} from "./presentation.mjs";
import {
  measureAudioDuration,
  synthesizeVoiceover,
} from "./narration.mjs";
import {
  estimateSpeechDuration,
} from "../common/timing.mjs";
import {
  validateMotionScene,
  renderMotionSceneSection,
} from "./motion-scene.mjs";
import {
  computeApprovalSignature,
  verifyApprovalSignature,
  deriveApprovalBlockers,
} from "../common/utils.mjs";
import {
  AudioProductionError,
  DEFAULT_SHORTS_BGM_CONFIG,
  normalizeBgmConfig,
  buildSidechainDuckingFiltergraph,
  probeMediaAudio,
  measurePeakVolumeDb,
  compositeVideoWithBgm,
} from "./audio.mjs";

export {
  AudioProductionError,
  DEFAULT_SHORTS_BGM_CONFIG,
  normalizeBgmConfig,
  buildSidechainDuckingFiltergraph,
  probeMediaAudio,
  measurePeakVolumeDb,
  compositeVideoWithBgm,
};


export const TOOL_NAME = "rendering-adapter";
export const TOOL_VERSION = "0.1.0";

export const EXIT = Object.freeze({
  OK: 0,
  INTERNAL: 1,
  USAGE: 2,
  GATE_FAILED: 3,
  RENDER_FAILED: 4,
});

export class AdapterError extends Error {
  constructor(code, message, exitCode = EXIT.GATE_FAILED) {
    super(message);
    this.name = "AdapterError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

const usageError = (code, message) => new AdapterError(code, message, EXIT.USAGE);
const gateError = (code, message) => new AdapterError(code, message, EXIT.GATE_FAILED);
const renderError = (code, message) => new AdapterError(code, message, EXIT.RENDER_FAILED);

export const USAGE = `Usage: node scripts/render/adapter.mjs [options]

Options:
  --storyboard <file>           Path to approved storyboard.json (required).
  --evidence-manifest <file>    Path to evidence-manifest.json (required).
  --evidence-dir <dir>          Override evidence root directory (optional).
  --output-dir <dir>            Target rendering output directory (required).
  --voice <voice>               Neural voice name (e.g. af_heart, am_adam) for storyboard voiceover.
  --narration-dir <dir>         Directory containing scene audio files (scene-1.wav, etc.) (optional).
  --timing-policy <policy>      Timing policy: warn (default) or strict.
  --no-audio                    Render video without audio (silent).
  --force-voiceover             Regenerate voiceover audio even if cues already exist.
  --speed <float>               Voiceover speech speed multiplier [0.8, 1.3] (default: 1.05).
  --tts-engine <auto|kokoro|sapi> TTS engine preference (default: auto).
  --skip-render                 Stage composition and run validation without rendering video.
  --quality <draft|high>        Rendering quality (default: draft).
  --allow-out-in-repo           Permit output-dir inside the current working tree.
  --force-overwrite             Permit writing to an existing empty or safe output directory.
  --help                        Show this help message.

Exit codes: 0 ok, 1 internal error, 2 invalid arguments, 3 readiness gate failed, 4 render failed.
`;

const VALUE_OPTIONS = new Set([
  "storyboard",
  "evidence-manifest",
  "evidence-dir",
  "output-dir",
  "quality",
  "narration-dir",
  "voice",
  "tts-engine",
  "speed",
  "timing-policy",
]);
const FLAG_OPTIONS = new Set([
  "skip-render",
  "allow-out-in-repo",
  "force-overwrite",
  "help",
  "no-audio",
  "force-voiceover",
]);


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

export function escapeHtml(str) {
  if (typeof str !== "string") return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeMarkdown(str) {
  if (typeof str !== "string") return "";
  return str.replace(/([\\`*_{}[\]()#+\-.!|])/g, "\\$1");
}

export function computeSha256(filePath) {
  const hash = createHash("sha256");
  const buf = readFileSync(filePath);
  hash.update(buf);
  return hash.digest("hex");
}

function loadJson(filePath, label) {
  if (!existsSync(filePath)) {
    throw gateError("FILE_NOT_FOUND", `${label} file does not exist: "${filePath}"`);
  }
  try {
    const raw = readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    throw gateError("INVALID_JSON", `Failed to parse ${label} JSON from "${filePath}": ${err.message}`);
  }
}

/**
 * Gate A: Readiness & Integrity Validation
 */
export function validateReadinessGate({ storyboard, evidenceManifest, storyboardPath, manifestPath, explicitEvidenceDir = null }) {
  // 1. Authoritative Schema validation

  if (!storyboard || typeof storyboard !== "object") {
    throw gateError("INVALID_STORYBOARD", "Storyboard must be a valid JSON object.");
  }
  if (!evidenceManifest || typeof evidenceManifest !== "object") {
    throw gateError("INVALID_MANIFEST", "Evidence manifest must be a valid JSON object.");
  }

  if (storyboard.schema_version !== "1.0.0") {
    throw gateError("INCOMPATIBLE_SCHEMA", `Unsupported storyboard schema_version: "${storyboard.schema_version}". Expected 1.0.0.`);
  }
  if (evidenceManifest.schema_version !== "1.0.0") {
    throw gateError("INCOMPATIBLE_SCHEMA", `Unsupported evidence manifest schema_version: "${evidenceManifest.schema_version}". Expected 1.0.0.`);
  }

  // 2. Strict Approval State & Cryptographic Seal Verification
  const review = storyboard.review_summary;
  if (!review) {
    throw gateError("MISSING_REVIEW_SUMMARY", "Storyboard is missing review_summary.");
  }
  if (review.status !== "approved") {
    throw gateError("NOT_APPROVED", `Storyboard review status is "${review.status}". Only "approved" storyboards can be rendered.`);
  }
  if (review.render_ready !== true) {
    throw gateError("NOT_RENDER_READY", "Storyboard render_ready flag is false.");
  }
  const requiresSignature = Boolean(
    review.approval_signature ||
    storyboard.metadata?.sources ||
    storyboard.tool?.name === "diagram-proposal-planner"
  );
  if (requiresSignature) {
    if (!review.approval_signature || typeof review.approval_signature !== "string") {
      throw gateError("MISSING_APPROVAL_SIGNATURE", "Storyboard is marked approved but lacks an authoritative approval_signature seal.");
    }
    if (!verifyApprovalSignature(storyboard)) {
      throw gateError("TAMPERED_APPROVAL", "Storyboard content was modified post-approval or approval signature is invalid.");
    }
  }
  if (Array.isArray(review.approval_blockers) && review.approval_blockers.length > 0) {
    throw gateError("APPROVAL_BLOCKERS_PRESENT", `Storyboard contains unresolved approval blockers:\n- ${review.approval_blockers.join("\n- ")}`);
  }
  if (Array.isArray(storyboard.unresolved_items) && storyboard.unresolved_items.length > 0) {
    throw gateError("UNRESOLVED_ITEMS_PRESENT", `Storyboard contains ${storyboard.unresolved_items.length} unresolved item(s).`);
  }

  // 3. Evidence Indexing & Integrity Verification
  const manifestItems = new Map();
  if (!Array.isArray(evidenceManifest.items)) {
    throw gateError("INVALID_MANIFEST", "Evidence manifest missing items array.");
  }

  for (const item of evidenceManifest.items) {
    if (!item.id || !item.sha256 || !item.path) {
      throw gateError("INVALID_MANIFEST_ITEM", `Evidence item missing id, sha256, or path.`);
    }
    manifestItems.set(item.id, item);
  }

  // Determine evidence root directory
  const manifestDir = path.dirname(path.resolve(manifestPath));
  const rawEvidenceRoot = explicitEvidenceDir || evidenceManifest.evidence_root || "";
  let evidenceRoot = path.isAbsolute(rawEvidenceRoot)
    ? rawEvidenceRoot
    : path.resolve(manifestDir, rawEvidenceRoot);

  if (!existsSync(evidenceRoot)) {
    // Also try resolving relative to cwd if manifest was written to a separate artifacts directory
    const cwdEvidenceRoot = path.resolve(process.cwd(), rawEvidenceRoot);
    if (existsSync(cwdEvidenceRoot)) {
      evidenceRoot = cwdEvidenceRoot;
    } else {
      throw gateError("EVIDENCE_ROOT_NOT_FOUND", `Evidence root directory not found: "${evidenceRoot}".`);
    }
  }

  const verifiedEvidenceMap = new Map(); // evidence_id -> { item, physicalPath, format }


  // 4. Verify Every Referenced Evidence in Scenes
  if (!Array.isArray(storyboard.scenes) || storyboard.scenes.length === 0) {
    throw gateError("EMPTY_SCENES", "Storyboard contains no scenes.");
  }

  for (const scene of storyboard.scenes) {
    if (!scene.id) throw gateError("INVALID_SCENE", "Scene missing id.");

    // Validate declarative presentation if specified
    if (scene.presentation) {
      try {
        validateScenePresentation(scene.presentation, {
          sceneId: scene.id,
          layoutTemplate: storyboard.metadata?.layout_template || "mobile_portrait",
        });
      } catch (err) {
        throw gateError("INVALID_PRESENTATION", err.message);
      }
    }

    // If this is an animated_diagram scene, validate its motion_scene descriptor
    // and skip evidence checks entirely (no screenshots required)
    if (scene.visual_source === "animated_diagram") {
      if (!scene.motion_scene || typeof scene.motion_scene !== "object") {
        throw gateError(
          "MISSING_MOTION_SCENE",
          `Scene "${scene.id}" has visual_source "animated_diagram" but is missing the motion_scene descriptor.`
        );
      }
      try {
        validateMotionScene(scene.motion_scene, {
          sceneId: scene.id,
          sceneDuration: scene.suggested_duration_seconds,
        });
      } catch (err) {
        throw gateError("INVALID_MOTION_SCENE", err.message);
      }
      // Independent format validation: enforce landscape vs portrait canvas bounds
      const format = storyboard.metadata?.format || "16:9";
      const isPortrait = format === "9:16" || storyboard.metadata?.layout_template === "mobile_portrait";
      const isLandscape = format === "16:9" || storyboard.metadata?.layout_template === "desktop_landscape";
      if (scene.motion_scene.canvas) {
        if (isPortrait && scene.motion_scene.canvas.width > scene.motion_scene.canvas.height) {
          throw gateError(
            "FORMAT_MISMATCH",
            `Scene "${scene.id}" motion canvas is landscape (${scene.motion_scene.canvas.width}x${scene.motion_scene.canvas.height}), incompatible with portrait format (9:16).`
          );
        }
        if (isLandscape && scene.motion_scene.canvas.height > scene.motion_scene.canvas.width) {
          throw gateError(
            "FORMAT_MISMATCH",
            `Scene "${scene.id}" motion canvas is portrait (${scene.motion_scene.canvas.width}x${scene.motion_scene.canvas.height}), incompatible with landscape format (16:9).`
          );
        }
      }
      continue; // No evidence refs required for animated_diagram
    }

    // If visual_source is genuine_evidence, require sufficient evidence
    if (scene.visual_source === "genuine_evidence") {
      if (!Array.isArray(scene.evidence_refs) || scene.evidence_refs.length === 0) {
        throw gateError("MISSING_EVIDENCE_IN_SCENE", `Scene "${scene.id}" requires genuine_evidence but contains no evidence_refs.`);
      }
      if (scene.evidence_sufficiency !== "sufficient") {
        throw gateError("INSUFFICIENT_EVIDENCE", `Scene "${scene.id}" evidence_sufficiency is "${scene.evidence_sufficiency}".`);
      }
    }

    for (const ref of scene.evidence_refs || []) {
      const manifestItem = manifestItems.get(ref.evidence_id);
      if (!manifestItem) {
        throw gateError("UNKNOWN_EVIDENCE_ID", `Scene "${scene.id}" references unknown evidence ID "${ref.evidence_id}".`);
      }

      // Check SHA-256 agreement between storyboard and manifest
      if (ref.sha256 !== manifestItem.sha256) {
        throw gateError("HASH_MISMATCH", `Storyboard SHA-256 (${ref.sha256}) differs from manifest SHA-256 (${manifestItem.sha256}) for evidence "${ref.evidence_id}".`);
      }

      // Resolve physical file on disk
      const relPath = manifestItem.path;
      // Prevent directory traversal in relative path
      const normalizedRel = path.posix.normalize(relPath.replace(/\\/g, "/"));
      if (normalizedRel.startsWith("../") || normalizedRel === ".." || path.isAbsolute(normalizedRel)) {
        throw gateError("PATH_TRAVERSAL", `Unsafe evidence path "${relPath}" in evidence "${ref.evidence_id}".`);
      }

      const physicalPath = path.resolve(evidenceRoot, normalizedRel);
      // Ensure realpath is within evidenceRoot
      if (!existsSync(physicalPath)) {
        throw gateError("EVIDENCE_FILE_MISSING", `Evidence file not found on disk: "${physicalPath}".`);
      }

      const fileStat = statSync(physicalPath);
      if (fileStat.isDirectory()) {
        throw gateError("EVIDENCE_FILE_IS_DIR", `Evidence path is a directory, expected file: "${physicalPath}".`);
      }
      if (fileStat.size === 0) {
        throw gateError("EVIDENCE_FILE_EMPTY", `Evidence file is empty (0 bytes): "${physicalPath}".`);
      }

      // Check realpath boundary
      const realPhysical = realpathSync(physicalPath);
      const realRoot = realpathSync(evidenceRoot);
      const relToRoot = path.relative(realRoot, realPhysical);
      if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
        throw gateError("SYMLINK_ESCAPE", `Evidence file escapes evidence root: "${physicalPath}".`);
      }

      // Re-hash disk file to ensure zero tampering
      const diskHash = computeSha256(realPhysical);
      if (diskHash !== ref.sha256) {
        throw gateError("TAMPERED_EVIDENCE_FILE", `File on disk has SHA-256 ${diskHash}, expected ${ref.sha256} for evidence "${ref.evidence_id}".`);
      }

      verifiedEvidenceMap.set(ref.evidence_id, {
        item: manifestItem,
        physicalPath: realPhysical,
        fileName: path.basename(realPhysical),
        mediaType: manifestItem.media_type,
        format: manifestItem.format,
      });
    }
  }

  // 5. Derive blockers directly from storyboard content, claims, and unresolved items
  const derivedBlockers = deriveApprovalBlockers(storyboard, {
    baseDir: storyboardPath ? path.dirname(path.resolve(storyboardPath)) : process.cwd(),
  });
  if (derivedBlockers.length > 0) {
    throw gateError("APPROVAL_BLOCKERS_PRESENT", `Storyboard contains unresolved derived blockers:\n- ${derivedBlockers.join("\n- ")}`);
  }

  return { verifiedEvidenceMap, evidenceRoot };
}

/**
 * Gate B: Composition Staging
 */
export function stageComposition({ storyboard, verifiedEvidenceMap, outputDir, narrationDir = null, timingPolicy = "warn" }) {
  const compDir = path.join(outputDir, "composition");
  const assetsDir = path.join(compDir, "assets");
  const evidenceStageDir = path.join(assetsDir, "evidence");
  const audioStageDir = path.join(assetsDir, "audio");

  mkdirSync(evidenceStageDir, { recursive: true });

  // Copy verified evidence files deterministically
  const stagedAssetMap = new Map(); // evidence_id -> stagedRelativePath (e.g. assets/evidence/ev-1.png)

  for (const [evId, info] of verifiedEvidenceMap.entries()) {
    const ext = path.extname(info.physicalPath) || `.${info.format}`;
    const safeBaseName = `${evId}${ext}`;
    const targetPath = path.join(evidenceStageDir, safeBaseName);

    copyFileSync(info.physicalPath, targetPath);

    // Staged path relative to composition/
    stagedAssetMap.set(evId, `assets/evidence/${safeBaseName}`);
  }

  // Copy optional narration audio
  const stagedAudioMap = new Map();
  if (narrationDir && existsSync(narrationDir)) {
    mkdirSync(audioStageDir, { recursive: true });
    for (const scene of storyboard.scenes) {
      const candidates = [`${scene.id}.wav`, `${scene.id}.mp3`, `${scene.id}.m4a`];
      for (const cand of candidates) {
        const audioSrc = path.join(narrationDir, cand);
        if (existsSync(audioSrc)) {
          const targetPath = path.join(audioStageDir, cand);
          copyFileSync(audioSrc, targetPath);
          const cueDuration = measureAudioDuration(targetPath);
          const maxWindow = Math.max(0.5, scene.suggested_duration_seconds - 0.2);
          if (timingPolicy === "strict" && cueDuration > maxWindow) {
            throw gateError(
              "TIMING_CONFLICT",
              `Scene "${scene.id}" narration audio duration (${cueDuration.toFixed(2)}s) exceeds scene duration window (${maxWindow.toFixed(2)}s) under strict timing policy. Re-plan storyboard with --timing-policy expand or lengthen scene.`
            );
          }
          stagedAudioMap.set(scene.id, {
            path: `assets/audio/${cand}`,
            duration: cueDuration,
          });
          break;
        }
      }
    }
  }

  if (timingPolicy === "strict" && (!narrationDir || !existsSync(narrationDir))) {
    for (const scene of storyboard.scenes) {
      const text = scene.creative_proposal?.voiceover_suggestion;
      if (text) {
        const est = estimateSpeechDuration(text);
        const maxWindow = Math.max(0.5, scene.suggested_duration_seconds - 0.2);
        if (est > maxWindow) {
          throw gateError(
            "TIMING_CONFLICT",
            `Scene "${scene.id}" estimated voiceover duration (${est.toFixed(2)}s) exceeds scene duration window (${maxWindow.toFixed(2)}s) under strict timing policy. Re-plan storyboard with --timing-policy expand or lengthen scene.`
          );
        }
      }
    }
  }


  // Stage optional BGM audio track (Phase 13.5)
  const bgmConfig = storyboard?.metadata?.shorts_config?.bgm;
  if (bgmConfig && bgmConfig.track) {
    let resolvedBgm = null;
    if (path.isAbsolute(bgmConfig.track) && existsSync(bgmConfig.track)) {
      resolvedBgm = bgmConfig.track;
    } else {
      const cand1 = path.resolve(bgmConfig.track);
      if (existsSync(cand1)) {
        resolvedBgm = cand1;
      }
    }
    if (resolvedBgm) {
      mkdirSync(audioStageDir, { recursive: true });
      const targetBgm = path.join(audioStageDir, path.basename(resolvedBgm));
      copyFileSync(resolvedBgm, targetBgm);
    }
  }

  // Generate shipshow-plan.md (and brag-plan.md for backward compatibility)
  const planMd = generateShipShowPlanMarkdown(storyboard);
  writeFileSync(path.join(outputDir, "shipshow-plan.md"), planMd, "utf8");
  writeFileSync(path.join(outputDir, "brag-plan.md"), planMd, "utf8");
  process.stderr.write("Warning (DEPRECATED): Writing legacy alias 'brag-plan.md'. This alias is deprecated and will be removed in ShipShow v0.2.0. Please update scripts to consume 'shipshow-plan.md'.\n");

  // Generate composition-brief.md with Additive Evidence Section
  const briefMd = generateCompositionBriefMarkdown(storyboard, stagedAssetMap, verifiedEvidenceMap);
  writeFileSync(path.join(outputDir, "composition-brief.md"), briefMd, "utf8");

  // Generate composition/index.html (Minimal, validated Hyperframes composition)
  const indexHtml = generateHyperframesIndexHtml(storyboard, stagedAssetMap, stagedAudioMap);
  writeFileSync(path.join(compDir, "index.html"), indexHtml, "utf8");

  return {
    outputDir,
    compDir,
    stagedAssetMap,
    stagedAudioMap,
  };
}

export function generateShipShowPlanMarkdown(storyboard) {
  const m = storyboard.metadata;
  let lines = [
    `# Launch Plan: ${m.title}`,
    ``,
    `* **Target Duration:** ${m.target_duration_seconds}s (Estimated: ${m.estimated_duration_seconds}s)`,
    `* **Format:** ${m.format}`,
    `* **Tone:** ${m.tone}`,
    `* **Brand:** ${m.brand.name} (Primary: ${m.brand.primary_color}, Accent: ${m.brand.accent_color})`,
    ``,
    `## Storyboard Scenes`,
    ``,
  ];

  for (const s of storyboard.scenes) {
    lines.push(`### ${s.id} — ${s.purpose} (${s.suggested_duration_seconds}s)`);
    lines.push(`* **Visual Source:** ${s.visual_source}`);
    lines.push(`* **Headline:** ${s.creative_proposal.headline}`);
    if (s.creative_proposal.on_screen_text?.length > 0) {
      lines.push(`* **On-screen Copy:** ${s.creative_proposal.on_screen_text.join(" | ")}`);
    }
    if (s.creative_proposal.voiceover_suggestion) {
      lines.push(`* **Voiceover:** "${s.creative_proposal.voiceover_suggestion}"`);
    }
    if (s.claims?.length > 0) {
      lines.push(`* **Grounded Claims:**`);
      for (const c of s.claims) {
        lines.push(`  - [${c.claim_id}] ${c.text} (Source: ${c.source_type} / ${c.source_ref})`);
      }
    }
    lines.push(``);
  }

  return lines.join("\n");
}

export const generateBragPlanMarkdown = generateShipShowPlanMarkdown;

export function generateCompositionBriefMarkdown(storyboard, stagedAssetMap, verifiedEvidenceMap) {
  const m = storyboard.metadata;
  let lines = [
    `# Composition Brief: ${m.title}`,
    ``,
    `## 1. Visual Identity`,
    `- Brand: ${m.brand.name}`,
    `- Primary Color: ${m.brand.primary_color}`,
    `- Accent Color: ${m.brand.accent_color}`,
    `- Font: ${m.brand.font}`,
    `- Format: ${m.format}`,
    ``,
    `## 2. Timeline & Scene Breakdown`,
    ``,
  ];

  for (const s of storyboard.scenes) {
    lines.push(`### ${s.id}`);
    lines.push(`- Purpose: ${s.purpose}`);
    lines.push(`- Duration: ${s.suggested_duration_seconds}s`);
    lines.push(`- Visual: ${s.creative_proposal.visual_treatment}`);
    lines.push(`- Motion: ${s.creative_proposal.motion_style}`);
    lines.push(``);
  }

  lines.push(`## 3. Evidence by Scene (Additive Extension)`);
  lines.push(``);

  for (const s of storyboard.scenes) {
    lines.push(`### Evidence for ${s.id}`);
    if (!s.evidence_refs || s.evidence_refs.length === 0) {
      lines.push(`- None required / motion graphic.`);
    } else {
      for (const ref of s.evidence_refs) {
        const staged = stagedAssetMap.get(ref.evidence_id);
        const ev = verifiedEvidenceMap.get(ref.evidence_id);
        lines.push(`- Evidence ID: ${ref.evidence_id}`);
        lines.push(`  - Staged Asset: ${staged}`);
        lines.push(`  - Relation: ${ref.relation_type}`);
        lines.push(`  - SHA-256: ${ref.sha256}`);
        lines.push(`  - Media Type: ${ev?.mediaType || "image"}`);
      }
    }
    lines.push(``);
  }

  return lines.join("\n");
}

/**
 * Builds kinetic HTML elements and animated CSS keyframes for a scene's caption cues.
 *
 * @param {object} params
 * @param {object} params.scene - Scene object with caption_cues.
 * @param {number} params.dur - Suggested scene duration in seconds.
 * @param {object} [params.shortsConfig] - Storyboard shorts_config.
 * @param {Array<string>} params.dynamicKeyframes - Collector for generated CSS keyframes.
 * @param {boolean} [params.hasAudio=true] - Whether narration audio is present.
 * @returns {string} HTML markup for the kinetic caption container.
 */
export function buildSceneCaptionElements({ scene, dur, shortsConfig, dynamicKeyframes, hasAudio = true }) {
  const cues = scene.caption_cues;
  if (!Array.isArray(cues) || cues.length === 0) {
    return "";
  }

  const captionStyle = shortsConfig?.caption_style || "kinetic_pop";
  const rawPos = shortsConfig?.caption_position;
  const captionPos = rawPos === "center" ? "center" : (rawPos === "top" ? "top" : "lower_third");
  const audioOffset = hasAudio ? 0.15 : 0;

  // Group cues by segment_id
  const segmentMap = new Map();
  for (const cue of cues) {
    const sId = cue.segment_id || "seg-1";
    if (!segmentMap.has(sId)) {
      segmentMap.set(sId, {
        id: sId,
        cues: [],
        start: cue.start,
        end: cue.end,
      });
    }
    const seg = segmentMap.get(sId);
    seg.cues.push(cue);
    seg.start = Math.min(seg.start, cue.start);
    seg.end = Math.max(seg.end, cue.end);
  }

  const segments = Array.from(segmentMap.values());
  const segmentHtmls = [];

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const segAnimName = `seg-${scene.id}-${seg.id}`;

    // Timeline percentages within the scene
    const segStart = audioOffset + seg.start;
    const segEnd = audioOffset + seg.end + 0.15; // brief hold after spoken
    const p0 = Math.max(0, Math.min(100, (segStart / dur) * 100));
    const p1 = Math.max(0, Math.min(100, ((segStart + 0.05) / dur) * 100));
    const p2 = Math.max(0, Math.min(100, ((segEnd - 0.05) / dur) * 100));
    const p3 = Math.max(0, Math.min(100, (segEnd / dur) * 100));

    dynamicKeyframes.push(`
      @keyframes ${segAnimName} {
        0%, ${p0.toFixed(2)}% { opacity: 0; transform: translateY(8px); visibility: hidden; }
        ${p1.toFixed(2)}% { opacity: 1; transform: translateY(0); visibility: visible; }
        ${p2.toFixed(2)}% { opacity: 1; transform: translateY(0); visibility: visible; }
        ${p3.toFixed(2)}%, 100% { opacity: 0; transform: translateY(-8px); visibility: hidden; }
      }
    `);

    const wordHtmls = [];
    for (let wIdx = 0; wIdx < seg.cues.length; wIdx++) {
      const cue = seg.cues[wIdx];
      const wordAnimName = `word-${scene.id}-${seg.id}-${wIdx}`;
      const wStart = audioOffset + cue.start;
      const wEnd = audioOffset + cue.end;

      const wp0 = Math.max(0, Math.min(100, (wStart / dur) * 100));
      const wp1 = Math.max(0, Math.min(100, (wEnd / dur) * 100));
      const wpLead = Math.min(wp1, wp0 + 0.4);
      const wpTrail = Math.min(100, wp1 + 0.4);

      if (captionStyle === "karaoke_glow") {
        dynamicKeyframes.push(`
          @keyframes ${wordAnimName} {
            0%, ${wp0.toFixed(2)}% {
              color: rgba(255, 255, 255, 0.45);
              text-shadow: none;
              transform: scale(1);
            }
            ${wpLead.toFixed(2)}%, ${wp1.toFixed(2)}% {
              color: #60A5FA;
              text-shadow: 0 0 25px #3B82F6, 0 0 50px rgba(59, 130, 246, 0.6);
              transform: scale(1.08);
            }
            ${wpTrail.toFixed(2)}%, 100% {
              color: #F1F5F9;
              text-shadow: none;
              transform: scale(1);
            }
          }
        `);
      } else if (captionStyle === "subtle_clean") {
        dynamicKeyframes.push(`
          @keyframes ${wordAnimName} {
            0%, ${wp0.toFixed(2)}% {
              color: rgba(255, 255, 255, 0.5);
              background: transparent;
            }
            ${wpLead.toFixed(2)}%, ${wp1.toFixed(2)}% {
              color: #FFFFFF;
              background: rgba(59, 130, 246, 0.3);
            }
            ${wpTrail.toFixed(2)}%, 100% {
              color: rgba(255, 255, 255, 0.85);
              background: transparent;
            }
          }
        `);
      } else {
        // Default: kinetic_pop
        dynamicKeyframes.push(`
          @keyframes ${wordAnimName} {
            0%, ${wp0.toFixed(2)}% {
              color: rgba(255, 255, 255, 0.45);
              transform: scale(1);
              text-shadow: none;
            }
            ${wpLead.toFixed(2)}%, ${wp1.toFixed(2)}% {
              color: #FACC15;
              transform: scale(1.15);
              text-shadow: 0 0 24px rgba(250, 204, 21, 0.65), 0 2px 8px rgba(0, 0, 0, 0.8);
            }
            ${wpTrail.toFixed(2)}%, 100% {
              color: #FFFFFF;
              transform: scale(1);
              text-shadow: none;
            }
          }
        `);
      }

      const claimAttr = cue.claim_ids?.length > 0 ? ` data-claim-ids="${escapeHtml(cue.claim_ids.join(","))}"` : "";
      const methodAttr = ` data-alignment="${escapeHtml(cue.alignment_method || "approximate_syllable")}"`;

      wordHtmls.push(
        `<span class="caption-word word-${wIdx}" style="animation: ${wordAnimName} ${dur}s ease-in-out both;"${claimAttr}${methodAttr}>${escapeHtml(cue.text)}</span>`
      );
    }

    segmentHtmls.push(`
      <div class="caption-segment segment-${escapeHtml(seg.id)}" style="animation: ${segAnimName} ${dur}s ease-in-out both;">
        ${wordHtmls.join(" ")}
      </div>
    `);
  }

  return `
    <div class="shorts-caption-container caption-style-${escapeHtml(captionStyle)} caption-pos-${escapeHtml(captionPos)}">
      ${segmentHtmls.join("\n      ")}
    </div>
  `;
}

export function generateHyperframesIndexHtml(storyboard, stagedAssetMap, stagedAudioMap = new Map()) {
  const m = storyboard.metadata;
  const brand = m.brand || {};
  const globalFormat = m.format || "9:16";
  const defaultTemplate = m.layout_template || (globalFormat === "9:16" ? "mobile_portrait" : "desktop_landscape");

  const isVertical = defaultTemplate === "mobile_portrait" || globalFormat === "9:16";
  const width = isVertical ? 1080 : 1920;
  const height = isVertical ? 1920 : (globalFormat === "1:1" ? 1080 : 1080);

  // Platform safe-zone resolution (Phase 13.1 / Phase 13.2)
  const safeZone = (isVertical && m.shorts_config)
    ? resolveSafeZone(m.shorts_config.platform_profile)
    : null;

  const sceneHtmls = [];
  const audioElements = [];
  const dynamicKeyframes = [];
  let currentTime = 0;

  for (let i = 0; i < storyboard.scenes.length; i++) {
    const scene = storyboard.scenes[i];
    const dur = scene.suggested_duration_seconds;
    const pres = resolveScenePresentation(scene, m);
    const activeSafeZone = pres.safe_zone || safeZone;

    // Audio cue staging
    if (stagedAudioMap && stagedAudioMap.has(scene.id)) {
      const audioEntry = stagedAudioMap.get(scene.id);
      const audioRelPath = typeof audioEntry === "string" ? audioEntry : audioEntry.path;
      const cueDur = typeof audioEntry === "object" && audioEntry.duration ? audioEntry.duration : null;
      const maxWindow = Math.max(0.5, dur - 0.2);
      const playDuration = cueDur ? Math.min(cueDur, maxWindow) : maxWindow;
      audioElements.push(
        `<audio src="${escapeHtml(audioRelPath)}" data-start="${(currentTime + 0.15).toFixed(2)}" data-duration="${playDuration.toFixed(2)}"></audio>`
      );
    }

    // ── animated_diagram: delegate entirely to the motion scene engine ──────
    if (scene.visual_source === "animated_diagram") {
      try {
        let motionSectionHtml = renderMotionSceneSection(scene, m, currentTime, isVertical);
        if (isVertical && Array.isArray(scene.caption_cues) && scene.caption_cues.length > 0) {
          const hasAudio = Boolean(stagedAudioMap && stagedAudioMap.has(scene.id));
          const captionHtml = buildSceneCaptionElements({
            scene,
            dur,
            shortsConfig: m.shorts_config,
            dynamicKeyframes,
            hasAudio,
          });
          if (captionHtml) {
            motionSectionHtml = motionSectionHtml.replace("</section>", `${captionHtml}\n    </section>`);
          }
        }
        sceneHtmls.push(motionSectionHtml);
      } catch (err) {
        // Already validated in Gate A; surface any runtime generation error clearly
        throw renderError("MOTION_SCENE_RENDER_ERROR", `Failed to render motion scene "${scene.id}": ${err.message}`);
      }
      currentTime += dur;
      continue;
    }



    const headline = escapeHtml(pres.headline_override || scene.creative_proposal.headline);
    const subtext = escapeHtml(
      pres.subtext_override !== null
        ? pres.subtext_override
        : (scene.creative_proposal.on_screen_text?.length > 1
          ? scene.creative_proposal.on_screen_text.slice(1).join(" • ")
          : "")
    );
    const badgeText = escapeHtml(pres.badge_text !== null ? pres.badge_text : "");
    const ctaText = escapeHtml(pres.cta_text || "See What's New");

    let visualContent = "";
    if (scene.visual_source === "genuine_evidence" && scene.evidence_refs?.length > 0) {
      const primaryEvId = scene.evidence_refs[0].evidence_id;
      const primaryPath = stagedAssetMap.get(primaryEvId);

      // Render masks HTML
      const trackingMasks = (pres.masks || []).filter((msk) => msk.track_with_motion !== false);
      const fixedMasks = (pres.masks || []).filter((msk) => msk.track_with_motion === false);

      const renderMaskElement = (msk) => {
        const isPercent = msk.coordinate_space === "percent";
        const unit = isPercent ? "%" : "px";
        const style = `left: ${msk.x}${unit}; top: ${msk.y}${unit}; width: ${msk.width}${unit}; height: ${msk.height}${unit}; background: ${msk.color || "#000000"}; border-radius: ${msk.border_radius || 0}px;`;
        return `<div class="claim-mask mask-${escapeHtml(msk.id)}" style="${style}" title="${escapeHtml(msk.label || msk.id)}"></div>`;
      };

      const trackingMasksHtml = trackingMasks.map(renderMaskElement).join("\n                  ");
      const fixedMasksHtml = fixedMasks.map(renderMaskElement).join("\n                  ");

      // Render highlights HTML
      const renderHighlightElement = (hl) => {
        const isPercent = hl.coordinate_space === "percent";
        const unit = isPercent ? "%" : "px";
        const animName = `hl-anim-${hl.id}`;
        const startRatio = hl.start_time_ratio !== undefined ? hl.start_time_ratio : 0.5;
        const p1 = Math.round(startRatio * 100);
        const p2 = Math.min(100, Math.round((startRatio + 0.15) * 100));
        const p3 = Math.min(100, Math.round((startRatio + 0.35) * 100));

        dynamicKeyframes.push(`
          @keyframes ${animName} {
            0%, ${p1}% { opacity: 0; transform: scale(0.96); }
            ${p2}% { opacity: 1; transform: scale(1); }
            ${p3}% { opacity: 0.9; transform: scale(1); }
            100% { opacity: 0.75; transform: scale(1); }
          }
        `);

        const color = hl.color || brand.accent_color || "#3B82F6";
        const style = `left: ${hl.x}${unit}; top: ${hl.y}${unit}; width: ${hl.width}${unit}; height: ${hl.height}${unit}; border-radius: ${hl.border_radius || 20}px; border: 2px solid ${color}; box-shadow: 0 0 35px ${color}; animation: ${animName} ${dur}s ease-in-out both;`;
        return `<div class="visual-highlight highlight-${escapeHtml(hl.type)} highlight-${escapeHtml(hl.id)}" style="${style}"></div>`;
      };

      const trackingHighlights = (pres.highlights || []).filter((hl) => hl.track_with_motion === true);
      const fixedHighlights = (pres.highlights || []).filter((hl) => hl.track_with_motion !== true);

      const trackingHighlightsHtml = trackingHighlights.map(renderHighlightElement).join("\n                  ");
      const fixedHighlightsHtml = fixedHighlights.map(renderHighlightElement).join("\n                  ");

      // Motion handling
      let mediaHtml = "";
      const motion = pres.motion || { type: "static" };

      if (motion.type === "scroll") {
        const animName = `scroll-${scene.id}`;
        const startY = motion.start_offset_px || 0;
        const endY = motion.end_offset_px !== undefined ? motion.end_offset_px : -560;
        const motionDur = motion.duration_seconds || dur;
        dynamicKeyframes.push(`
          @keyframes ${animName} {
            0% { transform: translateY(${startY}px); }
            15% { transform: translateY(${startY}px); }
            80% { transform: translateY(${endY}px); }
            100% { transform: translateY(${endY}px); }
          }
        `);
        mediaHtml = `
          <div class="scroll-track track-${escapeHtml(scene.id)}" style="animation: ${animName} ${motionDur}s cubic-bezier(0.25, 1, 0.5, 1) 0.5s both;">
            <img src="${escapeHtml(primaryPath)}" alt="${headline}" class="app-img img-scroll" />
            ${trackingMasksHtml}
            ${trackingHighlightsHtml}
          </div>
        `;
      } else if (motion.type === "swipe") {
        const hasSecondary = scene.evidence_refs.length > 1;
        const secondaryEvId =
          motion.swipe_secondary_evidence_id || (hasSecondary ? scene.evidence_refs[1].evidence_id : null);
        const secondaryPath = secondaryEvId ? stagedAssetMap.get(secondaryEvId) : null;
        const motionDur = motion.duration_seconds || dur;

        if (secondaryPath) {
          const outAnim = `swipe-out-${scene.id}`;
          const inAnim = `swipe-in-${scene.id}`;
          dynamicKeyframes.push(`
            @keyframes ${outAnim} {
              0% { transform: translateX(0) translateY(0); opacity: 1; }
              36% { transform: translateX(0) translateY(-60px); opacity: 1; }
              48%, 100% { transform: translateX(-100%) translateY(-60px); opacity: 0; }
            }
            @keyframes ${inAnim} {
              0%, 42% { transform: translateX(100%); opacity: 0; }
              50% { transform: translateX(0) translateY(0); opacity: 1; }
              75%, 100% { transform: translateX(0) translateY(-145px) scale(1.02); opacity: 1; }
            }
          `);
          mediaHtml = `
            <div class="swipe-container" style="position: relative; width: 100%; height: 100%;">
              <img src="${escapeHtml(primaryPath)}" alt="Primary View" class="app-img" style="position: absolute; top: 0; left: 0; width: 100%; animation: ${outAnim} ${motionDur}s cubic-bezier(0.4, 0, 0.2, 1) both;" />
              <img src="${escapeHtml(secondaryPath)}" alt="Secondary View" class="app-img" style="position: absolute; top: 0; left: 0; width: 100%; animation: ${inAnim} ${motionDur}s cubic-bezier(0.4, 0, 0.2, 1) both;" />
              ${trackingMasksHtml}
              ${trackingHighlightsHtml}
            </div>
          `;
        } else {
          const driftAnim = `drift-${scene.id}`;
          dynamicKeyframes.push(`
            @keyframes ${driftAnim} {
              0% { transform: translateY(0); }
              100% { transform: translateY(-80px); }
            }
          `);
          mediaHtml = `
            <img src="${escapeHtml(primaryPath)}" alt="${headline}" class="app-img" style="animation: ${driftAnim} ${motionDur}s ease-out both;" />
            ${trackingMasksHtml}
            ${trackingHighlightsHtml}
          `;
        }
      } else if (motion.type === "zoom") {
        const zoomAnim = `zoom-${scene.id}`;
        const startY = motion.start_offset_px !== undefined ? motion.start_offset_px : -70;
        const endY = motion.end_offset_px !== undefined ? motion.end_offset_px : -165;
        const startScale = motion.start_scale !== undefined ? motion.start_scale : 1.0;
        const endScale = motion.end_scale !== undefined ? motion.end_scale : 1.08;
        const origX = motion.origin_x_percent !== undefined ? motion.origin_x_percent : 50;
        const origY = motion.origin_y_percent !== undefined ? motion.origin_y_percent : 80;
        const motionDur = motion.duration_seconds || dur;
        dynamicKeyframes.push(`
          @keyframes ${zoomAnim} {
            0%, 25% { transform: translateY(${startY}px) scale(${startScale}); }
            70%, 100% { transform: translateY(${endY}px) scale(${endScale}); transform-origin: ${origX}% ${origY}%; }
          }
        `);
        mediaHtml = `
          <img src="${escapeHtml(primaryPath)}" alt="${headline}" class="app-img" style="animation: ${zoomAnim} ${motionDur}s cubic-bezier(0.25, 1, 0.5, 1) both;" />
          ${trackingMasksHtml}
          ${trackingHighlightsHtml}
        `;
      } else if (motion.type === "drift") {
        const driftAnim = `drift-${scene.id}`;
        const motionDur = motion.duration_seconds || dur;
        dynamicKeyframes.push(`
          @keyframes ${driftAnim} {
            0% { transform: translateY(0); }
            100% { transform: translateY(-80px); }
          }
        `);
        mediaHtml = `
          <img src="${escapeHtml(primaryPath)}" alt="${headline}" class="app-img" style="animation: ${driftAnim} ${motionDur}s ease-out both;" />
          ${trackingMasksHtml}
          ${trackingHighlightsHtml}
        `;
      } else {
        mediaHtml = `
          <img src="${escapeHtml(primaryPath)}" alt="${headline}" class="app-img" />
          ${trackingMasksHtml}
          ${trackingHighlightsHtml}
        `;
      }

      // Template framing
      const template = pres.layout_template || defaultTemplate;
      const responsiveStyle = activeSafeZone
        ? ` style="max-width: ${activeSafeZone.safeWidth}px; max-height: ${Math.max(100, activeSafeZone.safeHeight - 160)}px;"`
        : "";
      if (template === "browser_window") {
        visualContent = `
          <div class="browser-window browser-entrance"${responsiveStyle}>
            <div class="browser-titlebar">
              <div class="browser-dots">
                <span class="dot dot-close"></span>
                <span class="dot dot-minimize"></span>
                <span class="dot dot-maximize"></span>
              </div>
              <div class="browser-address-bar">
                <span class="browser-lock-icon">🔒</span>
                <span class="browser-url-text">${escapeHtml((brand.name || "app").toLowerCase().replace(/[^a-z0-9]/g, ""))}.app</span>
              </div>
            </div>
            <div class="browser-viewport">
              ${mediaHtml}
              ${fixedMasksHtml}
              ${fixedHighlightsHtml}
            </div>
          </div>
        `;
      } else if (template === "desktop_landscape") {
        visualContent = `
          <div class="desktop-card desktop-entrance"${responsiveStyle}>
            <div class="desktop-viewport">
              ${mediaHtml}
              ${fixedMasksHtml}
              ${fixedHighlightsHtml}
            </div>
          </div>
        `;
      } else if (template === "frameless") {
        visualContent = `
          <div class="frameless-container"${responsiveStyle}>
            ${mediaHtml}
            ${fixedMasksHtml}
            ${fixedHighlightsHtml}
          </div>
        `;
      } else {
        // Default: mobile_portrait
        visualContent = `
          <div class="phone-mockup phone-entrance"${responsiveStyle}>
            <div class="phone-speaker"></div>
            <div class="phone-screen">
              ${mediaHtml}
              ${fixedMasksHtml}
              ${fixedHighlightsHtml}
            </div>
          </div>
        `;
      }
    } else if (scene.purpose === "hook") {
      // Intro motion graphic
      const introPills = Array.from(
        new Set(
          storyboard.scenes
            .filter((s) => s.purpose !== "hook" && s.purpose !== "summary_outro")
            .map((s) => s.related_features?.[0]?.capability || s.creative_proposal?.headline)
            .filter(Boolean)
        )
      ).slice(0, 3);

      const pillTagsHtml = (introPills.length > 0 ? introPills : ["Fast Analytics", "Smart Workflows", "Instant Reports"])
        .map((tag) => `<div class="feature-tag"><span>${escapeHtml(tag)}</span></div>`)
        .join("\n          ");

      visualContent = `
        <div class="hero-emblem-wrap">
          <div class="hero-emblem-halo"></div>
          <div class="hero-emblem-card">
            <span class="hero-spark">✦</span>
          </div>
        </div>
        <div class="hero-features-row">
          ${pillTagsHtml}
        </div>
      `;
    } else if (scene.purpose === "summary_outro") {
      // Outro motion graphic
      visualContent = `
        <div class="outro-emblem-wrap">
          <div class="outro-emblem-halo"></div>
          <div class="outro-emblem-card">
            <span class="outro-spark">✦</span>
          </div>
        </div>
        <div class="outro-cta-row">
          <div class="outro-pill outro-cta-button">${ctaText}</div>
        </div>
      `;
    }

    const hasAudio = Boolean(stagedAudioMap && stagedAudioMap.has(scene.id));
    const captionHtml = isVertical && Array.isArray(scene.caption_cues) && scene.caption_cues.length > 0
      ? buildSceneCaptionElements({
          scene,
          dur,
          shortsConfig: m.shorts_config,
          dynamicKeyframes,
          hasAudio,
        })
      : "";

    if (isVertical) {
      if (scene.purpose === "hook" || scene.purpose === "summary_outro") {
        sceneHtmls.push(`
    <section class="scene clip scene-card-center${activeSafeZone ? " has-safe-zone" : ""}" id="${escapeHtml(scene.id)}" data-start="${currentTime}" data-duration="${dur}">
      <div class="ambient-glow"></div>
      <div class="intro-outro-box">
        ${badgeText ? `<div class="scene-badge">${badgeText}</div>` : ""}
        <h1 class="hero-headline">${headline}</h1>
        ${subtext ? `<p class="hero-subtext">${subtext}</p>` : ""}
        ${visualContent}
      </div>
      ${captionHtml}
    </section>
        `);
      } else {
        sceneHtmls.push(`
    <section class="scene clip scene-card-app${activeSafeZone ? " has-safe-zone" : ""}" id="${escapeHtml(scene.id)}" data-start="${currentTime}" data-duration="${dur}">
      <div class="ambient-glow"></div>
      <header class="app-header-block">
        ${badgeText ? `<div class="scene-badge">${badgeText}</div>` : ""}
        <h2 class="scene-headline">${headline}</h2>
        ${subtext ? `<p class="scene-subtext">${subtext}</p>` : ""}
      </header>
      <div class="phone-stage stage-container"${activeSafeZone ? ` style="max-width: ${activeSafeZone.safeWidth}px; max-height: ${Math.max(100, activeSafeZone.safeHeight - 160)}px;"` : ""}>
        ${visualContent}
      </div>
      ${captionHtml}
    </section>
        `);
      }
    } else {
      // Horizontal layout (16:9)
      if (scene.purpose === "hook" || scene.purpose === "summary_outro") {
        sceneHtmls.push(`
    <section class="scene clip scene-card-center" id="${escapeHtml(scene.id)}" data-start="${currentTime}" data-duration="${dur}">
      <div class="ambient-glow"></div>
      <div class="intro-outro-box">
        ${badgeText ? `<div class="scene-badge">${badgeText}</div>` : ""}
        <h1 class="hero-headline">${headline}</h1>
        ${subtext ? `<p class="hero-subtext">${subtext}</p>` : ""}
        ${visualContent}
      </div>
    </section>
        `);
      } else {
        sceneHtmls.push(`
    <section class="scene clip scene-card-horizontal" id="${escapeHtml(scene.id)}" data-start="${currentTime}" data-duration="${dur}">
      <header class="horizontal-header-block">
        ${badgeText ? `<div class="scene-badge">${badgeText}</div>` : ""}
        <h2 class="scene-headline">${headline}</h2>
        ${subtext ? `<p class="scene-subtext">${subtext}</p>` : ""}
      </header>
      <div class="horizontal-stage">
        ${visualContent}
      </div>
    </section>
        `);
      }
    }

    currentTime += dur;
  }

  const totalDuration = currentTime;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=${width}, height=${height}, initial-scale=1.0">
  <title>${escapeHtml(m.title)}</title>
  <style>
    :root {
      --primary: ${escapeHtml(brand.primary_color || "#1E293B")};
      --accent: ${escapeHtml(brand.accent_color || "#3B82F6")};
      --font-family: ${escapeHtml(brand.font || "Inter, system-ui, sans-serif")};
      --canvas-width: ${width}px;
      --canvas-height: ${height}px;
      ${safeZone ? `
      --safe-top: ${safeZone.top}px;
      --safe-bottom: ${safeZone.bottom}px;
      --safe-left: ${safeZone.left}px;
      --safe-right: ${safeZone.right}px;
      --safe-width: ${safeZone.safeWidth}px;
      --safe-height: ${safeZone.safeHeight}px;
      --safe-stage-height: ${Math.max(100, safeZone.safeHeight - 160)}px;
      --safe-padding: ${safeZone.paddingCss};
      ` : ""}
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: var(--canvas-width);
      height: var(--canvas-height);
      margin: 0;
      padding: 0;
      background: #0B0F19;
      color: #F8FAFC;
      font-family: var(--font-family);
      overflow: hidden;
    }
    #root {
      position: relative;
      width: var(--canvas-width);
      height: var(--canvas-height);
      overflow: hidden;
      background: #0B0F19;
    }
    .clip {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: flex;
      overflow: hidden;
    }

    /* Ambient & Headers */
    .ambient-glow {
      position: absolute;
      top: -150px;
      left: 50%;
      transform: translateX(-50%);
      width: 900px;
      height: 650px;
      background: radial-gradient(circle, rgba(59, 130, 246, 0.18) 0%, rgba(30, 41, 59, 0.05) 60%, transparent 80%);
      pointer-events: none;
      z-index: 1;
      filter: blur(40px);
    }
    .app-header-block {
      position: absolute;
      top: 70px;
      left: 0;
      right: 0;
      height: 250px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      text-align: center;
      padding: 0 50px;
      z-index: 10;
    }
    .horizontal-header-block {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      max-width: 1200px;
      margin-bottom: 24px;
      z-index: 10;
    }
    .scene-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 7px 22px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.12);
      border: 1px solid rgba(59, 130, 246, 0.35);
      color: #60A5FA;
      font-size: 17px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      margin-bottom: 14px;
      backdrop-filter: blur(8px);
    }
    .scene-headline {
      font-size: 50px;
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -0.025em;
      color: #FFFFFF;
      text-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
    }
    .scene-subtext {
      font-size: 24px;
      font-weight: 400;
      color: #94A3B8;
      line-height: 1.35;
      margin-top: 10px;
      max-width: 920px;
    }

    /* Stages & Containers */
    .scene-card-app {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      position: relative;
    }
    .phone-stage, .stage-container {
      position: absolute;
      top: 330px;
      left: 0;
      right: 0;
      bottom: 40px;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 5;
    }
    .scene-card-horizontal {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      padding: 40px 60px;
      width: 100%;
      height: 100%;
      position: relative;
    }
    .horizontal-stage {
      flex: 1;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      z-index: 5;
    }

    /* Template 1: Mobile Portrait */
    .phone-mockup {
      width: 780px;
      height: 1510px;
      border-radius: 54px;
      border: 10px solid #1E293B;
      box-shadow: 0 30px 90px -15px rgba(0, 0, 0, 0.85),
                  0 0 0 1px rgba(255, 255, 255, 0.14),
                  0 0 50px rgba(59, 130, 246, 0.12);
      background: #000;
      overflow: hidden;
      position: relative;
    }
    .phone-speaker {
      width: 140px;
      height: 22px;
      background: #0B0F19;
      border-radius: 11px;
      position: absolute;
      top: 12px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 30;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .phone-screen {
      width: 100%;
      height: 100%;
      overflow: hidden;
      position: relative;
      background: #000;
    }

    /* Template 2: Browser Window */
    .browser-window {
      width: 1540px;
      height: 840px;
      border-radius: 18px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: #111827;
      box-shadow: 0 35px 80px -15px rgba(0, 0, 0, 0.85), 0 0 50px rgba(59, 130, 246, 0.1);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      position: relative;
    }
    .browser-titlebar {
      height: 52px;
      background: #1F2937;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: center;
      padding: 0 20px;
      gap: 16px;
    }
    .browser-dots {
      display: flex;
      gap: 8px;
    }
    .dot {
      width: 13px;
      height: 13px;
      border-radius: 50%;
    }
    .dot-close { background: #EF4444; }
    .dot-minimize { background: #F59E0B; }
    .dot-maximize { background: #10B981; }
    .browser-address-bar {
      flex: 1;
      max-width: 500px;
      height: 32px;
      background: #111827;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: center;
      padding: 0 14px;
      font-size: 14px;
      color: #9CA3AF;
      gap: 8px;
    }
    .browser-viewport {
      flex: 1;
      overflow: hidden;
      position: relative;
      background: #000;
    }

    /* Template 3: Desktop Card */
    .desktop-card {
      width: 1600px;
      height: 880px;
      border-radius: 20px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: #000;
      box-shadow: 0 30px 80px -12px rgba(0, 0, 0, 0.85);
      overflow: hidden;
      position: relative;
    }
    .desktop-viewport {
      width: 100%;
      height: 100%;
      overflow: hidden;
      position: relative;
    }

    /* Template 4: Frameless */
    .frameless-container {
      width: 100%;
      height: 100%;
      overflow: hidden;
      position: relative;
    }

    /* Media & Tracks */
    .app-img {
      width: 100%;
      height: auto;
      display: block;
      user-select: none;
    }
    .scroll-track {
      position: relative;
      width: 100%;
    }

    /* Declarative Sensitive Region Masks */
    .claim-mask {
      position: absolute;
      z-index: 10;
      pointer-events: none;
    }

    /* Declarative Focus Highlights */
    .visual-highlight {
      position: absolute;
      pointer-events: none;
      z-index: 20;
    }
    .highlight-halo {
      box-shadow: 0 0 45px rgba(59, 130, 246, 0.45);
    }
    .highlight-glow {
      box-shadow: 0 0 35px rgba(59, 130, 246, 0.35);
    }

    /* Entrance Animations */
    .phone-entrance, .browser-entrance, .desktop-entrance {
      animation: frame-enter 0.8s cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    @keyframes frame-enter {
      from { transform: translateY(40px) scale(0.96); opacity: 0; }
      to { transform: translateY(0) scale(1); opacity: 1; }
    }

    /* Intro & Outro Cards */
    .scene-card-center {
      align-items: center;
      justify-content: center;
    }
    .intro-outro-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      height: 100%;
      padding: 0 60px;
      z-index: 10;
    }
    .hero-headline {
      font-size: 64px;
      font-weight: 900;
      line-height: 1.1;
      letter-spacing: -0.03em;
      background: linear-gradient(135deg, #FFFFFF 0%, #60A5FA 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      margin-top: 20px;
      animation: hero-text-in 1s cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    .hero-subtext {
      font-size: 28px;
      color: #94A3B8;
      margin-top: 16px;
      animation: hero-text-in 1s cubic-bezier(0.16, 1, 0.3, 1) 0.2s both;
    }
    .hero-emblem-wrap, .outro-emblem-wrap {
      position: relative;
      width: 140px;
      height: 140px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 24px;
    }
    .hero-emblem-halo, .outro-emblem-halo {
      position: absolute;
      inset: -20px;
      background: radial-gradient(circle, rgba(59, 130, 246, 0.45) 0%, transparent 70%);
      border-radius: 50%;
      filter: blur(15px);
      animation: halo-breathe 3s ease-in-out infinite alternate;
    }
    @keyframes halo-breathe {
      from { transform: scale(0.85); opacity: 0.6; }
      to { transform: scale(1.15); opacity: 1; }
    }
    .hero-emblem-card, .outro-emblem-card {
      width: 100px;
      height: 100px;
      border-radius: 28px;
      background: linear-gradient(135deg, #1E293B 0%, #0F172A 100%);
      border: 2px solid rgba(59, 130, 246, 0.5);
      box-shadow: 0 15px 35px -5px rgba(0, 0, 0, 0.6), 0 0 30px rgba(59, 130, 246, 0.3);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 5;
      animation: emblem-pop 0.9s cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    @keyframes emblem-pop {
      from { transform: scale(0.6) rotate(-10deg); opacity: 0; }
      to { transform: scale(1) rotate(0); opacity: 1; }
    }
    .hero-spark, .outro-spark {
      font-size: 48px;
      color: #60A5FA;
      text-shadow: 0 0 20px rgba(96, 165, 250, 0.8);
    }
    .hero-features-row {
      display: flex;
      gap: 16px;
      margin-top: 48px;
      animation: hero-features-in 1s cubic-bezier(0.16, 1, 0.3, 1) 0.4s both;
    }
    .feature-tag {
      padding: 10px 22px;
      border-radius: 999px;
      background: rgba(30, 41, 59, 0.7);
      border: 1px solid rgba(255, 255, 255, 0.1);
      font-size: 20px;
      font-weight: 600;
      color: #E2E8F0;
      backdrop-filter: blur(10px);
    }
    .outro-pill {
      margin-top: 36px;
      padding: 16px 52px;
      border-radius: 999px;
      background: linear-gradient(135deg, #3B82F6 0%, #1D4ED8 100%);
      color: #FFFFFF;
      font-size: 26px;
      font-weight: 700;
      letter-spacing: -0.01em;
      box-shadow: 0 12px 36px rgba(59, 130, 246, 0.45);
      border: 1px solid rgba(255, 255, 255, 0.2);
      animation: hero-features-in 1s cubic-bezier(0.16, 1, 0.3, 1) 0.3s both;
    }
    @keyframes hero-text-in {
      from { transform: translateY(30px); opacity: 0; }
      to { transform: translateY(0); opacity: 1; }
    }
    @keyframes hero-features-in {
      from { transform: translateY(20px); opacity: 0; }
      to { transform: translateY(0); opacity: 1; }
    }
${safeZone ? `
    /* Platform Safe-Zone Responsive Layout (Phase 13.2) */
    .has-safe-zone {
      --safe-top: ${safeZone.top}px;
      --safe-bottom: ${safeZone.bottom}px;
      --safe-left: ${safeZone.left}px;
      --safe-right: ${safeZone.right}px;
      --safe-width: ${safeZone.safeWidth}px;
      --safe-height: ${safeZone.safeHeight}px;
      --safe-stage-height: ${Math.max(100, safeZone.safeHeight - 160)}px;
      --safe-padding: ${safeZone.paddingCss};
    }
    .has-safe-zone.scene,
    .has-safe-zone .scene-card-app {
      padding: ${safeZone.paddingCss};
      box-sizing: border-box;
    }
    .has-safe-zone .app-header-block {
      top: ${safeZone.top}px;
      left: ${safeZone.left}px;
      right: ${safeZone.right}px;
      height: 160px;
      padding: 0 20px;
    }
    .has-safe-zone .scene-headline {
      font-size: 44px;
      line-height: 1.15;
    }
    .has-safe-zone .scene-subtext {
      font-size: 20px;
      line-height: 1.3;
      margin-top: 6px;
    }
    .has-safe-zone .phone-stage,
    .has-safe-zone .stage-container {
      top: ${safeZone.top + 160}px;
      left: ${safeZone.left}px;
      right: ${safeZone.right}px;
      bottom: ${safeZone.bottom}px;
    }
    .has-safe-zone .phone-mockup {
      width: auto;
      height: auto;
      max-width: ${safeZone.safeWidth}px;
      max-height: ${Math.max(100, safeZone.safeHeight - 160)}px;
      aspect-ratio: 780 / 1510;
      border-radius: 40px;
      box-sizing: border-box;
    }
    .has-safe-zone .browser-window,
    .has-safe-zone .desktop-card,
    .has-safe-zone .frameless-container {
      width: 100%;
      height: auto;
      max-width: ${safeZone.safeWidth}px;
      max-height: ${Math.max(100, safeZone.safeHeight - 160)}px;
    }
    .has-safe-zone .intro-outro-box {
      padding: ${safeZone.paddingCss};
      max-width: 100%;
      box-sizing: border-box;
    }
    .has-safe-zone .hero-headline {
      font-size: 52px;
    }
    .has-safe-zone .hero-subtext {
      font-size: 22px;
    }
    .has-safe-zone .hero-features-row {
      flex-wrap: wrap;
      justify-content: center;
      max-width: ${safeZone.safeWidth}px;
    }
    .has-safe-zone .ms-header {
      top: ${safeZone.top}px;
      left: ${safeZone.left}px;
      right: ${safeZone.right}px;
    }
` : ""}

    /* Kinetic Captions (Phase 13.4) */
    .shorts-caption-container {
      position: absolute;
      left: 0;
      right: 0;
      z-index: 50;
      pointer-events: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 0 40px;
    }
    .has-safe-zone .shorts-caption-container {
      left: var(--safe-left, 48px);
      right: var(--safe-right, 130px);
      max-width: var(--safe-width, 882px);
      margin: 0 auto;
    }
    .caption-pos-bottom,
    .caption-pos-lower_third {
      bottom: 80px;
    }
    .has-safe-zone .caption-pos-bottom,
    .has-safe-zone .caption-pos-lower_third {
      bottom: calc(var(--safe-bottom, 360px) + 24px);
    }
    .caption-pos-center {
      top: 50%;
      transform: translateY(-50%);
    }
    .caption-pos-top {
      top: 320px;
    }
    .has-safe-zone .caption-pos-top {
      top: calc(var(--safe-top, 220px) + 160px);
    }
    .caption-segment {
      position: absolute;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 12px;
      width: 100%;
      font-size: 44px;
      font-weight: 800;
      line-height: 1.25;
      text-align: center;
      letter-spacing: -0.01em;
      filter: drop-shadow(0 4px 16px rgba(0, 0, 0, 0.9));
    }
    .caption-word {
      display: inline-block;
      transition: transform 0.1s ease-out;
      border-radius: 6px;
    }
    .caption-style-subtle_clean .caption-segment {
      font-size: 34px;
      font-weight: 700;
      background: rgba(15, 23, 42, 0.75);
      padding: 10px 24px;
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.15);
      backdrop-filter: blur(12px);
    }
    .caption-style-karaoke_glow .caption-segment {
      font-size: 46px;
      font-weight: 900;
    }
    .caption-style-kinetic_pop .caption-segment {
      font-size: 48px;
      font-weight: 900;
      text-transform: uppercase;
    }

    /* Dynamic Generated Keyframes */
${dynamicKeyframes.join("\n")}
  </style>
</head>
<body>
  <div id="root"${safeZone ? ' class="has-safe-zone"' : ""} data-composition-id="main" data-no-timeline data-start="0" data-duration="${totalDuration}" data-width="${width}" data-height="${height}">
${audioElements.length > 0 ? "    " + audioElements.join("\n    ") + "\n" : ""}${sceneHtmls.join("\n")}
  </div>
</body>
</html>
`;
}



/**
 * Gate C: Rendering & Video Validation
 */
export function renderAndValidateVideo({
  compDir,
  outputDir,
  quality = "draft",
  durationExpected = 20,
  runner = null,
  storyboard = null,
  ffmpegRunner = null,
}) {
  const videoOutput = path.join(outputDir, "shipshow.mp4");
  const legacyVideoOutput = path.join(outputDir, "brag.mp4");

  // Attempt hyperframes render
  // npx hyperframes render --output ../shipshow.mp4 --quality <draft|high>
  const args = ["hyperframes", "render", "--output", videoOutput, "--quality", quality];
  const isWin = process.platform === "win32";
  const cmd = isWin ? "npx.cmd" : "npx";
  const res = runner
    ? runner(args, { cwd: compDir })
    : spawnSync(cmd, args, {
        cwd: compDir,
        encoding: "utf8",
        windowsHide: true,
        shell: isWin,
      });

  if (res.status !== 0) {
    if (existsSync(videoOutput)) {
      try { unlinkSync(videoOutput); } catch {}
    }
    if (existsSync(legacyVideoOutput)) {
      try { unlinkSync(legacyVideoOutput); } catch {}
    }
    throw renderError("RENDER_FAILED", `Hyperframes render failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }

  // Validate output video file (accept either shipshow.mp4 or legacy brag.mp4)
  const primaryExists = existsSync(videoOutput);
  const legacyExists = existsSync(legacyVideoOutput);
  if (!primaryExists && !legacyExists) {
    throw renderError("OUTPUT_VIDEO_MISSING", `Render reported success but "${videoOutput}" does not exist.`);
  }

  const resolvedVideo = primaryExists ? videoOutput : legacyVideoOutput;
  const stat = statSync(resolvedVideo);
  if (stat.size === 0) {
    try { unlinkSync(videoOutput); } catch {}
    try { unlinkSync(legacyVideoOutput); } catch {}
    throw renderError("OUTPUT_VIDEO_EMPTY", `Rendered video file is 0 bytes.`);
  }

  // Ensure both primary and legacy exist if one was generated
  if (primaryExists && !legacyExists) {
    try { copyFileSync(videoOutput, legacyVideoOutput); } catch {}
  } else if (!primaryExists && legacyExists) {
    try { copyFileSync(legacyVideoOutput, videoOutput); } catch {}
  }

  // Probe with ffprobe if available
  let actualDuration = 0;
  const probeRes = spawnSync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,width,height",
    "-of", "json",
    videoOutput,
  ], { encoding: "utf8", windowsHide: true });

  if (probeRes.status === 0) {
    try {
      const probeJson = JSON.parse(probeRes.stdout);
      const videoStream = probeJson.streams?.find((s) => s.codec_type === "video");
      if (!videoStream) {
        try { unlinkSync(videoOutput); } catch {}
        try { unlinkSync(legacyVideoOutput); } catch {}
        throw renderError("INVALID_VIDEO_STREAM", "Rendered file contains no valid video stream.");
      }
      actualDuration = parseFloat(probeJson.format?.duration || "0");
      if (actualDuration <= 0) {
        try { unlinkSync(videoOutput); } catch {}
        try { unlinkSync(legacyVideoOutput); } catch {}
        throw renderError("INVALID_DURATION", `Rendered video duration is <= 0 (${actualDuration}s).`);
      }
      // Tolerance: duration within ±3 seconds of estimated
      if (Math.abs(actualDuration - durationExpected) > 4.0) {
        process.stderr.write(`Warning (DURATION_TOLERANCE): actual duration ${actualDuration}s differs from expected ${durationExpected}s.\n`);
      }
    } catch (e) {
      if (e instanceof AdapterError) throw e;
    }
  }

  // Shorts BGM & Sidechain Ducking Pass (Phase 13.5)
  const bgmConfig = storyboard?.metadata?.shorts_config?.bgm;
  if (bgmConfig && bgmConfig.track) {
    const rawVideoPath = path.join(outputDir, "shipshow_raw.mp4");
    copyFileSync(videoOutput, rawVideoPath);

    let trackPath = bgmConfig.track;
    if (!path.isAbsolute(trackPath)) {
      const candComp = path.join(compDir, trackPath);
      const candCompAudio = path.join(compDir, "assets", "audio", path.basename(trackPath));
      const candProject = path.resolve(trackPath);
      if (existsSync(candComp)) {
        trackPath = candComp;
      } else if (existsSync(candCompAudio)) {
        trackPath = candCompAudio;
      } else if (existsSync(candProject)) {
        trackPath = candProject;
      }
    }

    if (!existsSync(trackPath)) {
      try { unlinkSync(rawVideoPath); } catch {}
      throw renderError(
        "BGM_FILE_NOT_FOUND",
        `Background music track "${bgmConfig.track}" not found. Actionable: Ensure audio file exists or omit shorts_config.bgm.`
      );
    }

    try {
      compositeVideoWithBgm({
        inputVideoPath: rawVideoPath,
        bgmTrackPath: trackPath,
        bgmConfig,
        outputVideoPath: videoOutput,
        videoDuration: actualDuration > 0 ? actualDuration : durationExpected,
        runner: ffmpegRunner,
      });
    } catch (err) {
      if (err instanceof AudioProductionError) {
        throw renderError(err.code, err.message);
      }
      throw err;
    } finally {
      try { unlinkSync(rawVideoPath); } catch {}
    }
  }

  // Maintain backward-compatible legacy alias: brag.mp4 (deprecated, removed in v0.2.0)
  try {
    copyFileSync(videoOutput, legacyVideoOutput);
    process.stderr.write("Warning (DEPRECATED): Writing legacy alias 'brag.mp4'. This alias is deprecated and will be removed in ShipShow v0.2.0. Please update scripts to consume 'shipshow.mp4'.\n");
  } catch {}

  const finalStat = statSync(videoOutput);
  return { videoOutput, legacyVideoOutput, sizeBytes: finalStat.size };
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return EXIT.OK;
  }

  if (!args.storyboard) throw usageError("MISSING_ARGUMENT", "Option --storyboard is required.");
  if (!args["evidence-manifest"]) throw usageError("MISSING_ARGUMENT", "Option --evidence-manifest is required.");
  if (!args["output-dir"]) throw usageError("MISSING_ARGUMENT", "Option --output-dir is required.");

  const storyboardPath = path.resolve(args.storyboard);
  const manifestPath = path.resolve(args["evidence-manifest"]);
  const outputDir = path.resolve(args["output-dir"]);

  // Safety checks on output directory
  const cwd = process.cwd();
  const relOut = path.relative(cwd, outputDir);
  if (!args["allow-out-in-repo"] && !relOut.startsWith("..") && !path.isAbsolute(relOut)) {
    throw usageError("SAFETY_VIOLATION", `Refusing to write output inside current directory: "${outputDir}". Use --allow-out-in-repo to override.`);
  }

  // Overwrite safety
  if (existsSync(outputDir)) {
    const files = readdirSync(outputDir);
    if (files.length > 0 && !args["force-overwrite"]) {
      throw usageError("OUTPUT_DIR_EXISTS", `Output directory "${outputDir}" is not empty. Use --force-overwrite to allow staging into existing folder.`);
    }
  }

  // Timing Policy validation
  const timingPolicy = args["timing-policy"] || "warn";
  if (timingPolicy === "expand") {
    throw gateError(
      "TIMING_POLICY_DISALLOWED",
      "Rendering cannot modify an approved storyboard (--timing-policy expand is only valid during planning). Re-plan and approve the storyboard with --timing-policy expand before rendering."
    );
  }
  if (timingPolicy !== "warn" && timingPolicy !== "strict") {
    throw usageError("INVALID_ARGUMENT", `Option --timing-policy must be "warn" or "strict".`);
  }

  // Gate A: Readiness & Integrity Gate
  const storyboard = loadJson(storyboardPath, "Storyboard");
  const evidenceManifest = loadJson(manifestPath, "Evidence manifest");
  const explicitEvidenceDir = args["evidence-dir"] ? path.resolve(args["evidence-dir"]) : null;

  const { verifiedEvidenceMap } = validateReadinessGate({
    storyboard,
    evidenceManifest,
    storyboardPath,
    manifestPath,
    explicitEvidenceDir,
  });


  let narrationDir = null;
  if (args["no-audio"]) {
    process.stdout.write("Silent rendering requested (--no-audio).\n");
  } else if (args["narration-dir"]) {
    narrationDir = path.resolve(args["narration-dir"]);
    if (args["force-voiceover"] || args.voice) {
      synthesizeVoiceover({
        storyboardPath,
        storyboard,
        outputDir: narrationDir,
        voice: args.voice || "af_heart",
        engine: args["tts-engine"] || "auto",
        speed: args.speed ? parseFloat(args.speed) : 1.05,
        timingPolicy,
        force: args["force-voiceover"] || false,
      });
    }
  } else if (args.voice) {
    narrationDir = path.join(outputDir, "narration");
    synthesizeVoiceover({
      storyboardPath,
      storyboard,
      outputDir: narrationDir,
      voice: args.voice,
      engine: args["tts-engine"] || "auto",
      speed: args.speed ? parseFloat(args.speed) : 1.05,
      timingPolicy,
      force: args["force-voiceover"] || false,
    });
  }

  // Gate B: Composition Staging
  const stagingResult = stageComposition({
    storyboard,
    verifiedEvidenceMap,
    outputDir,
    narrationDir,
    timingPolicy,
  });


  process.stdout.write(`Composition successfully staged to "${outputDir}".\n`);
  process.stdout.write(`- Assets staged: ${stagingResult.stagedAssetMap.size}\n`);
  if (stagingResult.stagedAudioMap?.size > 0) {
    process.stdout.write(`- Narration audio staged: ${stagingResult.stagedAudioMap.size} scenes\n`);
  }
  process.stdout.write(`- Scenes: ${storyboard.scenes.length}\n`);

  if (args["skip-render"]) {
    process.stdout.write(`--skip-render specified. Halting before video rendering.\n`);
    return EXIT.OK;
  }

  // Gate C: Rendering & Validation
  const quality = args.quality || "draft";
  const durationExpected = storyboard.metadata?.estimated_duration_seconds || 20;

  process.stdout.write(`Rendering video (${quality} quality)...\n`);
  const renderResult = renderAndValidateVideo({
    compDir: stagingResult.compDir,
    outputDir,
    quality,
    durationExpected,
    storyboard,
  });

  process.stdout.write(`Render complete: "${renderResult.videoOutput}" (${renderResult.sizeBytes} bytes).\n`);
  return EXIT.OK;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const code = main();
    process.exit(code);
  } catch (err) {
    if (err instanceof AdapterError) {
      process.stderr.write(`Error (${err.code}): ${err.message}\n`);
      process.exit(err.exitCode);
    }
    process.stderr.write(`Internal Error: ${err.stack || err.message}\n`);
    process.exit(EXIT.INTERNAL);
  }
}
