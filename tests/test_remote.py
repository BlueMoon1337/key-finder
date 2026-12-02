"""Importing songs from links (remote.py): share links, and private addresses kept out."""

import http.server
import threading

import pytest

from keyfinder import remote

PROXY_VARS = ("http_proxy", "https_proxy", "all_proxy", "no_proxy")


def test_google_drive_links_skip_the_virus_scan_page():
    """Drive answers big files' plain download links with a "can't scan for viruses" page."""
    for link in ("https://drive.google.com/file/d/AbC-123_x/view?usp=sharing",
                 "https://drive.google.com/open?id=AbC-123_x"):
        assert remote._rewrite_share_link(link) == (
            "https://drive.usercontent.google.com/download?id=AbC-123_x&export=download&confirm=t")


@pytest.fixture
def server():
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.end_headers()
            self.wfile.write(b"ID3 not really an mp3")

        def log_message(self, *args):
            pass

    httpd = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield httpd.server_address[1]
    httpd.shutdown()
    httpd.server_close()


@pytest.fixture
def no_proxy(monkeypatch):
    for name in PROXY_VARS:
        monkeypatch.delenv(name, raising=False)
        monkeypatch.delenv(name.upper(), raising=False)


def test_a_name_that_turns_private_after_the_check_is_refused(monkeypatch, tmp_path, server, no_proxy):
    """The link's name looked public when checked, but the connection lands on this computer."""
    monkeypatch.setattr(remote, "check_url", lambda url: url)
    with pytest.raises(remote.UrlImportError, match="private or local"):
        remote.download(f"http://127.0.0.1:{server}/song.mp3", tmp_path / "song.mp3", 1000)
    assert not (tmp_path / "song.mp3").exists()


def test_a_proxy_on_the_local_network_is_fine(monkeypatch, tmp_path, server, no_proxy):
    monkeypatch.setattr(remote, "check_url", lambda url: url)
    monkeypatch.setenv("http_proxy", f"http://127.0.0.1:{server}")
    name = remote.download("http://example.com/song.mp3", tmp_path / "song.mp3", 1000)
    assert name == "song.mp3" and (tmp_path / "song.mp3").read_bytes().startswith(b"ID3")
