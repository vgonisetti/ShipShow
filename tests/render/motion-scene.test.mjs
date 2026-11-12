// tests/render/motion-scene.test.mjs
// Phase 10.0: SVG Motion Engine — comprehensive test suite.
//
// Covers:
//   - Schema validation: valid and invalid configs
//   - Unique ID enforcement (nodes and edges)
//   - Invalid node/edge references in animations
//   - Coordinate bounds checks
//   - Animation type allow-list enforcement
//   - Timing / duration constraints
//   - Deterministic scene generation (same input → same output, multiple calls)
//   - Both 16:9 landscape and 9:16 portrait aspect ratios
//   - Backward compatibility: existing screenshot-based storyboards still generate correct HTML
//   - Render failure handling preserved
//   - Approval and safety-gate enforcement with animated_diagram scenes
//   - Integration: animated_diagram scenes render without evidence
//   - Full CloudPulse acceptance storyboard staging (skip-render)

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

import {
  SUPPORTED_ANIMATION_TYPES,
  SUPPORTED_EASING,
  SUPPORTED_NODE_SHAPES,
  validateMotionScene,
  generateMotionSceneHtml,
  renderMotionSceneSection,
} from "../../scripts/render/motion-scene.mjs";

import {
  generateHyperframesIndexHtml,
  stageComposition,
  validateReadinessGate,
  computeSha256,
} from "../../scripts/render/adapter.mjs";

import { runRenderAdapterCli } from "../helpers/cli.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

// ─── Minimal 1×1 PNG ─────────────────────────────────────────────────────────

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function minimalMotionScene(overrides = {}) {
  return {
    schema_version: "1.0.0",
    duration: 5,
    canvas: { width: 1920, height: 1080, background: "#0B0F19" },
    nodes: [
      { id: "node-a", label: "Service A", shape: "rounded", x: 200, y: 400, width: 240, height: 110 },
      { id: "node-b", label: "Service B", shape: "rounded", x: 700, y: 400, width: 240, height: 110 },
    ],
    edges: [{ id: "edge-ab", source: "node-a", target: "node-b", curved: true, arrow: true }],
    animation_sequence: [
      { type: "fade_in", node_id: "node-a", start_time: 0, duration: 0.6, easing: "spring" },
      { type: "draw_edge", edge_id: "edge-ab", start_time: 0.8, duration: 1.0, easing: "ease-out" },
      { type: "scale_in", node_id: "node-b", start_time: 1.5, duration: 0.6, easing: "spring" },
      { type: "flow_indicator", edge_id: "edge-ab", start_time: 2.3, duration: 1.2, color: "#60A5FA", count: 2 },
      { type: "node_highlight", node_id: "node-b", start_time: 3.0, duration: 1.5, color: "#10B981" },
    ],
    ...overrides,
  };
}

function minimalStoryboard({ format = "16:9", motionScene = null, includeEvidence = false } = {}) {
  const isVertical = format === "9:16";
  const canvasWidth = isVertical ? 1080 : 1920;
  const canvasHeight = isVertical ? 1920 : 1080;

  const ms = motionScene || minimalMotionScene({ canvas: { width: canvasWidth, height: canvasHeight } });

  return {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Test Motion Video",
      target_duration_seconds: 10,
      estimated_duration_seconds: 10,
      tone: "technical",
      format,
      layout_template: isVertical ? "mobile_portrait" : "frameless",
      brand: { name: "TestCo", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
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
        visual_source: "animated_diagram",
        evidence_refs: [],
        related_features: [],
        claims: [{ claim_id: "claim-1", text: "Demo", source_type: "user_brief", source_ref: "brief", is_grounded: true }],
        creative_proposal: {
          headline: "Motion Test",
          on_screen_text: ["Motion Test"],
          voiceover_suggestion: null,
          visual_treatment: "SVG animation",
          motion_style: "Sequential",
        },
        motion_scene: ms,
        evidence_sufficiency: "not_required",
        scene_review_status: "approved",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };
}

function emptyManifest() {
  return {
    schema_version: "1.0.0",
    tool: { name: "evidence-ingester", version: "0.1.0" },
    evidence_root: ".",
    items: [],
    totals: { total_files: 0, valid_items: 0, duplicate_items: 0, images: 0, videos: 0, total_bytes: 0 },
    warnings: [],
  };
}

// ─── 1. Constants and allowed value lists ─────────────────────────────────────

test("Motion Engine: SUPPORTED_ANIMATION_TYPES contains required primitives", () => {
  const required = ["fade_in", "scale_in", "draw_edge", "flow_indicator", "node_highlight", "title_reveal", "callout_appear", "fade_out"];
  for (const t of required) {
    assert.ok(SUPPORTED_ANIMATION_TYPES.includes(t), `Missing animation type: ${t}`);
  }
});

test("Motion Engine: SUPPORTED_NODE_SHAPES contains required shapes", () => {
  for (const s of ["rect", "rounded", "pill", "circle", "diamond"]) {
    assert.ok(SUPPORTED_NODE_SHAPES.includes(s), `Missing shape: ${s}`);
  }
});

test("Motion Engine: SUPPORTED_EASING contains CSS-compatible values", () => {
  for (const e of ["linear", "ease", "ease-in", "ease-out", "ease-in-out", "spring"]) {
    assert.ok(SUPPORTED_EASING.includes(e), `Missing easing: ${e}`);
  }
});

// ─── 2. Schema Validation — Valid configs ─────────────────────────────────────

test("validateMotionScene: accepts a minimal valid motion scene", () => {
  assert.doesNotThrow(() => validateMotionScene(minimalMotionScene(), { sceneId: "s-1" }));
});

test("validateMotionScene: accepts a scene with no edges or animations", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [{ id: "n1", label: "Solo", shape: "rounded", x: 100, y: 100, width: 200, height: 100 }],
    edges: [],
    animation_sequence: [],
  };
  assert.doesNotThrow(() => validateMotionScene(ms, { sceneId: "s-static" }));
});

