#!/usr/bin/env python3
"""Render Orbit's SVG artwork locally on macOS (sips and Pillow).

    python3 deploy/macos/icon.py --all
    python3 deploy/macos/icon.py deploy/macos/AppIcon.icns
"""

import argparse
import io
import json
from pathlib import Path
import re
import struct
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MARK = json.loads((ROOT / "web/brand/orbit-mark.json").read_text())
COLORS = MARK["colors"]


def glyph(ring, satellite):
    dot = MARK["satellite"]
    return (
        f'<path d="{MARK["orbit"]}" fill="none" stroke="{ring}" '
        f'stroke-width="{MARK["strokeWidth"]}" stroke-linecap="round"/>'
        f'<circle cx="{dot["cx"]}" cy="{dot["cy"]}" r="{dot["r"]}" fill="{satellite}"/>'
    )


def svg(width, height, body, label="Orbit", viewbox=None):
    viewbox = viewbox or f"0 0 {width} {height}"
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="{viewbox}" role="img" aria-label="{label}">\n{body}\n</svg>\n'
    )


def tile(size, macos=False):
    body = (
        f'<rect width="64" height="64" rx="14" fill="{COLORS["tile"]}"/>'
        f'<g transform="translate(6.4 6.4) scale(.8)">{glyph(COLORS["ring"], COLORS["satellite"])}</g>'
    )
    if macos:
        body = f'<g transform="translate(6.25 6.25) scale(.805)">{body}</g>'
    return svg(size, size, body, viewbox=MARK["viewBox"])


def raster(source, directory, name):
    path = directory / f"{name}.svg"
    png = directory / f"{name}.png"
    path.write_text(source)
    subprocess.run(["sips", "-s", "format", "png", str(path), "--out", str(png)], check=True, stdout=subprocess.DEVNULL)
    with Image.open(png) as image:
        return image.convert("RGBA")


# ICNS entries with embedded PNGs. Some sizes are also used for Retina slots.
TYPES = [(b"icp4", 16), (b"icp5", 32), (b"icp6", 64), (b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024),
         (b"ic11", 32), (b"ic12", 64), (b"ic13", 256), (b"ic14", 512)]


def write_icns(path, directory):
    master = raster(tile(1024, macos=True), directory, "macos")
    sizes = {}
    for _, size in TYPES:
        if size not in sizes:
            out = io.BytesIO()
            master.resize((size, size), Image.Resampling.LANCZOS).save(out, format="PNG", optimize=True)
            sizes[size] = out.getvalue()
    body = b"".join(kind + struct.pack(">I", len(sizes[size]) + 8) + sizes[size] for kind, size in TYPES)
    path.write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)


def social():
    return svg(1280, 640, f"""
  <defs>
    <linearGradient id="bg" x1="0" x2="1" y1="1" y2="0" gradientUnits="objectBoundingBox">
      <stop stop-color="#0C1B25"/><stop offset="1" stop-color="#16333C"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="640" fill="url(#bg)"/>
  <rect x="36" y="36" width="1208" height="568" rx="20" fill="none" stroke="#385761"/>
  <path d="M84 519H1196" fill="none" stroke="#385761"/>
  <g transform="translate(940 288) rotate(-40)" fill="none" stroke="#52767A" stroke-width="1">
    <ellipse rx="256" ry="164" opacity=".42"/>
    <ellipse rx="222" ry="142" opacity=".65"/>
    <ellipse rx="187" ry="118" opacity=".45"/>
    <path d="M-255 0H255M0 -164V164" opacity=".36" stroke-dasharray="3 8"/>
    <circle cx="-222" cy="0" r="4" fill="#52767A" stroke="none"/>
    <circle cx="0" cy="164" r="3" fill="#84F5CD" stroke="none"/>
  </g>
  <g transform="translate(732 80) scale(6.5)">{glyph(COLORS["ring"], COLORS["satellite"])}</g>
  <g font-family="Helvetica Neue, Helvetica, sans-serif">
    <text x="86" y="136" fill="#84F5CD" font-size="23" font-weight="700" letter-spacing="4">OOPC / OPEN SOURCE</text>
    <text x="78" y="329" fill="#F0FAFC" font-size="162" font-weight="700" letter-spacing="-4">Orbit</text>
    <text x="86" y="400" fill="#BFDAE1" font-size="31">Deploy on infrastructure you own.</text>
    <text x="86" y="569" fill="#A5CCD2" font-size="21">orbit.oopc.cc</text>
    <text x="1194" y="569" text-anchor="end" fill="#A5CCD2" font-size="21">OOPC ORBIT</text>
  </g>
""".strip(), "Orbit — deploy on infrastructure you own")


def inline(path):
    body = f'<svg class="orbit-mark" viewBox="{MARK["viewBox"]}" aria-hidden="true">{glyph("currentColor", "currentColor")}</svg>'
    begin, end = "<!-- orbit-mark:start -->", "<!-- orbit-mark:end -->"
    source, count = re.subn(re.escape(begin) + ".*?" + re.escape(end), begin + body + end, path.read_text(), flags=re.S)
    if count != 1:
        raise ValueError(f"Expected one Orbit mark in {path}")
    path.write_text(source)


def write_all(directory):
    for name, color in [("black", "#000000"), ("white", "#FFFFFF")]:
        artwork = svg(120, 120, glyph(color, color), viewbox=MARK["viewBox"])
        (ROOT / f"web/brand/orbit-logo-{name}.svg").write_text(artwork)
        (ROOT / f"docs/images/logo-{name}.svg").write_text(artwork)
    favicon = tile(64)
    (ROOT / "web/public/favicon.svg").write_text(favicon)
    avatar = raster(tile(512), directory, "avatar")
    for target in ["web/brand/org-avatar.png", "plugins/orbit/.claude-plugin/icon.png"]:
        avatar.save(ROOT / target, optimize=True)
    artwork = social()
    (ROOT / "web/brand/social-preview.svg").write_text(artwork)
    preview = raster(artwork, directory, "social").convert("RGB")
    for target in ["web/brand/social-preview.png", "docs/images/social-preview.png"]:
        preview.save(ROOT / target, optimize=True)
    inline(ROOT / "crates/cli/src/install/page.html")
    inline(ROOT / "deploy/macos/Orbit/main.swift")
    write_icns(ROOT / "deploy/macos/AppIcon.icns", directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--all", action="store_true")
    mode.add_argument("icns", nargs="?", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="orbit-icon-") as temp:
        directory = Path(temp)
        if args.all:
            write_all(directory)
        else:
            write_icns(args.icns, directory)


if __name__ == "__main__":
    main()
