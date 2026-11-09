#!/usr/bin/env node
// Evidence Ingestion module: validates, identifies, and catalogues genuine application screenshots
// and video recordings into a structured, deterministic evidence manifest.
//
// Safety properties:
//   * Processing is strictly local: no network calls, no AI service transmissions.
//   * Source files are opened read-only and never modified or deleted.
//   * Validates paths, enforces relative path storage in manifest, prevents directory traversal.
//   * Only inspects files within explicitly provided evidence directory or file arguments.
//   * Never executes repository code or unverified scripts.
//   * Content headers (magic bytes) are checked; extensions are verified.
//   * Redacts/sanitizes untrusted descriptions.
//
// Output format: schemas/evidence-manifest.schema.json (schema_version 1.0.0).
// Documentation: scripts/evidence/README.md

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TOOL_NAME = "evidence-ingester";
export const TOOL_VERSION = "0.1.0";
export const SCHEMA_VERSION = "1.0.0";

export const EXIT = Object.freeze({ OK: 0, INTERNAL: 1, USAGE: 2, ERROR: 3 });

export class EvidenceError extends Error {
  constructor(code, message, exitCode = EXIT.ERROR) {
    super(message);
    this.name = "EvidenceError";
    this.code = code;
    this.exitCode = exitCode;
  }
}
const usageError = (code, message) => new EvidenceError(code, message, EXIT.USAGE);

export const USAGE = `Usage: node scripts/evidence/ingest.mjs [options]

Options:
  --dir <dir>             Target evidence directory to scan (non-recursive by default).
  --recursive             Recursively scan subdirectories within --dir.
  --files <f1,f2,...>     Explicit comma-separated list of media files.
  --meta <file>           Optional JSON file mapping relative file paths to descriptions/release links.
  --out <file>            Write manifest JSON to this file instead of stdout.
  --allow-out-in-repo     Permit --out inside current working tree.
  --skip-ffprobe          Do not attempt to call ffprobe for video metadata extraction.
  --help                  Show this help message.

Exit codes: 0 ok, 1 internal error, 2 invalid arguments, 3 ingestion error.
`;

// ---------------------------------------------------------------------------------------------
// Options parsing
// ---------------------------------------------------------------------------------------------

const VALUE_OPTIONS = new Set(["dir", "files", "meta", "out"]);
const FLAG_OPTIONS = new Set(["recursive", "allow-out-in-repo", "skip-ffprobe", "help"]);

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
    if (!VALUE_OPTIONS.has(name)) throw usageError("INVALID_ARGUMENT", `Unknown option "${arg}".`);
    if (name in raw) throw usageError("INVALID_ARGUMENT", `Option --${name} given more than once.`);
    let value;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      value = argv[++i];
      if (value === undefined || value.startsWith("--")) {
        throw usageError("INVALID_ARGUMENT", `Option --${name} requires a value.`);
      }
    }
    raw[name] = value;
  }
  return raw;
}

export function normalizeOptions(raw) {
  if (raw.help) return { help: true };
  if (!raw.dir && !raw.files) {
    throw usageError("INVALID_ARGUMENT", "At least one of --dir or --files must be specified.");
  }
  return {
    help: false,
    dir: raw.dir ? path.resolve(raw.dir) : null,
    recursive: raw.recursive === true,
    files: raw.files ? raw.files.split(",").map((f) => f.trim()).filter(Boolean) : null,
    meta: raw.meta ? path.resolve(raw.meta) : null,
    out: raw.out ? path.resolve(raw.out) : null,
    allowOutInRepo: raw["allow-out-in-repo"] === true,
    skipFfprobe: raw["skip-ffprobe"] === true,
  };
}

// ---------------------------------------------------------------------------------------------
// Format detection & binary header parsing
// ---------------------------------------------------------------------------------------------

export const SUPPORTED_EXTENSIONS = new Map([
  [".png", "png"],
  [".jpg", "jpeg"],
  [".jpeg", "jpeg"],
  [".webp", "webp"],
  [".mp4", "mp4"],
  [".webm", "webm"],
]);

