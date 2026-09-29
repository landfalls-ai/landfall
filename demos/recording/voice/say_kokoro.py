# say_kokoro.py <voice> <out.wav> <text...> : one narration line with Kokoro (24 kHz mono WAV)
import sys, numpy as np, soundfile as sf
import espeakng_loader
# The wheel's bundled eSpeak data is incomplete on macOS arm64; use Homebrew's espeak-ng.
espeakng_loader.get_library_path = lambda: "/opt/homebrew/lib/libespeak-ng.1.dylib"
espeakng_loader.get_data_path = lambda: "/opt/homebrew/share/espeak-ng-data"
from kokoro import KPipeline
voice, out, text = sys.argv[1], sys.argv[2], " ".join(sys.argv[3:])
pipe = KPipeline(lang_code="a" if voice.startswith("a") else "b")
import os; chunks = [audio for _, _, audio in pipe(text, voice=voice, speed=float(os.environ.get("VO_SPEED", "1.0")))]
sf.write(out, np.concatenate(chunks), 24000)
print(out, round(sum(len(c) for c in chunks) / 24000, 2), "s")
