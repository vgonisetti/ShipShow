// tests/render/golden-html.test.mjs
// Golden-file snapshot tests ensuring generateHyperframesIndexHtml remains 100% byte-identical across refactorings.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generateHyperframesIndexHtml } from "../../scripts/render/adapter.mjs";

test("Golden Snapshot: Landscape (16:9) composition HTML matches golden fixture byte-for-byte", () => {
  const sbLandscape = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
  const assetMap = new Map([["ev-1", "assets/evidence/ev-1.png"]]);
  const audioMap = new Map([["scene-1", "assets/audio/scene-1.wav"]]);

  const actualHtml = generateHyperframesIndexHtml(sbLandscape, assetMap, audioMap);
  const expectedHtml = fs.readFileSync("tests/fixtures/golden/landscape-index.html", "utf8");

  assert.equal(actualHtml, expectedHtml, "Landscape HTML output must be byte-identical to golden fixture");
});

test("Golden Snapshot: Portrait (9:16) shorts composition HTML matches golden fixture byte-for-byte", () => {
  const sbPortrait = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
  sbPortrait.metadata.format = "9:16";
  sbPortrait.metadata.shorts_config = {
    platform: "tiktok",
    safe_zone: { top: 120, bottom: 280, left: 40, right: 120 },
    bgm: { track: "assets/audio/ambient_subtle.wav", volume: 0.2 },
  };
  const assetMap = new Map([["ev-1", "assets/evidence/ev-1.png"]]);
  const audioMap = new Map([["scene-1", "assets/audio/scene-1.wav"]]);

  const actualHtml = generateHyperframesIndexHtml(sbPortrait, assetMap, audioMap);
  const expectedHtml = fs.readFileSync("tests/fixtures/golden/portrait-index.html", "utf8");

  assert.equal(actualHtml, expectedHtml, "Portrait HTML output must be byte-identical to golden fixture");
});

test("Golden Snapshot: Comprehensive features (shorts_config, safe_zone, kinetic captions, masks, highlights, scroll, swipe, zoom, drift) matches golden fixture byte-for-byte", () => {
  const baseSb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
  const fullSb = {
    ...baseSb,
    metadata: {
      ...baseSb.metadata,
      format: "9:16",
      layout_template: "mobile_portrait",
      shorts_config: {
        platform_profile: "youtube_shorts",
        caption_style: "kinetic_pop",
        caption_position: "lower_third",
      },
    },
    scenes: [
      {
        id: "scene-hook",
        purpose: "hook",
        suggested_duration_seconds: 3.0,
        visual_source: "motion_graphic",
        creative_proposal: {
          headline: "Next-Gen Architecture",
          on_screen_text: ["High Throughput", "Zero Latency"],
          visual_treatment: "Hero intro",
          motion_style: "pop",
        },
        caption_cues: [
          {
            start: 0.2,
            end: 1.2,
            text: "Next-Gen",
            segment_id: "seg-1",
            claim_ids: ["claim-1"],
            alignment_method: "exact_timestamp",
          },
          {
            start: 1.3,
            end: 2.2,
            text: "Architecture",
            segment_id: "seg-1",
            claim_ids: ["claim-1"],
            alignment_method: "exact_timestamp",
          },
        ],
      },
      {
        id: "scene-scroll",
        purpose: "feature_proof",
        suggested_duration_seconds: 4.0,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1", relation_type: "primary_proof", sha256: "abc" }],
        creative_proposal: {
          headline: "Deep Feed Navigation",
          on_screen_text: ["Smooth scrolling"],
        },
        presentation: {
          layout_template: "browser_window",
          motion: { type: "scroll", start_offset_px: 0, end_offset_px: -500, duration_seconds: 3.5 },
          masks: [
            { id: "mask-track", coordinate_space: "percent", x: 10, y: 10, width: 30, height: 15, color: "#111", track_with_motion: true },
            { id: "mask-fixed", coordinate_space: "container_pixels", x: 20, y: 20, width: 100, height: 40, color: "#222", track_with_motion: false },
          ],
          highlights: [
            { id: "hl-track", type: "glow", coordinate_space: "percent", x: 40, y: 30, width: 25, height: 20, color: "#3B82F6", track_with_motion: true },
            { id: "hl-fixed", type: "halo", coordinate_space: "percent", x: 50, y: 50, width: 30, height: 25, color: "#10B981", track_with_motion: false },
          ],
        },
        caption_cues: [
          {
            start: 0.5,
            end: 2.5,
            text: "Continuous feeds",
            segment_id: "seg-2",
          },
        ],
      },
      {
        id: "scene-swipe",
        purpose: "feature_proof",
        suggested_duration_seconds: 4.0,
        visual_source: "genuine_evidence",
        evidence_refs: [
          { evidence_id: "ev-1", relation_type: "primary_proof", sha256: "abc" },
          { evidence_id: "ev-2", relation_type: "secondary_proof", sha256: "def" },
        ],
        creative_proposal: {
          headline: "Multi-Step Workflow",
          on_screen_text: ["Before and After"],
        },
        presentation: {
          layout_template: "desktop_landscape",
          motion: { type: "swipe", swipe_secondary_evidence_id: "ev-2", duration_seconds: 3.5 },
        },
      },
      {
        id: "scene-zoom",
        purpose: "feature_proof",
        suggested_duration_seconds: 3.5,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1", relation_type: "primary_proof", sha256: "abc" }],
        creative_proposal: {
          headline: "Granular Analytics",
          on_screen_text: ["Inspect metrics up close"],
        },
        presentation: {
          layout_template: "frameless",
          motion: { type: "zoom", start_scale: 1.0, end_scale: 1.25, origin_x_percent: 60, origin_y_percent: 75 },
        },
      },
      {
        id: "scene-drift",
        purpose: "feature_proof",
        suggested_duration_seconds: 3.5,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1", relation_type: "primary_proof", sha256: "abc" }],
        creative_proposal: {
          headline: "Subtle Ambient Drift",
          on_screen_text: ["Fluid visual experience"],
        },
        presentation: {
          layout_template: "mobile_portrait",
          motion: { type: "drift", duration_seconds: 3.0 },
        },
      },
      {
        id: "scene-outro",
        purpose: "summary_outro",
        suggested_duration_seconds: 2.5,
        visual_source: "motion_graphic",
        creative_proposal: {
          headline: "Start Shipping Today",
          on_screen_text: ["Available on GitHub"],
        },
        presentation: {
          cta_text: "Get ShipShow Now",
        },
      },
    ],
  };

  const assetMap = new Map([
    ["ev-1", "assets/evidence/ev-1.png"],
    ["ev-2", "assets/evidence/ev-2.png"],
  ]);
  const audioMap = new Map([
    ["scene-hook", { path: "assets/audio/scene-hook.wav", duration: 2.2 }],
    ["scene-scroll", { path: "assets/audio/scene-scroll.wav", duration: 3.0 }],
  ]);

  const actualHtml = generateHyperframesIndexHtml(fullSb, assetMap, audioMap);
  const expectedHtml = fs.readFileSync("tests/fixtures/golden/comprehensive-features-index.html", "utf8");

  assert.equal(actualHtml, expectedHtml, "Comprehensive features HTML output must be byte-identical to golden fixture");
});