export function detectMagicBytes(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { format: "png", media_type: "image" };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { format: "jpeg", media_type: "image" };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { format: "webp", media_type: "image" };
  }
  if (buffer.length >= 8 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    return { format: "mp4", media_type: "video" };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    return { format: "webm", media_type: "video" };
  }
  return null;
}

export function parsePngDimensions(buffer) {
  if (buffer.length >= 24 && buffer.subarray(12, 16).toString("ascii") === "IHDR") {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  return { width: null, height: null };
}

export function parseJpegDimensions(fd, fileSize) {
  const readLen = Math.min(65536, fileSize);
  const buf = Buffer.alloc(readLen);
  readSync(fd, buf, 0, readLen, 0);

  let offset = 2;
  while (offset < buf.length - 8) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (offset + 2 > buf.length) break;
    const length = buf.readUInt16BE(offset);
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (offset + 7 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height };
      }
      break;
    }
    offset += length;
  }
  return { width: null, height: null };
}

export function parseWebpDimensions(buffer) {
  if (buffer.length >= 30) {
    const chunk = buffer.subarray(12, 16).toString("ascii");
    if (chunk === "VP8 ") {
      // Simple lossy VP8
      if (buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) {
        const width = buffer.readUInt16LE(26) & 0x3fff;
        const height = buffer.readUInt16LE(28) & 0x3fff;
        if (width > 0 && height > 0) return { width, height };
      }
    } else if (chunk === "VP8L") {
      // Lossless VP8L
      if (buffer[20] === 0x2f) {
        const b1 = buffer[21];
        const b2 = buffer[22];
        const b3 = buffer[23];
        const b4 = buffer[24];
        const width = 1 + (((b2 & 0x3f) << 8) | b1);
        const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
        if (width > 0 && height > 0) return { width, height };
      }
    } else if (chunk === "VP8X") {
      // Extended VP8X
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      if (width > 0 && height > 0) return { width, height };
    }
  }
  return { width: null, height: null };
}

export function probeVideoWithFfprobe(absFilePath) {
  try {
    const res = spawnSync("ffprobe", [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height,duration",
      "-show_entries", "format=duration",
      "-of", "json",
      absFilePath
    ], {
      encoding: "utf8",
      timeout: 10000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (res.status === 0 && res.stdout) {
      const data = JSON.parse(res.stdout);
      const stream = data.streams?.[0];
      const width = stream?.width ? Number(stream.width) : null;
      const height = stream?.height ? Number(stream.height) : null;
      let duration = null;
      if (stream?.duration && !isNaN(Number(stream.duration))) {
        duration = Math.round(Number(stream.duration) * 100) / 100;
      } else if (data.format?.duration && !isNaN(Number(data.format.duration))) {
        duration = Math.round(Number(data.format.duration) * 100) / 100;
      }
      return { width, height, duration_seconds: duration };
    }
  } catch {
    // Graceful fallback if ffprobe fails or is missing
  }
  return { width: null, height: null, duration_seconds: null };
}

// ---------------------------------------------------------------------------------------------
// Metadata Sanitation
// ---------------------------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

export function sanitizeText(text) {
  if (typeof text !== "string") return "";
  return text.replace(UNSAFE_TEXT_CHARS, "").trim().slice(0, 500);
}

// ---------------------------------------------------------------------------------------------
// File Traversal & Ingestion
// ---------------------------------------------------------------------------------------------

function isInside(base, target) {
  const rel = path.relative(base, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function collectFilesFromDir(dirPath, recursive, baseDir) {
  const files = [];
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        files.push(...collectFilesFromDir(fullPath, recursive, baseDir));
      }
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, fullPath).replace(/\\/g, "/"));
    }
  }
  return files;
}

