// scripts/render/presentation.mjs
// Declarative Visual Treatments & Presentation Resolver for ShipShow.
// Decouples layout templates, motion styles, sensitive-region masks,
// and focus highlights from project-specific hardcoding.

export const SUPPORTED_LAYOUT_TEMPLATES = Object.freeze([
  "mobile_portrait",
  "desktop_landscape",
  "browser_window",
  "frameless",
]);

export const SUPPORTED_MOTION_TYPES = Object.freeze([
  "static",
  "scroll",
  "swipe",
  "zoom",
  "drift",
]);

export const SUPPORTED_HIGHLIGHT_TYPES = Object.freeze([
  "halo",
  "glow",
  "pulse",
  "border",
]);

export const REFERENCE_VIEWPORTS = Object.freeze({
  mobile_portrait: {
    containerWidth: 780,
    containerHeight: 1510,
    canvasWidth: 1080,
    canvasHeight: 1920,
    isVertical: true,
  },
  desktop_landscape: {
    containerWidth: 1600,
    containerHeight: 900,
    canvasWidth: 1920,
    canvasHeight: 1080,
    isVertical: false,
  },
  browser_window: {
    containerWidth: 1540,
    containerHeight: 880,
    canvasWidth: 1920,
    canvasHeight: 1080,
    isVertical: false,
  },
  frameless: {
    containerWidth: 1920,
    containerHeight: 1080,
    canvasWidth: 1920,
    canvasHeight: 1080,
    isVertical: false,
  },
});

export const SUPPORTED_PLATFORM_PROFILES = Object.freeze([
  "universal",
  "youtube_shorts",
  "instagram_reels",
  "tiktok",
  "linkedin_vertical",
]);

export const DEFAULT_PLATFORM_PROFILE = "universal";

export const SAFE_ZONE_PROFILES = Object.freeze({
  universal: Object.freeze({
    name: "universal",
    label: "Universal Safe Zone (Conservative Shared Clearance)",
    top: 280,
    bottom: 400,
    left: 48,
    right: 150,
    canvasWidth: 1080,
    canvasHeight: 1920,
  }),
  youtube_shorts: Object.freeze({
    name: "youtube_shorts",
    label: "YouTube Shorts Clearance",
    top: 220,
    bottom: 360,
    left: 48,
    right: 130,
    canvasWidth: 1080,
    canvasHeight: 1920,
  }),
  instagram_reels: Object.freeze({
    name: "instagram_reels",
    label: "Instagram Reels Clearance",
    top: 260,
    bottom: 380,
    left: 48,
    right: 140,
    canvasWidth: 1080,
    canvasHeight: 1920,
  }),
  tiktok: Object.freeze({
    name: "tiktok",
    label: "TikTok Interface Clearance",
    top: 280,
    bottom: 400,
    left: 48,
    right: 150,
    canvasWidth: 1080,
    canvasHeight: 1920,
  }),
  linkedin_vertical: Object.freeze({
    name: "linkedin_vertical",
    label: "LinkedIn Vertical Clearance",
    top: 180,
    bottom: 240,
    left: 48,
    right: 48,
    canvasWidth: 1080,
    canvasHeight: 1920,
  }),
});

/**
 * Resolves the active safe-zone clearance rectangle for a given platform profile.
 * Computes responsive available dimensions without hard-clipping visual evidence.
 *
 * @param {string} [profileName="universal"] - Platform profile identifier.
 * @param {object} [customOverrides] - Optional manual overrides for margins.
 * @returns {object} Safe zone definition with top, bottom, left, right, safeWidth, safeHeight.
 */
export function resolveSafeZone(profileName = DEFAULT_PLATFORM_PROFILE, customOverrides = null) {
  const profileKey = (profileName && SUPPORTED_PLATFORM_PROFILES.includes(profileName))
    ? profileName
    : DEFAULT_PLATFORM_PROFILE;

  const base = SAFE_ZONE_PROFILES[profileKey];
  const top = customOverrides?.top !== undefined ? Math.max(0, customOverrides.top) : base.top;
  const bottom = customOverrides?.bottom !== undefined ? Math.max(0, customOverrides.bottom) : base.bottom;
  const left = customOverrides?.left !== undefined ? Math.max(0, customOverrides.left) : base.left;
  const right = customOverrides?.right !== undefined ? Math.max(0, customOverrides.right) : base.right;
  const canvasWidth = base.canvasWidth;
  const canvasHeight = base.canvasHeight;

  const safeWidth = Math.max(100, canvasWidth - left - right);
  const safeHeight = Math.max(100, canvasHeight - top - bottom);

  return {
    profile: profileKey,
    label: base.label,
    top,
    bottom,
    left,
    right,
    canvasWidth,
    canvasHeight,
    safeWidth,
    safeHeight,
    paddingCss: `${top}px ${right}px ${bottom}px ${left}px`,
  };
}

