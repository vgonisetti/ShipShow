// scripts/render/motion-scene.mjs
// Reusable SVG Motion Engine for ShipShow Phase 10.0
//
// Generates self-contained, deterministic SVG/HTML animation scenes from
// structured declarative data. No external network calls, no external fonts,
// no external graphics engines.
//
// Supported primitives:
//   - Nodes (rectangles, rounded boxes) with labels and optional icon glyphs.
//   - Directed edges with arrowheads and curved/straight paths.
//   - Animated line drawing (stroke-dashoffset) on edges.
//   - Moving data-flow indicators (circles traveling along paths).
//   - Sequential node highlight / illuminate.
//   - Staggered appearance (fade + scale).
//   - Title, subtitle, and callout text blocks.
//   - Configurable theme: colors, typography, background.
//   - Deterministic timing from scene duration alone.

import { escapeHtml } from "./adapter.mjs";

// ─── Constants ───────────────────────────────────────────────────────────────

export const MOTION_SCHEMA_VERSION = "1.0.0";

export const SUPPORTED_NODE_SHAPES = Object.freeze(["rect", "rounded", "pill", "circle", "diamond"]);
export const SUPPORTED_ANIMATION_TYPES = Object.freeze([
  "fade_in",
  "scale_in",
  "draw_edge",
  "flow_indicator",
  "node_highlight",
  "title_reveal",
  "callout_appear",
  "fade_out",
]);
export const SUPPORTED_EASING = Object.freeze(["linear", "ease", "ease-in", "ease-out", "ease-in-out", "spring"]);

const DEFAULT_THEME = {
  background: "#0B0F19",
  surface: "#111827",
  surface2: "#1F2937",
  border: "rgba(255,255,255,0.12)",
  text_primary: "#F8FAFC",
  text_secondary: "#94A3B8",
  accent: "#3B82F6",
  accent2: "#10B981",
  accent3: "#8B5CF6",
  node_fill: "#1E293B",
  node_stroke: "rgba(59,130,246,0.4)",
  edge_stroke: "rgba(100,130,180,0.55)",
  flow_fill: "#60A5FA",
  font_family: "Inter, system-ui, sans-serif",
  font_size_title: 64,
  font_size_subtitle: 28,
  font_size_node_label: 22,
  font_size_callout: 20,
};

// ─── Validation ───────────────────────────────────────────────────────────────

/**
 * Validates a motion scene descriptor.
 * Throws Error with actionable message on any violation.
 *
 * @param {object} motionScene - The motion_scene descriptor from the storyboard scene.
 * @param {object} [opts]
 * @param {string} [opts.sceneId] - Scene ID for error messages.
 * @param {number} [opts.sceneDuration] - Parent scene duration for timing checks.
 */
