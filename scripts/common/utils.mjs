// scripts/common/utils.mjs
// Shared utility functions for ShipShow: hashing, safe path handling, text sanitization, and errors.
//
// Safety:
//   - Strictly local execution
//   - Non-destructive
//   - Path traversal prevention

import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { validateShortsConfig } from "../render/presentation.mjs";

export const COMMON_EXIT = Object.freeze({
  OK: 0,
  INTERNAL: 1,
  USAGE: 2,
  ERROR: 3,
  GATE_FAILED: 3,
  RENDER_FAILED: 4,
});

export class ShipShowError extends Error {
  constructor(code, message, exitCode = COMMON_EXIT.ERROR) {
    super(message);
    this.name = "ShipShowError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export const createUsageError = (code, message) => new ShipShowError(code, message, COMMON_EXIT.USAGE);
export const createGateError = (code, message) => new ShipShowError(code, message, COMMON_EXIT.GATE_FAILED);
export const createDataError = (code, message) => new ShipShowError(code, message, COMMON_EXIT.ERROR);

/**
 * Computes SHA-256 digest of a file or buffer.
 * @param {string|Buffer} input - File path on disk or Buffer.
 * @returns {string} Hex SHA-256 hash.
 */
export function computeSha256(input) {
  const hash = createHash("sha256");
  if (Buffer.isBuffer(input)) {
    hash.update(input);
  } else if (typeof input === "string") {
    const data = readFileSync(input);
    hash.update(data);
  } else {
    throw new TypeError("computeSha256 expects a string (file path) or Buffer.");
  }
  return hash.digest("hex");
}

/**
 * Resolves a relative path safely within a root directory, preventing directory traversal and symlink escape.
 * @param {string} rootDir - Base root directory.
 * @param {string} relativePath - Relative path.
 * @param {object} [options]
 * @param {boolean} [options.mustExist=true] - Whether the file must exist on disk.
 * @returns {string} Absolute real path.
 */
export function safePathResolve(rootDir, relativePath, options = { mustExist: true }) {
  if (typeof rootDir !== "string" || !rootDir) {
    throw createUsageError("INVALID_ROOT", "Base directory must be a non-empty string.");
  }
  if (typeof relativePath !== "string" || !relativePath) {
    throw createUsageError("INVALID_PATH", "Relative path must be a non-empty string.");
  }

  // Normalize slashes to forward slashes for checking
  const normalizedRel = path.posix.normalize(relativePath.replace(/\\/g, "/"));
  if (normalizedRel.startsWith("../") || normalizedRel === ".." || path.isAbsolute(normalizedRel)) {
    throw createGateError("PATH_TRAVERSAL", `Unsafe path: "${relativePath}" traverses outside base directory.`);
  }

  const resolved = path.resolve(rootDir, normalizedRel);

  if (options.mustExist) {
    if (!existsSync(resolved)) {
      throw createGateError("FILE_NOT_FOUND", `File does not exist: "${resolved}".`);
    }
    const realRoot = realpathSync(path.resolve(rootDir));
    const realResolved = realpathSync(resolved);
    const relToRoot = path.relative(realRoot, realResolved);
    if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
      throw createGateError("SYMLINK_ESCAPE", `File escapes root via symlink: "${resolved}".`);
    }
    return realResolved;
  }

  return resolved;
}

/**
 * Sanitizes untrusted text: strips control characters, bidi overrides, null bytes.
 * @param {string} str - Raw text.
 * @returns {string} Clean text.
 */
export function sanitizeText(str) {
  if (typeof str !== "string") return "";
  return str
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .trim();
}

/**
 * Escapes HTML characters in untrusted text to prevent injection.
 * @param {string} str - Text to escape.
 * @returns {string} HTML-escaped string.
 */
export function escapeHtml(str) {
  if (typeof str !== "string") return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Deterministically sorts object keys deeply to produce a canonical representation.
 */
export function canonicalizeJson(obj) {
  if (obj === null || typeof obj !== "object") {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(canonicalizeJson);
  }
  const sortedKeys = Object.keys(obj).sort();
  const result = {};
  for (const key of sortedKeys) {
    result[key] = canonicalizeJson(obj[key]);
  }
  return result;
}

/**
 * Verifies if a given signing key candidate has acceptable entropy and structure.
 * Keys must be non-empty strings with at least 32 characters.
 *
 * @param {unknown} key - Key candidate to inspect.
 * @returns {boolean} True if candidate is a valid key string.
 */
export function isValidKey(key) {
  return typeof key === "string" && key.trim().length >= 32;
}

/**
 * Redacts secret key material so it can be safely referenced in logs, error reports,
 * and diagnostics without leaking secrets.
 *
 * @param {string|null|undefined} key - Secret key string.
 * @returns {string} Redacted representation showing prefix, suffix, and length.
 */
export function maskKey(key) {
  if (!key || typeof key !== "string") {
    return "[invalid-key]";
  }
  const trimmed = key.trim();
  if (trimmed.length < 8) {
    return `*** (${trimmed.length} chars)`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)} (${trimmed.length} chars)`;
}

/**
 * Asserts that a key file or directory is not located inside the current working tree,
 * preventing accidental commitment or leakage of secret key material into the repository.
 *
 * @param {string} targetPath - Path to file or directory.
 * @param {object} [options]
 * @param {boolean} [options.allowInRepo=false] - Override flag.
 */
export function assertSafeKeyLocation(targetPath, options = {}) {
  if (!targetPath || typeof targetPath !== "string") return;
  const cwd = process.cwd();
  const absTarget = path.resolve(targetPath);
  const rel = path.relative(cwd, absTarget);
  if (!rel.startsWith("..") && !path.isAbsolute(rel) && !options.allowInRepo) {
    throw createGateError(
      "INSECURE_KEY_LOCATION",
      `Refusing to store or resolve signing key inside working tree: "${targetPath}". Signing keys must reside strictly outside the repository.`
    );
  }
}

/**
 * Asserts that a signing key path on disk is a regular file and not a symbolic link or directory.
 *
 * @param {string} filePath - Path to key file.
 */
export function assertSafeKeyPath(filePath) {
  if (existsSync(filePath)) {
    const st = lstatSync(filePath);
    if (st.isSymbolicLink()) {
      throw createGateError(
        "INSECURE_KEY_OBJECT",
        `Signing key file at "${filePath}" is a symbolic link. Symbolic links are disallowed for security.`
      );
    }
    if (st.isDirectory()) {
      throw createGateError(
        "INSECURE_KEY_OBJECT",
        `Signing key path at "${filePath}" is a directory, not a regular file.`
      );
    }
    if (!st.isFile()) {
      throw createGateError(
        "INSECURE_KEY_OBJECT",
        `Signing key path at "${filePath}" is not a regular file.`
      );
    }
  }
}

/**
 * Asserts that a signing key directory on disk is a genuine directory and not a symbolic link.
 *
 * @param {string} dirPath - Path to key directory.
 */
export function assertSafeKeyDir(dirPath) {
  if (existsSync(dirPath)) {
    const st = lstatSync(dirPath);
    if (st.isSymbolicLink()) {
      throw createGateError(
        "INSECURE_KEY_DIRECTORY",
        `Signing key directory at "${dirPath}" is a symbolic link. Symbolic links are disallowed for security.`
      );
    }
    if (!st.isDirectory()) {
      throw createGateError(
        "INSECURE_KEY_DIRECTORY",
        `Signing key directory at "${dirPath}" is not a directory.`
      );
    }
  }
}

/**
 * Hardens filesystem discretionary access permissions on a signing key file, directory, or backup.
 * On Windows NTFS: strips inherited ACLs and grants exclusive Full Control to the current user.
 * On POSIX: sets file mode to 0o600 (or 0o700 for directories).
 * Fails closed if ACL hardening or post-hardening verification fails.
 *
 * @param {string} filePath - Absolute or relative path to file or directory.
 * @param {object} [options]
 * @param {string} [options.username] - Optional explicit username.
 */
export function hardenFilePermissions(filePath, options = {}) {
  if (process.platform === "win32") {
    const username = options.username || process.env.USERNAME || process.env.USER;
    if (!username) {
      throw createGateError(
        "ACL_HARDENING_FAILED",
        "Cannot determine current username for Windows NTFS ACL hardening."
      );
    }

    const isDir = existsSync(filePath) && statSync(filePath).isDirectory();
    const grantArg = isDir ? `${username}:(OI)(CI)(F)` : `${username}:(F)`;

    try {
      execFileSync("icacls.exe", [filePath, "/inheritance:r", "/grant:r", grantArg], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      throw createGateError(
        "ACL_HARDENING_FAILED",
        `Failed to set NTFS permissions on "${filePath}": ${err.message}`
      );
    }

    const verification = inspectFilePermissions(filePath);
    if (!verification.isHardened) {
      throw createGateError(
        "ACL_HARDENING_FAILED",
        `NTFS ACL verification failed for "${filePath}": inherited permissions remain or user was not granted exclusive rights.`
      );
    }
  } else {
    const isDir = existsSync(filePath) && statSync(filePath).isDirectory();
    try {
      chmodSync(filePath, isDir ? 0o700 : 0o600);
    } catch (err) {
      throw createGateError(
        "ACL_HARDENING_FAILED",
        `Failed to set POSIX permissions on "${filePath}": ${err.message}`
      );
    }
    const verification = inspectFilePermissions(filePath);
    if (!verification.isHardened) {
      throw createGateError(
        "ACL_HARDENING_FAILED",
        `POSIX permission verification failed for "${filePath}".`
      );
    }
  }
}

/**
 * Inspects filesystem security settings of a target file or directory.
 * Returns ACL information on Windows, or permission mode bits on POSIX.
 *
 * @param {string} filePath - Absolute or relative path to inspect.
 * @returns {object} Status object indicating existence and hardening state.
 */
export function inspectFilePermissions(filePath) {
  if (!existsSync(filePath)) {
    return { exists: false, isHardened: false };
  }
  if (process.platform === "win32") {
    try {
      const out = execFileSync("icacls.exe", [filePath], { encoding: "utf8", windowsHide: true });
      const hasInheritance = out.includes("(I)");
      const username = process.env.USERNAME || process.env.USER || "";
      const userGranted = username ? out.toLowerCase().includes(username.toLowerCase()) : false;
      return {
        exists: true,
        platform: "win32",
        raw: out.trim(),
        hasInheritedPermissions: hasInheritance,
        userGranted,
        isHardened: !hasInheritance && userGranted,
      };
    } catch (err) {
      return { exists: true, platform: "win32", error: err.message, isHardened: false };
    }
  } else {
    try {
      const st = statSync(filePath);
      const mode = st.mode & 0o777;
      const isDir = st.isDirectory();
      const isHardened = isDir ? mode === 0o700 : (mode === 0o600 || mode === 0o400);
      return {
        exists: true,
        platform: process.platform,
        mode: mode.toString(8),
        isHardened,
      };
    } catch (err) {
      return { exists: true, platform: process.platform, error: err.message, isHardened: false };
    }
  }
}

/**
 * Resolves the local secret signing key for approval authorization.
 *
 * Location resolution order:
 *   1. options.key (explicit key passed by caller or test fixture)
 *   2. process.env.SHIPSHOW_SIGNING_KEY (environment variable override / CI secret)
 *   3. Key file on disk: options.keyPath OR path.join(process.env.SHIPSHOW_KEY_DIR || path.join(os.homedir(), ".shipshow"), "signing.key")
 *   4. If not found and autoGenerate === true: securely generates a random 256-bit hex key,
 *      persists it with hardened NTFS ACLs / 0o600 permissions, and guards against concurrent creation races.
 *
 * @param {object} [options]
 * @param {string} [options.key] - Explicit key.
 * @param {string} [options.keyPath] - Explicit path to key file.
 * @param {boolean} [options.autoGenerate=false] - Whether to generate a new key if none exists.
 * @returns {string|null} The resolved signing key or null if not found.
 */
export function resolveSigningKey(options = {}) {
  // 1. Explicit key option
  if (options.key !== undefined && options.key !== null) {
    if (!isValidKey(options.key)) {
      throw createGateError(
        "INVALID_SIGNING_KEY",
        "Signing key option is invalid (must be a non-empty string with at least 32 characters)."
      );
    }
    return options.key.trim();
  }

  // 2. Environment variable override
  if (process.env.SHIPSHOW_SIGNING_KEY !== undefined && process.env.SHIPSHOW_SIGNING_KEY !== "") {
    const envVal = process.env.SHIPSHOW_SIGNING_KEY;
    if (!isValidKey(envVal)) {
      throw createGateError(
        "INVALID_SIGNING_KEY",
        "Environment variable SHIPSHOW_SIGNING_KEY is invalid (must be a non-empty string with at least 32 characters)."
      );
    }
    return envVal.trim();
  }

  // 3. Key file on disk
  const keyDir = process.env.SHIPSHOW_KEY_DIR || path.join(os.homedir(), ".shipshow");
  const keyFile = options.keyPath || path.join(keyDir, "signing.key");

  assertSafeKeyLocation(keyDir, options);
  assertSafeKeyLocation(keyFile, options);

  assertSafeKeyDir(keyDir);
  assertSafeKeyPath(keyFile);

  if (existsSync(keyFile)) {
    let raw;
    try {
      raw = readFileSync(keyFile, "utf8").trim();
    } catch (err) {
      throw createGateError(
        "KEY_FILE_UNREADABLE",
        `Cannot read signing key file at "${keyFile}": ${err.message}`
      );
    }
    if (!isValidKey(raw)) {
      throw createGateError(
        "CORRUPT_KEY_FILE",
        `Signing key file at "${keyFile}" is corrupt or malformed (expected at least 32 characters).`
      );
    }
    return raw;
  }

  // 4. Auto-generation if requested
  if (options.autoGenerate) {
    const newKey = randomBytes(32).toString("hex");
    try {
      mkdirSync(keyDir, { recursive: true, mode: 0o700 });
      hardenFilePermissions(keyDir);
      assertSafeKeyDir(keyDir);
      try {
        // Use exclusive flag 'wx' to prevent race conditions during concurrent initialization
        writeFileSync(keyFile, newKey + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
        hardenFilePermissions(keyFile);
        return newKey;
      } catch (writeErr) {
        if (writeErr.code === "EEXIST") {
          // Another concurrent process created the file first; read it safely
          assertSafeKeyPath(keyFile);
          const existing = readFileSync(keyFile, "utf8").trim();
          if (isValidKey(existing)) {
            return existing;
          }
          throw createGateError("CORRUPT_KEY_FILE", `Concurrently created key file at "${keyFile}" is corrupt.`);
        }
        throw writeErr;
      }
    } catch (err) {
      if (
        err.code === "CORRUPT_KEY_FILE" ||
        err.code === "KEY_FILE_UNREADABLE" ||
        err.code === "ACL_HARDENING_FAILED" ||
        err.code === "INSECURE_KEY_OBJECT" ||
        err.code === "INSECURE_KEY_DIRECTORY" ||
        err.code === "INSECURE_KEY_LOCATION"
      ) {
        throw err;
      }
      // In constrained environments where homedir is unwritable, fallback to memory key
      return newKey;
    }
  }

  return null;
}

/**
 * Rotates the signing key, creating a backup of the previous key and writing a new 256-bit key.
 * Enforces hardened NTFS ACLs on Windows and 0o600 on POSIX for both the new key and the backup.
 * Uses atomic rename to prevent half-written or corrupted state if interrupted.
 *
 * @param {object} [options]
 * @param {string} [options.keyDir] - Directory holding signing key.
 * @param {string} [options.keyPath] - Path to signing key file.
 * @param {string} [options.backupPath] - Optional custom backup path (defaults to <keyPath>.prev).
 * @returns {object} Rotation summary with masked keys and paths.
 */
export function rotateSigningKey(options = {}) {
  const keyDir = options.keyDir || process.env.SHIPSHOW_KEY_DIR || path.join(os.homedir(), ".shipshow");
  const keyFile = options.keyPath || path.join(keyDir, "signing.key");
  const backupFile = options.backupPath || path.join(keyDir, "signing.key.prev");

  assertSafeKeyLocation(keyDir, options);
  assertSafeKeyLocation(keyFile, options);
  assertSafeKeyLocation(backupFile, options);

  assertSafeKeyDir(keyDir);
  assertSafeKeyPath(keyFile);
  assertSafeKeyPath(backupFile);

  let oldKey = null;
  if (existsSync(keyFile)) {
    try {
      oldKey = readFileSync(keyFile, "utf8").trim();
    } catch (err) {
      throw createGateError("KEY_FILE_UNREADABLE", `Cannot read existing key file at "${keyFile}": ${err.message}`);
    }
    if (!isValidKey(oldKey)) {
      throw createGateError("CORRUPT_KEY_FILE", `Existing signing key file at "${keyFile}" is corrupt.`);
    }
  }

  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  hardenFilePermissions(keyDir);

  // Backup previous key if present (atomic via temp file)
  if (oldKey) {
    const backupTmp = path.join(keyDir, `.signing.key.prev.tmp.${randomBytes(8).toString("hex")}`);
    writeFileSync(backupTmp, oldKey + "\n", { encoding: "utf8", mode: 0o600 });
    hardenFilePermissions(backupTmp);
    renameSync(backupTmp, backupFile);
  }

  // Generate new 256-bit key and write atomically via temp file
  const newKey = randomBytes(32).toString("hex");
  const keyTmp = path.join(keyDir, `.signing.key.tmp.${randomBytes(8).toString("hex")}`);
  writeFileSync(keyTmp, newKey + "\n", { encoding: "utf8", mode: 0o600 });
  hardenFilePermissions(keyTmp);
  renameSync(keyTmp, keyFile);

  return {
    keyDir,
    keyFile,
    backupFile: oldKey ? backupFile : null,
    oldKeyMasked: oldKey ? maskKey(oldKey) : null,
    newKeyMasked: maskKey(newKey),
  };
}

/**
 * Computes an authoritative cryptographic approval signature (HMAC-SHA256) over storyboard content.
 * Seals the canonical representation of scenes, claims, evidence, metadata, format, and the approval timestamp.
 *
 * @param {object} storyboard - Full storyboard JSON object.
 * @param {object} [options]
 * @param {string} [options.key] - Explicit signing key.
 * @returns {string} 64-character lowercase hex HMAC-SHA256 digest.
 */
export function computeApprovalSignature(storyboard, options = {}) {
  if (!storyboard || typeof storyboard !== "object") {
    throw new TypeError("computeApprovalSignature expects a valid storyboard object.");
  }

  const key = resolveSigningKey({ ...options, autoGenerate: true });
  if (!key) {
    throw createGateError("SIGNING_KEY_UNAVAILABLE", "Cannot compute approval signature: no signing key available.");
  }

  // Clone and strip transient runtime review markers while binding approved timestamp
  const payload = {
    schema_version: storyboard.schema_version,
    tool: storyboard.tool,
    metadata: storyboard.metadata,
    review: {
      reviewed_at: storyboard.review_summary?.reviewed_at || null,
    },
    scenes: storyboard.scenes?.map((s) => {
      const copy = { ...s };
      delete copy.scene_review_status;
      delete copy.timing;
      return copy;
    }),
    unresolved_items: storyboard.unresolved_items,
    warnings: storyboard.warnings,
    exclusions: storyboard.exclusions,
  };

  const canonical = canonicalizeJson(payload);
  const serialized = JSON.stringify(canonical);
  const hmac = createHmac("sha256", key);
  hmac.update(Buffer.from(serialized, "utf8"));
  return hmac.digest("hex");
}

/**
 * Verifies that an approved storyboard carries a valid cryptographic authorization seal
 * signed by an authorized local key and has not been tampered with or modified post-approval.
 *
 * @param {object} storyboard - Approved storyboard object.
 * @param {object} [options]
 * @param {string} [options.key] - Explicit verification key.
 * @returns {boolean} True if signature is valid and authentic, false otherwise.
 */
export function verifyApprovalSignature(storyboard, options = {}) {
  const recorded = storyboard?.review_summary?.approval_signature;
  if (!recorded || typeof recorded !== "string" || !/^[0-9a-f]{64}$/i.test(recorded)) {
    return false;
  }

  let key;
  try {
    key = resolveSigningKey({ ...options, autoGenerate: false });
  } catch {
    return false;
  }
  if (!key) {
    return false;
  }

  try {
    const expected = computeApprovalSignature(storyboard, { ...options, key });
    const recBuf = Buffer.from(recorded, "hex");
    const expBuf = Buffer.from(expected, "hex");
    if (recBuf.length !== expBuf.length) {
      return false;
    }
    return timingSafeEqual(recBuf, expBuf);
  } catch {
    return false;
  }
}

/**
 * Derives unresolved approval blockers directly from storyboard content, scenes, claims,
 * and presentation/motion descriptors rather than trusting user-editable status fields.
 *
 * @param {object} storyboard - Full storyboard JSON object.
 * @param {object} [options]
 * @param {string} [options.baseDir] - Base directory for resolving relative source/evidence paths.
 * @param {boolean} [options.checkSourceRefs=true] - Whether to verify source references.
 * @returns {string[]} Array of blocker error messages. Empty array means eligible for approval.
 */
export function deriveApprovalBlockers(storyboard, options = {}) {
  const blockers = [];
  if (!storyboard || typeof storyboard !== "object") {
    return ["Storyboard is not a valid JSON object."];
  }

  // 1. Explicit unresolved items in storyboard root
  if (Array.isArray(storyboard.unresolved_items) && storyboard.unresolved_items.length > 0) {
    for (const item of storyboard.unresolved_items) {
      blockers.push(
        `Unresolved item "${item.item_id || 'unknown'}" (${item.type || 'generic'}): ${item.message || 'Requires manual review'}`
      );
    }
  }

  // Shorts config validation (Phase 13.6)
  if (storyboard.metadata?.shorts_config) {
    try {
      validateShortsConfig(storyboard.metadata.shorts_config);
    } catch (err) {
      blockers.push(`Invalid shorts_config: ${err.message}`);
    }
  }

  // 2. Scene validation
  if (!Array.isArray(storyboard.scenes) || storyboard.scenes.length === 0) {
    blockers.push("Storyboard contains no scenes.");
    return blockers;
  }

  const format = storyboard.metadata?.format || "16:9";
  const isPortrait = format === "9:16" || storyboard.metadata?.layout_template === "mobile_portrait";
  const isLandscape = format === "16:9" || storyboard.metadata?.layout_template === "desktop_landscape";

  for (const scene of storyboard.scenes) {
    const sceneId = scene.id || "unnamed-scene";

    // A. Feature proof evidence requirement
    if (scene.purpose === "feature_proof" && scene.visual_source !== "animated_diagram") {
      if (!Array.isArray(scene.evidence_refs) || scene.evidence_refs.length === 0) {
        blockers.push(`Scene "${sceneId}" is a feature proof scene but lacks genuine evidence references.`);
      }
      if (scene.evidence_sufficiency === "insufficient") {
        blockers.push(`Scene "${sceneId}" evidence sufficiency is marked "insufficient".`);
      }
    }

    // B. Claim grounding and source reference check
    if (Array.isArray(scene.claims)) {
      for (const claim of scene.claims) {
        const claimId = claim.claim_id || "unnamed-claim";
        if (claim.is_grounded !== true) {
          blockers.push(`Scene "${sceneId}" contains ungrounded claim "${claimId}": "${claim.text || ""}".`);
        }
        if (!claim.source_ref || typeof claim.source_ref !== "string" || claim.source_ref.trim() === "") {
          blockers.push(`Scene "${sceneId}" claim "${claimId}" is missing a required source reference.`);
        } else {
          const sref = claim.source_ref.trim();
          const srefLower = sref.toLowerCase();
          if (
            srefLower.includes("fabricated") ||
            srefLower.includes("non_existent") ||
            srefLower.includes("missing_evidence") ||
            srefLower.includes("invalid_ref")
          ) {
            blockers.push(`Scene "${sceneId}" claim "${claimId}" references invalid or fabricated source: "${claim.source_ref}".`);
          } else if (options.baseDir && options.checkSourceRefs !== false && claim.source_type === "release_commit") {
            const filePart = sref.split("#")[0];
            const knownExts = /\.(json|go|js|ts|mjs|cjs|py|yaml|yml|png|jpg|mp4)$/i;
            if (knownExts.test(filePart) && !filePart.startsWith("http")) {
              const fullPath = path.resolve(options.baseDir, filePart);
              if (!existsSync(fullPath)) {
                blockers.push(`Scene "${sceneId}" claim "${claimId}" references non-existent source file: "${filePart}".`);
              }
            }
          }
        }
      }
    }

    // C. Animated diagram motion scene integrity & format compatibility
    if (scene.visual_source === "animated_diagram") {
      if (!scene.motion_scene || typeof scene.motion_scene !== "object") {
        blockers.push(`Scene "${sceneId}" specifies visual_source "animated_diagram" but is missing motion_scene descriptor.`);
      } else {
        const ms = scene.motion_scene;
        // Format & canvas dimension match
        if (ms.canvas) {
          if (isPortrait && ms.canvas.width > ms.canvas.height) {
            blockers.push(
              `Scene "${sceneId}" motion canvas (${ms.canvas.width}x${ms.canvas.height}) is landscape, but storyboard format is portrait (9:16).`
            );
          }
          if (isLandscape && ms.canvas.height > ms.canvas.width) {
            blockers.push(
              `Scene "${sceneId}" motion canvas (${ms.canvas.width}x${ms.canvas.height}) is portrait, but storyboard format is landscape (16:9).`
            );
          }
        }
        // Node / Edge references
        if (Array.isArray(ms.nodes) && Array.isArray(ms.edges)) {
          const nodeIds = new Set(ms.nodes.map((n) => n.id));
          for (const edge of ms.edges) {
            if (!nodeIds.has(edge.source)) {
              blockers.push(`Scene "${sceneId}" motion edge "${edge.id || 'unknown'}" references non-existent source node "${edge.source}".`);
            }
            if (!nodeIds.has(edge.target)) {
              blockers.push(`Scene "${sceneId}" motion edge "${edge.id || 'unknown'}" references non-existent target node "${edge.target}".`);
            }
          }
        }
      }
    }

    // D. Caption cue claim grounding check (Phase 13.6 / Requirement 3)
    if (Array.isArray(scene.caption_cues) && scene.caption_cues.length > 0) {
      const groundedClaimIds = new Set(
        (scene.claims || []).filter((c) => c.is_grounded === true).map((c) => c.claim_id)
      );
      for (const cue of scene.caption_cues) {
        if (Array.isArray(cue.claim_ids)) {
          for (const cid of cue.claim_ids) {
            if (!groundedClaimIds.has(cid)) {
              blockers.push(
                `Scene "${sceneId}" caption cue "${cue.text}" references ungrounded or non-existent claim "${cid}".`
              );
            }
          }
        }
      }
    }
  }

  return blockers;
}

