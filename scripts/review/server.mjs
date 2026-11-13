// scripts/review/server.mjs
// Offline, zero-dependency visual approval review server for ShipShow storyboards.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  createReadStream,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  computeApprovalSignature,
  deriveApprovalBlockers,
  resolveReviewerId,
  resolveSigningKeyPair,
} from "../common/utils.mjs";
import { renderReviewHtml } from "./ui.mjs";

export const MIME_TYPES = Object.freeze({
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
});

export function openBrowser(url) {
  const plat = process.platform;
  let cmd;
  let args;
  if (plat === "win32") {
    cmd = "cmd.exe";
    args = ["/c", "start", "", url];
  } else if (plat === "darwin") {
    cmd = "open";
    args = [url];
  } else {
    cmd = "xdg-open";
    args = [url];
  }
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
  } catch {}
}

/**
 * Resolves the physical path of an evidence item referenced in a scene.
 */
export function resolveEvidencePath(storyboard, evidenceId, storyboardPath) {
  if (!evidenceId) return null;
  const sbDir = path.dirname(path.resolve(storyboardPath));

  // 1. Look inside storyboard.metadata.sources.evidence_manifest if present
  let manifest = null;
  const manifestSource = storyboard.metadata?.sources?.evidence_manifest;
  if (manifestSource) {
    const manifestPath = path.isAbsolute(manifestSource)
      ? manifestSource
      : path.resolve(sbDir, manifestSource);
    if (existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      } catch {}
    }
  }

  // Also check standard evidence-manifest.json next to storyboard
  if (!manifest) {
    const fallbackPath = path.resolve(sbDir, "evidence-manifest.json");
    if (existsSync(fallbackPath)) {
      try {
        manifest = JSON.parse(readFileSync(fallbackPath, "utf8"));
      } catch {}
    }
  }

  if (manifest && Array.isArray(manifest.items)) {
    const item = manifest.items.find((it) => it.id === evidenceId);
    if (item && item.path) {
      const evidenceRoot = manifest.evidence_root || "";
      const rootDir = path.isAbsolute(evidenceRoot) ? evidenceRoot : path.resolve(sbDir, evidenceRoot);
      const target = path.resolve(rootDir, item.path);
      if (existsSync(target)) return target;
    }
  }

  // 2. Check scene evidence_file or relative path directly
  for (const sc of storyboard.scenes || []) {
    if (sc.evidence_id === evidenceId && sc.evidence_file) {
      const candidate = path.resolve(sbDir, sc.evidence_file);
      if (existsSync(candidate)) return candidate;
    }
  }

  return null;
}

/**
 * Starts the ShipShow visual review server.
 */