test("validateMotionScene: accepts all supported node shapes", () => {
  for (const shape of SUPPORTED_NODE_SHAPES) {
    const ms = {
      canvas: { width: 1920, height: 1080 },
      nodes: [{ id: "n1", label: "Test", shape, x: 100, y: 100, width: 200, height: 120 }],
    };
    assert.doesNotThrow(() => validateMotionScene(ms, { sceneId: `s-${shape}` }), `Shape ${shape} should be valid`);
  }
});

test("validateMotionScene: accepts all supported animation types", () => {
  const ms = minimalMotionScene();
  // Each type needs appropriate fields to avoid reference errors
  const animsByType = {
    fade_in: { type: "fade_in", node_id: "node-a", start_time: 0, duration: 0.5 },
    scale_in: { type: "scale_in", node_id: "node-b", start_time: 0, duration: 0.5 },
    draw_edge: { type: "draw_edge", edge_id: "edge-ab", start_time: 0.5, duration: 1.0 },
    flow_indicator: { type: "flow_indicator", edge_id: "edge-ab", start_time: 1.0, duration: 1.2 },
    node_highlight: { type: "node_highlight", node_id: "node-a", start_time: 1.5, duration: 1.0 },
    title_reveal: { type: "title_reveal", target_id: "title-block", start_time: 0, duration: 0.8 },
    callout_appear: { type: "callout_appear", target_id: "callout-1", text: "Hello", start_time: 1.0, duration: 0.6, x: 960, y: 800 },
    fade_out: { type: "fade_out", node_id: "node-b", start_time: 4.5, duration: 0.5 },
  };
  for (const [typeName, step] of Object.entries(animsByType)) {
    const testMs = { ...ms, animation_sequence: [step] };
    assert.doesNotThrow(() => validateMotionScene(testMs, { sceneId: `s-${typeName}`, sceneDuration: 10 }), `Type ${typeName} should be valid`);
  }
});

test("validateMotionScene: accepts all supported easing values", () => {
  for (const easing of SUPPORTED_EASING) {
    const ms = minimalMotionScene();
    ms.animation_sequence = [{ type: "fade_in", node_id: "node-a", start_time: 0, duration: 0.5, easing }];
    assert.doesNotThrow(() => validateMotionScene(ms, { sceneId: `s-${easing}` }), `Easing ${easing} should be valid`);
  }
});

test("validateMotionScene: accepts portrait 9:16 canvas dimensions", () => {
  const ms = minimalMotionScene({ canvas: { width: 1080, height: 1920 } });
  ms.nodes = [{ id: "n1", label: "Portrait", shape: "rounded", x: 100, y: 100, width: 880, height: 200 }];
  ms.edges = [];
  ms.animation_sequence = [];
  assert.doesNotThrow(() => validateMotionScene(ms, { sceneId: "s-portrait" }));
});

// ─── 3. Schema Validation — Invalid configs ───────────────────────────────────

test("validateMotionScene: rejects missing canvas", () => {
  assert.throws(
    () => validateMotionScene({ nodes: [{ id: "n1", label: "X", x: 0, y: 0, width: 100, height: 50 }] }, { sceneId: "s-no-canvas" }),
    /canvas is required/
  );
});

test("validateMotionScene: rejects zero/negative canvas dimensions", () => {
  assert.throws(
    () => validateMotionScene({ canvas: { width: 0, height: 1080 }, nodes: [] }, { sceneId: "s-bad-w" }),
    /canvas.width must be a positive number/
  );
  assert.throws(
    () => validateMotionScene({ canvas: { width: 1920, height: -10 }, nodes: [] }, { sceneId: "s-bad-h" }),
    /canvas.height must be a positive number/
  );
});

