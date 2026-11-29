"""HTTPS for the engine's own downloads: the choir and vocal models, LRCLIB lyrics, songs from links.

The desktop app's engine is a frozen Python whose OpenSSL doesn't use the system's certificates (on
a Mac it finds none at all), so plain urllib fails with CERTIFICATE_VERIFY_FAILED there. Every
request goes through this context instead, which trusts both: whatever certificates the system
offers OpenSSL (including SSL_CERT_FILE, and a network's own certificate where one inspects HTTPS),
and certifi's bundle of root certificates (the same ones the Hugging Face downloads use).
"""

from __future__ import annotations

import ssl
import urllib.request


def ssl_context() -> ssl.SSLContext:
    context = ssl.create_default_context()  # the system's, where OpenSSL can find them
    try:
        import certifi

        context.load_verify_locations(cafile=certifi.where())
    except (ImportError, OSError):
        pass  # the system's alone, then
    return context


def urlopen(request: urllib.request.Request | str, timeout: float):
    """``urllib.request.urlopen`` with certificates that work in the desktop app."""
    return urllib.request.urlopen(request, timeout=timeout, context=ssl_context())  # noqa: S310


def https_handler() -> urllib.request.HTTPSHandler:
    """For ``urllib.request.build_opener``: HTTPS with those certificates."""
    return urllib.request.HTTPSHandler(context=ssl_context())