export function validateMotionScene(motionScene, { sceneId = "unknown", sceneDuration = null } = {}) {
  if (!motionScene || typeof motionScene !== "object") {
    throw new Error(`Motion scene "${sceneId}": motion_scene must be an object.`);
  }

  // Canvas
  const canvas = motionScene.canvas;
  if (!canvas || typeof canvas !== "object") {
    throw new Error(`Motion scene "${sceneId}": motion_scene.canvas is required.`);
  }
  if (typeof canvas.width !== "number" || canvas.width <= 0) {
    throw new Error(`Motion scene "${sceneId}": canvas.width must be a positive number.`);
  }
  if (typeof canvas.height !== "number" || canvas.height <= 0) {
    throw new Error(`Motion scene "${sceneId}": canvas.height must be a positive number.`);
  }

  // Nodes
  const nodeIds = new Set();
  if (!Array.isArray(motionScene.nodes)) {
    throw new Error(`Motion scene "${sceneId}": motion_scene.nodes must be an array.`);
  }
  for (const node of motionScene.nodes) {
    if (!node.id || typeof node.id !== "string" || node.id.trim() === "") {
      throw new Error(`Motion scene "${sceneId}": Each node requires a non-empty string id.`);
    }
    if (nodeIds.has(node.id)) {
      throw new Error(`Motion scene "${sceneId}": Duplicate node id "${node.id}".`);
    }
    nodeIds.add(node.id);

    if (!node.label || typeof node.label !== "string") {
      throw new Error(`Motion scene "${sceneId}", node "${node.id}": label is required.`);
    }
    if (node.shape && !SUPPORTED_NODE_SHAPES.includes(node.shape)) {
      throw new Error(
        `Motion scene "${sceneId}", node "${node.id}": Unsupported shape "${node.shape}". Supported: ${SUPPORTED_NODE_SHAPES.join(", ")}.`
      );
    }
    if (typeof node.x !== "number" || typeof node.y !== "number") {
      throw new Error(`Motion scene "${sceneId}", node "${node.id}": x and y coordinates are required numbers.`);
    }
    if (typeof node.width !== "number" || node.width <= 0) {
      throw new Error(`Motion scene "${sceneId}", node "${node.id}": width must be a positive number.`);
    }
    if (typeof node.height !== "number" || node.height <= 0) {
      throw new Error(`Motion scene "${sceneId}", node "${node.id}": height must be a positive number.`);
    }
    // Coordinate bounds check
    if (node.x < 0 || node.y < 0) {
      throw new Error(`Motion scene "${sceneId}", node "${node.id}": x and y must be non-negative.`);
    }
    if (node.x + node.width > canvas.width + 10) {
      throw new Error(
        `Motion scene "${sceneId}", node "${node.id}": node extends beyond canvas width (${node.x + node.width} > ${canvas.width}).`
      );
    }
    if (node.y + node.height > canvas.height + 10) {
      throw new Error(
        `Motion scene "${sceneId}", node "${node.id}": node extends beyond canvas height (${node.y + node.height} > ${canvas.height}).`
      );
    }
  }

  // Edges
  if (Array.isArray(motionScene.edges)) {
    const edgeIds = new Set();
    for (const edge of motionScene.edges) {
      if (!edge.id || typeof edge.id !== "string") {
        throw new Error(`Motion scene "${sceneId}": Each edge requires a non-empty string id.`);
      }
      if (edgeIds.has(edge.id)) {
        throw new Error(`Motion scene "${sceneId}": Duplicate edge id "${edge.id}".`);
      }
      edgeIds.add(edge.id);

      if (!edge.source || !nodeIds.has(edge.source)) {
        throw new Error(
          `Motion scene "${sceneId}", edge "${edge.id}": source "${edge.source}" does not reference a valid node id.`
        );
      }
      if (!edge.target || !nodeIds.has(edge.target)) {
        throw new Error(
          `Motion scene "${sceneId}", edge "${edge.id}": target "${edge.target}" does not reference a valid node id.`
        );
      }
    }
  }

  // Animation sequence
  if (Array.isArray(motionScene.animation_sequence)) {
    let totalTime = 0;
    for (const step of motionScene.animation_sequence) {
      if (!step.type || !SUPPORTED_ANIMATION_TYPES.includes(step.type)) {
        throw new Error(
          `Motion scene "${sceneId}": Unsupported animation type "${step.type}". Supported: ${SUPPORTED_ANIMATION_TYPES.join(", ")}.`
        );
      }
      if (typeof step.start_time !== "number" || step.start_time < 0) {
        throw new Error(`Motion scene "${sceneId}", animation step type "${step.type}": start_time must be a non-negative number.`);
      }
      if (typeof step.duration !== "number" || step.duration <= 0) {
        throw new Error(`Motion scene "${sceneId}", animation step type "${step.type}": duration must be a positive number.`);
      }
      if (step.easing && !SUPPORTED_EASING.includes(step.easing)) {
        throw new Error(
          `Motion scene "${sceneId}", animation step type "${step.type}": Unsupported easing "${step.easing}". Supported: ${SUPPORTED_EASING.join(", ")}.`
        );
      }
      // Validate target references
      if (step.node_id && !nodeIds.has(step.node_id)) {
        throw new Error(
          `Motion scene "${sceneId}", animation step type "${step.type}": node_id "${step.node_id}" does not reference a valid node.`
        );
      }
      if (step.edge_id) {
        const edgeIds = new Set((motionScene.edges || []).map((e) => e.id));
        if (!edgeIds.has(step.edge_id)) {
          throw new Error(
            `Motion scene "${sceneId}", animation step type "${step.type}": edge_id "${step.edge_id}" does not reference a valid edge.`
          );
        }
      }
      // Validate callout bounds if type is callout_appear
      if (step.type === "callout_appear") {
        if (!step.target_id || typeof step.target_id !== "string" || step.target_id.trim() === "") {
          throw new Error(`Motion scene "${sceneId}", animation step type "callout_appear": requires a non-empty string target_id.`);
        }
        if (typeof step.text !== "string" || step.text.trim() === "") {
          throw new Error(`Motion scene "${sceneId}", animation step type "callout_appear": requires non-empty text.`);
        }
        const calloutX = step.x !== undefined ? step.x : canvas.width / 2;
        const calloutY = step.y !== undefined ? step.y : canvas.height - 100;
        const calloutW = step.width !== undefined ? step.width : Math.min(canvas.width * 0.7, 800);
        const calloutH = step.box_height !== undefined ? step.box_height : 70;
        if (calloutX - calloutW / 2 < 0 || calloutX + calloutW / 2 > canvas.width + 10) {
          throw new Error(`Motion scene "${sceneId}", callout "${step.target_id}": callout extends beyond canvas width.`);
        }
        if (calloutY - calloutH / 2 < 0 || calloutY + calloutH / 2 > canvas.height + 10) {
          throw new Error(`Motion scene "${sceneId}", callout "${step.target_id}": callout extends beyond canvas height.`);
        }
      }

      totalTime = Math.max(totalTime, step.start_time + step.duration);
    }

    // Check total animation time vs scene duration
    if (sceneDuration !== null && totalTime > sceneDuration + 0.5) {
      throw new Error(
        `Motion scene "${sceneId}": Total animation time (${totalTime.toFixed(2)}s) exceeds scene duration (${sceneDuration}s). Shorten animations or increase scene duration.`
      );
    }
  }

  // Duration field
  if (motionScene.duration !== undefined) {
    if (typeof motionScene.duration !== "number" || motionScene.duration <= 0) {
      throw new Error(`Motion scene "${sceneId}": motion_scene.duration must be a positive number.`);
    }
    if (sceneDuration !== null && motionScene.duration > sceneDuration + 0.1) {
      throw new Error(
        `Motion scene "${sceneId}": motion_scene.duration (${motionScene.duration}s) exceeds scene duration (${sceneDuration}s).`
      );
    }
  }
}

