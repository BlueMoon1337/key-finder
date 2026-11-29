"""The engine's HTTPS (net.py): trusted certificates even where the system offers none, as in the
desktop app's frozen engine on a Mac, and every download using them. No network is used."""

import io
import ssl
import urllib.request

import certifi
import pytest

from keyfinder import lyrics, net, remote, roformer, vocal_split


def certifi_count() -> int:
    return open(certifi.where(), encoding="ascii").read().count("BEGIN CERTIFICATE")


def test_trusts_root_certificates_without_the_systems(monkeypatch):
    """The frozen engine's OpenSSL finds no system certificates; certifi's are there all the same."""
    monkeypatch.setenv("SSL_CERT_FILE", "/nonexistent/cert.pem")
    monkeypatch.setenv("SSL_CERT_DIR", "/nonexistent")
    assert ssl.create_default_context().get_ca_certs() == []  # what plain urllib would have
    context = net.ssl_context()
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    assert len(context.get_ca_certs()) == certifi_count() > 100


def test_keeps_the_systems_certificates_too(monkeypatch, tmp_path):
    """A network that inspects HTTPS puts its own certificate in the system's store: still trusted."""
    own = tmp_path / "own.pem"
    own.write_text(open(certifi.where(), encoding="ascii").read().split("-----END CERTIFICATE-----")[0]
                   + "-----END CERTIFICATE-----\n")
    monkeypatch.setenv("SSL_CERT_FILE", str(own))
    monkeypatch.setenv("SSL_CERT_DIR", "/nonexistent")
    assert len(net.ssl_context().get_ca_certs()) >= certifi_count()


@pytest.fixture
def opened(monkeypatch):
    """urlopen stood in for: records the context each request was made with."""
    seen = []

    def fake_urlopen(request, timeout=None, context=None):
        seen.append(context)
        return io.BytesIO(fake_urlopen.body)

    fake_urlopen.body = b""
    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return seen, fake_urlopen


def test_lyrics_lookups_use_it(monkeypatch):
    monkeypatch.undo()  # the tests' offline stand-in for LRCLIB; this test has its own
    seen = []

    def fake_urlopen(request, timeout=None, context=None):
        seen.append(context)
        return io.BytesIO(b"[]")

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    assert lyrics._get_json("https://lrclib.net/api/search?q=x") == []
    assert isinstance(seen[0], ssl.SSLContext) and seen[0].get_ca_certs()


def test_choir_model_download_uses_it(monkeypatch, tmp_path, opened):
    import hashlib

    seen, fake = opened
    fake.body = b"weights" * 100
    vocal_split.configure(tmp_path)
    monkeypatch.setitem(vocal_split.MODEL, "url", "https://example.invalid/model.onnx")
    monkeypatch.setitem(vocal_split.MODEL, "size", len(fake.body))
    monkeypatch.setitem(vocal_split.MODEL, "sha256", hashlib.sha256(fake.body).hexdigest())
    vocal_split.ensure()
    assert vocal_split.is_downloaded() and isinstance(seen[0], ssl.SSLContext) and seen[0].get_ca_certs()


def test_song_links_use_it(monkeypatch, tmp_path):
    handlers = []

    class Stop(Exception):
        pass

    def fake_build_opener(*given):
        handlers.extend(given)

        class Opener:
            def open(self, request, timeout=None):
                raise Stop()

        return Opener()

    monkeypatch.setattr(remote, "check_url", lambda url: url)
    monkeypatch.setattr(urllib.request, "build_opener", fake_build_opener)
    with pytest.raises(Stop):
        remote.download("https://example.com/song.mp3", tmp_path / "song.mp3", 1000)
    https = [h for h in handlers if isinstance(h, urllib.request.HTTPSHandler)]
    assert https and https[0]._context.get_ca_certs()


def test_vocal_model_download_uses_it():
    assert roformer._ssl_context().get_ca_certs()
