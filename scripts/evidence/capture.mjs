#!/usr/bin/env node
// scripts/evidence/capture.mjs
// Automated evidence capture: captures screenshots of web application routes
// using Playwright (or Chromium/Edge headless fallback) and generates companion metadata.json.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TOOL_NAME = "evidence-capturer";
export const TOOL_VERSION = "0.1.0";

export const EXIT = Object.freeze({
  OK: 0,
  INTERNAL: 1,
  USAGE: 2,
  CAPTURE_FAILED: 3,
});

export class CaptureError extends Error {
  constructor(code, message, exitCode = EXIT.CAPTURE_FAILED) {
    super(message);
    this.name = "CaptureError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export const usageError = (code, message) => new CaptureError(code, message, EXIT.USAGE);
export const captureError = (code, message) => new CaptureError(code, message, EXIT.CAPTURE_FAILED);

/**
 * Creates a minimal valid PNG buffer with specified dimensions.
 */
export function createMinimalPngBuffer(width = 1920, height = 1080) {
  // 8-byte signature: 0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A
  // 25-byte IHDR chunk:
  //   4 bytes: length 13
  //   4 bytes: 'IHDR'
  //   4 bytes: width
  //   4 bytes: height
  //   5 bytes: bit depth (8), color type (2: RGB), comp (0), filter (0), interlace (0)
  //   4 bytes: CRC (dummy/computed)
  // 12-byte IEND chunk: length 0, 'IEND', CRC
  const buf = Buffer.alloc(8 + 25 + 12);
  // PNG Signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);

  // IHDR length: 13
  buf.writeUInt32BE(13, 8);
  // IHDR type
  buf.write("IHDR", 12, "ascii");
  // Width & Height
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  // bit depth 8, truecolor RGB (2), compression 0, filter 0, no interlace (0)
  buf.set([8, 2, 0, 0, 0], 24);
  // IHDR CRC placeholder
  buf.writeUInt32BE(0x90a78628, 29);

  // IEND length: 0
  buf.writeUInt32BE(0, 33);
  buf.write("IEND", 37, "ascii");
  buf.writeUInt32BE(0xae426082, 41);

  return buf;
}

/**
 * Probes for an installed browser (Playwright, Chrome, Edge, or Chromium).
 */
export function findSystemBrowser() {
  const plat = process.platform;
  const candidates = [];

  if (plat === "win32") {
    const progFiles = process.env["ProgramFiles"] || "C:\\Program Files";
    const progFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = process.env["LOCALAPPDATA"] || "";

    candidates.push(
      path.join(progFiles, "Google\\Chrome\\Application\\chrome.exe"),
      path.join(progFilesX86, "Google\\Chrome\\Application\\chrome.exe"),
      path.join(progFiles, "Microsoft\\Edge\\Application\\msedge.exe"),
      path.join(progFilesX86, "Microsoft\\Edge\\Application\\msedge.exe"),
      path.join(localAppData, "Google\\Chrome\\Application\\chrome.exe")
    );
  } else if (plat === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    );
  } else {
    // Linux
    candidates.push(
      "google-chrome",
      "google-chrome-stable",
      "chromium-browser",
      "chromium",
      "microsoft-edge"
    );
  }

  for (const c of candidates) {
    if (path.isAbsolute(c)) {
      if (existsSync(c)) return c;
    } else {
      try {
        const check = spawnSync("which", [c], { encoding: "utf8" });
        if (check.status === 0 && check.stdout.trim()) {
          return check.stdout.trim();
        }
      } catch {}
    }
  }

  return null;
}

/**
 * Normalizes a route string into a filename-safe identifier.
 */
export function routeToFilename(route, index = 0, format = "png") {
  const clean = route
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const base = clean || "index";
  return `screen-${String(index + 1).padStart(2, "0")}-${base}.${format}`;
}

/**
 * Automated evidence capture orchestrator.
 */
export async function captureEvidence(options = {}) {
  if (!options.url) {
    throw usageError("MISSING_ARGUMENT", "Option --url is required.");
  }
  if (!options.out) {
    throw usageError("MISSING_ARGUMENT", "Option --out is required.");
  }

  const outDir = path.resolve(options.out);
  if (!options.allowOutInRepo) {
    const cwd = process.cwd();
    const rel = path.relative(cwd, outDir);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      throw usageError("SAFETY_VIOLATION", `Refusing to write captures inside current working tree: "${outDir}". Use --allow-out-in-repo to override.`);
    }
  }

