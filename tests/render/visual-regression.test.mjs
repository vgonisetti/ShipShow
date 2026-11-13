// tests/render/visual-regression.test.mjs
// Visual regression and layout contract tests for ShipShow composition rendering.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  REFERENCE_VIEWPORTS,
  resolveSafeZone,
  resolveScenePresentation,
} from "../../scripts/render/presentation.mjs";
import {
  generateHyperframesIndexHtml,
  buildSceneCaptionElements,
} from "../../scripts/render/templates/index.mjs";

test("Visual Geometry: Reference viewports strictly adhere to 16:9 and 9:16 aspect ratios", () => {
  const landscape = REFERENCE_VIEWPORTS.desktop_landscape;
  const portrait = REFERENCE_VIEWPORTS.mobile_portrait;

  assert.equal(landscape.canvasWidth, 1920);
  assert.equal(landscape.canvasHeight, 1080);
  assert.equal(landscape.canvasWidth / landscape.canvasHeight, 16 / 9);

  assert.equal(portrait.canvasWidth, 1080);
  assert.equal(portrait.canvasHeight, 1920);
  assert.equal(portrait.canvasWidth / portrait.canvasHeight, 9 / 16);
});

test("Visual Safe-Zones: Platform profiles define strictly positive clearances avoiding UI chrome", () => {
  const profiles = [
    "universal",
    "youtube_shorts",
    "instagram_reels",
    "tiktok",
    "linkedin_vertical",
  ];

  for (const profile of profiles) {
    const sz = resolveSafeZone(profile);
    assert.ok(sz.top >= 80, `${profile} top clearance must be >= 80px`);
    assert.ok(sz.bottom >= 140, `${profile} bottom clearance must be >= 140px`);
    assert.ok(sz.left >= 30, `${profile} left clearance must be >= 30px`);
    assert.ok(sz.right >= 30, `${profile} right clearance must be >= 30px`);

    const usableWidth = 1080 - sz.left - sz.right;
    const usableHeight = 1920 - sz.top - sz.bottom;
    assert.ok(usableWidth >= 700, `${profile} usable width must be at least 700px`);
    assert.ok(usableHeight >= 1200, `${profile} usable height must be at least 1200px`);
  }
});

test("Visual Layout Hierarchy: Composition styles enforce strict layer stacking and typography", () => {
  const storyboard = {
    metadata: {
      title: "Styles Test",
      format: "9:16",
      brand: {
        name: "Acme Cloud",
        primary_color: "#2563EB",
        accent_color: "#F59E0B",
        font: "Inter, sans-serif",
      },
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "s1",
        purpose: "hook",
        suggested_duration_seconds: 4,
        visual_source: "text_card",
        creative_proposal: { headline: "Hi", on_screen_text: [] },
      },
    ],
  };

  const html = generateHyperframesIndexHtml(storyboard, new Map());

  // Layer hierarchy and CSS custom properties
  assert.match(html, /--primary:\s*#2563EB;/);
  assert.match(html, /--accent:\s*#F59E0B;/);
  assert.match(html, /--font-family:\s*Inter,\s*sans-serif;/);
  assert.match(html, /--canvas-width:\s*1080px;/);
  assert.match(html, /--canvas-height:\s*1920px;/);

  // Card containment
  assert.match(html, /overflow:\s*hidden;/);
});

test("Visual Typography: Kinetic captions generate high-contrast text strokes and pop keyframes", () => {
  const storyboard = {
    metadata: {
      title: "Captions Test",
      format: "9:16",
      shorts_config: { platform_profile: "youtube_shorts", caption_style: "kinetic_pop" },
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "s1",
        purpose: "feature_reveal",
        suggested_duration_seconds: 4,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        creative_proposal: { headline: "Hi", on_screen_text: [] },
        caption_cues: [
          { text: "Hello", start: 0.5, end: 1.5, segment_id: "seg-1" },
          { text: "World", start: 1.6, end: 2.5, segment_id: "seg-1" },
        ],
      },
    ],
  };

  const stagedAssetMap = new Map([["ev-1", "assets/evidence/ev-1.png"]]);
  const html = generateHyperframesIndexHtml(storyboard, stagedAssetMap);

  assert.match(html, /\.shorts-caption-container/);
  assert.match(html, /z-index:\s*50/);
  assert.match(html, /drop-shadow\(0 4px 16px rgba\(0, 0, 0, 0\.9\)\)/);
  assert.match(html, /\.caption-style-kinetic_pop/);
  assert.match(html, /text-transform:\s*uppercase/);
  assert.match(html, /@keyframes word-s1-seg-1-0/);
});

test("Visual Layout Contract: Full composition template embeds valid DOM structure and safe zones", () => {
  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Visual Test Composition",
      target_duration_seconds: 6,
      estimated_duration_seconds: 6,
      format: "9:16",
      brand: {
        name: "TestBrand",
        primary_color: "#10B981",
        accent_color: "#6366F1",
        font: "system-ui, sans-serif",
      },
      shorts_config: {
        platform_profile: "instagram_reels",
        caption_style: "kinetic_pop",
        caption_position: "lower_third",
      },
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_reveal",
        suggested_duration_seconds: 6,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        related_features: [],
        claims: [{ claim_id: "c1", text: "Verified Visuals", source_type: "user_brief", source_ref: "b", is_grounded: true }],
        creative_proposal: {
          headline: "Verified Visuals",
          on_screen_text: ["Instant Visual Feedback"],
        },
        caption_cues: [
          { text: "Instant", start: 0.5, end: 1.2, segment_id: "seg-1" },
          { text: "Visual", start: 1.3, end: 2.1, segment_id: "seg-1" },
          { text: "Feedback", start: 2.2, end: 3.5, segment_id: "seg-1" },
        ],
      },
    ],
  };

  const stagedAssetMap = new Map([["ev-1", "assets/evidence/ev-1.png"]]);
  const html = generateHyperframesIndexHtml(storyboard, stagedAssetMap);

  // Check viewport meta and dimensions
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /<meta name="viewport" content="width=1080, height=1920/);
  assert.match(html, /<div id="root" class="has-safe-zone"/);

  // Check safe zone styling
  assert.match(html, /class="scene clip scene-card-app has-safe-zone"/);
  assert.match(html, /phone-stage stage-container/);

  // Check caption presence and word timing keyframes
  assert.match(html, /class="shorts-caption-container caption-style-kinetic_pop caption-pos-lower_third"/);
  assert.match(html, /Instant<\/span>/);
  assert.match(html, /Visual<\/span>/);
  assert.match(html, /Feedback<\/span>/);
  assert.match(html, /@keyframes word-scene-1-seg-1-0/);
});
