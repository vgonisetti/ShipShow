// tests/render/presentation.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_PLATFORM_PROFILE,
  REFERENCE_VIEWPORTS,
  SAFE_ZONE_PROFILES,
  SUPPORTED_HIGHLIGHT_TYPES,
  SUPPORTED_LAYOUT_TEMPLATES,
  SUPPORTED_MOTION_TYPES,
  SUPPORTED_PLATFORM_PROFILES,
  resolveSafeZone,
  resolveScenePresentation,
  validateScenePresentation,
  validateShortsConfig,
} from "../../scripts/render/presentation.mjs";
import { validate } from "../helpers/validate-schema.mjs";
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

// ─── Phase 13.1: Shorts Configuration & Platform Safe Zones ─────────────────

test("Phase 13.1: Supported platform profiles and default fallback", () => {
  assert.deepEqual(SUPPORTED_PLATFORM_PROFILES, [
    "universal",
    "youtube_shorts",
    "instagram_reels",
    "tiktok",
    "linkedin_vertical",
  ]);
  assert.equal(DEFAULT_PLATFORM_PROFILE, "universal");
});

test("Phase 13.1: Safe zone profiles define valid 1080x1920 clearance boundaries", () => {
  for (const [profileKey, profile] of Object.entries(SAFE_ZONE_PROFILES)) {
    assert.equal(profile.name, profileKey);
    assert.equal(profile.canvasWidth, 1080);
    assert.equal(profile.canvasHeight, 1920);
    assert.ok(profile.top >= 150 && profile.top <= 350, `${profileKey} top clearance must be reasonable`);
    assert.ok(profile.bottom >= 200 && profile.bottom <= 500, `${profileKey} bottom clearance must be reasonable`);
    assert.ok(profile.left >= 0 && profile.left <= 100, `${profileKey} left clearance must be reasonable`);
    assert.ok(profile.right >= 0 && profile.right <= 200, `${profileKey} right clearance must be reasonable`);

    const res = resolveSafeZone(profileKey);
    assert.equal(res.profile, profileKey);
    assert.ok(res.safeWidth > 700, `${profileKey} safeWidth (${res.safeWidth}) must leave ample content area`);
    assert.ok(res.safeHeight > 1000, `${profileKey} safeHeight (${res.safeHeight}) must leave ample content area`);
    assert.equal(res.safeWidth + res.left + res.right, 1080);
    assert.equal(res.safeHeight + res.top + res.bottom, 1920);
  }
});

test("Phase 13.1: resolveSafeZone falls back to universal for invalid profile and supports overrides", () => {
  const fallback = resolveSafeZone("invalid_platform");
  assert.equal(fallback.profile, "universal");
  assert.equal(fallback.top, SAFE_ZONE_PROFILES.universal.top);

  const custom = resolveSafeZone("youtube_shorts", { top: 300, right: 180 });
  assert.equal(custom.profile, "youtube_shorts");
  assert.equal(custom.top, 300);
  assert.equal(custom.right, 180);
  assert.equal(custom.bottom, SAFE_ZONE_PROFILES.youtube_shorts.bottom);
  assert.equal(custom.left, SAFE_ZONE_PROFILES.youtube_shorts.left);
  assert.equal(custom.safeWidth, 1080 - custom.left - 180);
  assert.equal(custom.safeHeight, 1920 - 300 - custom.bottom);
});

test("Phase 13.1: validateShortsConfig validates profile, captions, and BGM properties", () => {
  // Valid config
  assert.doesNotThrow(() =>
    validateShortsConfig({
      platform_profile: "tiktok",
      caption_style: "kinetic_pop",
      caption_position: "center",
      bgm: {
        track: "ambient.wav",
        base_volume: 0.3,
        ducking_ratio: 4.5,
      },
    })
  );

  // Invalid profile
  assert.throws(
    () => validateShortsConfig({ platform_profile: "myspace" }),
    /Unsupported platform_profile "myspace"/
  );

  // Invalid caption style
  assert.throws(
    () => validateShortsConfig({ caption_style: "neon_flashing" }),
    /Unsupported caption_style "neon_flashing"/
  );

  // Invalid caption position
  assert.throws(
    () => validateShortsConfig({ caption_position: "header" }),
    /Unsupported caption_position "header"/
  );

  // Invalid BGM volume
  assert.throws(
    () => validateShortsConfig({ bgm: { base_volume: 2.5 } }),
    /base_volume must be a number between 0 and 1.0/
  );

  // Invalid BGM ratio
  assert.throws(
    () => validateShortsConfig({ bgm: { ducking_ratio: 0.5 } }),
    /ducking_ratio must be a number >= 1/
  );
});