// ─── Geometry Helpers ─────────────────────────────────────────────────────────

/**
 * Returns the center point of a node.
 */
function nodeCenter(node) {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
}

/**
 * Returns the nearest edge connection point from source node to target node.
 */
function nodeEdgePoint(node, towardX, towardY) {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const dx = towardX - cx;
  const dy = towardY - cy;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX === 0 && absY === 0) return { x: cx, y: cy };

  const hw = node.width / 2;
  const hh = node.height / 2;

  if (absX * hh >= absY * hw) {
    // Hit left or right edge
    const sign = dx > 0 ? 1 : -1;
    const t = (sign * hw) / absX;
    return { x: cx + sign * hw, y: cy + dy * t };
  } else {
    // Hit top or bottom edge
    const sign = dy > 0 ? 1 : -1;
    const t = (sign * hh) / absY;
    return { x: cx + dx * t, y: cy + sign * hh };
  }
}

/**
 * Builds an SVG path `d` attribute for an edge between two nodes.
 * Uses a cubic bezier for curved edges.
 */
function buildEdgePath(sourceNode, targetNode, curved = true) {
  const sc = nodeCenter(sourceNode);
  const tc = nodeCenter(targetNode);
  const sp = nodeEdgePoint(sourceNode, tc.x, tc.y);
  const tp = nodeEdgePoint(targetNode, sc.x, sc.y);

  if (!curved) {
    return `M ${sp.x} ${sp.y} L ${tp.x} ${tp.y}`;
  }

  // Control points: offset perpendicular to the midpoint for a gentle curve
  const mx = (sp.x + tp.x) / 2;
  const my = (sp.y + tp.y) / 2;
  const dx = tp.x - sp.x;
  const dy = tp.y - sp.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  const curvature = Math.min(len * 0.25, 80);

  // Perpendicular offset for the control points
  const px = (-dy / len) * curvature;
  const py = (dx / len) * curvature;

  const cp1x = sp.x + dx * 0.25 + px;
  const cp1y = sp.y + dy * 0.25 + py;
  const cp2x = sp.x + dx * 0.75 + px;
  const cp2y = sp.y + dy * 0.75 + py;

  return `M ${sp.x.toFixed(2)} ${sp.y.toFixed(2)} C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${tp.x.toFixed(2)} ${tp.y.toFixed(2)}`;
}

/**
 * Approximates path length for a cubic bezier using chord subdivision.
 * Deterministic, no DOM needed.
 */
function approxPathLength(d, segments = 40) {
  // Parse M x y C cx1 cy1 cx2 cy2 x2 y2 or M x y L x2 y2
  const mMatch = d.match(/M\s*([\d.+-]+)\s+([\d.+-]+)/);
  if (!mMatch) return 200;

  const x0 = parseFloat(mMatch[1]);
  const y0 = parseFloat(mMatch[2]);

  const cMatch = d.match(/C\s*([\d.+-]+)\s+([\d.+-]+)\s*,\s*([\d.+-]+)\s+([\d.+-]+)\s*,\s*([\d.+-]+)\s+([\d.+-]+)/);
  if (cMatch) {
    const [, cx1, cy1, cx2, cy2, x1, y1] = cMatch.map(parseFloat);
    let length = 0;
    let px = x0, py = y0;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const mt = 1 - t;
      const nx = mt * mt * mt * x0 + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * x1;
      const ny = mt * mt * mt * y0 + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * y1;
      length += Math.sqrt((nx - px) ** 2 + (ny - py) ** 2);
      px = nx; py = ny;
    }
    return length;
  }

  const lMatch = d.match(/L\s*([\d.+-]+)\s+([\d.+-]+)/);
  if (lMatch) {
    const x1 = parseFloat(lMatch[1]);
    const y1 = parseFloat(lMatch[2]);
    return Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2);
  }

  return 200;
}

// ─── Icon Glyphs ──────────────────────────────────────────────────────────────

