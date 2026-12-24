"""The faster ways of working things out give what the plain ones do."""

import numpy as np
import pytest
from scipy import ndimage

from keyfinder import features


@pytest.mark.parametrize("size", [1, 2, 16, 17, 129])
@pytest.mark.parametrize("dtype", [np.float32, np.float64])
def test_running_median_is_the_median_filter(size, dtype):
    x = np.random.default_rng(size).random((12, 200)).astype(dtype)
    assert np.array_equal(features.running_median(x, size), ndimage.median_filter(x, size=(1, size)))


def test_onset_strengths_are_the_two_envelopes():
    y = np.random.default_rng(0).standard_normal(22050 * 3).astype(np.float32)
    whole, bass = features.onset_strengths(y, 22050)
    assert np.array_equal(whole, features.onset_strength(y, 22050))
    assert np.array_equal(bass, features.onset_strength(y, 22050, max_freq=200.0))