/**
 * Validates a declarative shorts_config configuration object.
 * Throws an Error with a descriptive message if invalid.
 *
 * @param {object} shortsConfig
 */
export function validateShortsConfig(shortsConfig) {
  if (!shortsConfig || typeof shortsConfig !== "object") return;

  if (shortsConfig.platform_profile && !SUPPORTED_PLATFORM_PROFILES.includes(shortsConfig.platform_profile)) {
    throw new Error(
      `Unsupported platform_profile "${shortsConfig.platform_profile}". Supported: ${SUPPORTED_PLATFORM_PROFILES.join(", ")}.`
    );
  }

  if (shortsConfig.caption_style && !["kinetic_pop", "karaoke_glow", "subtle_clean"].includes(shortsConfig.caption_style)) {
    throw new Error(
      `Unsupported caption_style "${shortsConfig.caption_style}". Supported: kinetic_pop, karaoke_glow, subtle_clean.`
    );
  }

  if (shortsConfig.caption_position && !["center", "lower_third"].includes(shortsConfig.caption_position)) {
    throw new Error(
      `Unsupported caption_position "${shortsConfig.caption_position}". Supported: center, lower_third.`
    );
  }

  if (shortsConfig.bgm && typeof shortsConfig.bgm === "object") {
    const bgm = shortsConfig.bgm;
    if (bgm.base_volume !== undefined && (typeof bgm.base_volume !== "number" || bgm.base_volume < 0 || bgm.base_volume > 1.0)) {
      throw new Error(`bgm.base_volume must be a number between 0 and 1.0, got ${bgm.base_volume}.`);
    }
    if (bgm.ducking_ratio !== undefined && (typeof bgm.ducking_ratio !== "number" || bgm.ducking_ratio < 1)) {
      throw new Error(`bgm.ducking_ratio must be a number >= 1, got ${bgm.ducking_ratio}.`);
    }
    if (bgm.ducking_threshold !== undefined && typeof bgm.ducking_threshold !== "number") {
      throw new Error(`bgm.ducking_threshold must be a number, got ${bgm.ducking_threshold}.`);
    }
    if (bgm.attack_ms !== undefined && (typeof bgm.attack_ms !== "number" || bgm.attack_ms < 0)) {
      throw new Error(`bgm.attack_ms must be a non-negative number, got ${bgm.attack_ms}.`);
    }
    if (bgm.release_ms !== undefined && (typeof bgm.release_ms !== "number" || bgm.release_ms < 0)) {
      throw new Error(`bgm.release_ms must be a non-negative number, got ${bgm.release_ms}.`);
    }
    if (bgm.fade_in_seconds !== undefined && (typeof bgm.fade_in_seconds !== "number" || bgm.fade_in_seconds < 0)) {
      throw new Error(`bgm.fade_in_seconds must be a non-negative number, got ${bgm.fade_in_seconds}.`);
    }
    if (bgm.fade_out_seconds !== undefined && (typeof bgm.fade_out_seconds !== "number" || bgm.fade_out_seconds < 0)) {
      throw new Error(`bgm.fade_out_seconds must be a non-negative number, got ${bgm.fade_out_seconds}.`);
    }
    if (bgm.narration_volume !== undefined && (typeof bgm.narration_volume !== "number" || bgm.narration_volume < 0)) {
      throw new Error(`bgm.narration_volume must be a non-negative number, got ${bgm.narration_volume}.`);
    }
  }
}

const HEX_COLOR_REGEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * Validates a declarative scene presentation object.
 * Throws an Error with a descriptive message if invalid.
 */