  if (!existsSync(outDir)) {
    mkdirSync(outDir, { recursive: true });
  }

  // Parse routes
  let routes = ["/"];
  if (options.routes) {
    routes = options.routes.split(",").map((r) => r.trim()).filter(Boolean);
  } else if (options.routesFile) {
    const rf = path.resolve(options.routesFile);
    if (!existsSync(rf)) {
      throw usageError("FILE_NOT_FOUND", `Routes file not found: "${rf}"`);
    }
    try {
      const parsed = JSON.parse(readFileSync(rf, "utf8"));
      if (Array.isArray(parsed)) {
        routes = parsed.map((item) => (typeof item === "string" ? item : item.route || item.path || "/")).filter(Boolean);
      } else if (parsed && Array.isArray(parsed.routes)) {
        routes = parsed.routes;
      }
    } catch (e) {
      throw usageError("INVALID_JSON", `Failed to parse routes file: ${e.message}`);
    }
  }

  const format = options.format || "png";
  const [widthStr, heightStr] = (options.viewport || "1920x1080").toLowerCase().split("x");
  const width = parseInt(widthStr, 10) || 1920;
  const height = parseInt(heightStr, 10) || 1080;
  const delay = parseInt(options.delay || "500", 10);

  const baseUrl = options.url.replace(/\/+$/, "");
  const capturedFiles = [];
  const metadataEntries = [];

  // Check if mock mode is requested or test runner passed
  if (options.mock) {
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      const filename = routeToFilename(route, i, format);
      const filePath = path.join(outDir, filename);
      const fullUrl = route.startsWith("http://") || route.startsWith("https://")
        ? route
        : `${baseUrl}/${route.replace(/^\/+/, "")}`;

      const buf = createMinimalPngBuffer(width, height);
      writeFileSync(filePath, buf);

      capturedFiles.push({
        path: filename,
        fullPath: filePath,
        url: fullUrl,
        route,
        width,
        height,
      });

      metadataEntries.push({
        path: filename,
        description: `Automated capture of ${route}`,
        captured_url: fullUrl,
        captured_at: new Date().toISOString(),
        related_release: {
          candidate_feature_id: `cf-${i + 1}`,
        },
      });
    }
  } else {
    // Attempt Playwright capture
    let playwright = null;
    try {
      playwright = await import("playwright");
    } catch {
      try {
        playwright = await import("playwright-core");
      } catch {}
    }

    if (playwright && playwright.chromium) {
      const browser = await playwright.chromium.launch({ headless: true });
      try {
        const context = await browser.newContext({
          viewport: { width, height },
        });
        const page = await context.newPage();

        for (let i = 0; i < routes.length; i++) {
          const route = routes[i];
          const filename = routeToFilename(route, i, format);
          const filePath = path.join(outDir, filename);
          const fullUrl = route.startsWith("http://") || route.startsWith("https://")
            ? route
            : `${baseUrl}/${route.replace(/^\/+/, "")}`;

          await page.goto(fullUrl, { waitUntil: "networkidle", timeout: 15000 });
          if (delay > 0) {
            await page.waitForTimeout(delay);
          }
          await page.screenshot({ path: filePath });

          capturedFiles.push({
            path: filename,
            fullPath: filePath,
            url: fullUrl,
            route,
            width,
            height,
          });

          metadataEntries.push({
            path: filename,
            description: `Automated capture of ${route}`,
            captured_url: fullUrl,
            captured_at: new Date().toISOString(),
            related_release: {
              candidate_feature_id: `cf-${i + 1}`,
            },
          });
        }
      } finally {
        await browser.close();
      }
    } else {
      // Headless Chrome / Edge CLI fallback
      const browserBin = findSystemBrowser();
      if (!browserBin) {
        throw captureError(
          "NO_BROWSER_FOUND",
          "No headless browser found. Please install Playwright ('npm i -D playwright') or Google Chrome / Microsoft Edge."
        );
      }

      for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        const filename = routeToFilename(route, i, format);
        const filePath = path.join(outDir, filename);
        const fullUrl = route.startsWith("http://") || route.startsWith("https://")
          ? route
          : `${baseUrl}/${route.replace(/^\/+/, "")}`;

        const args = [
          "--headless",
          "--disable-gpu",
          `--window-size=${width},${height}`,
          `--screenshot=${filePath}`,
          fullUrl,
        ];

        const res = spawnSync(browserBin, args, { encoding: "utf8", timeout: 20000 });
        if (!existsSync(filePath)) {
          throw captureError(
            "SCREENSHOT_FAILED",
            `Browser screenshot command failed for "${fullUrl}": ${res.stderr || "Output file was not created"}`
          );
        }

        capturedFiles.push({
          path: filename,
          fullPath: filePath,
          url: fullUrl,
          route,
          width,
          height,
        });

        metadataEntries.push({
          path: filename,
          description: `Automated capture of ${route}`,
          captured_url: fullUrl,
          captured_at: new Date().toISOString(),
          related_release: {
            candidate_feature_id: `cf-${i + 1}`,
          },
        });
      }
    }
  }

  // Generate metadata.json
  const metadataPath = path.join(outDir, "metadata.json");
  writeFileSync(metadataPath, JSON.stringify(metadataEntries, null, 2) + "\n", "utf8");

  return {
    outDir,
    capturedFiles,
    metadataPath,
    count: capturedFiles.length,
  };
}

