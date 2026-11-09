// scripts/common/timing.mjs
// Intelligent scene timing and voiceover synchronization utility for ShipShow.
//
// Capabilities:
//   - Deterministic speech duration estimation from text and speech speed.
//   - Intro/outro transition padding calculations.
//   - Timing conflict detection (audio cutoff prevention).
//   - Configurable timing policies: "warn", "expand", "strict".
//   - Safe, non-destructive evaluation.

export const DEFAULT_WORDS_PER_MINUTE = 150;
export const DEFAULT_CHARS_PER_SECOND = 14;
export const DEFAULT_INTRO_PADDING_SECONDS = 0.20;
export const DEFAULT_OUTRO_PADDING_SECONDS = 0.40;
export const DEFAULT_SUMMARY_OUTRO_PADDING_SECONDS = 0.80;
export const DEFAULT_MIN_SCENE_DURATION_SECONDS = 3.0;
export const DEFAULT_MAX_SCENE_DURATION_SECONDS = 15.0;
export const DEFAULT_MAX_EXPANSION_SECONDS = 8.0;

export const TIMING_POLICIES = Object.freeze(["warn", "expand", "strict"]);

/**
 * Deterministically estimates speech duration in seconds from plain text.
 *
 * @param {string} text - Voiceover copy to estimate.
 * @param {object} [options]
 * @param {number} [options.wordsPerMinute=150] - Reading rate in WPM.
 * @param {number} [options.speed=1.0] - Speech rate multiplier (e.g. 1.05).
 * @param {number} [options.charsPerSecond=14] - Character floor rate.
 * @returns {number} Estimated duration in seconds, rounded to 2 decimal places.
 */
export function estimateSpeechDuration(text, options = {}) {
  if (typeof text !== "string") return 0;
  const cleaned = text.trim();
  if (cleaned.length === 0) return 0;

  const speed = typeof options.speed === "number" && options.speed > 0 ? options.speed : 1.0;
  const wpm = typeof options.wordsPerMinute === "number" && options.wordsPerMinute > 0
    ? options.wordsPerMinute
    : DEFAULT_WORDS_PER_MINUTE;
  const cps = typeof options.charsPerSecond === "number" && options.charsPerSecond > 0
    ? options.charsPerSecond
    : DEFAULT_CHARS_PER_SECOND;

  // 1. Word count duration
  const words = cleaned.split(/[\s\u2000-\u200B]+/);
  const wordCount = words.length;
  const wordDuration = (wordCount / (wpm / 60)) / speed;

  // 2. Character count floor (protects dense numbers, currencies, abbreviations)
  const charCount = cleaned.replace(/\s+/g, "").length;
  const charDuration = (charCount / cps) / speed;

  // 3. Punctuation cadence pauses
  // Normalize ellipses to single token so we don't count three periods
  const normalized = cleaned.replace(/\.{2,}/g, "…");
  const commaMatches = normalized.match(/[,—–-]/g);
  const periodMatches = normalized.match(/[.!?…]/g);
  const colonMatches = normalized.match(/[:;]/g);

  const commaPauses = commaMatches ? commaMatches.length * (0.15 / speed) : 0;
  const periodPauses = periodMatches ? periodMatches.length * (0.25 / speed) : 0;
  const colonPauses = colonMatches ? colonMatches.length * (0.20 / speed) : 0;
  const totalPauses = commaPauses + periodPauses + colonPauses;

  const baseEstimate = Math.max(wordDuration, charDuration) + totalPauses;
  return Math.round(baseEstimate * 100) / 100;
}

/**
 * Calculates recommended scene duration given voiceover text or measured audio duration.
 *
 * @param {object} params
 * @param {string} [params.text] - Voiceover text suggestion.
 * @param {number} [params.audioDuration] - Measured audio duration if known.
 * @param {number} [params.currentDuration] - Current planned scene duration.
 * @param {string} [params.purpose="feature_proof"] - Scene purpose (hook, feature_proof, summary_outro, etc.).
 * @param {object} [params.options] - Timing and padding options.
 * @returns {number} Recommended scene duration in seconds (rounded to 1 decimal place).
 */
export function calculateRecommendedSceneDuration({
  text = "",
  audioDuration = null,
  currentDuration = null,
  purpose = "feature_proof",
  options = {},
}) {
  const introPadding = typeof options.introPadding === "number"
    ? options.introPadding
    : DEFAULT_INTRO_PADDING_SECONDS;

  const outroPadding = typeof options.outroPadding === "number"
    ? options.outroPadding
    : (purpose === "summary_outro"
      ? DEFAULT_SUMMARY_OUTRO_PADDING_SECONDS
      : DEFAULT_OUTRO_PADDING_SECONDS);

  const minDuration = typeof options.minDuration === "number"
    ? options.minDuration
    : (currentDuration ?? DEFAULT_MIN_SCENE_DURATION_SECONDS);

  const maxDuration = typeof options.maxDuration === "number"
    ? options.maxDuration
    : DEFAULT_MAX_SCENE_DURATION_SECONDS;

  let speechDuration = 0;
  if (typeof audioDuration === "number" && audioDuration > 0) {
    speechDuration = audioDuration;
  } else if (typeof text === "string" && text.trim().length > 0) {
    speechDuration = estimateSpeechDuration(text, options);
  }

  if (speechDuration <= 0) {
    return Math.max(minDuration, currentDuration ?? DEFAULT_MIN_SCENE_DURATION_SECONDS);
  }

  const rawRequired = introPadding + speechDuration + outroPadding;
  const rounded = Math.ceil(rawRequired * 10) / 10;
  return Math.max(minDuration, Math.min(maxDuration, rounded));
}

