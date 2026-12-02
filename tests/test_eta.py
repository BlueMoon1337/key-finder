"""The time left for a song being processed (eta.py), on a stand-in clock."""

import json

import numpy as np
import pytest

from keyfinder import audio, eta


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def test_nothing_to_go_on_says_so(tmp_path):
    """The first separation on a computer: no estimate until it has started and shown its pace."""
    clock = Clock()
    est = eta.Estimate(eta.Timings(tmp_path / "t.json"), ["analysis", "separate:demucs:4stems", "finish:4stems"],
                       240, clock)
    est.begin("analysis")
    assert est.remaining() is None  # the separation after it has never been timed
    est.begin("separate:demucs:4stems")
    assert est.remaining(0.0) is None
    clock.now += 2
    assert est.remaining(0.01) is None  # too soon to judge
    clock.now += 18
    # 20 s for the first 10 %: 180 s more, and the finish's rough default (0.05 s per audio second).
    assert est.remaining(0.1) == pytest.approx(180 + 12)


def test_learns_from_finished_songs(tmp_path):
    path = tmp_path / "t.json"
    clock = Clock()
    steps = ["analysis", "separate:demucs:4stems", "finish:4stems"]
    est = eta.Estimate(eta.Timings(path), steps, 240, clock)
    for step, seconds in (("analysis", 24), ("separate:demucs:4stems", 120), ("finish:4stems", 12)):
        est.begin(step)
        clock.now += seconds
    est.finish()
    rates = json.loads(path.read_text())
    assert rates == pytest.approx({"analysis": 0.1, "separate:demucs:4stems": 0.5, "finish:4stems": 0.05})

    # A song twice as long, on the same computer: twice the time, known from the start.
    est = eta.Estimate(eta.Timings(path), steps, 480, clock)
    est.begin("analysis")
    assert est.remaining() == pytest.approx(48 + 240 + 24)
    clock.now += 10
    assert est.remaining() == pytest.approx(38 + 240 + 24)
    clock.now += 100  # analysis running long: it can't go below nothing left for it
    assert est.remaining() == pytest.approx(240 + 24)


def test_the_steps_own_pace_takes_over(tmp_path):
    """Memory says 120 s; this song is going twice as slow. By a quarter done, the pace wins."""
    timings = eta.Timings(tmp_path / "t.json")
    timings.learn("separate:best:4stems", 120, 240)
    clock = Clock()
    est = eta.Estimate(timings, ["separate:best:4stems"], 240, clock)
    est.begin("separate:best:4stems")
    clock.now += 24
    blended = est.remaining(0.1)  # memory: 96 left; pace: 216 left; trusted 40 %
    assert blended == pytest.approx(0.6 * 96 + 0.4 * 216)
    clock.now += 36
    assert est.remaining(0.25) == pytest.approx(180)  # 60 s a quarter: 180 more


def test_later_songs_move_the_memory_halfway(tmp_path):
    timings = eta.Timings(tmp_path / "t.json")
    timings.learn("finish:2stems", 10, 100)
    timings.learn("finish:2stems", 30, 100)
    assert timings.rate("finish:2stems") == pytest.approx(0.2)
    assert eta.Timings(tmp_path / "t.json").rate("finish:2stems") == pytest.approx(0.2)


def test_a_download_isnt_timed(tmp_path):
    """While a model downloads there's no estimate, and the step's clock starts after it."""
    timings = eta.Timings(tmp_path / "t.json")
    clock = Clock()
    est = eta.Estimate(timings, ["separate:demucs:4stems", "finish:4stems"], 240, clock)
    est.begin("separate:demucs:4stems")
    est.pause()
    clock.now += 300
    assert est.remaining(0.0) is None
    est.resume()
    clock.now += 12
    est.begin("finish:4stems")
    assert timings.rate("separate:demucs:4stems") == pytest.approx(12 / 240)


def test_a_download_half_way_through_a_step(tmp_path):
    """The choir model downloads after Demucs has done its part: the separation's clock and its
    progress carry on from where they were, and the download isn't remembered as separating."""
    timings = eta.Timings(tmp_path / "t.json")
    clock = Clock()
    est = eta.Estimate(timings, ["separate:demucs:4stems+choir"], 240, clock)
    est.begin("separate:demucs:4stems+choir")
    clock.now += 120
    assert est.remaining(0.6) == pytest.approx(80)
    est.pause()
    clock.now += 280
    assert est.remaining(0.6) is None
    est.resume()
    clock.now += 5
    assert est.remaining(0.62) == pytest.approx(125 * 0.38 / 0.62)  # not 5 s * 0.38 / 0.62
    clock.now += 70
    est.finish()
    assert timings.rate("separate:demucs:4stems+choir") * 240 == pytest.approx(195)


def test_a_damaged_memory_is_ignored(tmp_path):
    path = tmp_path / "t.json"
    path.write_text("{not json")
    assert eta.Timings(path).rate("separate:demucs:4stems") is None
    path.write_text(json.dumps({"analysis": "fast", "separate:dsp:2stems": -1, "finish:none": 0.2}))
    t = eta.Timings(path)
    assert t.rate("separate:dsp:2stems") is None and t.rate("finish:none") == 0.2
    assert t.rate("analysis") == eta.DEFAULTS["analysis"]


def test_songs_report_their_time_left(tmp_path):
    """Processing writes an estimate as it goes, clears it when done, and remembers the steps."""
    from synth import progression

    from keyfinder.jobs import JobStore

    y = progression([(9, "min"), (2, "min"), (4, "maj"), (9, "min")], bpm=100, repeats=2)
    source = tmp_path / "song.wav"
    audio.save(source, np.vstack([y, y]), 22050)
    store = JobStore(tmp_path / "data", inline=True)
    seen = []
    update = store._update

    def spy(song_id, **fields):
        if "eta" in fields:
            seen.append((fields.get("stage"), fields["eta"]))
        return update(song_id, **fields)

    store._update = spy
    song = store.create("song.wav", source, mode="2stems", backend="dsp")
    assert song["status"] == "ready" and song["eta"] is None
    assert seen[-1][1] is None and any(e is not None for _, e in seen)
    rates = json.loads((tmp_path / "data" / "timings.json").read_text())
    assert set(rates) == {"analysis", "separate:dsp:2stems", "finish:2stems"}
    assert store.summary(song)["eta"] is None

    # The second song is estimated from the first from the start.
    seen.clear()
    audio.save(source, np.vstack([y, y]), 22050)  # the first was moved into the library
    store.create("song.wav", source, mode="2stems", backend="dsp")
    assert seen[1][1] is not None
