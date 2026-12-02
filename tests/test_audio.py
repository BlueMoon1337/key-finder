"""Decoding files that are damaged or cut short: what can be read is kept, as players do."""

import numpy as np
import pytest
from synth import progression

from keyfinder import audio

SR = 22050


@pytest.fixture(scope="module")
def song():
    y = progression([(0, "maj"), (5, "maj")], bpm=120, repeats=6)
    return np.vstack([y, y]), y.size / SR


@pytest.mark.parametrize("ext", ["mp3", "flac", "wav"])
def test_a_file_cut_short_keeps_what_arrived(tmp_path, song, ext):
    y, seconds = song
    path = tmp_path / f"song.{ext}"
    audio.save(path, y, SR)
    data = path.read_bytes()
    path.write_bytes(data[: len(data) * 2 // 3])
    out = audio.load(path, SR)
    assert 0.5 * seconds < out.size / SR < 0.8 * seconds


@pytest.mark.parametrize("ext", ["mp3", "m4a", "flac", "wav"])
def test_a_damaged_stretch_is_skipped(tmp_path, song, ext):
    y, seconds = song
    path = tmp_path / f"song.{ext}"
    audio.save(path, y, SR)
    data = bytearray(path.read_bytes())
    mid = len(data) // 2
    data[mid:mid + 4000] = np.random.default_rng(1).integers(0, 256, 4000, dtype=np.uint8).tobytes()
    path.write_bytes(bytes(data))
    assert audio.load(path, SR).size / SR > 0.9 * seconds


def test_noise_isnt_a_song(tmp_path):
    path = tmp_path / "junk.mp3"
    path.write_bytes(np.random.default_rng(3).integers(0, 256, 200_000, dtype=np.uint8).tobytes())
    with pytest.raises(audio.AudioError):
        audio.load(path)