/**
 * Evaluates whether speech fits comfortably within a scene without being cut off.
 *
 * @param {object} params
 * @param {string} params.sceneId - Scene identifier.
 * @param {string} [params.purpose="feature_proof"] - Scene purpose.
 * @param {string} [params.text=""] - Voiceover text.
 * @param {number} [params.audioDuration=null] - Measured audio duration if available.
 * @param {number} params.suggestedDuration - Current scene duration.
 * @param {object} [params.options] - Timing options.
 * @returns {object} Timing evaluation report for the scene.
 */
export function evaluateSceneTiming({
  sceneId,
  purpose = "feature_proof",
  text = "",
  audioDuration = null,
  suggestedDuration,
  options = {},
}) {
  const introPadding = typeof options.introPadding === "number"
    ? options.introPadding
    : DEFAULT_INTRO_PADDING_SECONDS;

  const outroPadding = typeof options.outroPadding === "number"
    ? options.outroPadding
    : (purpose === "summary_outro"
      ? DEFAULT_SUMMARY_OUTRO_PADDING_SECONDS
      : DEFAULT_OUTRO_PADDING_SECONDS);

  const isMeasured = typeof audioDuration === "number" && audioDuration > 0;
  const speechDuration = isMeasured
    ? audioDuration
    : (typeof text === "string" ? estimateSpeechDuration(text, options) : 0);

  const recommendedDuration = calculateRecommendedSceneDuration({
    text,
    audioDuration,
    currentDuration: suggestedDuration,
    purpose,
    options,
  });

  // Playback window available for audio: duration minus intro offset and minimal tail buffer
  const availableWindow = Math.max(0, suggestedDuration - introPadding - 0.05);
  const overflow = Math.max(0, speechDuration - availableWindow);
  // Conflict if audio exceeds available window by more than 50ms tolerance
  const hasConflict = speechDuration > 0 && overflow > 0.05;

  const deficit = Math.max(0, recommendedDuration - suggestedDuration);

  return {
    sceneId,
    purpose,
    suggestedDuration,
    speechDuration: Math.round(speechDuration * 100) / 100,
    isMeasured,
    introPadding,
    outroPadding,
    requiredDuration: Math.round((introPadding + speechDuration + outroPadding) * 10) / 10,
    recommendedDuration,
    hasConflict,
    overflowSeconds: Math.round(overflow * 100) / 100,
    deficitSeconds: Math.round(deficit * 10) / 10,
  };
}

/**
 * Applies a timing policy to an array of scenes or a storyboard.
 *
 * @param {Array<object>} scenes - Storyboard scenes.
 * @param {string} [policy="warn"] - "warn" | "expand" | "strict".
 * @param {object} [options] - Options (speed, maxExpansionSeconds, etc.).
 * @returns {object} { scenes, conflicts, expansions, warnings }
 */
export function applyTimingPolicyToScenes(scenes, policy = "warn", options = {}) {
  if (!TIMING_POLICIES.includes(policy)) {
    throw new Error(`Invalid timing policy "${policy}". Supported policies: ${TIMING_POLICIES.join(", ")}`);
  }

  const conflicts = [];
  const expansions = [];
  const warnings = [];
  const updatedScenes = [];

  for (const scene of scenes) {
    const sc = { ...scene };
    const text = sc.creative_proposal?.voiceover_suggestion || "";
    const evalRes = evaluateSceneTiming({
      sceneId: sc.id,
      purpose: sc.purpose,
      text,
      suggestedDuration: sc.suggested_duration_seconds,
      options,
    });

    if (evalRes.hasConflict) {
      conflicts.push(evalRes);
    }

    if (policy === "expand" && evalRes.deficitSeconds > 0) {
      const oldDur = sc.suggested_duration_seconds;
      const maxExpansion = typeof options.maxExpansionSeconds === "number"
        ? options.maxExpansionSeconds
        : DEFAULT_MAX_EXPANSION_SECONDS;

      const newDur = Math.min(evalRes.recommendedDuration, oldDur + maxExpansion);
      sc.suggested_duration_seconds = newDur;

      const msg = `Scene "${sc.id}" duration expanded from ${oldDur.toFixed(1)}s to ${newDur.toFixed(1)}s to fit voiceover (${evalRes.speechDuration.toFixed(2)}s speech).`;
      expansions.push({
        sceneId: sc.id,
        oldDuration: oldDur,
        newDuration: newDur,
        speechDuration: evalRes.speechDuration,
      });
      warnings.push({
        code: "SCENE_DURATION_EXPANDED",
        severity: "info",
        message: msg,
      });
    } else if (evalRes.hasConflict) {
      const msg = `Scene "${sc.id}" voiceover duration (${evalRes.speechDuration.toFixed(2)}s) exceeds safe playback window (${(sc.suggested_duration_seconds - evalRes.introPadding).toFixed(2)}s). Narration may be truncated. Consider planning with --timing-policy expand.`;
      warnings.push({
        code: "VOICEOVER_DURATION_EXCEEDED",
        severity: policy === "strict" ? "warning" : "info",
        message: msg,
      });
    }

    // Attach non-breaking timing metadata to scene
    sc.timing = {
      estimated_speech_seconds: evalRes.speechDuration,
      intro_padding_seconds: evalRes.introPadding,
      outro_padding_seconds: evalRes.outroPadding,
      speech_fits: !evalRes.hasConflict || policy === "expand",
    };

    updatedScenes.push(sc);
  }

  return {
    scenes: updatedScenes,
    conflicts,
    expansions,
    warnings,
  };
}
