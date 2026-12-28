"""Sound edit for The Last Paragraph. All cue times are in seconds."""
from pathlib import Path

import numpy as np
from scipy import ndimage, signal
from scipy.io import wavfile

SOURCE = Path(__file__).resolve().parent
OUTPUT = SOURCE.parent / "tmp" / "v2"
SR = 48000
TIME = np.arange(60 * SR) / SR


def at(seconds):
    return round(seconds * SR)


def gain(db):
    return 10 ** (db / 20)


def decibels(amplitude):
    return 20 * np.log10(np.maximum(1e-9, amplitude))


def read(name):
    rate, samples = wavfile.read(SOURCE / name)
    assert rate == SR and samples.dtype == np.int16
    return samples.astype(float) / 32768


def clip(samples, start, end):
    return samples[at(start):at(end)].copy()


def ramp(start, end, time):
    progress = np.clip((time - start) / (end - start), 0., 1.)
    return progress ** 2 * (3 - 2 * progress)


def add(track, samples, start, attack=.015, release=.025):
    time = np.arange(len(samples)) / SR
    fade = ramp(0, attack, time) * (1 - ramp(time[-1] - release, time[-1], time))
    if track.ndim == 2:
        fade = fade[:, None]
    length = min(len(samples), len(track) - at(start))
    track[at(start):at(start) + length] += samples[:length] * fade[:length]


def highpass(samples, hz):
    return signal.sosfilt(signal.butter(2, hz, "highpass", fs=SR, output="sos"), samples, axis=0)


def loudness(samples):
    # K-weighting at 48 kHz and overlapping 400 ms gates. The mono voice is
    # centered in the stereo mix, so both channels contribute to its power.
    weighted = signal.lfilter(
        [1.53512486, -2.69169619, 1.19839281], [1., -1.69065929, .73248077], samples, axis=0
    )
    weighted = signal.lfilter([1., -2., 1.], [1., -1.99004745, .99007225], weighted, axis=0)
    power = 2 * weighted ** 2 if samples.ndim == 1 else (weighted ** 2).sum(1)
    blocks = np.lib.stride_tricks.sliding_window_view(power, at(.4))[::at(.1)].mean(1)
    blocks = blocks[blocks > 10 ** ((-70 + .691) / 10)]
    return -.691 + 10 * np.log10(blocks[blocks > .1 * blocks.mean()].mean())


def level(samples, target):
    return samples * gain(target - loudness(samples))


def envelope(reduction, attack, hold):
    peaks = ndimage.maximum_filter1d(reduction, at(attack + hold), origin=at((hold - attack) / 2))
    return ndimage.uniform_filter1d(ndimage.uniform_filter1d(peaks, at(attack * 1.5)), at(attack * .4))


def limit(samples, ceiling):
    peaks = abs(samples) if samples.ndim == 1 else abs(samples).max(1)
    control = gain(-envelope(np.maximum(decibels(peaks) - ceiling, 0), .005, .044))
    return samples * control if samples.ndim == 1 else samples * control[:, None]


def narration(pickups=()):
    source = read("audio/story.wav").mean(1)
    patch = read("audio/sphere.wav").mean(1)
    # The pickup corrects just the pronunciation of “With SPHERE”.
    source[at(28.04):at(29.25)] = 0
    add(source, clip(patch, 0, 1.21) * gain(1.), 28.04)

    voice = np.zeros_like(TIME)
    for start, end, destination in [
        (0, 4.5, .6), (6, 16.7, 4.9), (17.5, 18.48, 15.95), (18.9, 20.9, 16.93),
        (21.6, 24.75, 19.), (25, 38.95, 22.25), (39.68, 49.75, 36.55), (51.3, 55.5, 51.1),
    ]:
        add(voice, clip(source, start, end), destination)
    for start, end, replacement in pickups:
        assert len(replacement) <= at(end) - at(start)
        voice[at(start):at(end)] = 0
        add(voice, replacement, start)
    # Remove ticks in the two pre-rolls and the tail after the last word.
    voice[:at(.78)] = 0
    voice[at(25.26):at(25.43)] = 0
    voice[at(54.38):] = 0
    voice = level(highpass(voice, 70), -17.)
    rms = np.sqrt(np.maximum(1e-10, ndimage.uniform_filter1d(voice ** 2, at(.070))))
    reduction = .54 * np.logaddexp(0., (decibels(rms) + 21.5) / 1.7) * 1.7
    voice *= gain(-envelope(reduction, .020, .090))
    voice *= gain(np.interp(TIME, [0, 24, 25, 37, 39, 46, 50, 52, 56, 60], [0, 0, .6, .6, 0, .15, .25, .6, .6, 0]))
    return limit(level(voice, -15.35), -3.45)


