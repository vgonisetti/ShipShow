// tests/render/presentation.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  REFERENCE_VIEWPORTS,
  SUPPORTED_HIGHLIGHT_TYPES,
  SUPPORTED_LAYOUT_TEMPLATES,
  SUPPORTED_MOTION_TYPES,
  resolveScenePresentation,
  validateScenePresentation,
} from "../../scripts/render/presentation.mjs";
import {
  computeSha256,
  generateHyperframesIndexHtml,
  stageComposition,
  validateReadinessGate,
} from "../../scripts/render/adapter.mjs";

test("Presentation: validates valid declarative configurations without error", () => {
  for (const template of SUPPORTED_LAYOUT_TEMPLATES) {
    const validConfig = {
      layout_template: template,
      motion: {
        type: "scroll",
        direction: "vertical",
        start_offset_px: 0,
        end_offset_px: -200,
        duration_seconds: 4,
      },
      masks: [
        {
          id: "mask-1",
          label: "Sensitive account number mask",
          coordinate_space: "container_pixels",
          x: 20,
          y: 40,
          width: 200,
          height: 30,
          color: "#0F172A",
          border_radius: 4,
          track_with_motion: true,
        },
        {
          id: "mask-percent",
          label: "Percent mask",
          coordinate_space: "percent",
          x: 10,
          y: 20,
          width: 50,
          height: 10,
          color: "#000000FF",
        },
      ],
      highlights: [
        {
          id: "hl-1",
          type: "halo",
          coordinate_space: "container_pixels",
          x: 50,
          y: 100,
          width: 300,
          height: 80,
          color: "#3B82F6",
          border_radius: 12,
          start_time_ratio: 0.4,
          track_with_motion: false,
        },
      ],
    };

    assert.doesNotThrow(() => validateScenePresentation(validConfig, { sceneId: "scene-test" }));
  }
});

test("Presentation: rejects unknown or unsupported layout templates", () => {
  const badTemplate = {
    layout_template: "hologram_3d",
    motion: { type: "static" },
  };

  assert.throws(
    () => validateScenePresentation(badTemplate, { sceneId: "scene-bad-tpl" }),
    /Unsupported layout_template "hologram_3d"/
  );
});

test("Presentation: rejects unknown motion types and invalid motion parameters", () => {
  assert.throws(
    () => validateScenePresentation({ motion: { type: "teleport" } }, { sceneId: "s-1" }),
    /Unsupported motion type "teleport"/
  );

  assert.throws(
    () => validateScenePresentation({ motion: { type: "scroll", direction: "diagonal" } }, { sceneId: "s-1" }),
    /Motion direction must be "vertical" or "horizontal"/
  );

  assert.throws(
    () => validateScenePresentation({ motion: { type: "zoom", start_scale: -1 } }, { sceneId: "s-1" }),
    /Motion start_scale must be a positive number/
  );

  assert.throws(
    () => validateScenePresentation({ motion: { type: "zoom", origin_x_percent: 150 } }, { sceneId: "s-1" }),
    /origin_x_percent must be between 0 and 100/
  );
});

test("Presentation: rejects out-of-bounds coordinates and invalid mask dimensions", () => {
  // Container pixel boundary violation (x + width exceeds container)
  const outOfBoundsPixelMask = {
    layout_template: "mobile_portrait",
    masks: [
      {
        id: "m-wide",
        coordinate_space: "container_pixels",
        x: 600,
        y: 100,
        width: 300, // 600 + 300 = 900px > 780px
        height: 50,
        color: "#000000",
      },
    ],
  };
  assert.throws(
    () => validateScenePresentation(outOfBoundsPixelMask, { sceneId: "s-pixel", layoutTemplate: "mobile_portrait" }),
    /exceeds container width/
  );

  // Percent boundary violation (x + width exceeds 100%)
  const outOfBoundsPercentMask = {
    masks: [
      {
        id: "m-pct",
        coordinate_space: "percent",
        x: 80,
        y: 10,
        width: 35, // 80 + 35 = 115% > 100%
        height: 20,
        color: "#000000",
      },
    ],
  };
  assert.throws(
    () => validateScenePresentation(outOfBoundsPercentMask, { sceneId: "s-pct" }),
    /exceeds 100% boundary/
  );

  // Negative width or height
  assert.throws(
    () =>
      validateScenePresentation(
        {
          masks: [{ id: "m-neg", x: 10, y: 10, width: -5, height: 20, color: "#000000" }],
        },
        { sceneId: "s-neg" }
      ),
    /width must be a positive number/
  );
});