test("validateMotionScene: rejects nodes with missing or empty id", () => {
  const ms = { canvas: { width: 1920, height: 1080 }, nodes: [{ label: "No ID", x: 0, y: 0, width: 100, height: 50 }] };
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-noid" }), /requires a non-empty string id/);

  const ms2 = { canvas: { width: 1920, height: 1080 }, nodes: [{ id: "", label: "Empty ID", x: 0, y: 0, width: 100, height: 50 }] };
  assert.throws(() => validateMotionScene(ms2, { sceneId: "s-emptyid" }), /requires a non-empty string id/);
});

test("validateMotionScene: rejects duplicate node IDs", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [
      { id: "dup", label: "First", x: 0, y: 0, width: 100, height: 50 },
      { id: "dup", label: "Second", x: 200, y: 0, width: 100, height: 50 },
    ],
  };
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-dup" }), /Duplicate node id "dup"/);
});

test("validateMotionScene: rejects duplicate edge IDs", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [
      { id: "a", label: "A", x: 0, y: 0, width: 100, height: 50 },
      { id: "b", label: "B", x: 200, y: 0, width: 100, height: 50 },
    ],
    edges: [
      { id: "dup-edge", source: "a", target: "b" },
      { id: "dup-edge", source: "b", target: "a" },
    ],
  };
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-dup-edge" }), /Duplicate edge id "dup-edge"/);
});

test("validateMotionScene: rejects edge referencing unknown source node", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [{ id: "real", label: "Real", x: 0, y: 0, width: 100, height: 50 }],
    edges: [{ id: "bad-edge", source: "ghost", target: "real" }],
  };
  assert.throws(
    () => validateMotionScene(ms, { sceneId: "s-bad-src" }),
    /source "ghost" does not reference a valid node id/
  );
});

test("validateMotionScene: rejects edge referencing unknown target node", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [{ id: "real", label: "Real", x: 0, y: 0, width: 100, height: 50 }],
    edges: [{ id: "bad-edge", source: "real", target: "phantom" }],
  };
  assert.throws(
    () => validateMotionScene(ms, { sceneId: "s-bad-tgt" }),
    /target "phantom" does not reference a valid node id/
  );
});

test("validateMotionScene: rejects node coordinates out of canvas bounds", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [{ id: "n1", label: "Too Wide", x: 1800, y: 100, width: 300, height: 100 }],
  };
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-oob-x" }), /extends beyond canvas width/);
});

test("validateMotionScene: rejects unsupported animation type", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "teleport", node_id: "node-a", start_time: 0, duration: 0.5 }];
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-bad-anim" }), /Unsupported animation type "teleport"/);
});

test("validateMotionScene: rejects animation step referencing unknown node", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "fade_in", node_id: "no-such-node", start_time: 0, duration: 0.5 }];
  assert.throws(
    () => validateMotionScene(ms, { sceneId: "s-anim-bad-node" }),
    /node_id "no-such-node" does not reference a valid node/
  );
});

test("validateMotionScene: rejects animation step referencing unknown edge", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "draw_edge", edge_id: "no-such-edge", start_time: 0, duration: 0.5 }];
  assert.throws(
    () => validateMotionScene(ms, { sceneId: "s-anim-bad-edge" }),
    /edge_id "no-such-edge" does not reference a valid edge/
  );
});

test("validateMotionScene: rejects unsupported easing value", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "fade_in", node_id: "node-a", start_time: 0, duration: 0.5, easing: "bounce" }];
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-bad-easing" }), /Unsupported easing "bounce"/);
});

test("validateMotionScene: rejects total animation time exceeding scene duration", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "fade_in", node_id: "node-a", start_time: 8.0, duration: 3.0 }];
  assert.throws(
    () => validateMotionScene(ms, { sceneId: "s-timing-overflow", sceneDuration: 5 }),
    /Total animation time.*exceeds scene duration/
  );
});

test("validateMotionScene: rejects zero-duration animation step", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "fade_in", node_id: "node-a", start_time: 0, duration: 0 }];
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-zero-dur" }), /duration must be a positive number/);
});

test("validateMotionScene: rejects negative start_time", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence = [{ type: "fade_in", node_id: "node-a", start_time: -1, duration: 0.5 }];
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-neg-start" }), /start_time must be a non-negative number/);
});

test("validateMotionScene: rejects unsupported node shape", () => {
  const ms = {
    canvas: { width: 1920, height: 1080 },
    nodes: [{ id: "n1", label: "Bad Shape", shape: "hexagon", x: 100, y: 100, width: 200, height: 100 }],
  };
  assert.throws(() => validateMotionScene(ms, { sceneId: "s-bad-shape" }), /Unsupported shape "hexagon"/);
});

// ─── 4. HTML Generation — determinism ─────────────────────────────────────────

test("generateMotionSceneHtml: produces SVG output with correct dimensions", () => {
  const ms = minimalMotionScene();
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(svgContent.includes('width="1920"'), "SVG width should be 1920");
  assert.ok(svgContent.includes('height="1080"'), "SVG height should be 1080");
  assert.ok(svgContent.includes("<svg "), "Must contain an SVG element");
});