export function validateScenePresentation(presentation, { sceneId = "unknown", layoutTemplate = "mobile_portrait" } = {}) {
  if (!presentation || typeof presentation !== "object") return;

  // 1. Template validation
  if (presentation.layout_template && !SUPPORTED_LAYOUT_TEMPLATES.includes(presentation.layout_template)) {
    throw new Error(
      `Scene "${sceneId}": Unsupported layout_template "${presentation.layout_template}". Supported: ${SUPPORTED_LAYOUT_TEMPLATES.join(", ")}.`
    );
  }

  const effectiveTemplate = presentation.layout_template || layoutTemplate;
  const refViewport = REFERENCE_VIEWPORTS[effectiveTemplate] || REFERENCE_VIEWPORTS.mobile_portrait;

  // 2. Motion validation
  if (presentation.motion) {
    const m = presentation.motion;
    if (!m.type || !SUPPORTED_MOTION_TYPES.includes(m.type)) {
      throw new Error(
        `Scene "${sceneId}": Unsupported motion type "${m.type}". Supported: ${SUPPORTED_MOTION_TYPES.join(", ")}.`
      );
    }
    if (m.direction && !["vertical", "horizontal"].includes(m.direction)) {
      throw new Error(`Scene "${sceneId}": Motion direction must be "vertical" or "horizontal", got "${m.direction}".`);
    }
    if (m.start_scale !== undefined && (typeof m.start_scale !== "number" || m.start_scale <= 0)) {
      throw new Error(`Scene "${sceneId}": Motion start_scale must be a positive number.`);
    }
    if (m.end_scale !== undefined && (typeof m.end_scale !== "number" || m.end_scale <= 0)) {
      throw new Error(`Scene "${sceneId}": Motion end_scale must be a positive number.`);
    }
    if (m.origin_x_percent !== undefined && (m.origin_x_percent < 0 || m.origin_x_percent > 100)) {
      throw new Error(`Scene "${sceneId}": origin_x_percent must be between 0 and 100.`);
    }
    if (m.origin_y_percent !== undefined && (m.origin_y_percent < 0 || m.origin_y_percent > 100)) {
      throw new Error(`Scene "${sceneId}": origin_y_percent must be between 0 and 100.`);
    }
  }

  // 3. Masks validation
  if (Array.isArray(presentation.masks)) {
    for (const mask of presentation.masks) {
      if (!mask.id || typeof mask.id !== "string") {
        throw new Error(`Scene "${sceneId}": Mask requires a non-empty string id.`);
      }
      const space = mask.coordinate_space || "container_pixels";
      if (!["container_pixels", "percent"].includes(space)) {
        throw new Error(`Scene "${sceneId}", mask "${mask.id}": Invalid coordinate_space "${space}".`);
      }
      if (typeof mask.x !== "number" || mask.x < 0) {
        throw new Error(`Scene "${sceneId}", mask "${mask.id}": x coordinate must be a non-negative number.`);
      }
      if (typeof mask.y !== "number" || mask.y < 0) {
        throw new Error(`Scene "${sceneId}", mask "${mask.id}": y coordinate must be a non-negative number.`);
      }
      if (typeof mask.width !== "number" || mask.width <= 0) {
        throw new Error(`Scene "${sceneId}", mask "${mask.id}": width must be a positive number.`);
      }
      if (typeof mask.height !== "number" || mask.height <= 0) {
        throw new Error(`Scene "${sceneId}", mask "${mask.id}": height must be a positive number.`);
      }

      if (space === "percent") {
        if (mask.x + mask.width > 100) {
          throw new Error(
            `Scene "${sceneId}", mask "${mask.id}": (x + width) exceeds 100% boundary (${mask.x + mask.width}%).`
          );
        }
        if (mask.y + mask.height > 100) {
          throw new Error(
            `Scene "${sceneId}", mask "${mask.id}": (y + height) exceeds 100% boundary (${mask.y + mask.height}%).`
          );
        }
      } else {
        // container_pixels: width should not exceed container bounds
        if (mask.x + mask.width > refViewport.containerWidth + 50) {
          throw new Error(
            `Scene "${sceneId}", mask "${mask.id}": (x + width) (${mask.x + mask.width}px) exceeds container width (${refViewport.containerWidth}px).`
          );
        }
      }

      if (mask.color && !HEX_COLOR_REGEX.test(mask.color)) {
        throw new Error(
          `Scene "${sceneId}", mask "${mask.id}": Invalid hex color "${mask.color}". Must match #RRGGBB or #RRGGBBAA.`
        );
      }
      if (mask.border_radius !== undefined && (typeof mask.border_radius !== "number" || mask.border_radius < 0)) {
        throw new Error(`Scene "${sceneId}", mask "${mask.id}": border_radius must be non-negative.`);
      }
    }
  }

  // 4. Highlights validation
  if (Array.isArray(presentation.highlights)) {
    for (const hl of presentation.highlights) {
      if (!hl.id || typeof hl.id !== "string") {
        throw new Error(`Scene "${sceneId}": Highlight requires a non-empty string id.`);
      }
      if (!hl.type || !SUPPORTED_HIGHLIGHT_TYPES.includes(hl.type)) {
        throw new Error(
          `Scene "${sceneId}", highlight "${hl.id}": Invalid type "${hl.type}". Supported: ${SUPPORTED_HIGHLIGHT_TYPES.join(", ")}.`
        );
      }
      const space = hl.coordinate_space || "container_pixels";
      if (!["container_pixels", "percent"].includes(space)) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": Invalid coordinate_space "${space}".`);
      }
      if (typeof hl.x !== "number" || hl.x < 0) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": x coordinate must be non-negative.`);
      }
      if (typeof hl.y !== "number" || hl.y < 0) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": y coordinate must be non-negative.`);
      }
      if (typeof hl.width !== "number" || hl.width <= 0) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": width must be positive.`);
      }
      if (typeof hl.height !== "number" || hl.height <= 0) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": height must be positive.`);
      }

      if (space === "percent") {
        if (hl.x + hl.width > 100) {
          throw new Error(`Scene "${sceneId}", highlight "${hl.id}": (x + width) exceeds 100%.`);
        }
        if (hl.y + hl.height > 100) {
          throw new Error(`Scene "${sceneId}", highlight "${hl.id}": (y + height) exceeds 100%.`);
        }
      } else {
        if (hl.x + hl.width > refViewport.containerWidth + 50) {
          throw new Error(
            `Scene "${sceneId}", highlight "${hl.id}": (x + width) (${hl.x + hl.width}px) exceeds container width (${refViewport.containerWidth}px).`
          );
        }
      }

      if (hl.color && !HEX_COLOR_REGEX.test(hl.color)) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": Invalid hex color "${hl.color}".`);
      }
      if (hl.start_time_ratio !== undefined && (hl.start_time_ratio < 0 || hl.start_time_ratio > 1)) {
        throw new Error(`Scene "${sceneId}", highlight "${hl.id}": start_time_ratio must be between 0.0 and 1.0.`);
      }
    }
  }
}

