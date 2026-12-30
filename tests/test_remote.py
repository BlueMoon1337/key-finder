"""Importing songs from links (remote.py): share links, and private addresses kept out."""

import http.server
import socket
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


def _answer_once(raw: bytes, seen: list) -> int:
    """A server that sends ``raw`` as it is, then hangs up; ``seen`` gets the line that asked."""
    listener = socket.create_server(("127.0.0.1", 0))

    def run():
        connection, _ = listener.accept()
        seen.append(connection.recv(65536).split(b"\r\n")[0].decode("ascii"))
        connection.sendall(raw)
        connection.close()
        listener.close()

    threading.Thread(target=run, daemon=True).start()
    return listener.getsockname()[1]


@pytest.mark.parametrize("raw", [
    b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: 900\r\n\r\n" + b"x" * 300,
    b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nTransfer-Encoding: chunked\r\n\r\n384\r\n" + b"x" * 300,
], ids=["length", "chunked"])
def test_a_download_that_breaks_off_is_an_error(raw, monkeypatch, tmp_path, no_proxy):
    monkeypatch.setattr(remote, "_check_address", lambda address: None)
    port = _answer_once(raw, [])
    with pytest.raises(remote.UrlImportError, match="broke off"):
        remote.download(f"http://127.0.0.1:{port}/song.mp3", tmp_path / "song.mp3", 10_000)


@pytest.mark.parametrize("path, asked, name", [
    ("My Song.mp3", "/My%20Song.mp3", "My Song.mp3"),
    ("canción.mp3?clave=sí", "/canci%C3%B3n.mp3?clave=s%C3%AD", "canción.mp3"),
    ("already%20encoded%2Bplus.mp3?a=b%26c", "/already%20encoded%2Bplus.mp3?a=b%26c", "already encoded+plus.mp3"),
])
def test_links_with_spaces_and_accents(path, asked, name, monkeypatch, tmp_path, no_proxy):
    monkeypatch.setattr(remote, "_check_address", lambda address: None)
    seen = []
    port = _answer_once(b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: 3\r\n\r\nID3", seen)
    assert remote.download(f"http://127.0.0.1:{port}/{path}", tmp_path / "song.mp3", 1000) == name
    assert seen == [f"GET {asked} HTTP/1.1"]


def test_a_host_name_with_accents_is_asked_for_in_ascii():
    assert remote._ascii_url("https://bücher.example:8443/a b") == "https://xn--bcher-kva.example:8443/a%20b"