const ICON_GLYPHS = {
  web: `<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" fill="currentColor"/>`,
  api: `<path d="M4.5 11h-2V9H1v6h1.5v-2.5h2V15H6V9H4.5v2zm2.5-.5h1.5V15H10v-4.5h1.5V9H7v1.5zm5.5 0H14V15h1.5v-4.5H17V9h-4.5v1.5zm9-1.5h-4.5v6H19v-2h2.5c.8 0 1.5-.7 1.5-1.5v-1c0-.8-.7-1.5-1.5-1.5zm0 2.5H19v-1h2.5v1z" fill="currentColor"/>`,
  database: `<path d="M12 3C7.58 3 4 4.79 4 7v10c0 2.21 3.59 4 8 4s8-1.79 8-4V7c0-2.21-3.58-4-8-4zm0 2c3.87 0 6 1.35 6 2s-2.13 2-6 2-6-1.35-6-2 2.13-2 6-2zm0 14c-3.87 0-6-1.35-6-2v-2.23c1.61.78 3.72 1.23 6 1.23s4.39-.45 6-1.23V17c0 .65-2.13 2-6 2zm0-4c-3.87 0-6-1.35-6-2v-2.23c1.61.78 3.72 1.23 6 1.23s4.39-.45 6-1.23V13c0 .65-2.13 2-6 2z" fill="currentColor"/>`,
  worker: `<path d="M20 6h-2.18c.07-.44.18-.88.18-1.35C18 2.99 16.01 1 13.65 1 12.64 1 11.7 1.4 11 2.1L9.5 3.62 8 2.1C7.3 1.4 6.36 1 5.35 1 2.99 1 1 2.99 1 5.35c0 .47.11.91.18 1.35H1C.45 6.7 0 7.15 0 7.7v1C0 9.25.45 9.7 1 9.7h.05L3 19h18l1.95-9.3H23c.55 0 1-.45 1-1v-1c0-.55-.45-1-1-1h-3zm-6.35-3C14.9 3 16 4.1 16 5.35c0 .47-.14.9-.36 1.28l-5.25-2.57C10.88 3.39 11.73 3 12.65 3H13.65zM5.35 3h1c.92 0 1.77.39 2.26 1.06L3.36 6.63C3.14 6.25 3 5.82 3 5.35 3 4.1 4.1 3 5.35 3zM4.9 17l-1.54-7.3h15.28L17.1 17H4.9z" fill="currentColor"/>`,
  mobile: `<path d="M17 1.01L7 1c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-1.99-2-1.99zM17 19H7V5h10v14z" fill="currentColor"/>`,
  cloud: `<path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z" fill="currentColor"/>`,
  monitor: `<path d="M21 2H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7l-2 3v1h8v-1l-2-3h7c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H3V4h18v12z" fill="currentColor"/>`,
  shield: `<path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z" fill="currentColor"/>`,
  chart: `<path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM9 17H7v-7h2v7zm4 0h-2V7h2v10zm4 0h-2v-4h2v4z" fill="currentColor"/>`,
  gear: `<path d="M19.14,12.94c0.04-0.3,0.06-0.61,0.06-0.94c0-0.32-0.02-0.64-0.07-0.94l2.03-1.58c0.18-0.14,0.23-0.41,0.12-0.61 l-1.92-3.32c-0.12-0.22-0.37-0.29-0.59-0.22l-2.39,0.96c-0.5-0.38-1.03-0.7-1.62-0.94L14.4,2.81c-0.04-0.24-0.24-0.41-0.48-0.41 h-3.84c-0.24,0-0.43,0.17-0.47,0.41L9.25,5.35C8.66,5.59,8.12,5.92,7.63,6.29L5.24,5.33c-0.22-0.08-0.47,0-0.59,0.22L2.74,8.87 C2.62,9.08,2.66,9.34,2.86,9.48l2.03,1.58C4.84,11.36,4.8,11.69,4.8,12s0.02,0.64,0.07,0.94l-2.03,1.58 c-0.18,0.14-0.23,0.41-0.12,0.61l1.92,3.32c0.12,0.22,0.37,0.29,0.59,0.22l2.39-0.96c0.5,0.38,1.03,0.7,1.62,0.94l0.36,2.54 c0.05,0.24,0.24,0.41,0.48,0.41h3.84c0.24,0,0.44-0.17,0.47-0.41l0.36-2.54c0.59-0.24,1.13-0.56,1.62-0.94l2.39,0.96 c0.22,0.08,0.47,0,0.59-0.22l1.92-3.32c0.12-0.22,0.07-0.47-0.12-0.61L19.14,12.94z M12,15.6c-1.98,0-3.6-1.62-3.6-3.6 s1.62-3.6,3.6-3.6s3.6,1.62,3.6,3.6S13.98,15.6,12,15.6z" fill="currentColor"/>`,
};

function getIconSvg(iconKey, size = 32, color = "currentColor") {
  const glyph = ICON_GLYPHS[iconKey];
  if (!glyph) return "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" style="color:${color}; display:block;">${glyph}</svg>`;
}

// ─── Node Rendering ───────────────────────────────────────────────────────────

function renderNode(node, theme, animId) {
  const shape = node.shape || "rounded";
  const fill = node.fill || theme.node_fill;
  const stroke = node.stroke || theme.node_stroke;
  const strokeWidth = node.stroke_width || 1.5;
  const labelColor = node.label_color || theme.text_primary;
  const fontSize = node.font_size || theme.font_size_node_label;

  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;

  let shapeEl = "";
  if (shape === "rounded" || shape === "rect") {
    const rx = shape === "rounded" ? Math.min(14, node.height / 4) : 0;
    shapeEl = `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${rx}" ry="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
  } else if (shape === "pill") {
    const rx = node.height / 2;
    shapeEl = `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${rx}" ry="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
  } else if (shape === "circle") {
    const r = Math.min(node.width, node.height) / 2;
    shapeEl = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
  } else if (shape === "diamond") {
    const hw = node.width / 2;
    const hh = node.height / 2;
    shapeEl = `<polygon points="${cx},${node.y} ${node.x + node.width},${cy} ${cx},${node.y + node.height} ${node.x},${cy}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
  }

  // Icon glyph
  let iconEl = "";
  if (node.icon) {
    const iconSize = Math.min(node.width * 0.35, node.height * 0.4, 32);
    const iconX = cx - iconSize / 2;
    const iconY = node.icon_only ? cy - iconSize / 2 : node.y + node.height * 0.2;
    const iconGlyph = ICON_GLYPHS[node.icon];
    if (iconGlyph) {
      const iconColor = node.icon_color || theme.accent;
      iconEl = `<svg x="${iconX.toFixed(1)}" y="${iconY.toFixed(1)}" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24" style="overflow:visible;"><g style="color:${iconColor}">${iconGlyph}</g></svg>`;
    }
  }

  // Label
  const labelLines = String(node.label).split("\\n");
  const lineHeight = fontSize * 1.3;
  const hasIcon = !!node.icon && !node.icon_only;
  const labelY = hasIcon ? cy + node.height * 0.15 : cy - (labelLines.length - 1) * lineHeight / 2;

  const labelEls = labelLines.map((line, idx) =>
    `<text x="${cx}" y="${(labelY + idx * lineHeight).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="${theme.font_family}" font-size="${fontSize}" font-weight="${node.font_weight || 600}" fill="${labelColor}">${escapeHtml(line)}</text>`
  ).join("\n");

  // Sublabel
  let sublabelEl = "";
  if (node.sublabel) {
    const subFontSize = Math.round(fontSize * 0.75);
    const subY = labelY + labelLines.length * lineHeight;
    sublabelEl = `<text x="${cx}" y="${subY.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="${theme.font_family}" font-size="${subFontSize}" font-weight="400" fill="${theme.text_secondary}">${escapeHtml(node.sublabel)}</text>`;
  }

  const gStyle = animId ? `id="${animId}"` : "";
  return `<g class="motion-node" data-node-id="${escapeHtml(node.id)}" ${gStyle}>${shapeEl}${iconEl}${labelEls}${sublabelEl}</g>`;
}

