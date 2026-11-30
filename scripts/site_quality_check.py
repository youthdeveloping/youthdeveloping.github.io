#!/usr/bin/env python3
"""Lightweight integrity checks for the YouthDeveloper static site."""
from __future__ import annotations

import json
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SKIP_SCHEMES = ("http:", "https:", "mailto:", "tel:", "javascript:", "data:", "blob:", "sms:", "geo:")


class ReferenceParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.references: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for key, value in attrs:
            if key.lower() in {"href", "src", "action", "poster"} and value:
                self.references.append((key.lower(), value.strip()))


def local_target(page: Path, raw: str) -> Path | None:
    value = raw.strip()
    if not value or value.startswith("#") or value.startswith("//"):
        return None
    lowered = value.lower()
    if lowered.startswith(SKIP_SCHEMES):
        return None
    parsed = urlsplit(value)
    path = unquote(parsed.path)
    if not path:
        return None
    target = ROOT / path.lstrip("/") if path.startswith("/") else page.parent / path
    target = target.resolve()
    try:
        target.relative_to(ROOT.resolve())
    except ValueError:
        return None
    if target.is_dir():
        target = target / "index.html"
    elif not target.suffix and not target.exists():
        index_target = target / "index.html"
        if index_target.exists():
            target = index_target
    return target


def main() -> int:
    errors: list[str] = []
    html_files = sorted(ROOT.rglob("*.html"))
    json_files = sorted(ROOT.rglob("*.json"))
    for path in html_files:
        if any(part in {".git", "node_modules"} for part in path.parts):
            continue
        parser = ReferenceParser()
        try:
            parser.feed(path.read_text(encoding="utf-8"))
        except (UnicodeDecodeError, OSError) as exc:
            errors.append(f"{path.relative_to(ROOT)}: HTML read failed: {exc}")
            continue
        for attr, raw in parser.references:
            target = local_target(path, raw)
            if target is not None and not target.exists():
                errors.append(f"{path.relative_to(ROOT)}: missing {attr} target {raw!r}")

    for path in json_files:
        try:
            json.loads(path.read_text(encoding="utf-8-sig"))
        except (json.JSONDecodeError, UnicodeDecodeError, OSError) as exc:
            errors.append(f"{path.relative_to(ROOT)}: invalid JSON: {exc}")

    sitemap = ROOT / "sitemap.xml"
    try:
        tree = ET.parse(sitemap)
        namespace = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        for node in tree.findall(".//sm:loc", namespace):
            target = local_target(ROOT / "index.html", node.text or "")
            if target is not None and not target.exists():
                errors.append(f"sitemap.xml: URL target does not exist: {node.text}")
    except (ET.ParseError, OSError) as exc:
        errors.append(f"sitemap.xml: invalid XML: {exc}")

    print(f"Checked {len(html_files)} HTML pages, {len(json_files)} JSON files and sitemap.xml.")
    if errors:
        print(f"Found {len(errors)} issue(s):")
        for error in errors[:200]:
            print(f"::error::{error}")
        if len(errors) > 200:
            print(f"... and {len(errors) - 200} more")
        return 1
    print("Site integrity checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
