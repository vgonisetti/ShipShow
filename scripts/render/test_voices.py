import os
import soundfile as sf
from kokoro_onnx import Kokoro

os.makedirs("validation_run/voice_samples", exist_ok=True)

kokoro = Kokoro("models/kokoro/kokoro-v1.0.onnx", "models/kokoro/voices-v1.0.bin")

sample_text = "Meet FIN OS Pro. Explore your spending patterns and financial insights."

candidates = ["af_heart", "am_adam", "af_bella", "am_michael", "af_sarah"]

for voice in candidates:
    print(f"Synthesizing sample with voice: {voice}...")
    samples, sample_rate = kokoro.create(
        sample_text,
        voice=voice,
        speed=1.0,
        lang="en-us"
    )
    out_path = f"validation_run/voice_samples/sample_{voice}.wav"
    sf.write(out_path, samples, sample_rate)
    print(f"  -> Saved {out_path} ({len(samples)/sample_rate:.2f}s)")

print("All test samples synthesized.")