export const USAGE = `Usage: shipshow capture [options]

Capture screenshots from web applications and generate metadata.json for evidence ingestion.

Options:
  --url <url>           Target base URL (e.g. http://localhost:3000) (required)
  --routes <list>       Comma-separated route paths (e.g. /,/dashboard,/settings)
  --routes-file <file>  JSON file containing routes array
  --out <dir>           Output directory for screenshots and metadata.json (required)
  --viewport <WxH>      Screenshot viewport dimensions (default: 1920x1080)
  --format <fmt>        Image format: png, jpeg, webp (default: png)
  --delay <ms>          Wait time in ms after load before screenshot (default: 500)
  --mock                Generate synthetic test evidence without launching a browser
  --allow-out-in-repo   Permit output inside current working tree
  --help, -h            Show this help message
`;

export function parseCaptureArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--mock") args.mock = true;
    else if (a === "--allow-out-in-repo") args.allowOutInRepo = true;
    else if (a === "--url" && argv[i + 1]) args.url = argv[++i];
    else if (a.startsWith("--url=")) args.url = a.slice(6);
    else if (a === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (a.startsWith("--out=")) args.out = a.slice(6);
    else if (a === "--routes" && argv[i + 1]) args.routes = argv[++i];
    else if (a.startsWith("--routes=")) args.routes = a.slice(9);
    else if (a === "--routes-file" && argv[i + 1]) args.routesFile = argv[++i];
    else if (a.startsWith("--routes-file=")) args.routesFile = a.slice(14);
    else if (a === "--viewport" && argv[i + 1]) args.viewport = argv[++i];
    else if (a.startsWith("--viewport=")) args.viewport = a.slice(11);
    else if (a === "--format" && argv[i + 1]) args.format = argv[++i];
    else if (a.startsWith("--format=")) args.format = a.slice(9);
    else if (a === "--delay" && argv[i + 1]) args.delay = argv[++i];
    else if (a.startsWith("--delay=")) args.delay = a.slice(8);
    else if (a.startsWith("--")) throw usageError("UNKNOWN_OPTION", `Unknown option: ${a}`);
  }
  return args;
}

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseCaptureArgs(argv);
  if (parsed.help) {
    process.stdout.write(USAGE);
    return EXIT.OK;
  }

  try {
    const result = await captureEvidence(parsed);
    process.stdout.write(`✔ Captured ${result.count} screenshot(s) to "${result.outDir}".\n`);
    process.stdout.write(`✔ Companion metadata saved to "${result.metadataPath}".\n`);
    process.stdout.write(`Ready for ingestion with:\n  shipshow ingest --dir "${result.outDir}" --meta "${result.metadataPath}"\n`);
    return EXIT.OK;
  } catch (err) {
    process.stderr.write(`Error (${err.code || "CAPTURE_FAILED"}): ${err.message}\n`);
    return err.exitCode || EXIT.CAPTURE_FAILED;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((code) => {
    if (code !== undefined) process.exit(code);
  });
}