def score():
    piano = highpass(read("audio/score.wav"), 31.)
    bed = np.zeros((len(TIME), 2))
    # A four-bar reprise at 92 bpm puts the resolution at Ana's fourth session.
    four_bars = 16 * 60 / 92
    change = at(36.24)
    repeat = at(36.24 - four_bars)
    bed[:change] = piano[:change]
    overlap = at(.18)
    blend = ramp(0, 1, np.linspace(0., 1., overlap))[:, None]
    bed[change-overlap:change] *= 1 - blend
    bed[change-overlap:change] += piano[repeat-overlap:repeat] * blend
    bed[change:at(54.2)] = piano[repeat:repeat + at(54.2) - change]
    bed[at(53.8):at(54.2)] *= (1 - ramp(53.8, 54.2, TIME[at(53.8):at(54.2)]))[:, None]
    add(bed, clip(piano, 4.7, 10.39), 39.10 + four_bars * 1.5 - (5.21 - 4.70), .24, .76)
    bed *= gain(np.interp(
        TIME,
        [0, .15, 4, 5.14, 9.3, 10.33, 15.6, 21, 24.6, 25.5, 29, 35, 37.6, 40, 42, 46, 46.86, 47.4, 49.45, 51.2, 53.5, 54.72, 55.1, 59.1],
        [2, 4, 4, 3, 3, 1, 1.5, 1, 2, .6, .5, 1, 2, -.2, -.8, .3, 3, 4, 4, 2, 1, 6, 8, 5],
    ))[:, None]
    bed *= (1 - ramp(58.8, 59.98, TIME))[:, None]
    return bed


def ambience():
    rain = highpass(read("audio/rain.wav"), 115.)
    bed = np.zeros((len(TIME), 2))
    for index in range(5):
        add(bed, rain, index * 12.5, .24 if index == 0 else 1.5, 1.5)
    bed *= gain(np.interp(
        TIME, [0, .78, 2.8, 6., 9., 14., 16., 38., 41., 48., 50., 54., 57., 59.9],
        [27, 25, 24, 19, 19, 24, 12, 12, 20, 24, 26, 21, 21, 16],
    ))[:, None]
    bed *= (1 - ramp(58., 60., TIME))[:, None]
    return bed


def foley():
    effects = np.zeros((len(TIME), 2))
    click = read("../public/sfx_clic.wav")
    swipe = read("../public/sfx_transicion.wav")
    for instant, volume in [(8.53, -10), (10.88, -12), (27.23, -9), (29.03, -8), (46.53, -7)]:
        tap = click
        if instant == 10.88:
            tap = signal.sosfilt(signal.butter(2, 1240, fs=SR, output="sos"), click, axis=0)
            tap = signal.resample_poly(tap, 13, 10, axis=0)
        add(effects, tap * gain(volume), instant, .00025)
    for moment in (15.97, 40.4):
        add(effects, swipe * gain(-12.), moment - .5)
    keys = limit(highpass(read("audio/keys.wav"), 105.) * gain(14.), -16)
    add(effects, clip(keys, 2.65, 6.305), 47.69, .08, .03)
    add(effects, clip(keys, 7.14, 7.78) * gain(-2), 53.17, .04, .19)
    return effects


def write(name, samples):
    assert len(samples) == len(TIME) and np.max(abs(samples)) < 1
    wavfile.write(OUTPUT / name, SR, np.round(samples * 32767).astype("<i2"))


if __name__ == "__main__":
    OUTPUT.mkdir(exist_ok=True, parents=True)
    speech = narration()
    combined = speech[:, None] + score() + ambience() + foley()
    trim = -15.5 - loudness(combined)
    write("narration.wav", speech * gain(trim))
    write("mix.wav", limit(combined * gain(trim), -2.2))