test("Phase 13.1: resolveScenePresentation backward compatibility — safe_zone is null when shorts_config omitted", () => {
  const legacyScene = {
    id: "scene-1",
    purpose: "hook",
    suggested_duration_seconds: 5,
    visual_source: "text_card",
    creative_proposal: {
      headline: "Legacy Title",
      on_screen_text: ["Legacy"],
    },
  };

  // 16:9 metadata without shorts_config
  const landscapePres = resolveScenePresentation(legacyScene, { format: "16:9" });
  assert.equal(landscapePres.safe_zone, null);
  assert.equal(landscapePres.layout_template, "desktop_landscape");

  // 9:16 metadata without shorts_config
  const portraitPres = resolveScenePresentation(legacyScene, { format: "9:16" });
  assert.equal(portraitPres.safe_zone, null);
  assert.equal(portraitPres.layout_template, "mobile_portrait");
});

test("Phase 13.1: resolveScenePresentation attaches resolved safe_zone when shorts_config provided", () => {
  const scene = {
    id: "scene-1",
    purpose: "feature_reveal",
    suggested_duration_seconds: 5,
    visual_source: "genuine_evidence",
    creative_proposal: {
      headline: "Shorts Feature",
      on_screen_text: ["Revealed"],
    },
  };

  const metadata = {
    format: "9:16",
    shorts_config: {
      platform_profile: "youtube_shorts",
      caption_style: "kinetic_pop",
    },
  };

  const pres = resolveScenePresentation(scene, metadata);
  assert.ok(pres.safe_zone);
  assert.equal(pres.safe_zone.profile, "youtube_shorts");
  assert.equal(pres.safe_zone.top, 220);
  assert.equal(pres.safe_zone.bottom, 360);
  assert.equal(pres.safe_zone.left, 48);
  assert.equal(pres.safe_zone.right, 130);
  assert.equal(pres.safe_zone.safeWidth, 1080 - 48 - 130);
  assert.equal(pres.safe_zone.safeHeight, 1920 - 220 - 360);
  assert.equal(pres.safe_zone.paddingCss, "220px 130px 360px 48px");
});

test("Phase 13.1: Storyboard schema validates valid shorts_config and caption_cues", () => {
  const schemaPath = path.resolve("schemas/storyboard.schema.json");
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));

  const validStoryboard = {
    schema_version: "1.0.0",
    tool: { name: "shipshow", version: "0.2.0" },
    metadata: {
      title: "Test Shorts Release",
      target_duration_seconds: 15,
      estimated_duration_seconds: 15,
      tone: "energetic",
      format: "9:16",
      brand: {
        name: "DevPulse",
        primary_color: "#0F172A",
        accent_color: "#3B82F6",
        font: "Inter, sans-serif",
      },
      shorts_config: {
        platform_profile: "tiktok",
        caption_style: "kinetic_pop",
        caption_position: "center",
        bgm: {
          track: "audio/lofi-beat.wav",
          base_volume: 0.35,
          ducking_threshold: 0.08,
          ducking_ratio: 6.0,
          attack_ms: 50,
          release_ms: 350,
          fade_in_seconds: 0.5,
          fade_out_seconds: 1.5,
        },
      },
    },
    review_summary: {
      status: "pending_review",
      render_ready: false,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 5,
        visual_source: "text_card",
        evidence_refs: [],
        related_features: [],
        claims: [
          {
            claim_id: "claim-1",
            text: "Fast query engine released.",
            source_type: "release_commit",
            source_ref: "commit#123",
            is_grounded: true,
          },
        ],
        creative_proposal: {
          headline: "Blazing Fast Queries",
          on_screen_text: ["5x Faster Engine"],
          voiceover_suggestion: "We just released a brand new query engine.",
          visual_treatment: "bold_typography",
          motion_style: "pop",
        },
        caption_cues: [
          {
            text: "We just released",
            start: 0.2,
            end: 1.1,
            alignment_method: "measured",
            segment_id: "seg-1",
            claim_ids: ["claim-1"],
          },
          {
            text: "a brand new query engine.",
            start: 1.2,
            end: 3.4,
            alignment_method: "approximate_syllable",
            segment_id: "seg-2",
            claim_ids: ["claim-1"],
          },
        ],
        evidence_sufficiency: "not_required",
        scene_review_status: "pending_review",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  const validationErrors = validate(schema, validStoryboard);
  assert.deepEqual(validationErrors, [], `Schema errors:\n${validationErrors.join("\n")}`);
});