// ─── Edge Rendering ───────────────────────────────────────────────────────────

function renderEdge(edge, nodeMap, theme) {
  const sourceNode = nodeMap.get(edge.source);
  const targetNode = nodeMap.get(edge.target);
  if (!sourceNode || !targetNode) return "";

  const curved = edge.curved !== false;
  const d = buildEdgePath(sourceNode, targetNode, curved);
  const strokeColor = edge.color || theme.edge_stroke;
  const strokeWidth = edge.width || 2;
  const dashed = edge.dashed ? `stroke-dasharray="${edge.dash_array || "8,4"}"` : "";

  // Arrow marker id
  const markerId = `arrow-${escapeHtml(edge.id)}`;
  const markerColor = strokeColor.replace(/[()]/g, "").replace(/,/g, "-").replace(/\s/g, "");

  return { d, markerId, strokeColor, strokeWidth, dashed, pathLength: approxPathLength(d) };
}

// ─── CSS Animation Builder ────────────────────────────────────────────────────

/**
 * Converts an SVG SMIL-style easing to a CSS cubic-bezier.
 */
function easingToCss(easing) {
  const map = {
    linear: "linear",
    ease: "ease",
    "ease-in": "ease-in",
    "ease-out": "ease-out",
    "ease-in-out": "ease-in-out",
    spring: "cubic-bezier(0.16, 1, 0.3, 1)",
  };
  return map[easing] || "ease-out";
}

// ─── Main HTML Generator ──────────────────────────────────────────────────────

/**
 * Generates a full, self-contained HTML string for a motion scene.
 *
 * @param {object} motionScene - Validated motion scene descriptor.
 * @param {number} sceneStartTime - When this scene starts (seconds, for CSS animation-delay offsets).
 * @param {object} [opts]
 * @param {object} [opts.themeOverrides] - Optional theme property overrides.
 * @returns {string} HTML fragment (a <section> element) for embedding in the Hyperframes composition.
 */