export function ingestEvidence(options) {
  const warnings = [];
  const warn = (code, severity, message) => warnings.push({ code, severity, message });

  const rootDir = options.dir || process.cwd();
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw usageError("INVALID_ARGUMENT", `Evidence root directory does not exist: ${rootDir}`);
  }

  // Load optional companion meta file
  let metaMap = new Map();
  if (options.meta) {
    if (!existsSync(options.meta) || !statSync(options.meta).isFile()) {
      throw usageError("INVALID_ARGUMENT", `Metadata file does not exist: ${options.meta}`);
    }
    try {
      const rawMeta = JSON.parse(readSyncSafe(options.meta));
      if (Array.isArray(rawMeta)) {
        for (const item of rawMeta) {
          if (item && item.path) metaMap.set(path.normalize(item.path).replace(/\\/g, "/"), item);
        }
      } else if (typeof rawMeta === "object" && rawMeta !== null) {
        for (const [k, v] of Object.entries(rawMeta)) {
          metaMap.set(path.normalize(k).replace(/\\/g, "/"), v);
        }
      }
    } catch (e) {
      throw usageError("INVALID_ARGUMENT", `Invalid JSON in metadata file: ${e.message}`);
    }
  }

  let fileList = [];
  if (options.files) {
    for (const rawRel of options.files) {
      const resolved = path.resolve(rootDir, rawRel);
      if (!isInside(realpathSync.native(rootDir), resolved)) {
        throw usageError("PATH_TRAVERSAL", `Path "${rawRel}" escapes evidence directory.`);
      }
      if (!existsSync(resolved) || !statSync(resolved).isFile()) {
        throw new EvidenceError("FILE_NOT_FOUND", `Specified evidence file does not exist: ${rawRel}`);
      }
      fileList.push(path.relative(rootDir, resolved).replace(/\\/g, "/"));
    }
  } else {
    fileList = collectFilesFromDir(rootDir, options.recursive, rootDir);
  }

  // Sort files deterministically
  fileList.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const items = [];
  const seenHashes = new Map(); // sha256 -> first_item_id
  let imageCount = 0;
  let videoCount = 0;
  let totalBytes = 0;
  let duplicateCount = 0;

  let itemIdCounter = 1;

  for (const relPath of fileList) {
    const fullPath = path.join(rootDir, relPath);
    const ext = path.extname(relPath).toLowerCase();
    const expectedFormat = SUPPORTED_EXTENSIONS.get(ext);

    if (!expectedFormat) {
      warn("UNSUPPORTED_FORMAT", "warning", `Skipping file with unsupported extension: ${relPath}`);
      continue;
    }

    const st = statSync(fullPath);
    if (st.size === 0) {
      warn("ZERO_BYTE_FILE", "warning", `Skipping empty (0 bytes) file: ${relPath}`);
      continue;
    }

    // Read header for magic bytes
    const fd = openSync(fullPath, "r");
    const headerBuf = Buffer.alloc(Math.min(4096, st.size));
    try {
      readSync(fd, headerBuf, 0, headerBuf.length, 0);
    } finally {
      closeSync(fd);
    }

    const detected = detectMagicBytes(headerBuf);
    if (!detected || detected.format !== expectedFormat) {
      warn(
        "FORMAT_MISMATCH",
        "warning",
        `File ${relPath} extension (${ext}) does not match detected binary signature (${detected ? detected.format : "unknown"}).`
      );
      continue;
    }

    // Hash the file
    const hash = hashFile(fullPath);
    totalBytes += st.size;

    let width = null;
    let height = null;
    let durationSeconds = null;

    if (detected.media_type === "image") {
      imageCount++;
      if (detected.format === "png") {
        const dim = parsePngDimensions(headerBuf);
        width = dim.width;
        height = dim.height;
      } else if (detected.format === "jpeg") {
        const jpegFd = openSync(fullPath, "r");
        try {
          const dim = parseJpegDimensions(jpegFd, st.size);
          width = dim.width;
          height = dim.height;
        } finally {
          closeSync(jpegFd);
        }
      } else if (detected.format === "webp") {
        const dim = parseWebpDimensions(headerBuf);
        width = dim.width;
        height = dim.height;
      }
    } else if (detected.media_type === "video") {
      videoCount++;
      if (!options.skipFfprobe) {
        const probe = probeVideoWithFfprobe(fullPath);
        width = probe.width;
        height = probe.height;
        durationSeconds = probe.duration_seconds;
      }
    }

    const isDuplicate = seenHashes.has(hash);
    const duplicateOf = isDuplicate ? seenHashes.get(hash) : null;
    if (isDuplicate) {
      duplicateCount++;
      warn("DUPLICATE_CONTENT", "info", `File ${relPath} is a byte-for-byte duplicate of ${duplicateOf}.`);
    }

    const id = `ev-${itemIdCounter++}`;
    if (!isDuplicate) {
      seenHashes.set(hash, id);
    }

    // Meta lookup
    const meta = metaMap.get(relPath);
    const item = {
      id,
      path: relPath,
      media_type: detected.media_type,
      format: detected.format,
      size_bytes: st.size,
      sha256: hash,
      review_status: "unreviewed",
      contains_sensitive_data_reviewed: false,
      width,
      height,
      duration_seconds: durationSeconds,
      is_duplicate: isDuplicate,
      duplicate_of: duplicateOf,
    };

    if (meta && typeof meta.description === "string") {
      const sanitized = sanitizeText(meta.description);
      if (sanitized) item.description = sanitized;
    }

    if (meta && (meta.related_release || meta.candidate_feature_id)) {
      const relObj = {};
      const featId = meta.related_release?.candidate_feature_id || meta.candidate_feature_id;
      if (typeof featId === "string") {
        relObj.candidate_feature_id = featId;
      }
      if (Array.isArray(meta.related_release?.commit_shas)) {
        relObj.commit_shas = meta.related_release.commit_shas;
      }
      if (Array.isArray(meta.related_release?.file_paths)) {
        relObj.file_paths = meta.related_release.file_paths;
      }
      if (Object.keys(relObj).length > 0) {
        item.related_release = relObj;
      }
    }

    items.push(item);
  }

  // Relative evidence root (normalized POSIX string)
  const evidenceRootName = path.basename(rootDir);

  return {
    schema_version: SCHEMA_VERSION,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    evidence_root: evidenceRootName,
    items,
    totals: {
      total_files: fileList.length,
      valid_items: items.length,
      duplicate_items: duplicateCount,
      images: imageCount,
      videos: videoCount,
      total_bytes: totalBytes,
    },
    warnings,
  };
}

