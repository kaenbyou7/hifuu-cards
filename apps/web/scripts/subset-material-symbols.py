#!/usr/bin/env python3
"""Build the Material Symbols Rounded subset and verify both FILL settings."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

WEB_ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = WEB_ROOT / "src"
UPSTREAM_WOFF2 = WEB_ROOT / "node_modules/material-symbols/material-symbols-rounded.woff2"
OUT_WOFF2 = SRC_DIR / "assets/material-symbols-rounded-subset.woff2"

ASCII_LIGATURE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789_"


def read_icons() -> list[str]:
    # Node reads the dependency-free TypeScript vocabulary used by the seed
    # schema and JSX props, even on a clean checkout without compiled output.
    names = json.loads(
        subprocess.check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                (
                    "import { ICON_NAMES } from '../../packages/shared/src/icons.ts'; "
                    "process.stdout.write(JSON.stringify(ICON_NAMES))"
                ),
            ],
            cwd=WEB_ROOT,
            text=True,
        )
    )
    if not names or names != sorted(set(names)):
        raise ValueError("ICON_NAMES must be nonempty, unique and sorted")
    return names


def extract_gsub_maps(font: TTFont, cmap: dict[int, str]) -> tuple[dict[str, str], dict[str, str]]:
    glyph_to_char = {cmap[ord(ch)]: ch for ch in ASCII_LIGATURE_CHARS if ord(ch) in cmap}
    ligature_map: dict[str, str] = {}
    fill_map: dict[str, str] = {}

    gsub = font["GSUB"].table
    for lookup in gsub.LookupList.Lookup:
        for raw_st in lookup.SubTable:
            st = getattr(raw_st, "ExtSubTable", raw_st)
            if hasattr(st, "ligatures"):
                for first_glyph, lig_list in st.ligatures.items():
                    first_ch = glyph_to_char.get(first_glyph)
                    if not first_ch:
                        continue
                    for lig in lig_list:
                        chars = [first_ch]
                        valid = True
                        for comp_glyph in lig.Component:
                            ch = glyph_to_char.get(comp_glyph)
                            if not ch:
                                valid = False
                                break
                            chars.append(ch)
                        if valid:
                            ligature_map["".join(chars)] = lig.LigGlyph
            elif hasattr(st, "mapping"):
                fill_map.update(st.mapping)

    return ligature_map, fill_map


def verify(font: TTFont, icons: list[str]) -> None:
    hb_shape = shutil.which("hb-shape")
    if not hb_shape:
        raise RuntimeError("Install HarfBuzz with hb-shape to verify Material Symbols")
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "icons.ttf"
        font.flavor = None
        font.save(path)
        for fill in (0, 1):
            output = subprocess.check_output(
                [
                    hb_shape,
                    "--no-positions",
                    "--no-clusters",
                    "--no-glyph-names",
                    f"--variations=FILL={fill}",
                    str(path),
                ],
                input="\n".join(icons) + "\n",
                text=True,
            )
            for icon, line in zip(icons, output.splitlines(), strict=True):
                glyphs = line.strip("[]").split("|")
                if len(glyphs) != 1 or glyphs[0] in ("0", "", "gid0", ".notdef"):
                    raise ValueError(f"Invalid icon {icon} at FILL={fill} ({line})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify without writing the font")
    args = parser.parse_args()
    if not UPSTREAM_WOFF2.exists():
        raise FileNotFoundError(f"Upstream font not found: {UPSTREAM_WOFF2}")

    font = TTFont(UPSTREAM_WOFF2, recalcTimestamp=False)
    glyph_set = set(font.getGlyphOrder())
    cmap = font.getBestCmap() or {}
    ligature_map, fill_map = extract_gsub_maps(font, cmap)

    matched_icons = read_icons()
    missing = set(matched_icons).difference(ligature_map)
    if missing:
        raise ValueError(f"Missing upstream icons {sorted(missing)}")

    keep_unis = [ord(ch) for ch in ASCII_LIGATURE_CHARS if ord(ch) in cmap]
    keep_glyphs: set[str] = {".notdef"}
    for icon in matched_icons:
        target_glyph = ligature_map[icon]
        keep_glyphs.add(target_glyph)
        if target_glyph in fill_map:
            keep_glyphs.add(fill_map[target_glyph])
        dot_fill = f"{target_glyph}.fill"
        if dot_fill in glyph_set:
            keep_glyphs.add(dot_fill)

    opts = Options()
    opts.layout_features = ["*"]
    opts.layout_closure = False
    subsetter = Subsetter(options=opts)
    subsetter.populate(unicodes=keep_unis, glyphs=keep_glyphs)
    subsetter.subset(font)

    # Pin unused axes while preserving full FILL 0..1 axis used by <m3e-icon filled>
    font = instantiateVariableFont(font, {"wght": 400, "GRAD": 0, "opsz": 24}, inplace=False)

    font.recalcTimestamp = False
    font.flavor = "woff2"
    output = BytesIO()
    font.save(output)
    result = output.getvalue()
    verify(TTFont(BytesIO(result)), matched_icons)
    if args.check:
        if result != OUT_WOFF2.read_bytes():
            raise ValueError(
                "Font differs from ICON_NAMES or source. Run pnpm --filter @hifuu/web icons:subset."
            )
    else:
        OUT_WOFF2.write_bytes(result)
    print(f"[icons] {len(matched_icons)} icons, {len(result)} bytes, FILL=0 and FILL=1 verified")


if __name__ == "__main__":
    main()