export function generateMotionSceneHtml(motionScene, sceneStartTime = 0, opts = {}) {
  const theme = { ...DEFAULT_THEME, ...(motionScene.theme || {}), ...(opts.themeOverrides || {}) };

  const canvas = motionScene.canvas;
  const W = canvas.width;
  const H = canvas.height;
  const bg = motionScene.background || canvas.background || theme.background;

  // Title / subtitle
  const titleText = motionScene.title || "";
  const subtitleText = motionScene.subtitle || "";

  // Build node map
  const nodeMap = new Map();
  for (const node of motionScene.nodes || []) {
    nodeMap.set(node.id, node);
  }

  // Build edge data
  const edgeDataMap = new Map();
  const edgeMarkers = [];
  for (const edge of motionScene.edges || []) {
    const ed = renderEdge(edge, nodeMap, theme);
    if (ed) {
      edgeDataMap.set(edge.id, { ...ed, edge });
      // Arrowhead marker
      edgeMarkers.push(`
        <marker id="${ed.markerId}" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto" markerUnits="strokeWidth">
          <polygon points="0 0, 10 3.5, 0 7" fill="${ed.strokeColor}"/>
        </marker>`);
    }
  }

  // Build animation steps indexed by type and target
  const animSteps = motionScene.animation_sequence || [];
  const sceneDuration = motionScene.duration || (animSteps.length > 0
    ? Math.max(...animSteps.map((s) => s.start_time + s.duration))
    : 5);

  // Collect all CSS keyframes & rules
  const cssKeyframes = [];
  const cssRules = [];
  const selectorAnimations = new Map(); // selector -> Array<{ name, dur, delay, easing, fillMode }>
  const addAnim = (selector, keyframeName, duration, delay, easing, fillMode = "both") => {
    if (!selectorAnimations.has(selector)) {
      selectorAnimations.set(selector, []);
    }
    selectorAnimations.get(selector).push({
      name: keyframeName,
      dur: duration.toFixed(3),
      delay: delay.toFixed(3),
      easing: easingToCss(easing),
      fillMode,
    });
  };

  // Process animation steps
  const drawnEdges = new Set();   // edge_ids that have draw_edge animations
  const highlightNodes = new Set(); // node_ids with node_highlight

  for (const step of animSteps) {
    const delay = step.start_time; // absolute time — CSS delay handles timing relative to scene start
    const dur = step.duration;
    const easing = step.easing || "ease-out";

    if (step.type === "fade_in" || step.type === "scale_in") {
      const sel = step.node_id
        ? `[data-node-id="${step.node_id}"]`
        : step.edge_id
          ? `[data-edge-id="${step.edge_id}"]`
          : `[data-anim-id="${step.target_id}"]`;

      const kfName = `kf-${step.type}-${(step.node_id || step.edge_id || step.target_id || "x").replace(/[^a-z0-9]/gi, "-")}`;
      if (step.type === "fade_in") {
        cssKeyframes.push(`@keyframes ${kfName} { from { opacity: 0; } to { opacity: 1; } }`);
      } else {
        cssKeyframes.push(`@keyframes ${kfName} { from { opacity: 0; transform: scale(0.85); } to { opacity: 1; transform: scale(1); } }`);
      }
      cssRules.push(`${sel} { opacity: 0; }`);
      addAnim(sel, kfName, dur, delay, easing);
    }

    if (step.type === "fade_out") {
      const sel = step.node_id
        ? `[data-node-id="${step.node_id}"]`
        : `[data-anim-id="${step.target_id}"]`;
      const kfName = `kf-fade-out-${(step.node_id || step.target_id || "x").replace(/[^a-z0-9]/gi, "-")}`;
      cssKeyframes.push(`@keyframes ${kfName} { from { opacity: 1; } to { opacity: 0; } }`);
      addAnim(sel, kfName, dur, delay, easing);
    }

    if (step.type === "draw_edge" && step.edge_id) {
      drawnEdges.add(step.edge_id);
      const ed = edgeDataMap.get(step.edge_id);
      if (ed) {
        const pathLen = Math.ceil(ed.pathLength) + 20;
        const kfName = `kf-draw-${step.edge_id.replace(/[^a-z0-9]/gi, "-")}`;
        cssKeyframes.push(`@keyframes ${kfName} { from { stroke-dashoffset: ${pathLen}; } to { stroke-dashoffset: 0; } }`);
        cssRules.push(`path[data-edge-id="${step.edge_id}"] { stroke-dasharray: ${pathLen}; stroke-dashoffset: ${pathLen}; }`);
        addAnim(`path[data-edge-id="${step.edge_id}"]`, kfName, dur, delay, easing);
      }
    }

    if (step.type === "flow_indicator" && step.edge_id) {
      // Flow indicator is handled in SVG via animateMotion
    }

    if (step.type === "node_highlight" && step.node_id) {
      highlightNodes.add({ nodeId: step.node_id, step });
      const kfName = `kf-highlight-${step.node_id.replace(/[^a-z0-9]/gi, "-")}`;
      const hlColor = step.color || theme.accent;
      cssKeyframes.push(`@keyframes ${kfName} {
        0%, 100% { filter: drop-shadow(0 0 0px transparent); }
        40%, 60% { filter: drop-shadow(0 0 18px ${hlColor}) drop-shadow(0 0 8px ${hlColor}); }
      }`);
      addAnim(`[data-node-id="${step.node_id}"]`, kfName, dur, delay, easing);
    }

    if (step.type === "title_reveal" || step.type === "callout_appear") {
      const sel = `[data-anim-id="${step.target_id || "title-block"}"]`;
      const kfName = `kf-${step.type}-${(step.target_id || "x").replace(/[^a-z0-9]/gi, "-")}`;
      cssKeyframes.push(`@keyframes ${kfName} { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }`);
      cssRules.push(`${sel} { opacity: 0; }`);
      addAnim(sel, kfName, dur, delay, easing);
    }
  }

  // Combine aggregated animations per selector into a single comma-separated animation rule
  for (const [sel, animList] of selectorAnimations.entries()) {
    const animDeclarations = animList
      .map((a) => `${a.name} ${a.dur}s ${a.easing} ${a.delay}s ${a.fillMode}`)
      .join(", ");
    cssRules.push(`${sel} { animation: ${animDeclarations}; }`);
  }


  // If no animation steps defined for nodes/edges, make them visible by default
  // (static mode — everything visible immediately)

  // Render SVG nodes
  const nodeSvgParts = [];
  for (const node of motionScene.nodes || []) {
    const hasAnim = animSteps.some(
      (s) => (s.type === "fade_in" || s.type === "scale_in") && s.node_id === node.id
    );
    nodeSvgParts.push(renderNode(node, theme, null));
  }

  // Render SVG edges and flow indicators
  const edgeSvgParts = [];
  const flowIndicators = [];

  for (const edge of motionScene.edges || []) {
    const ed = edgeDataMap.get(edge.id);
    if (!ed) continue;

    const markerRef = edge.arrow !== false ? `marker-end="url(#${ed.markerId})"` : "";
    const hasDrawAnim = drawnEdges.has(edge.id);
    const edgePath = `<path d="${ed.d}" data-edge-id="${escapeHtml(edge.id)}" fill="none" stroke="${ed.strokeColor}" stroke-width="${ed.strokeWidth}" ${ed.dashed} ${markerRef} stroke-linecap="round"/>`;
    edgeSvgParts.push(edgePath);

    // Flow indicators
    const flowSteps = animSteps.filter((s) => s.type === "flow_indicator" && s.edge_id === edge.id);
    for (const flowStep of flowSteps) {
      const flowColor = flowStep.color || theme.flow_fill;
      const r = flowStep.radius || 7;
      const indicatorCount = flowStep.count || 1;
      const singleDur = flowStep.duration;

      for (let i = 0; i < indicatorCount; i++) {
        const offsetDelay = flowStep.start_time + i * (singleDur / indicatorCount);
        // Use SMIL animateMotion — supported in Chromium headless
        flowIndicators.push(`
          <circle r="${r}" fill="${flowColor}" opacity="0.9" style="filter: drop-shadow(0 0 4px ${flowColor});">
            <animateMotion dur="${singleDur}s" begin="${offsetDelay}s" repeatCount="1" fill="freeze" rotate="auto">
              <mpath href="#path-${escapeHtml(edge.id)}"/>
            </animateMotion>
            <animate attributeName="opacity" values="0;1;1;0" dur="${singleDur}s" begin="${offsetDelay}s" fill="freeze"/>
          </circle>`);
      }

      // Return flow (if specified)
      if (flowStep.return_flow) {
        const returnDelay = flowStep.start_time + singleDur * 0.8;
        const returnDur = flowStep.return_duration || singleDur * 0.6;
        // Reverse the edge path
        const sc = nodeCenter(nodeMap.get(edge.source));
        const tc = nodeCenter(nodeMap.get(edge.target));
        const reversed = buildEdgePath(nodeMap.get(edge.target), nodeMap.get(edge.source), edge.curved !== false);
        const returnPathId = `path-return-${escapeHtml(edge.id)}`;
        edgeSvgParts.push(`<path id="${returnPathId}" d="${reversed}" fill="none" stroke="none"/>`);
        const returnColor = flowStep.return_color || theme.accent2;
        flowIndicators.push(`
          <circle r="${r}" fill="${returnColor}" opacity="0.9" style="filter: drop-shadow(0 0 4px ${returnColor});">
            <animateMotion dur="${returnDur}s" begin="${returnDelay}s" repeatCount="1" fill="freeze" rotate="auto">
              <mpath href="#${returnPathId}"/>
            </animateMotion>
            <animate attributeName="opacity" values="0;1;1;0" dur="${returnDur}s" begin="${returnDelay}s" fill="freeze"/>
          </circle>`);
      }

      // Add path with ID for mpath reference (hidden)
      edgeSvgParts.unshift(`<path id="path-${escapeHtml(edge.id)}" d="${ed.d}" fill="none" stroke="none"/>`);
    }
  }

  // Callouts / captions
  const calloutEls = [];
  const captionSteps = animSteps.filter((s) => s.type === "callout_appear");
  for (const step of captionSteps) {
    if (!step.target_id || !step.text) continue;
    const calloutX = step.x || W / 2;
    const calloutY = step.y || H - 100;
    const calloutW = step.width || Math.min(W * 0.7, 800);
    const calloutH = step.box_height || 70;
    const calloutBg = step.background || "rgba(15,23,42,0.85)";
    const calloutBorder = step.border_color || theme.accent;
    const fontSize = step.font_size || theme.font_size_callout;
    const textColor = step.text_color || theme.text_primary;

    calloutEls.push(`
      <g data-anim-id="${escapeHtml(step.target_id)}" transform="translate(${calloutX - calloutW / 2},${calloutY - calloutH / 2})">
        <rect width="${calloutW}" height="${calloutH}" rx="12" fill="${calloutBg}" stroke="${calloutBorder}" stroke-width="1.5" opacity="0.95"/>
        <text x="${calloutW / 2}" y="${calloutH / 2}" text-anchor="middle" dominant-baseline="middle"
              font-family="${theme.font_family}" font-size="${fontSize}" font-weight="600" fill="${textColor}">${escapeHtml(step.text)}</text>
      </g>`);
  }

  // Title block
  let titleBlock = "";
  if (titleText || subtitleText) {
    const titleStep = animSteps.find((s) => s.type === "title_reveal");
    const titleDelay = titleStep ? titleStep.start_time : 0;
    const titleDur = titleStep ? titleStep.duration : 0.8;
    const titleFontSize = theme.font_size_title;
    const subtitleFontSize = theme.font_size_subtitle;
    const titleY = motionScene.title_y || H / 2 - (subtitleText ? titleFontSize * 0.7 : 0);
    const subtitleY = titleY + titleFontSize * 0.9;

    const gradSlug = (titleText || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24) || "heading";
    const gradId = `title-grad-${gradSlug}`;
    const titleColor = motionScene.title_color;

    if (!titleStep) {
      // Static title
      titleBlock = `
        <g data-anim-id="title-block">
          ${titleText ? `
            <defs>
              <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#FFFFFF"/>
                <stop offset="100%" stop-color="${theme.accent}"/>
              </linearGradient>
            </defs>
            <text x="${W / 2}" y="${titleY}" text-anchor="middle" dominant-baseline="middle"
                  font-family="${theme.font_family}" font-size="${titleFontSize}" font-weight="900"
                  fill="${titleColor ? titleColor : `url(#${gradId})`}">${escapeHtml(titleText)}</text>` : ""}
          ${subtitleText ? `
            <text x="${W / 2}" y="${subtitleY}" text-anchor="middle" dominant-baseline="middle"
                  font-family="${theme.font_family}" font-size="${subtitleFontSize}" font-weight="400"
                  fill="${theme.text_secondary}">${escapeHtml(subtitleText)}</text>` : ""}
        </g>`;
    } else {
      // Animated title — CSS handles the animation via data-anim-id="title-block"
      const kfName = `kf-title-reveal-title-block`;
      cssKeyframes.push(`@keyframes ${kfName} { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }`);
      cssRules.push(`[data-anim-id="title-block"] { opacity: 0; animation: ${kfName} ${titleDur.toFixed(3)}s ${easingToCss(titleStep.easing || "spring")} ${titleDelay.toFixed(3)}s both; }`);

      titleBlock = `
        <g data-anim-id="title-block">
          ${titleText ? `
            <defs>
              <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#FFFFFF"/>
                <stop offset="100%" stop-color="${theme.accent}"/>
              </linearGradient>
            </defs>
            <text x="${W / 2}" y="${titleY}" text-anchor="middle" dominant-baseline="middle"
                  font-family="${theme.font_family}" font-size="${titleFontSize}" font-weight="900"
                  fill="${titleColor ? titleColor : `url(#${gradId})`}">${escapeHtml(titleText)}</text>` : ""}
          ${subtitleText ? `
            <text x="${W / 2}" y="${subtitleY}" text-anchor="middle" dominant-baseline="middle"
                  font-family="${theme.font_family}" font-size="${subtitleFontSize}" font-weight="400"
                  fill="${theme.text_secondary}">${escapeHtml(subtitleText)}</text>` : ""}
        </g>`;
    }
  }

  // Decorative background elements
  let bgDecorations = "";
  if (motionScene.background_decorations !== false) {
    const glowColor = theme.accent;
    bgDecorations = `
      <ellipse cx="${W / 2}" cy="${H * 0.35}" rx="${W * 0.55}" ry="${H * 0.4}" fill="${glowColor}" opacity="0.05"/>`;
  }

  // Assemble the inline SVG
  const svgContent = `
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
     width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"
     style="display:block; background:${bg}; font-family:${theme.font_family}; overflow:hidden;">
  <defs>
    ${edgeMarkers.join("\n    ")}
  </defs>
  ${bgDecorations}
  <!-- Edges -->
  <g class="motion-edges">
    ${edgeSvgParts.join("\n    ")}
  </g>
  <!-- Flow Indicators -->
  <g class="motion-flows">
    ${flowIndicators.join("\n    ")}
  </g>
  <!-- Nodes -->
  <g class="motion-nodes">
    ${nodeSvgParts.join("\n    ")}
  </g>
  <!-- Callouts -->
  <g class="motion-callouts">
    ${calloutEls.join("\n    ")}
  </g>
  <!-- Title -->
  ${titleBlock}
</svg>`;

  // Assemble the CSS
  const css = [
    ...cssKeyframes,
    ...cssRules,
  ].join("\n");

  return { svgContent, css };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Generates the full HTML <section> for a motion scene, including
 * scoped CSS within a <style> block.
 *
 * @param {object} scene - Full storyboard scene object.
 * @param {object} metadata - Storyboard metadata (brand, format, etc.).
 * @param {number} currentTime - Scene start time in seconds.
 * @param {boolean} isVertical - Whether the composition is portrait orientation.
 * @returns {string} HTML string for the scene section.
 */
export function renderMotionSceneSection(scene, metadata, currentTime, isVertical) {
  const motionScene = scene.motion_scene;
  const dur = scene.suggested_duration_seconds;
  const sceneId = escapeHtml(scene.id);

  validateMotionScene(motionScene, { sceneId: scene.id, sceneDuration: dur });

  const { svgContent, css } = generateMotionSceneHtml(motionScene, currentTime);

  const headline = escapeHtml(scene.creative_proposal?.headline || "");
  const subtext = escapeHtml(scene.creative_proposal?.on_screen_text?.slice(1).join(" • ") || "");

  // For motion scenes, the SVG IS the visual — no header overlay needed
  // unless the scene explicitly asks for one
  const showHeader = motionScene.show_header !== false && (headline || subtext);
  const headerHtml = showHeader
    ? `<div class="ms-header">
        ${headline ? `<h2 class="ms-headline">${headline}</h2>` : ""}
        ${subtext ? `<p class="ms-subtext">${subtext}</p>` : ""}
      </div>`
    : "";

  return `
    <style>
      /* Motion scene ${sceneId} */
      ${css}
      .ms-header { position:absolute; top:40px; left:0; right:0; text-align:center; z-index:20; pointer-events:none; }
      .ms-headline { font-size:48px; font-weight:800; color:#fff; }
      .ms-subtext { font-size:22px; color:#94A3B8; margin-top:8px; }
    </style>
    <section class="scene clip" id="${sceneId}" data-start="${currentTime}" data-duration="${dur}">
      ${headerHtml}
      ${svgContent}
    </section>`;
}