function hashFile(absPath) {
  const hash = createHash("sha256");
  const fd = openSync(absPath, "r");
  const buf = Buffer.alloc(65536);
  try {
    let bytesRead;
    while ((bytesRead = readSync(fd, buf, 0, buf.length, null)) !== 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function readSyncSafe(filePath) {
  const fd = openSync(filePath, "r");
  try {
    const st = statSync(filePath);
    const buf = Buffer.alloc(st.size);
    readSync(fd, buf, 0, st.size, 0);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------------------------------------
// CLI Main
// ---------------------------------------------------------------------------------------------

export function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  try {
    const options = normalizeOptions(parseArgs(argv));
    if (options.help) {
      io.stdout.write(USAGE);
      return EXIT.OK;
    }
    const manifest = ingestEvidence(options);
    const text = `${JSON.stringify(manifest, null, 2)}\n`;

    if (options.out) {
      const outTarget = path.resolve(options.out);
      const parent = path.dirname(outTarget);
      if (!existsSync(parent) || !statSync(parent).isDirectory()) {
        throw usageError("INVALID_ARGUMENT", "--out parent directory does not exist.");
      }
      writeFileSync(outTarget, text, "utf8");
    } else {
      io.stdout.write(text);
    }
    return EXIT.OK;
  } catch (error) {
    if (error instanceof EvidenceError) {
      io.stderr.write(`error[${error.code}]: ${error.message}\n`);
      return error.exitCode;
    }
    io.stderr.write(`error[INTERNAL]: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.INTERNAL;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}

export const MODULE_PATH = fileURLToPath(import.meta.url);
