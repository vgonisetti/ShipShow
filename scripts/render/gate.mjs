// scripts/render/gate.mjs
// Gate A: Readiness & Integrity Validation.
// Validates storyboard schema, approval state, cryptographic signature seals,
// evidence existence, SHA-256 integrity, path safety, and derived blockers.

import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";

import {
  deriveApprovalBlockers,
  verifyApprovalSignature,
} from "../common/utils.mjs";
import { validateMotionScene } from "./motion-scene.mjs";
import { validateScenePresentation } from "./presentation.mjs";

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

export const gateError = (code, message) => new AdapterError(code, message, EXIT.GATE_FAILED);
export const usageError = (code, message) => new AdapterError(code, message, EXIT.USAGE);
export const renderError = (code, message) => new AdapterError(code, message, EXIT.RENDER_FAILED);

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

export function loadJson(filePath, label) {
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
export function validateReadinessGate({
  storyboard,
  evidenceManifest,
  storyboardPath,
  manifestPath,
  explicitEvidenceDir = null,
  authorizedKeysPath = null,
  requireReviewer = null,
}) {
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
    try {
      if (!verifyApprovalSignature(storyboard, { authorizedKeys: authorizedKeysPath, requireReviewer })) {
        throw gateError("TAMPERED_APPROVAL", "Storyboard content was modified post-approval or approval signature is invalid.");
      }
    } catch (err) {
      if (err instanceof AdapterError) throw err;
      if (err.code === "DOWNGRADE_ATTACK_REJECTED" || err.code === "AUTHORIZED_KEYS_NOT_FOUND" || err.code === "CORRUPT_AUTHORIZED_KEYS") {
        throw gateError(err.code, err.message);
      }
      throw err;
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
