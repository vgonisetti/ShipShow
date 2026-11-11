// scripts/render/alignment.mjs
// Speech Alignment & Caption Segmentation Subsystem for ShipShow Phase 13.
//
// Separates word-level timing into three distinct responsibilities:
//   1. Speech alignment: determine start and end timestamps per spoken word.
//   2. Caption segmentation: group 2-4 words into coherent readable on-screen segments.
//   3. Grounded claim traceability: link every cue to storyboard claim_ids.
//
// Guarantees:
//   - Transparent labeling: "measured" vs "approximate_syllable".
//   - Zero hallucination: captions are derived strictly from approved voiceover_suggestion.
//   - Fallback transparency: never implies measured precision when approximated.

import { writeFileSync } from "node:fs";
import path from "node:path";

export const TOOL_NAME = "speech-alignment-coordinator";
export const TOOL_VERSION = "0.1.0";

/**
 * Deterministically estimates syllable count for an English word using
 * acoustic-phonetic heuristics (vowel clusters, diphthongs, silent endings).
 *
 * @param {string} word - Single word token.
 * @returns {number} Estimated syllable count (minimum 1).
 */
export function countSyllables(word) {
  if (typeof word !== "string") return 1;

  // Words with numbers or digits
  if (/\d/.test(word)) {
    const digits = word.replace(/\D/g, "");
    return Math.max(1, Math.ceil(digits.length * 0.75));
  }

  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (clean.length === 0) return 1;
  if (clean.length <= 2) return 1;

  // Strip common trailing silent vowels / suffixes
  let stripped = clean
    .replace(/(?:[^laeiouy]|ed|es|e)$/, "")
    .replace(/^y/, "");

  const vowelMatches = stripped.match(/[aeiouy]{1,2}/g);
  return vowelMatches ? Math.max(1, vowelMatches.length) : 1;
}

/**
 * Segments an array of word tokens into groups of 2-4 words,
 * breaking cleanly on punctuation boundaries (period, exclamation, question mark, comma).
 *
 * @param {Array<string>} words - List of word tokens.
 * @param {object} [options]
 * @param {number} [options.minWords=2] - Minimum words per group.
 * @param {number} [options.maxWords=4] - Maximum words per group.
 * @returns {Array<Array<number>>} Array of index ranges [startIndex, endIndex] for each segment.
 */
export function segmentWordIndices(words, options = {}) {
  const minWords = typeof options.minWords === "number" ? Math.max(1, options.minWords) : 2;
  const maxWords = typeof options.maxWords === "number" ? Math.max(minWords, options.maxWords) : 4;

  if (!Array.isArray(words) || words.length === 0) return [];

  const segments = [];
  let segStart = 0;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const currentLength = i - segStart + 1;
    const hasPunctuationBreak = /[.!?]$/.test(word) || (currentLength >= minWords && /[,;:]$/.test(word));
    const isAtMax = currentLength >= maxWords;
    const isLastWord = i === words.length - 1;

    if (hasPunctuationBreak || isAtMax || isLastWord) {
      // Avoid leaving an orphaned single word at the end if possible
      const remainingAfterThis = words.length - 1 - i;
      if (remainingAfterThis === 1 && !hasPunctuationBreak && currentLength < maxWords) {
        // Carry forward to include the next word in this segment instead of leaving a single orphan
        continue;
      }
      segments.push([segStart, i]);
      segStart = i + 1;
    }
  }

  return segments;
}

/**
 * Calculates approximate syllable-weighted word timing when measured neural alignment is unavailable.
 * Explicitly marks every cue with alignment_method: "approximate_syllable".
 *
 * @param {string} text - Approved voiceover text.
 * @param {number} totalDuration - Measured audio or scene duration in seconds.
 * @param {object} [options]
 * @param {number} [options.leadPadding=0.15] - Start silence padding.
 * @param {number} [options.tailPadding=0.15] - End silence padding.
 * @param {Array<string>} [options.claimIds=[]] - Grounded claim IDs to associate with cues.
 * @returns {Array<object>} Word cues with approximate start/end timestamps.
 */
export function alignSpeechApproximateSyllable(text, totalDuration, options = {}) {
  if (typeof text !== "string" || text.trim().length === 0) return [];

  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const leadPadding = typeof options.leadPadding === "number" ? options.leadPadding : 0.15;
  const tailPadding = typeof options.tailPadding === "number" ? options.tailPadding : 0.15;
  const claimIds = Array.isArray(options.claimIds) ? options.claimIds : [];

  const safeTotal = Math.max(0.5, totalDuration);
  const speechBudget = Math.max(0.2, safeTotal - leadPadding - tailPadding);

  // Compute syllable weights and punctuation pause weights
  const syllables = words.map((w) => countSyllables(w));
  const pauses = words.map((w) => {
    if (/[.!?]$/.test(w)) return 0.20;
    if (/[,;:]$/.test(w)) return 0.10;
    return 0;
  });

  const totalPauses = pauses.reduce((acc, p) => acc + p, 0);
  const availableForSyllables = Math.max(0.1, speechBudget - totalPauses);
  const totalSyllables = Math.max(1, syllables.reduce((acc, s) => acc + s, 0));
  const timePerSyllable = availableForSyllables / totalSyllables;

  // Segment groups
  const segmentRanges = segmentWordIndices(words, options);
  const wordToSegmentId = new Map();
  segmentRanges.forEach(([startIdx, endIdx], sIdx) => {
    const segId = `seg-${sIdx + 1}`;
    for (let k = startIdx; k <= endIdx; k++) {
      wordToSegmentId.set(k, segId);
    }
  });

  const cues = [];
  let cursor = leadPadding;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const syl = syllables[i];
    const pause = pauses[i];
    const wordDuration = Math.max(0.12, syl * timePerSyllable);

    const start = Math.round(cursor * 100) / 100;
    const end = Math.round(Math.min(safeTotal - 0.05, cursor + wordDuration) * 100) / 100;

    cues.push({
      text: word,
      start,
      end: Math.max(start + 0.05, end),
      alignment_method: "approximate_syllable",
      segment_id: wordToSegmentId.get(i) || `seg-1`,
      ...(claimIds.length > 0 ? { claim_ids: claimIds } : {}),
    });

    cursor = end + pause;
  }

  return cues;
}