/**
 * Resolves the effective presentation configuration for a scene.
 * If presentation is explicitly provided in the storyboard, validates and uses it.
 * If omitted, synthesizes backward-compatible defaults:
 *  - For legacy FIN OS Pro scenes (ev-7, ev-17/ev-27, ev-16), applies their specific treatments.
 *  - For all other scenes and external projects, applies clean generic treatments.
 */
export function resolveScenePresentation(scene, metadata = {}) {
  const isVertical = (metadata.format || "9:16") === "9:16";
  const defaultLayout = metadata.layout_template || (isVertical ? "mobile_portrait" : "desktop_landscape");

  if (metadata.shorts_config) {
    validateShortsConfig(metadata.shorts_config);
  }
  const safeZone = metadata.shorts_config
    ? resolveSafeZone(metadata.shorts_config.platform_profile)
    : null;

  const attachSafeZone = (pres) => ({ ...pres, safe_zone: safeZone });

  // If explicit presentation is present on the scene, validate and return it
  if (scene.presentation && typeof scene.presentation === "object") {
    validateScenePresentation(scene.presentation, { sceneId: scene.id, layoutTemplate: defaultLayout });
    return attachSafeZone({
      layout_template: scene.presentation.layout_template || defaultLayout,
      motion: scene.presentation.motion || { type: "static" },
      masks: scene.presentation.masks || [],
      highlights: scene.presentation.highlights || [],
      badge_text: scene.presentation.badge_text || null,
      headline_override: scene.presentation.headline_override || null,
      subtext_override: scene.presentation.subtext_override || null,
      cta_text: scene.presentation.cta_text || null,
    });
  }

  // --- Backward Compatibility Resolver for Legacy Storyboards ---
  const primaryEv = scene.evidence_refs?.[0];
  const primaryPath = primaryEv?.path || "";

  // Legacy FIN OS Pro Scene 2 (Ask AI)
  if (scene.id === "scene-2" && (primaryEv?.evidence_id === "ev-7" || primaryPath.includes("Ask_AI"))) {
    return attachSafeZone({
      layout_template: "mobile_portrait",
      badge_text: "INTELLIGENCE",
      motion: {
        type: "scroll",
        direction: "vertical",
        start_offset_px: 0,
        end_offset_px: -560,
        duration_seconds: scene.suggested_duration_seconds || 5,
      },
      masks: [
        {
          id: "mask-top-bar",
          label: "Top Bar Privacy Claim Mask",
          coordinate_space: "container_pixels",
          x: 140,
          y: 131,
          width: 390,
          height: 35,
          color: "#121212",
          border_radius: 0,
          track_with_motion: true,
        },
        {
          id: "mask-card-1",
          label: "Card 1 Privacy Claim Mask",
          coordinate_space: "container_pixels",
          x: 52,
          y: 763,
          width: 235,
          height: 42,
          color: "#1E1E1E",
          border_radius: 6,
          track_with_motion: true,
        },
        {
          id: "mask-card-2",
          label: "Card 2 Privacy Claim Mask",
          coordinate_space: "container_pixels",
          x: 52,
          y: 1498,
          width: 235,
          height: 44,
          color: "#1E1E1E",
          border_radius: 6,
          track_with_motion: true,
        },
        {
          id: "mask-card-3",
          label: "Card 3 Privacy Claim Mask",
          coordinate_space: "container_pixels",
          x: 52,
          y: 2154,
          width: 235,
          height: 44,
          color: "#1E1E1E",
          border_radius: 6,
          track_with_motion: true,
        },
      ],
      highlights: [
        {
          id: "ai-insight-glow",
          type: "glow",
          coordinate_space: "container_pixels",
          x: 18,
          y: 610,
          width: 744,
          height: 310,
          color: "#3B82F6",
          border_radius: 20,
          start_time_ratio: 0.6,
          track_with_motion: false,
        },
      ],
      headline_override: null,
      subtext_override: null,
      cta_text: null,
    });
  }

  // Legacy FIN OS Pro Scene 3 (Monthly & Annual Reviews)
  if (
    scene.id === "scene-3" &&
    (primaryEv?.evidence_id === "ev-17" || primaryPath.includes("Monthly_report"))
  ) {
    const hasSecondary = scene.evidence_refs?.length > 1;
    return attachSafeZone({
      layout_template: "mobile_portrait",
      badge_text: "ANALYTICS",
      subtext_override: "Monthly Review & Trends • 12-Month Volatility Trajectory",
      motion: {
        type: hasSecondary ? "swipe" : "drift",
        direction: "horizontal",
        duration_seconds: scene.suggested_duration_seconds || 6,
        swipe_secondary_evidence_id: hasSecondary ? scene.evidence_refs[1].evidence_id : null,
      },
      masks: [],
      highlights: [],
      headline_override: null,
      cta_text: null,
    });
  }

  // Legacy FIN OS Pro Scene 4 (Export Statement)
  if (
    scene.id === "scene-4" &&
    (primaryEv?.evidence_id === "ev-16" || primaryPath.includes("Generate_Report"))
  ) {
    return attachSafeZone({
      layout_template: "mobile_portrait",
      badge_text: "EXPORTS",
      motion: {
        type: "zoom",
        start_scale: 1.0,
        end_scale: 1.08,
        origin_x_percent: 50,
        origin_y_percent: 80,
        start_offset_px: -70,
        end_offset_px: -165,
        duration_seconds: scene.suggested_duration_seconds || 5,
      },
      masks: [],
      highlights: [
        {
          id: "export-halo",
          type: "halo",
          coordinate_space: "container_pixels",
          x: 18,
          y: 1333,
          width: 744,
          height: 105,
          color: "#3B82F6",
          border_radius: 24,
          start_time_ratio: 0.55,
          track_with_motion: false,
        },
      ],
      headline_override: null,
      subtext_override: null,
      cta_text: null,
    });
  }

  // Legacy FIN OS Pro Scene 5 (Outro)
  if (scene.purpose === "summary_outro" && metadata.brand?.name?.includes("FIN OS")) {
    return attachSafeZone({
      layout_template: defaultLayout,
      badge_text: "",
      headline_override: "Explore FIN OS Pro",
      subtext_override: "Intelligence • Analytics • Clarity",
      cta_text: "See What's New",
      motion: { type: "static" },
      masks: [],
      highlights: [],
    });
  }

  // Clean Generic Fallback for All Other Scenes / External Projects
  let derivedBadge = "";
  if (scene.purpose === "hook") {
    derivedBadge = metadata.brand?.name || "";
  } else if (scene.purpose === "summary_outro") {
    derivedBadge = "";
  } else if (scene.related_features?.[0]?.capability) {
    derivedBadge = scene.related_features[0].capability.toUpperCase();
  } else {
    derivedBadge = scene.purpose.replace(/_/g, " ").toUpperCase();
  }

  let derivedSubtext = "";
  if (scene.creative_proposal?.on_screen_text?.length > 1) {
    derivedSubtext = scene.creative_proposal.on_screen_text.slice(1).join(" • ");
  }

  return attachSafeZone({
    layout_template: defaultLayout,
    badge_text: derivedBadge,
    headline_override: null,
    subtext_override: derivedSubtext || null,
    cta_text: scene.purpose === "summary_outro" ? "See What's New" : null,
    motion: {
      type: scene.visual_source === "genuine_evidence" ? "drift" : "static",
      direction: "vertical",
      duration_seconds: scene.suggested_duration_seconds || 5,
    },
    masks: [],
    highlights: [],
  });
}