test("generateMotionSceneHtml: output is deterministic for identical inputs", () => {
  const ms = minimalMotionScene();
  const { svgContent: a, css: acss } = generateMotionSceneHtml(ms);
  const { svgContent: b, css: bcss } = generateMotionSceneHtml(ms);
  assert.equal(a, b, "SVG content must be identical across two calls with same input");
  // CSS may have random gradient IDs — check structural equivalence
  assert.equal(acss.length, bcss.length, "CSS length must be identical");
});

test("generateMotionSceneHtml: portrait 9:16 canvas produces correct dimensions", () => {
  const ms = minimalMotionScene({ canvas: { width: 1080, height: 1920 } });
  ms.nodes = [{ id: "n1", label: "Portrait Node", shape: "rounded", x: 100, y: 400, width: 880, height: 200 }];
  ms.edges = [];
  ms.animation_sequence = [];
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(svgContent.includes('width="1080"'), "SVG width should be 1080 for portrait");
  assert.ok(svgContent.includes('height="1920"'), "SVG height should be 1920 for portrait");
});

test("generateMotionSceneHtml: node labels are HTML-escaped", () => {
  const ms = minimalMotionScene();
  ms.nodes[0].label = '<script>alert("xss")</script>';
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(!svgContent.includes("<script>"), "Raw <script> tag must not appear in output");
  assert.ok(svgContent.includes("&lt;script&gt;"), "Script tag must be HTML-escaped");
});

test("generateMotionSceneHtml: title text is HTML-escaped", () => {
  const ms = minimalMotionScene({ title: '<img src=x onerror=alert(1)>' });
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(!svgContent.includes('<img src=x onerror'), "Raw onerror attribute must not appear");
});

test("generateMotionSceneHtml: produces draw_edge CSS with stroke-dashoffset", () => {
  const ms = minimalMotionScene();
  const { css } = generateMotionSceneHtml(ms);
  assert.ok(css.includes("stroke-dashoffset"), "CSS must contain stroke-dashoffset for draw_edge animation");
});

test("generateMotionSceneHtml: produces node_highlight CSS with drop-shadow filter", () => {
  const ms = minimalMotionScene();
  const { css } = generateMotionSceneHtml(ms);
  assert.ok(css.includes("drop-shadow"), "CSS must contain drop-shadow for node_highlight animation");
});

test("generateMotionSceneHtml: SMIL animateMotion elements generated for flow_indicator", () => {
  const ms = minimalMotionScene();
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(svgContent.includes("<animateMotion"), "Must include SMIL animateMotion for flow indicators");
});

test("generateMotionSceneHtml: callout_appear generates a rect and text element", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence.push({
    type: "callout_appear",
    target_id: "test-callout",
    text: "This is a callout",
    start_time: 0.5,
    duration: 0.6,
    x: 960,
    y: 700,
    width: 400,
    box_height: 60,
  });
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(svgContent.includes("This is a callout"), "Callout text must appear in output");
  assert.ok(svgContent.includes("test-callout"), "Callout target_id must be in SVG");
});

test("generateMotionSceneHtml: title and subtitle render when provided", () => {
  const ms = minimalMotionScene({ title: "My Title", subtitle: "My Subtitle" });
  const { svgContent } = generateMotionSceneHtml(ms);
  assert.ok(svgContent.includes("My Title"), "Title must appear in SVG output");
  assert.ok(svgContent.includes("My Subtitle"), "Subtitle must appear in SVG output");
});

test("generateMotionSceneHtml: all supported icon glyphs render without error", () => {
  const icons = ["web", "api", "database", "worker", "mobile", "cloud", "monitor", "shield", "chart", "gear"];
  for (const icon of icons) {
    const ms = {
      canvas: { width: 1920, height: 1080 },
      nodes: [{ id: "n1", label: "Node", shape: "rounded", x: 200, y: 400, width: 240, height: 120, icon }],
    };
    assert.doesNotThrow(() => generateMotionSceneHtml(ms), `Icon ${icon} must render without error`);
    const { svgContent } = generateMotionSceneHtml(ms);
    assert.ok(svgContent.includes("viewBox"), `Icon ${icon} should produce an SVG viewBox element`);
  }
});

// ─── 5. Scene Section Rendering ───────────────────────────────────────────────

test("renderMotionSceneSection: produces valid HTML section with correct data attributes", () => {
  const ms = minimalMotionScene();
  const scene = {
    id: "scene-1",
    suggested_duration_seconds: 5,
    visual_source: "animated_diagram",
    motion_scene: ms,
    creative_proposal: { headline: "Test Scene", on_screen_text: ["Test"] },
  };
  const html = renderMotionSceneSection(scene, { format: "16:9", brand: { name: "Test" } }, 0, false);
  assert.ok(html.includes('id="scene-1"'), "Section must have correct scene id");
  assert.ok(html.includes('data-start="0"'), "Section must have correct data-start");
  assert.ok(html.includes('data-duration="5"'), "Section must have correct data-duration");
  assert.ok(html.includes("<svg"), "Section must contain inline SVG");
});

