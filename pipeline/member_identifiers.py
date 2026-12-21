"""Generate per-dataset member pseudonyms before building a catalog."""

import hmac
import re

_MEMBER_ID = re.compile(r"m_[0-9a-f]{32}")
_DOMAIN = b"hifuu/member/v1\0"


def is_member_id(value: object) -> bool:
    """Check the shape of a previously generated ID without assuming provenance."""
    return isinstance(value, str) and _MEMBER_ID.fullmatch(value) is not None


def hash_member_uin(raw_uin: str, key: bytes) -> str:
    """Hash a raw identifier exactly once with a persistent, private dataset key."""
    if not isinstance(key, bytes) or len(key) < 32:
        raise ValueError("Expected a dataset key of at least 32 bytes")
    if not isinstance(raw_uin, str):
        raise TypeError("Expected a string member identifier")
    cleaned = raw_uin.strip()
    if not cleaned or not cleaned.isprintable():
        raise ValueError("Expected a non-empty, printable member identifier")
    digest = hmac.digest(key, _DOMAIN + cleaned.encode("utf-8"), "sha256")
    return "m_" + digest[:16].hex()