test("Presentation: rejects invalid hex colors", () => {
  const badColor = {
    masks: [
      {
        id: "m-col",
        x: 10,
        y: 10,
        width: 50,
        height: 50,
        color: "blue-color-name", // Non-hex color name
      },
    ],
  };

  assert.throws(
    () => validateScenePresentation(badColor, { sceneId: "s-color" }),
    /Invalid hex color "blue-color-name"/
  );
});

test("Presentation: backward-compatible resolver synthesizes FIN OS Pro treatments for legacy scenes", () => {
  const legacyScene2 = {
    id: "scene-2",
    purpose: "feature_proof",
    suggested_duration_seconds: 5,
    visual_source: "genuine_evidence",
    evidence_refs: [{ evidence_id: "ev-7", path: "Ask_AI.jpg", sha256: "abc", relation_type: "explicit_match" }],
    creative_proposal: { headline: "Ask AI About Spending", on_screen_text: ["Ask AI"] },
  };

  const resolved = resolveScenePresentation(legacyScene2, { format: "9:16", brand: { name: "FIN OS Pro" } });
  assert.equal(resolved.layout_template, "mobile_portrait");
  assert.equal(resolved.motion.type, "scroll");
  assert.equal(resolved.badge_text, "INTELLIGENCE");
  assert.equal(resolved.masks.length, 4);
  assert.equal(resolved.masks[0].id, "mask-top-bar");
  assert.equal(resolved.masks[0].track_with_motion, true);
  assert.equal(resolved.highlights.length, 1);
  assert.equal(resolved.highlights[0].id, "ai-insight-glow");
});

test("Presentation: backward-compatible resolver defaults clean generic template for non-FIN OS scenes", () => {
  const genericScene = {
    id: "scene-2",
    purpose: "feature_proof",
    suggested_duration_seconds: 5,
    visual_source: "genuine_evidence",
    evidence_refs: [{ evidence_id: "ev-1", path: "dashboard.png", sha256: "def", relation_type: "explicit_match" }],
    related_features: [{ candidate_feature_id: "cf-1", title: "Git Sync Engine", capability: "Continuous Delivery" }],
    creative_proposal: { headline: "Continuous Delivery", on_screen_text: ["Instant Deploy", "Real-time metrics"] },
  };

  const resolved = resolveScenePresentation(genericScene, {
    format: "16:9",
    brand: { name: "CloudDev" },
  });
  assert.equal(resolved.layout_template, "desktop_landscape");
  assert.equal(resolved.badge_text, "CONTINUOUS DELIVERY");
  assert.equal(resolved.masks.length, 0); // No hardcoded FIN OS Pro masks!
  assert.equal(resolved.highlights.length, 0);
  assert.equal(resolved.subtext_override, "Real-time metrics");
});