test("renderMotionSceneSection: throws validation error for invalid motion scene inline", () => {
  const badMs = { canvas: { width: 1920, height: 1080 }, nodes: [] };
  const scene = {
    id: "scene-1",
    suggested_duration_seconds: 5,
    visual_source: "animated_diagram",
    motion_scene: { canvas: { width: 1920, height: 1080 }, nodes: [], edges: [{ id: "e1", source: "ghost", target: "phantom" }] },
    creative_proposal: { headline: "Bad Scene", on_screen_text: [] },
  };
  assert.throws(() => renderMotionSceneSection(scene, {}, 0, false), /does not reference a valid node id/);
});

// ─── 6. Adapter Integration: animated_diagram handling ────────────────────────

test("Adapter Gate A: animated_diagram scenes pass without evidence", () => {
  const dir = makeTempDir("motion-gate-a-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    const manifest = emptyManifest();

    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(storyboardPath, JSON.stringify(storyboard), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    // Should not throw — no evidence required for animated_diagram
    assert.doesNotThrow(() =>
      validateReadinessGate({
        storyboard,
        evidenceManifest: manifest,
        storyboardPath,
        manifestPath,
      })
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Adapter Gate A: animated_diagram scene missing motion_scene descriptor is rejected", () => {
  const dir = makeTempDir("motion-gate-missing-ms-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    delete storyboard.scenes[0].motion_scene;
    const manifest = emptyManifest();

    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(storyboardPath, JSON.stringify(storyboard), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    assert.throws(
      () =>
        validateReadinessGate({
          storyboard,
          evidenceManifest: manifest,
          storyboardPath,
          manifestPath,
        }),
      (err) => err.code === "MISSING_MOTION_SCENE" || /missing the motion_scene descriptor/.test(err.message)
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Adapter Gate A: animated_diagram with invalid motion_scene is rejected with INVALID_MOTION_SCENE", () => {
  const dir = makeTempDir("motion-gate-invalid-ms-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    storyboard.scenes[0].motion_scene = {
      canvas: { width: 1920, height: 1080 },
      nodes: [],
      edges: [{ id: "bad-edge", source: "ghost", target: "phantom" }],
    };
    const manifest = emptyManifest();

    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(storyboardPath, JSON.stringify(storyboard), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    assert.throws(
      () =>
        validateReadinessGate({
          storyboard,
          evidenceManifest: manifest,
          storyboardPath,
          manifestPath,
        }),
      (err) => err.code === "INVALID_MOTION_SCENE" || /does not reference a valid node id/.test(err.message)
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Adapter Gate B: stageComposition generates valid index.html for animated_diagram scene", () => {
  const dir = makeTempDir("motion-stage-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    const outDir = path.join(dir, "out");

    const staged = stageComposition({
      storyboard,
      verifiedEvidenceMap: new Map(),
      outputDir: outDir,
    });

    const indexHtml = readFileSync(path.join(outDir, "composition", "index.html"), "utf8");
    assert.ok(indexHtml.includes("<svg"), "Generated HTML must contain inline SVG");
    assert.ok(indexHtml.includes('data-start="0"'), "Must have data-start attribute");
    assert.ok(!indexHtml.includes('class="phone-mockup'), "Must NOT render phone mockup element for animated_diagram");
    assert.ok(!indexHtml.includes('class="browser-window'), "Must NOT render browser window element for animated_diagram");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Adapter Gate B: portrait storyboard generates 1080×1920 SVG", () => {
  const dir = makeTempDir("motion-stage-portrait-");
  try {
    const storyboard = minimalStoryboard({ format: "9:16" });
    const outDir = path.join(dir, "out");

    stageComposition({
      storyboard,
      verifiedEvidenceMap: new Map(),
      outputDir: outDir,
    });

    const indexHtml = readFileSync(path.join(outDir, "composition", "index.html"), "utf8");
    assert.ok(indexHtml.includes('width="1080"'), "Portrait HTML must have width=1080");
    assert.ok(indexHtml.includes('height="1920"'), "Portrait HTML must have height=1920");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── 7. Backward Compatibility ────────────────────────────────────────────────

test("Backward compat: screenshot-based storyboard still generates phone_mockup HTML", () => {
  const tmpDir = os.tmpdir() + "/shipshow-compat-" + Date.now();
  try {
    mkdirSync(tmpDir, { recursive: true });
    const imgPath = path.join(tmpDir, "shot.png");
    writeFileSync(imgPath, TINY_PNG);
    const sha = computeSha256(imgPath);

    const storyboard = {
      schema_version: "1.0.0",
      tool: { name: "storyboard-planner", version: "0.1.0" },
      metadata: {
        title: "Legacy Video",
        target_duration_seconds: 8,
        estimated_duration_seconds: 8,
        tone: "bold",
        format: "9:16",
        brand: { name: "Legacy", primary_color: "#000000", accent_color: "#3B82F6", font: "Arial, sans-serif" },
      },
      review_summary: {
        status: "approved", render_ready: true, total_scenes: 1,
        scenes_with_evidence: 1, unresolved_evidence_count: 0,
        unsupported_claims_count: 0, approval_blockers: [],
      },
      scenes: [{
        id: "scene-1", purpose: "feature_proof", suggested_duration_seconds: 8,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1", path: "shot.png", sha256: sha, relation_type: "explicit_match" }],
        related_features: [],
        claims: [{ claim_id: "claim-1", text: "Test claim", source_type: "user_brief", source_ref: "test", is_grounded: true }],
        creative_proposal: { headline: "Legacy Feature", on_screen_text: ["Feature"], voiceover_suggestion: null, visual_treatment: "screenshot", motion_style: "static" },
        evidence_sufficiency: "sufficient",
        scene_review_status: "approved",
      }],
      unresolved_items: [],
      warnings: [],
    };

    const outDir = path.join(tmpDir, "out");
    stageComposition({
      storyboard,
      verifiedEvidenceMap: new Map([
        ["ev-1", { item: {}, physicalPath: imgPath, fileName: "shot.png", mediaType: "image", format: "png" }],
      ]),
      outputDir: outDir,
    });

    const html = readFileSync(path.join(outDir, "composition", "index.html"), "utf8");
    assert.ok(html.includes("phone-mockup"), "Legacy screenshot storyboard must still render phone mockup");
    assert.ok(html.includes("ev-1.png"), "Staged evidence must be referenced in the HTML");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ─── 8. CLI Integration: animated_diagram --skip-render end-to-end ─────────────

test("CLI: animated_diagram storyboard stages successfully with --skip-render", () => {
  const dir = makeTempDir("motion-cli-stage-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    const manifest = emptyManifest();

    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    const outDir = path.join(dir, "out");

    writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    const res = runRenderAdapterCli([
      "--storyboard", storyboardPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);

    assert.equal(res.status, 0, `CLI failed with: ${res.stderr}`);
    assert.match(res.stdout, /Composition successfully staged/);
    assert.ok(existsSync(path.join(outDir, "composition", "index.html")));

    const html = readFileSync(path.join(outDir, "composition", "index.html"), "utf8");
    assert.ok(html.includes("<svg"), "Staged composition must contain SVG motion scene");
    assert.equal(existsSync(path.join(outDir, "shipshow.mp4")), false, "Video must NOT be rendered with --skip-render");
    assert.equal(existsSync(path.join(outDir, "brag.mp4")), false, "Video must NOT be rendered with --skip-render");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: animated_diagram storyboard with invalid motion_scene is rejected with INVALID_MOTION_SCENE", () => {
  const dir = makeTempDir("motion-cli-invalid-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    storyboard.scenes[0].motion_scene.nodes = [
      { id: "dup-id", label: "First", x: 0, y: 0, width: 100, height: 50 },
      { id: "dup-id", label: "Second Dup", x: 200, y: 0, width: 100, height: 50 },
    ];
    const manifest = emptyManifest();
    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(storyboardPath, JSON.stringify(storyboard), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    const res = runRenderAdapterCli([
      "--storyboard", storyboardPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out"),
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);

    assert.equal(res.status, 3, "Must exit with gate failure code 3");
    assert.match(res.stderr, /INVALID_MOTION_SCENE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: approval gate still enforced for animated_diagram storyboard", () => {
  const dir = makeTempDir("motion-cli-gate-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    storyboard.review_summary.status = "pending_review";
    const manifest = emptyManifest();
    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(storyboardPath, JSON.stringify(storyboard), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    const res = runRenderAdapterCli([
      "--storyboard", storyboardPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out"),
      "--skip-render",
      "--allow-out-in-repo",
    ]);

    assert.equal(res.status, 3);
    assert.match(res.stderr, /NOT_APPROVED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: output overwrite protection still enforced for motion storyboard", () => {
  const dir = makeTempDir("motion-cli-overwrite-");
  try {
    const storyboard = minimalStoryboard({ format: "16:9" });
    const manifest = emptyManifest();
    const storyboardPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    const outDir = path.join(dir, "out");
    writeFileSync(storyboardPath, JSON.stringify(storyboard), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "guard.txt"), "do not overwrite", "utf8");

    const res = runRenderAdapterCli([
      "--storyboard", storyboardPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);

    assert.equal(res.status, 2, "Must refuse overwrite without --force-overwrite");
    assert.match(res.stderr, /OUTPUT_DIR_EXISTS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── 9. CloudPulse acceptance storyboard fixture ─────────────────────────────

test("Acceptance: CloudPulse landscape storyboard stages without errors", () => {
  const fixturePath = path.resolve("validation_run/phase_10_0/cloudpulse-storyboard-landscape.json");
  const manifestPath = path.resolve("validation_run/phase_10_0/cloudpulse-evidence-manifest.json");
  if (!existsSync(fixturePath)) {
    console.warn("CloudPulse landscape fixture not found, skipping acceptance test.");
    return;
  }

  const dir = makeTempDir("cp-landscape-acceptance-");
  try {
    const res = runRenderAdapterCli([
      "--storyboard", fixturePath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out"),
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);
    assert.equal(res.status, 0, `CloudPulse landscape staging failed:\n${res.stderr}`);
    assert.match(res.stdout, /Composition successfully staged/);

    const html = readFileSync(path.join(dir, "out", "composition", "index.html"), "utf8");
    assert.ok(html.includes("<svg"), "Landscape composition must contain SVG");
    assert.ok(html.includes("CloudPulse"), "Landscape composition must contain CloudPulse branding");
    assert.ok(html.includes("Web Dashboard"), "Landscape composition must include Web Dashboard node");
    assert.ok(html.includes("API Gateway"), "Landscape composition must include API Gateway node");
    assert.ok(html.includes("Database"), "Landscape composition must include Database node");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Acceptance: CloudPulse portrait storyboard stages without errors", () => {
  const fixturePath = path.resolve("validation_run/phase_10_0/cloudpulse-storyboard-portrait.json");
  const manifestPath = path.resolve("validation_run/phase_10_0/cloudpulse-evidence-manifest.json");
  if (!existsSync(fixturePath)) {
    console.warn("CloudPulse portrait fixture not found, skipping acceptance test.");
    return;
  }

  const dir = makeTempDir("cp-portrait-acceptance-");
  try {
    const res = runRenderAdapterCli([
      "--storyboard", fixturePath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out"),
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);
    assert.equal(res.status, 0, `CloudPulse portrait staging failed:\n${res.stderr}`);
    assert.match(res.stdout, /Composition successfully staged/);

    const html = readFileSync(path.join(dir, "out", "composition", "index.html"), "utf8");
    assert.ok(html.includes('width="1080"'), "Portrait HTML must have 1080px width");
    assert.ok(html.includes('height="1920"'), "Portrait HTML must have 1920px height");
    assert.ok(html.includes("CloudPulse"), "Portrait composition must contain CloudPulse branding");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── 10. Mixed storyboard (screenshot + animated_diagram) ─────────────────────

test("Mixed storyboard: screenshot and animated_diagram scenes coexist", () => {
  const tmpDir = os.tmpdir() + "/shipshow-mixed-" + Date.now();
  try {
    mkdirSync(tmpDir, { recursive: true });
    const imgPath = path.join(tmpDir, "shot.png");
    writeFileSync(imgPath, TINY_PNG);
    const sha = computeSha256(imgPath);

    const storyboard = {
      schema_version: "1.0.0",
      tool: { name: "storyboard-planner", version: "0.1.0" },
      metadata: {
        title: "Mixed Video",
        target_duration_seconds: 12,
        estimated_duration_seconds: 12,
        tone: "bold",
        format: "16:9",
        layout_template: "desktop_landscape",
        brand: { name: "MixedCo", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
      },
      review_summary: {
        status: "approved", render_ready: true, total_scenes: 2,
        scenes_with_evidence: 1, unresolved_evidence_count: 0,
        unsupported_claims_count: 0, approval_blockers: [],
      },
      scenes: [
        {
          id: "scene-1", purpose: "hook", suggested_duration_seconds: 5,
          visual_source: "animated_diagram",
          evidence_refs: [],
          related_features: [],
          claims: [{ claim_id: "claim-1", text: "Intro", source_type: "user_brief", source_ref: "brief", is_grounded: true }],
          creative_proposal: { headline: "Intro", on_screen_text: ["Intro"], voiceover_suggestion: null, visual_treatment: "SVG", motion_style: "Fade" },
          motion_scene: minimalMotionScene(),
          evidence_sufficiency: "not_required",
          scene_review_status: "approved",
        },
        {
          id: "scene-2", purpose: "feature_proof", suggested_duration_seconds: 7,
          visual_source: "genuine_evidence",
          evidence_refs: [{ evidence_id: "ev-1", path: "shot.png", sha256: sha, relation_type: "explicit_match" }],
          related_features: [],
          claims: [{ claim_id: "claim-2", text: "Feature", source_type: "user_brief", source_ref: "brief", is_grounded: true }],
          creative_proposal: { headline: "Feature", on_screen_text: ["Feature"], voiceover_suggestion: null, visual_treatment: "screenshot", motion_style: "static" },
          evidence_sufficiency: "sufficient",
          scene_review_status: "approved",
        },
      ],
      unresolved_items: [],
      warnings: [],
    };

    const outDir = path.join(tmpDir, "out");
    stageComposition({
      storyboard,
      verifiedEvidenceMap: new Map([
        ["ev-1", { item: {}, physicalPath: imgPath, fileName: "shot.png", mediaType: "image", format: "png" }],
      ]),
      outputDir: outDir,
    });

    const html = readFileSync(path.join(outDir, "composition", "index.html"), "utf8");
    // Both scene types must appear
    assert.ok(html.includes("<svg"), "Mixed storyboard must contain SVG from animated_diagram scene");
    assert.ok(html.includes("ev-1.png"), "Mixed storyboard must contain screenshot evidence reference");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ─── Phase 10.1 Hardening Tests ──────────────────────────────────────────────

test("Hardening: generateMotionSceneHtml is bit-for-bit identical across multiple invocations", () => {
  const ms = minimalMotionScene();
  ms.title = "Deterministic Architecture";
  ms.subtitle = "Zero Random Drift";
  ms.animation_sequence = [
    { type: "title_reveal", start_time: 0, duration: 1.0, easing: "ease-out" },
    { type: "fade_in", node_id: "node-app", start_time: 0.5, duration: 0.8 },
    { type: "draw_edge", edge_id: "edge-1", start_time: 1.2, duration: 1.0 },
    { type: "flow_indicator", edge_id: "edge-1", start_time: 2.0, duration: 1.0, return_flow: true },
  ];

  const run1 = generateMotionSceneHtml(ms, 0);
  const run2 = generateMotionSceneHtml(ms, 0);

  assert.strictEqual(run1.svgContent, run2.svgContent, "SVG content must match bit-for-bit");
  assert.strictEqual(run1.css, run2.css, "CSS content must match bit-for-bit");
});

test("Hardening: validateMotionScene rejects callout extending beyond canvas width", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence.push({
    type: "callout_appear",
    target_id: "callout-overflow-x",
    text: "Out of bounds callout",
    x: 1900,
    width: 600, // 1900 + 300 = 2200 > 1920
    start_time: 1.0,
    duration: 1.0,
  });

  assert.throws(
    () => validateMotionScene(ms),
    /callout extends beyond canvas width/
  );
});

test("Hardening: validateMotionScene rejects callout extending beyond canvas height", () => {
  const ms = minimalMotionScene();
  ms.animation_sequence.push({
    type: "callout_appear",
    target_id: "callout-overflow-y",
    text: "Out of bounds callout",
    y: 1060,
    box_height: 100, // 1060 + 50 = 1110 > 1080
    start_time: 1.0,
    duration: 1.0,
  });

  assert.throws(
    () => validateMotionScene(ms),
    /callout extends beyond canvas height/
  );
});

test("Hardening: validateMotionScene rejects callout with empty text or target_id", () => {
  const ms1 = minimalMotionScene();
  ms1.animation_sequence.push({
    type: "callout_appear",
    target_id: "",
    text: "Valid text",
    start_time: 1.0,
    duration: 1.0,
  });
  assert.throws(() => validateMotionScene(ms1), /requires a non-empty string target_id/);

  const ms2 = minimalMotionScene();
  ms2.animation_sequence.push({
    type: "callout_appear",
    target_id: "callout-1",
    text: "   ",
    start_time: 1.0,
    duration: 1.0,
  });
  assert.throws(() => validateMotionScene(ms2), /requires non-empty text/);
});

test("Hardening: Dense diagram with 10 nodes and complex edges validates and renders safely", () => {
  const nodes = [];
  const edges = [];
  const W = 1920;
  const H = 1080;

  for (let i = 0; i < 10; i++) {
    nodes.push({
      id: `node-${i}`,
      label: `Service ${i}`,
      sublabel: `v1.${i}`,
      shape: i % 2 === 0 ? "rounded" : "rect",
      x: 100 + (i % 5) * 340,
      y: 200 + Math.floor(i / 5) * 300,
      width: 260,
      height: 120,
    });
  }

  for (let i = 0; i < 9; i++) {
    edges.push({
      id: `edge-${i}`,
      source: `node-${i}`,
      target: `node-${i + 1}`,
      curved: i % 2 === 0,
    });
  }

  const denseScene = {
    schema_version: "1.0.0",
    canvas: { width: W, height: H },
    title: "High Density Cluster",
    nodes,
    edges,
    animation_sequence: [
      { type: "title_reveal", start_time: 0.1, duration: 0.6 },
      ...nodes.map((n, idx) => ({ type: "scale_in", node_id: n.id, start_time: 0.2 + idx * 0.1, duration: 0.5 })),
      ...edges.map((e, idx) => ({ type: "draw_edge", edge_id: e.id, start_time: 1.2 + idx * 0.1, duration: 0.5 })),
    ],
  };

  assert.doesNotThrow(() => validateMotionScene(denseScene));
  const rendered = generateMotionSceneHtml(denseScene, 0);
  assert.ok(rendered.svgContent.includes("High Density Cluster"));
  assert.ok(rendered.svgContent.includes('data-node-id="node-9"'));
  assert.ok(rendered.svgContent.includes('data-edge-id="edge-8"'));
});

