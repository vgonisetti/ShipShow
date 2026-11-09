# scripts/render/synthesize_neural_narration.py
# Storyboard-driven local neural voiceover generator using Kokoro TTS (ONNX)
import argparse
import json
import os
import sys
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

def trim_silence(samples, sample_rate, threshold_db=-42.0, pad_ms=70):
    """Trim leading and trailing silence below threshold_db while retaining subtle padding."""
    threshold = 10.0 ** (threshold_db / 20.0)
    abs_samples = np.abs(samples)
    mask = abs_samples > threshold
    if not np.any(mask):
        return samples
    start = max(0, np.argmax(mask) - int(sample_rate * (pad_ms / 1000.0)))
    end = min(len(samples), len(samples) - np.argmax(mask[::-1]) + int(sample_rate * (pad_ms / 1000.0)))
    return samples[start:end]

def normalize_peak(samples, target_peak_db=-1.0):
    """Normalize peak audio to target_peak_db to avoid clipping while ensuring consistent volume."""
    target_peak = 10.0 ** (target_peak_db / 20.0)
    current_peak = np.max(np.abs(samples))
    if current_peak > 0:
        return samples * (target_peak / current_peak)
    return samples

def extract_cues_from_storyboard(storyboard_data):
    """Extract and validate voiceover cues from storyboard scenes."""
    if not isinstance(storyboard_data, dict):
        raise ValueError("Invalid storyboard: expected JSON object.")

    scenes = storyboard_data.get("scenes")
    if not isinstance(scenes, list) or len(scenes) == 0:
        raise ValueError("Storyboard contains no scenes.")

    cues = []
    for scene in scenes:
        scene_id = scene.get("id")
        if not scene_id or not isinstance(scene_id, str):
            raise ValueError("Scene missing valid 'id'.")

        cp = scene.get("creative_proposal")
        if not cp or not isinstance(cp, dict):
            raise ValueError(f"Scene '{scene_id}' missing 'creative_proposal'.")

        text = cp.get("voiceover_suggestion")
        if text is None or not isinstance(text, str) or not text.strip():
            raise ValueError(
                f"Scene '{scene_id}' is missing required voiceover text in creative_proposal.voiceover_suggestion. "
                "Actionable: Provide voiceover text in the storyboard or render with --no-audio."
            )

        duration = float(scene.get("suggested_duration_seconds", 5.0))
        cues.append({
            "id": scene_id,
            "text": text.strip(),
            "max_duration": duration,
        })

    return cues

def synthesize_narration(
    storyboard_path=None,
    cues=None,
    model_path="models/kokoro/kokoro-v1.0.onnx",
    voices_path="models/kokoro/voices-v1.0.bin",
    voice="af_heart",
    speed=1.05,
    output_dir="validation_run/narration",
):
    # Validate speed within reasonable acoustic bounds
    if not (0.8 <= speed <= 1.3):
        raise ValueError(f"Speed {speed} is outside reasonable limits [0.8, 1.3]. Do not artificially rush speech.")

    # Validate weights
    if not os.path.exists(model_path):
        raise FileNotFoundError(f"Kokoro model not found at '{model_path}'. Check models directory or run 'shipshow doctor'.")
    if not os.path.exists(voices_path):
        raise FileNotFoundError(f"Kokoro voices file not found at '{voices_path}'. Check models directory or run 'shipshow doctor'.")

    # Resolve cues
    if cues is None:
        if not storyboard_path:
            raise ValueError("Either --storyboard or cues must be provided.")
        if not os.path.exists(storyboard_path):
            raise FileNotFoundError(f"Storyboard file not found at '{storyboard_path}'.")
        with open(storyboard_path, "r", encoding="utf-8") as f:
            sb_data = json.load(f)
        cues = extract_cues_from_storyboard(sb_data)

    if not cues:
        raise ValueError("No voiceover cues found to synthesize.")

    os.makedirs(output_dir, exist_ok=True)
    kokoro = Kokoro(model_path, voices_path)

    results = []
    print(f"Synthesizing {len(cues)} scenes with Kokoro TTS (voice: '{voice}', speed: {speed:.2f})...")

    for cue in cues:
        scene_id = cue["id"]
        text = cue["text"]
        max_dur = cue["max_duration"]

        samples, sample_rate = kokoro.create(
            text,
            voice=voice,
            speed=speed,
            lang="en-us"
        )

        # Post-processing: silence trimming + gentle peak normalization (-1 dBFS)
        trimmed = trim_silence(samples, sample_rate, threshold_db=-42.0, pad_ms=70)
        processed = normalize_peak(trimmed, target_peak_db=-1.0)

        out_path = os.path.join(output_dir, f"{scene_id}.wav")
        sf.write(out_path, processed, sample_rate)

        duration = len(processed) / sample_rate
        fits = duration <= max_dur
        results.append({
            "scene_id": scene_id,
            "text": text,
            "duration": round(duration, 3),
            "max_duration": round(max_dur, 3),
            "fits": fits,
            "file": out_path
        })
        status = "FITS" if fits else "EXCEEDS"
        print(f"  [{scene_id}] '{text}' -> {duration:.2f}s (scene: {max_dur:.2f}s) [{status}]")

    # Write manifest for caching & tracking
    manifest_path = os.path.join(output_dir, "narration_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({
            "voice": voice,
            "speed": speed,
            "cues": results
        }, f, indent=2)

    return results

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Storyboard-driven neural voiceover generator using Kokoro TTS")
    parser.add_argument("--storyboard", help="Path to storyboard JSON file")
    parser.add_argument("--cues-json", help="Optional JSON string of scene cues")
    parser.add_argument("--model", default="models/kokoro/kokoro-v1.0.onnx", help="Path to kokoro onnx model")
    parser.add_argument("--voices", default="models/kokoro/voices-v1.0.bin", help="Path to voices.bin")
    parser.add_argument("--voice", default="af_heart", help="Kokoro voice code (e.g. af_heart, am_adam)")
    parser.add_argument("--speed", type=float, default=1.05, help="Speech rate multiplier [0.8, 1.3]")
    parser.add_argument("--output-dir", default="validation_run/narration", help="Output directory")
    args = parser.parse_args()

    cues = None
    if args.cues_json:
        cues = json.loads(args.cues_json)

    try:
        results = synthesize_narration(
            storyboard_path=args.storyboard,
            cues=cues,
            model_path=args.model,
            voices_path=args.voices,
            voice=args.voice,
            speed=args.speed,
            output_dir=args.output_dir,
        )
    except Exception as err:
        sys.stderr.write(f"Error (SYNTHESIS_FAILED): {err}\n")
        sys.exit(1)
