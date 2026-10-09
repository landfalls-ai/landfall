# make_dialog.py: a spoken exchange between the room's people, as one fake microphone file per person.
#
# Chrome's --use-file-for-fake-audio-capture plays one WAV as a browser's microphone, on a loop. For two
# people to hold a conversation in the room's voice channel, each browser gets a file that has only that
# person's lines, at their conversation times, and silence where the other person speaks. Both files have
# the same length, so once both loops start in phase (sync_mics.py) the room hears the conversation.
#
# Run with the Kokoro venv (it has numpy and soundfile):
#   VIRTUAL_ENV=$H/tts PATH=$H/tts/bin:$PATH $H/tts/bin/python make_dialog.py dialog.json <out dir>
#
# dialog.json:
#   {"people": {"j": {"name": "jhonny", "voice": "am_michael"}, "p": {"name": "pickjonathan", "voice": "am_fenrir"}},
#    "lead": 2.0, "gap": 0.8, "tail": 3.0,
#    "lines": [["j", "pickjonathan, I'm watching the edge..."], ["p", "Yes. Codex found it..."]]}
#
# Writes <out>/line<N>-<key>.wav (Kokoro, 24 kHz), <out>/mic-<name>.wav per person and <out>/dialog-mix.wav
# (48 kHz mono 16-bit PCM, the format Chrome's fake capture reads), and <out>/timeline.json
# {total, place: [[key, file, start_s]]}. The mix is what the edit lays under the voice scene.
import json, os, subprocess, sys

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
spec, out = json.load(open(sys.argv[1])), sys.argv[2]
os.makedirs(out, exist_ok=True)
SR = 24000

place, clips, t = [], [], spec.get("lead", 2.0)
for n, (key, text) in enumerate(spec["lines"], 1):
    wav = os.path.join(out, f"line{n}-{key}.wav")
    if not os.path.exists(wav):
        subprocess.run([sys.executable, os.path.join(HERE, "say_kokoro.py"), spec["people"][key]["voice"], wav, text], check=True)
    audio, sr = sf.read(wav, dtype="float32")
    assert sr == SR, f"{wav}: expected {SR} Hz from Kokoro, got {sr}"
    place.append([key, os.path.basename(wav), round(t, 3)])
    clips.append((key, t, audio))
    t += len(audio) / SR + spec.get("gap", 0.8)
total = t - spec.get("gap", 0.8) + spec.get("tail", 3.0)
frames = int(round(total * SR))


def write48(path, samples):
    tmp = path + ".24k.wav"
    sf.write(tmp, samples, SR, subtype="PCM_16")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp, "-ar", "48000", "-ac", "1", "-sample_fmt", "s16", path], check=True)
    os.remove(tmp)


mix = np.zeros(frames, dtype="float32")
for key, person in spec["people"].items():
    track = np.zeros(frames, dtype="float32")
    for k, start, audio in clips:
        if k == key:
            i = int(round(start * SR))
            track[i:i + len(audio)] += audio
    mix += track
    write48(os.path.join(out, f"mic-{person['name']}.wav"), track)
write48(os.path.join(out, "dialog-mix.wav"), mix)
json.dump({"total": round(total, 3), "place": place}, open(os.path.join(out, "timeline.json"), "w"), indent=1)
print(json.dumps({"total_s": round(total, 2), "lines": place}))
