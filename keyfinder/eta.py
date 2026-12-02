"""How long a song has left to process: the estimate shown beside its percentage.

The progress bar's steps have fixed shares (analysis to 35 %, separation 45-85 %...), but how long
each takes depends on the computer, the song's length and the engine chosen. So the time is
estimated per step, two ways:

* **What this computer took before**: each finished step is remembered, as seconds per second of
  audio, in ``<data>/timings.json`` (an average that follows the latest songs). A 4-minute song
  that took Demucs 2 minutes says a 6-minute one will take 3.
* **How the step is going now**: a step that reports its own progress (the separation does) is
  timed as it goes, and that takes over from the memory as the step gets on.

Until there's either (the first separation on a computer, before it has started) there's no
estimate, and the app says so instead of guessing.
"""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

# A step's first song sets its rate; each later one moves it this far toward what it took.
LEARNING = 0.5
# The step's own progress takes over fully at this fraction done; before, it's blended in.
LIVE_TRUSTED_AT = 0.25
# Too soon to judge a step by its own progress before this much of it, or this many seconds.
LIVE_MIN_FRACTION = 0.03
LIVE_MIN_SECONDS = 3.0
# For steps never timed on this computer: rough seconds per second of audio (they're short).
DEFAULTS = {"analysis": 0.15, "finish": 0.05}


class Timings:
    """Seconds per second of audio for each step, as this computer has done them."""

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self._lock = threading.Lock()
        try:
            data = json.loads(self.path.read_text())
            self._rates = {str(k): float(v) for k, v in data.items() if isinstance(v, (int, float)) and v > 0}
        except (OSError, ValueError, AttributeError):
            self._rates = {}

    def rate(self, step: str) -> float | None:
        with self._lock:
            if step in self._rates:
                return self._rates[step]
        return DEFAULTS.get(step.split(":")[0])

    def learn(self, step: str, seconds: float, audio_seconds: float) -> None:
        if seconds <= 0 or audio_seconds < 1:
            return
        rate = seconds / audio_seconds
        with self._lock:
            old = self._rates.get(step)
            self._rates[step] = rate if old is None else old + LEARNING * (rate - old)
            data = dict(self._rates)
        try:
            tmp = self.path.with_name(f"{self.path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
            tmp.write_text(json.dumps(data, indent=1, sort_keys=True))
            tmp.replace(self.path)
        except OSError:
            pass  # only an estimate: it'll be learnt next time


class Estimate:
    """The time left for one song, which goes through ``steps`` in order."""

    def __init__(self, timings: Timings, steps: list[str], audio_seconds: float | None = None,
                 clock=time.monotonic):
        self.timings = timings
        self.steps = list(steps)
        self.audio_seconds = audio_seconds
        self.clock = clock
        self.step: str | None = None
        self.started = clock()
        self.paused_at: float | None = None

    def begin(self, step: str) -> None:
        """``step`` starts now; the one before it is done (and remembered)."""
        now = self.clock()
        if self.step is not None and self.audio_seconds:
            self.timings.learn(self.step, self._elapsed(now), self.audio_seconds)
        if step not in self.steps:
            self.steps.append(step)
        self.step, self.started, self.paused_at = step, now, None

    def replace(self, step: str) -> None:
        """The current step turned out to be ``step`` instead (a fallback): start it afresh."""
        if self.step in self.steps:
            self.steps[self.steps.index(self.step)] = step
        self.step, self.started, self.paused_at = step, self.clock(), None

    @property
    def paused(self) -> bool:
        return self.paused_at is not None

    def _elapsed(self, now: float) -> float:
        """Time the current step has been working: a pause going on now doesn't count."""
        return (self.paused_at if self.paused_at is not None else now) - self.started

    def pause(self) -> None:
        """A wait that says nothing about the step's pace (a model downloading): no estimate, and
        the time it takes isn't counted as the step's."""
        if self.paused_at is None:
            self.paused_at = self.clock()

    def resume(self) -> None:
        """The step carries on (the download's done), from where it was: the pause is left out of
        its time, so a download half way through a step (the choir model, after Demucs) neither
        restarts its clock nor counts as its work."""
        if self.paused_at is not None:
            self.started += self.clock() - self.paused_at
            self.paused_at = None

    def finish(self) -> None:
        self.begin("")  # remembers the last step
        self.step = None

    def _expected(self, step: str) -> float | None:
        rate = self.timings.rate(step)
        return None if rate is None or not self.audio_seconds else rate * self.audio_seconds

    def remaining(self, fraction: float | None = None) -> float | None:
        """Seconds left for the whole song, ``fraction`` being how far the current step is (when
        it says); None when there's nothing to go on yet."""
        if self.step is None or self.paused:
            return None
        elapsed = self._elapsed(self.clock())
        expected = self._expected(self.step)
        live = None
        if fraction is not None and fraction >= LIVE_MIN_FRACTION and elapsed >= LIVE_MIN_SECONDS:
            live = elapsed * (1 - fraction) / fraction
        if live is not None and expected is not None:
            trust = min(1.0, fraction / LIVE_TRUSTED_AT)
            current = (1 - trust) * max(expected - elapsed, 0.0) + trust * live
        elif live is not None:
            current = live
        elif expected is not None:
            current = max(expected - elapsed, 0.0)
        else:
            return None
        later = 0.0
        for step in self.steps[self.steps.index(self.step) + 1:]:
            more = self._expected(step)
            if more is None:
                return None
            later += more
        return current + later
