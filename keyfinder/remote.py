"""Importing songs from public URLs (cloud storage share links, direct file links).

The server fetches arbitrary user-supplied URLs, so requests are limited to
http(s) on public addresses (checked again on every redirect) to keep the
importer from reaching services on the host's private network.
"""

from __future__ import annotations

import http.client
import ipaddress
import re
import socket
import urllib.parse
import urllib.request
from email.message import Message
from pathlib import Path

from . import net

TIMEOUT = 30
USER_AGENT = "KeyFinder/0.1"
BROKE_OFF = "the download broke off before the end; check the internet connection and try again"
STREAMING_HOSTS = ("youtube.com", "youtu.be", "spotify.com", "music.apple.com", "soundcloud.com", "tidal.com")


class UrlImportError(ValueError):
    """The URL cannot be imported; the message is safe to show to the user."""


def _rewrite_share_link(url: str) -> str:
    """Turn common cloud-storage share pages into direct-download links."""
    parts = urllib.parse.urlsplit(url)
    host = parts.hostname or ""
    if host.endswith("dropbox.com"):
        query = dict(urllib.parse.parse_qsl(parts.query))
        query["dl"] = "1"
        return urllib.parse.urlunsplit(parts._replace(query=urllib.parse.urlencode(query)))
    if host == "drive.google.com":
        match = re.search(r"/file/d/([^/]+)", parts.path)
        file_id = match.group(1) if match else dict(urllib.parse.parse_qsl(parts.query)).get("id")
        if file_id:
            # Google's download host, with the "can't scan this for viruses" step (files over about
            # 100 MB) already confirmed: the old drive.google.com/uc link answers those with a page.
            return ("https://drive.usercontent.google.com/download?"
                    + urllib.parse.urlencode({"id": file_id, "export": "download", "confirm": "t"}))
    return url


def _ascii_url(url: str) -> str:
    """A link as HTTP needs it: spaces, accents and other letters percent-encoded (a browser does this
    for the address bar, but not for a link that's pasted), and the host's name in its ASCII form.
    What's encoded already stays as it is."""
    parts = urllib.parse.urlsplit(url.strip())
    host = parts.hostname or ""
    netloc = parts.netloc
    if not netloc.isascii():
        try:
            netloc = netloc.lower().replace(host, host.encode("idna").decode("ascii"))
        except UnicodeError as exc:
            raise UrlImportError("that link isn't a valid address") from exc
    safe = "%/:?@!$&'()*+,;=~-._[]"
    return urllib.parse.urlunsplit((parts.scheme, netloc, urllib.parse.quote(parts.path, safe=safe),
                                    urllib.parse.quote(parts.query, safe=safe), ""))


def _check_address(address: str) -> None:
    if not ipaddress.ip_address(address.split("%")[0]).is_global:
        raise UrlImportError("links to private or local network addresses are not allowed")


def check_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url.strip())
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise UrlImportError("enter an http:// or https:// link")
    host = parts.hostname.lower()
    if any(host == h or host.endswith("." + h) for h in STREAMING_HOSTS):
        raise UrlImportError("streaming links won't work; use a link to the audio or video file itself")
    try:
        infos = socket.getaddrinfo(host, parts.port or (443 if parts.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise UrlImportError(f"could not resolve {host}") from exc
    for info in infos:
        _check_address(info[4][0])
    return url.strip()


def _public_connection(address, *args, **kwargs) -> socket.socket:
    """``socket.create_connection``, refusing a private address. The name was checked when the link
    was, but it's looked up again to connect, and a name can answer differently the second time (a
    public address, then a private one): the address actually connected to is what counts."""
    sock = socket.create_connection(address, *args, **kwargs)
    try:
        _check_address(sock.getpeername()[0])
    except BaseException:
        sock.close()
        raise
    return sock


def _direct(connection_class):
    def connect(host, **kwargs):
        connection = connection_class(host, **kwargs)
        connection._create_connection = _public_connection
        return connection

    return connect


# Through a proxy the connection is to the proxy (which may well be on the local network), and the
# proxy looks the name up itself; only a direct connection is checked.
class _PublicHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        direct = not req.has_proxy()
        return self.do_open(_direct(http.client.HTTPConnection) if direct else http.client.HTTPConnection, req)


class _PublicHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        direct = req._tunnel_host is None
        return self.do_open(_direct(http.client.HTTPSConnection) if direct else http.client.HTTPSConnection,
                            req, context=self._context)


class _SafeRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _filename(response, url: str) -> str:
    header = response.headers.get("Content-Disposition", "")
    if header:
        msg = Message()
        msg["content-disposition"] = header
        name = msg.get_filename()
        if name:
            return Path(name).name
    name = Path(urllib.parse.unquote(urllib.parse.urlsplit(response.geturl() or url).path)).name
    return name or "Imported song"


def download(url: str, dest: Path, max_bytes: int) -> str:
    """Fetch ``url`` into ``dest``; returns a filename for the song."""
    url = check_url(_ascii_url(_rewrite_share_link(url)))
    opener = urllib.request.build_opener(_SafeRedirects, _PublicHTTPHandler(),
                                         _PublicHTTPSHandler(context=net.ssl_context()))
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with opener.open(request, timeout=TIMEOUT) as response:
            content_type = response.headers.get("Content-Type", "")
            if content_type.startswith("text/html"):
                raise UrlImportError("that link opens a web page, not a media file; use a direct download link")
            size = 0
            with open(dest, "wb") as out:
                while chunk := response.read(1 << 20):
                    size += len(chunk)
                    if size > max_bytes:
                        raise UrlImportError(f"file is larger than {max_bytes // (1024 * 1024)} MB")
                    out.write(chunk)
            if size == 0:
                raise UrlImportError("the link returned an empty file")
            # A connection that drops just ends the data: without this, half a song would pass for one.
            expected = response.headers.get("Content-Length", "")
            if expected.isdigit() and size < int(expected):
                raise UrlImportError(BROKE_OFF)
            return _filename(response, url)
    except UrlImportError:
        raise
    except http.client.IncompleteRead as exc:
        raise UrlImportError(BROKE_OFF) from exc
    except http.client.HTTPException as exc:
        raise UrlImportError(f"download failed: {exc or type(exc).__name__}") from exc
    except OSError as exc:  # URLError, HTTPError, timeouts
        raise UrlImportError(f"download failed: {getattr(exc, 'reason', exc)}") from exc