export async function startReviewServer(options) {
  const storyboardPath = path.resolve(options.storyboardPath);
  if (!existsSync(storyboardPath)) {
    throw new Error(`Storyboard file not found: "${storyboardPath}"`);
  }

  let storyboard;
  try {
    storyboard = JSON.parse(readFileSync(storyboardPath, "utf8"));
  } catch (err) {
    throw new Error(`Failed to parse storyboard JSON from "${storyboardPath}": ${err.message}`);
  }

  const keyDir = options.keyDir || null;
  let keyPair = null;
  try {
    keyPair = resolveSigningKeyPair({ keyDir, autoGenerate: true });
  } catch {}

  const reviewerId = resolveReviewerId({ reviewer: options.reviewer });
  const reviewerInfo = {
    reviewer: reviewerId,
    fingerprint: keyPair ? keyPair.fingerprint : null,
  };

  const baseDir = path.dirname(storyboardPath);
  const derivedBlockers = deriveApprovalBlockers(storyboard, { baseDir });
  const explicitBlockers = (storyboard.review_summary?.approval_blockers || []).filter(
    (b) => !b.toLowerCase().includes("require human review")
  );
  const blockers = [...new Set([...derivedBlockers, ...explicitBlockers])];

  const csrfToken = randomBytes(24).toString("hex");

  const server = createServer((req, res) => {
    // Only accept local requests
    const remote = req.socket.remoteAddress;
    if (remote !== "127.0.0.1" && remote !== "::1" && remote !== "::ffff:127.0.0.1") {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden: Access restricted to localhost.");
      return;
    }

    const parsedUrl = new URL(req.url, "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    // Route: GET /
    if (req.method === "GET" && pathname === "/") {
      const html = renderReviewHtml({ storyboard, csrfToken, reviewerInfo, blockers });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    // Route: GET /api/storyboard
    if (req.method === "GET" && pathname === "/api/storyboard") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ storyboard, reviewerInfo, blockers }));
      return;
    }

    // Route: GET /api/evidence/:id
    if (req.method === "GET" && pathname.startsWith("/api/evidence/")) {
      const evidenceId = decodeURIComponent(pathname.slice("/api/evidence/".length));
      const filePath = resolveEvidencePath(storyboard, evidenceId, storyboardPath);

      if (!filePath || !existsSync(filePath)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Evidence file not found");
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
      });
      createReadStream(filePath).pipe(res);
      return;
    }

    // Route: POST /api/approve
    if (req.method === "POST" && pathname === "/api/approve") {
      const reqCsrf = req.headers["x-csrf-token"];
      if (!reqCsrf || reqCsrf !== csrfToken) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid or missing CSRF token" }));
        return;
      }

      // Check blockers
      const currentBlockers = deriveApprovalBlockers(storyboard, { baseDir });
      if (currentBlockers.length > 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Cannot approve storyboard with blockers", blockers: currentBlockers }));
        return;
      }

      // Check allow-out-in-repo safety
      if (!options.allowOutInRepo) {
        const cwd = process.cwd();
        const rel = path.relative(cwd, storyboardPath);
        if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: `Refusing to modify file inside working tree: "${storyboardPath}". Use --allow-out-in-repo to override.` }));
          return;
        }
      }

      try {
        if (!keyPair) {
          keyPair = resolveSigningKeyPair({ keyDir, autoGenerate: true });
        }

        storyboard.review_summary = storyboard.review_summary || {};
        storyboard.review_summary.status = "approved";
        storyboard.review_summary.render_ready = true;
        storyboard.review_summary.approval_blockers = [];
        storyboard.review_summary.reviewed_at = new Date().toISOString();
        storyboard.review_summary.seal_version = "v2-ed25519";
        storyboard.review_summary.reviewer = reviewerId;
        storyboard.review_summary.key_fingerprint = keyPair.fingerprint;
        storyboard.review_summary.public_key = keyPair.publicKeyPem;

        for (const sc of storyboard.scenes || []) {
          sc.scene_review_status = "approved";
        }

        storyboard.review_summary.approval_signature = computeApprovalSignature(storyboard, {
          sealVersion: "v2-ed25519",
          keyDir,
          reviewer: reviewerId,
        });

        writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2) + "\n", "utf8");

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          success: true,
          status: "approved",
          seal_version: "v2-ed25519",
          reviewer: reviewerId,
          key_fingerprint: keyPair.fingerprint,
        }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // Route: POST /api/shutdown
    if (req.method === "POST" && pathname === "/api/shutdown") {
      const reqCsrf = req.headers["x-csrf-token"];
      if (!reqCsrf || reqCsrf !== csrfToken) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid CSRF token" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, message: "Shutting down" }));
      setTimeout(() => server.close(), 100);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  const requestedPort = options.port !== undefined ? parseInt(options.port, 10) : 0;
  const host = options.host || "127.0.0.1";

  await new Promise((resolve, reject) => {
    server.listen(requestedPort, host, () => resolve());
    server.on("error", reject);
  });

  const addr = server.address();
  const port = addr.port;
  const url = `http://${host}:${port}/`;

  return {
    server,
    port,
    url,
    csrfToken,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export const USAGE = `Usage: shipshow review <storyboard.json> [options]

Start a local web server to visually inspect and cryptographically approve a storyboard.

Options:
  --port <number>      Port to listen on (default: 0 for random free port)
  --host <ip>          Bind address (default: 127.0.0.1)
  --reviewer <id>      Reviewer identity (e.g. name or email)
  --key-dir <dir>      Directory containing reviewer keys (default: ~/.shipshow)
  --open               Automatically open dashboard in default browser
  --allow-out-in-repo  Permit updating storyboard inside working tree
  --help, -h           Show this help message
`;

export async function main(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return argv.includes("--help") || argv.includes("-h") ? 0 : 2;
  }

  let storyboardPath = null;
  let port = 0;
  let host = "127.0.0.1";
  let reviewer = null;
  let keyDir = null;
  let open = false;
  let allowOutInRepo = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--open") {
      open = true;
    } else if (arg === "--allow-out-in-repo") {
      allowOutInRepo = true;
    } else if (arg === "--port" && argv[i + 1]) {
      port = parseInt(argv[++i], 10);
    } else if (arg.startsWith("--port=")) {
      port = parseInt(arg.slice(7), 10);
    } else if (arg === "--host" && argv[i + 1]) {
      host = argv[++i];
    } else if (arg.startsWith("--host=")) {
      host = arg.slice(7);
    } else if (arg === "--reviewer" && argv[i + 1]) {
      reviewer = argv[++i];
    } else if (arg.startsWith("--reviewer=")) {
      reviewer = arg.slice(11);
    } else if (arg === "--key-dir" && argv[i + 1]) {
      keyDir = argv[++i];
    } else if (arg.startsWith("--key-dir=")) {
      keyDir = arg.slice(10);
    } else if (!arg.startsWith("--")) {
      storyboardPath = arg;
    }
  }

  if (!storyboardPath) {
    process.stderr.write(`Error: Missing path to storyboard.json\n`);
    return 2;
  }

  try {
    const { url, close } = await startReviewServer({
      storyboardPath,
      port,
      host,
      reviewer,
      keyDir,
      allowOutInRepo,
    });

    process.stdout.write(`\n🚀 ShipShow Review Dashboard running at: ${url}\n`);
    process.stdout.write(`Press Ctrl+C or click Exit in the dashboard to stop.\n\n`);

    if (open) {
      openBrowser(url);
    }

    return new Promise((resolve) => {
      process.on("SIGINT", async () => {
        process.stdout.write(`\nShutting down review server...\n`);
        await close();
        resolve(0);
      });
    });
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    return 3;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((code) => {
    if (code !== undefined) process.exit(code);
  });
}