/**
 * Universal speech alignment coordinator.
 * Accepts either measured word timestamps (from neural TTS/forced alignment)
 * or falls back to syllable-weighted interpolation.
 *
 * @param {object} params
 * @param {string} params.text - Approved voiceover text.
 * @param {number} params.audioDuration - Total measured audio duration in seconds.
 * @param {Array<object>} [params.measuredWordTimings] - Word timings if measured.
 * @param {Array<string>} [params.claimIds=[]] - Verified claim IDs from the scene.
 * @param {object} [params.options]
 * @returns {Array<object>} Formatted caption cues conforming to storyboard.schema.json.
 */
export function alignSpeech({
  text,
  audioDuration,
  measuredWordTimings = null,
  claimIds = [],
  options = {},
}) {
  if (typeof text !== "string" || text.trim().length === 0) return [];

  const verifiedClaimIds = Array.isArray(claimIds) ? claimIds : [];

  // Measured timing path
  if (Array.isArray(measuredWordTimings) && measuredWordTimings.length > 0) {
    const words = measuredWordTimings.map((m) => m.text);
    const segmentRanges = segmentWordIndices(words, options);
    const wordToSegmentId = new Map();
    segmentRanges.forEach(([startIdx, endIdx], sIdx) => {
      const segId = `seg-${sIdx + 1}`;
      for (let k = startIdx; k <= endIdx; k++) {
        wordToSegmentId.set(k, segId);
      }
    });

    return measuredWordTimings.map((item, idx) => ({
      text: item.text,
      start: Math.round(Math.max(0, item.start) * 100) / 100,
      end: Math.round(Math.max(item.start + 0.05, item.end) * 100) / 100,
      alignment_method: "measured",
      segment_id: wordToSegmentId.get(idx) || `seg-1`,
      ...(verifiedClaimIds.length > 0 ? { claim_ids: verifiedClaimIds } : {}),
    }));
  }

  // Fallback: approximate syllable-weighted alignment
  return alignSpeechApproximateSyllable(text, audioDuration, {
    ...options,
    claimIds: verifiedClaimIds,
  });
}

/**
 * Generates speech cues for all scenes in a storyboard and caches them.
 * Captions are strictly extracted from approved voiceover_suggestion and
 * linked to genuine grounded claim IDs.
 *
 * @param {object} storyboard - Full storyboard JSON object.
 * @param {Map<string, object>} [audioCuesMap] - Map of sceneId -> { duration, filePath }.
 * @param {object} [options]
 * @param {string} [options.outputDir] - Directory to write speech-cues.json if desired.
 * @returns {object} Speech cues manifest containing alignment summary and per-scene cues.
 */
export function generateSpeechCuesForStoryboard(storyboard, audioCuesMap = new Map(), options = {}) {
  if (!storyboard || !Array.isArray(storyboard.scenes)) {
    throw new Error("Invalid storyboard: missing scenes array.");
  }

  const manifest = {
    schema_version: "1.0.0",
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    alignment_summary: {
      total_scenes: storyboard.scenes.length,
      total_cues: 0,
      measured_cues: 0,
      approximate_cues: 0,
    },
    scenes: {},
  };

  for (const scene of storyboard.scenes) {
    const text = scene.creative_proposal?.voiceover_suggestion;
    if (!text || typeof text !== "string" || text.trim().length === 0) {
      manifest.scenes[scene.id] = [];
      continue;
    }

    const audioEntry = audioCuesMap?.get(scene.id);
    const audioDur = typeof audioEntry === "object" && audioEntry?.duration
      ? audioEntry.duration
      : (typeof audioEntry === "number" ? audioEntry : scene.suggested_duration_seconds || 5.0);

    // Grounded claim traceability: only link verified, grounded claims
    const groundedClaimIds = (scene.claims || [])
      .filter((c) => c && c.is_grounded === true && typeof c.claim_id === "string")
      .map((c) => c.claim_id);

    const cues = alignSpeech({
      text,
      audioDuration: audioDur,
      claimIds: groundedClaimIds,
      options,
    });

    // Attach to scene in memory
    scene.caption_cues = cues;
    manifest.scenes[scene.id] = cues;

    // Tally summary statistics
    manifest.alignment_summary.total_cues += cues.length;
    for (const cue of cues) {
      if (cue.alignment_method === "measured") {
        manifest.alignment_summary.measured_cues++;
      } else {
        manifest.alignment_summary.approximate_cues++;
      }
    }
  }

  // Optionally write manifest file
  if (options.outputDir) {
    const manifestPath = path.join(options.outputDir, "speech-cues.json");
    try {
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    } catch {}
  }

  return manifest;
}
