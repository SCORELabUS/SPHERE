"""Conform the SPACE pickup from the established voice, preserving the 60 s clock."""
from pathlib import Path
import sys
import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "v2"))
import mix

WORK = ROOT / "tmp" / "v32"


def build():
    WORK.mkdir(parents=True, exist_ok=True)
    mix.OUTPUT = WORK
    pickup = mix.read("../v32/space.wav").mean(1)
    # Keep the pauses between sync and SPACE, the contract and the two endpoints.
    # Tighten just the pause between the verb and Ana's name.
    insert = np.zeros(mix.at(10.25))
    mix.add(insert, mix.clip(pickup, .15, 4.81), .28)
    mix.add(insert, mix.clip(pickup, 4.87, 6.23), 4.88)
    mix.add(insert, mix.clip(pickup, 6.31, 8.39), 6.32)
    mix.add(insert, mix.clip(pickup, 8.42, 10.31), 8.35)
    voice = mix.narration([(30.15, 40.46, insert)])
    effects = mix.foley()
    # Carry the existing transition effect softly across the pause before “They still count”.
    air = signal.resample_poly(mix.read("../public/sfx_transicion.wav"), 5, 4, axis=0)
    air = signal.sosfilt(signal.butter(2, 2450, fs=mix.SR, output="sos"), air, axis=0)
    mix.add(effects, mix.level(air, -39), 42.49, .15, .34)
    total = voice[:, None] + mix.score() + mix.ambience() + effects
    gain = mix.gain(-15.5 - mix.loudness(total))
    mix.write("narration.wav", voice * gain)
    mix.write("mix.wav", mix.limit(total * gain, -2.2))
    cues = (ROOT / "SPHERE-SPACE-EN-V3.1.srt").read_text()
    intro, _, outro = cues.partition("\n10\n")
    assert outro.startswith("00:00:30,367")
    updated = """10
00:00:30,567 --> 00:00:32,567
On the next sync, SPACE

11
00:00:32,567 --> 00:00:36,100
validates the change
and updates Ana’s contract.

12
00:00:36,667 --> 00:00:40,267
Her app shows the new limit.
The server enforces it.
"""
    (WORK / "captions.srt").write_text(intro + "\n" + updated + "\n13\n" + outro.split("\n13\n", 1)[1])


if __name__ == "__main__":
    build()
