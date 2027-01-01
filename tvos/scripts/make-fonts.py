"""Cuts App/Fonts from the web client's variable fonts, which tvOS can't use as they are.

From tvos/, after `pnpm install`:
    uv run --with fonttools --with brotli python scripts/make-fonts.py
"""
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCE = "../client/node_modules/@fontsource-variable"
BRICOLAGE = "bricolage-grotesque/files/bricolage-grotesque-latin-standard-normal.woff2"
ATKINSON = "atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2"
MONO = "atkinson-hyperlegible-mono/files/atkinson-hyperlegible-mono-latin-wght-normal.woff2"

CUTS = {
    "Display": (BRICOLAGE, dict(opsz=96, wght=800, wdth=75)),
    "Card": (BRICOLAGE, dict(opsz=18, wght=700, wdth=100)),
    "Body": (ATKINSON, dict(wght=400)),
    "BodyBold": (ATKINSON, dict(wght=700)),
    "Mono": (MONO, dict(wght=700)),
}

for cut, (file, axes) in CUTS.items():
    font = instantiateVariableFont(TTFont(f"{SOURCE}/{file}"), axes)
    font.flavor = None
    if cut == "Display":
        # Headlines are set tight (DESIGN.md), and SwiftUI can't go under a font's own line height.
        em = font["head"].unitsPerEm
        hhea, os2 = font["hhea"], font["OS/2"]
        hhea.ascent, hhea.descent, hhea.lineGap = round(em * 0.78), -round(em * 0.2), 0
        os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = hhea.ascent, hhea.descent, 0
    names, name = font["name"], f"PhuckingCards-{cut}"
    names.names = [n for n in names.names if n.nameID not in (1, 2, 3, 4, 6, 16, 17, 21, 22, 25)]
    for name_id, value in ((1, f"Phucking Cards {cut}"), (2, "Regular"), (3, name), (4, f"Phucking Cards {cut}"), (6, name)):
        names.setName(value, name_id, 3, 1, 0x409)
    font.save(f"App/Fonts/{name}.ttf")