test("Second Project: Renders synthetic desktop/browser storyboard with browser_window template", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-browser-test-"));
  const imgPath = path.join(tmpDir, "devpulse_dashboard.png");
  // 1x1 PNG fixture
  fs.writeFileSync(
    imgPath,
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
  );
  const imgSha = computeSha256(imgPath);

  const manifest = {
    schema_version: "1.0.0",
    tool: { name: "evidence-ingester", version: "0.1.0" },
    evidence_root: tmpDir,
    items: [
      {
        id: "ev-100",
        path: "devpulse_dashboard.png",
        media_type: "image",
        format: "png",
        size_bytes: 68,
        sha256: imgSha,
        review_status: "approved",
        contains_sensitive_data_reviewed: true,
      },
    ],
  };

  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "DevPulse v2.0 Launch",
      target_duration_seconds: 10,
      estimated_duration_seconds: 10,
      tone: "crisp, technical",
      format: "16:9",
      layout_template: "browser_window",
      brand: {
        name: "DevPulse",
        primary_color: "#0F172A",
        accent_color: "#10B981",
        font: "JetBrains Mono, monospace",
      },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 2,
      scenes_with_evidence: 1,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 4,
        visual_source: "motion_graphic",
        evidence_refs: [],
        related_features: [],
        claims: [
          { claim_id: "claim-1", text: "DevPulse v2.0", source_type: "user_brief", source_ref: "title", is_grounded: true },
        ],
        creative_proposal: {
          headline: "DevPulse 2.0: Telemetry for Modern Cloud",
          on_screen_text: ["DevPulse 2.0", "Fast • Reliable • Observable"],
          voiceover_suggestion: "Welcome to DevPulse 2.0.",
          visual_treatment: "Hero title screen",
          motion_style: "Fade in",
        },
        evidence_sufficiency: "not_required",
        scene_review_status: "approved",
      },
      {
        id: "scene-2",
        purpose: "feature_proof",
        suggested_duration_seconds: 6,
        visual_source: "genuine_evidence",
        evidence_refs: [
          { evidence_id: "ev-100", path: "devpulse_dashboard.png", sha256: imgSha, relation_type: "explicit_match" },
        ],
        related_features: [
          { candidate_feature_id: "cf-1", title: "Live Cluster Metrics", capability: "Telemetry Dashboard" },
        ],
        claims: [
          { claim_id: "claim-2", text: "Real-time cluster telemetry", source_type: "release_commit", source_ref: "a1b2c3d", is_grounded: true },
        ],
        creative_proposal: {
          headline: "Real-Time Cluster Telemetry",
          on_screen_text: ["Telemetry Dashboard", "Sub-millisecond resolution"],
          voiceover_suggestion: "Monitor global clusters with sub-millisecond resolution.",
          visual_treatment: "Browser window view with focus halo",
          motion_style: "Static view with halo highlight",
        },
        presentation: {
          layout_template: "browser_window",
          badge_text: "OBSERVABILITY",
          motion: { type: "static" },
          masks: [
            {
              id: "mask-api-token",
              label: "Mask cluster API token in header",
              coordinate_space: "container_pixels",
              x: 100,
              y: 50,
              width: 180,
              height: 28,
              color: "#1E293B",
              border_radius: 4,
              track_with_motion: true,
            },
          ],
          highlights: [
            {
              id: "metric-halo",
              type: "halo",
              coordinate_space: "container_pixels",
              x: 400,
              y: 200,
              width: 320,
              height: 120,
              color: "#10B981",
              border_radius: 12,
              start_time_ratio: 0.3,
            },
          ],
        },
        evidence_sufficiency: "sufficient",
        scene_review_status: "approved",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  try {
    const staged = stageComposition({
      storyboard,
      verifiedEvidenceMap: new Map([
        [
          "ev-100",
          {
            item: manifest.items[0],
            physicalPath: imgPath,
            fileName: "devpulse_dashboard.png",
            mediaType: "image",
            format: "png",
          },
        ],
      ]),
      outputDir: tmpDir,
    });

    const indexHtml = fs.readFileSync(path.join(tmpDir, "composition", "index.html"), "utf8");

    // Verify browser_window elements rendered instead of phone mockup
    assert.match(indexHtml, /class="browser-window browser-entrance"/);
    assert.match(indexHtml, /class="browser-titlebar"/);
    assert.match(indexHtml, /class="dot dot-close"/);
    assert.match(indexHtml, /class="browser-address-bar"/);
    assert.match(indexHtml, /devpulse\.app/);

    // Verify NO phone mockup styling rendered for this scene
    assert.doesNotMatch(indexHtml, /class="phone-mockup"/);
    assert.doesNotMatch(indexHtml, /class="phone-speaker"/);

    // Verify declarative mask & highlight rendered
    assert.match(indexHtml, /class="claim-mask mask-mask-api-token"/);
    assert.match(indexHtml, /title="Mask cluster API token in header"/);
    assert.match(indexHtml, /class="visual-highlight highlight-halo highlight-metric-halo"/);
    assert.match(indexHtml, /OBSERVABILITY/);

    // Verify brand color CSS
    assert.match(indexHtml, /--accent: #10B981;/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
