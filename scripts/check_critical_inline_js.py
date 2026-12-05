#!/usr/bin/env python3
"""Syntax-check inline JavaScript on the site's critical entry pages."""
from __future__ import annotations

import subprocess
import tempfile
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = (Path("index.html"), Path("admin/index.html"), Path("youthcraft/index.html"), Path("youthcraft/pptcraft.html"), Path("youthcraft/hwpcraft.html"), Path("youthcraft/gridcraft.html"))


class InlineScripts(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.scripts: list[str] = []
        self._active = False
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "script":
            return
        values = {key.lower(): value for key, value in attrs}
        kind = (values.get("type") or "").lower().split(";", 1)[0].strip()
        if "src" not in values and kind in {"", "text/javascript", "application/javascript", "module"}:
            self._active = True
            self._parts = []

    def handle_data(self, data: str) -> None:
        if self._active:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "script" and self._active:
            source = "".join(self._parts).strip()
            if source:
                self.scripts.append(source)
            self._active = False
            self._parts = []


def main() -> int:
    checked = 0
    failures: list[str] = []
    with tempfile.TemporaryDirectory(prefix="yd-inline-js-") as temp:
        for page in PAGES:
            path = ROOT / page
            parser = InlineScripts()
            parser.feed(path.read_text(encoding="utf-8"))
            for index, source in enumerate(parser.scripts, start=1):
                candidate = Path(temp) / f"{page.as_posix().replace('/', '_')}-{index}.js"
                candidate.write_text(source, encoding="utf-8")
                result = subprocess.run(["node", "--check", str(candidate)], text=True, capture_output=True)
                checked += 1
                if result.returncode:
                    failures.append(f"{page} inline script #{index}:\\n{result.stderr.strip()}")
    print(f"Syntax-checked {checked} inline scripts across {len(PAGES)} critical pages.")
    if failures:
        for failure in failures:
            print(f"::error::{failure}")
        return 1
    print("Critical inline JavaScript syntax checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
