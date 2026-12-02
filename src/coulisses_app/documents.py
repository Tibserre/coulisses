"""A session's export as a Word or PDF file (ADR 0098): the same Markdown as the Markdown
export, read once into HTML, then written by macOS's own `textutil` (Word) or by fpdf2 (PDF)
with the Mac's Arial. Nothing is fetched (P1): raw HTML, images and links are not read, so
neither ever looks for anything outside, whatever the text says (a correction typed may
hold `![x](https://…)`: it stays text)."""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

from fpdf import FPDF, FontFace
from markdown_it import MarkdownIt

FONTS = Path("/System/Library/Fonts/Supplemental")
_ARIAL = {
    "": "Arial.ttf",
    "B": "Arial Bold.ttf",
    "I": "Arial Italic.ttf",
    "BI": "Arial Bold Italic.ttf",
}
_FALLBACK = "Arial Unicode.ttf"
"""For what Arial lacks (another script, a symbol)."""


class DocumentError(Exception):
    """The file could not be made: said in French."""


def html(markdown: str) -> str:
    reader = MarkdownIt("commonmark", {"html": False}).enable("table")
    body = reader.disable(["image", "link", "autolink"]).render(markdown)
    return f'<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>{body}</body></html>'


def word(markdown: str) -> bytes:
    with tempfile.TemporaryDirectory() as folder:
        source, made = Path(folder, "export.html"), Path(folder, "export.docx")
        source.write_text(html(markdown), encoding="utf-8")
        try:
            result = subprocess.run(
                [
                    *("textutil", "-convert", "docx", "-format", "html"),
                    *("-inputencoding", "UTF-8", "-output", str(made), str(source)),
                ],
                capture_output=True,
                text=True,
                timeout=120,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise DocumentError(f"macOS n'a pas pu écrire le fichier Word ({exc}).") from exc
        if result.returncode != 0 or not made.is_file():
            said = result.stderr.strip() or "sans message"
            raise DocumentError(f"macOS n'a pas pu écrire le fichier Word ({said}).")
        return made.read_bytes()


def pdf(markdown: str) -> bytes:
    missing = [name for name in [*_ARIAL.values(), _FALLBACK] if not (FONTS / name).is_file()]
    if missing:
        raise DocumentError(f"Il manque au Mac la police {missing[0]} pour écrire le PDF.")
    document = FPDF(format="A4")
    for style, name in _ARIAL.items():
        document.add_font("Arial", style, str(FONTS / name))
    document.add_font("ArialUnicode", "", str(FONTS / _FALLBACK))
    document.set_fallback_fonts(["ArialUnicode"])
    document.set_font("Arial", size=11)
    document.set_margins(20, 20, 20)
    document.add_page()
    ink = "#1d1d1f"  # the app's text, not fpdf2's dark red headings
    document.write_html(
        html(markdown),
        tag_styles={h: FontFace(color=ink) for h in ("h1", "h2", "h3", "h4")},
        li_prefix_color=ink,
    )
    return bytes(document.output())
