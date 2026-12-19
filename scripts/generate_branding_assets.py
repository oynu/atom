"""Generate ATOM's full Mozilla branding asset suite (PNGs, ICOs, SVGs, NSIS 24-bit BMPs) using Python stdlib."""
import os
import struct

from generate_icon import encode_png, render_atom_icon


def build_ico_from_sizes(sizes: list[int], out_path: str, variant: str = "default") -> None:
    images = []
    for s in sizes:
        if variant == "private":
            rgba = render_atom_icon_private(s)
        else:
            rgba = render_atom_icon(s)
        png_bytes = encode_png(s, s, rgba)
        images.append((s, png_bytes))

    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = bytearray()
    payload = bytearray()
    for s, png_bytes in images:
        dim = 0 if s >= 256 else s
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset))
        payload.extend(png_bytes)
        offset += len(png_bytes)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(header)
        f.write(entries)
        f.write(payload)


def render_atom_icon_private(size: int) -> bytearray:
    """Cool silver-obsidian variant for Private Browsing icon."""
    buf = render_atom_icon(size)
    for i in range(0, len(buf), 4):
        if buf[i + 3] > 0:
            buf[i] = min(255, int(buf[i] * 0.90 + 16))
            buf[i + 1] = min(255, int(buf[i + 1] * 0.90 + 16))
            buf[i + 2] = min(255, int(buf[i + 2] * 0.96 + 24))
    return buf


def write_png_file(size: int, out_path: str, private: bool = False) -> None:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    rgba = render_atom_icon_private(size) if private else render_atom_icon(size)
    with open(out_path, "wb") as f:
        f.write(encode_png(size, size, rgba))


def write_rect_png(width: int, height: int, out_path: str, private: bool = False) -> None:
    """Generate a centered dark monochrome tile PNG (for VisualElements / MSIX assets)."""
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    buf = bytearray(width * height * 4)
    for y in range(height):
        for x in range(width):
            idx = (y * width + x) * 4
            buf[idx] = 11
            buf[idx + 1] = 11
            buf[idx + 2] = 14
            buf[idx + 3] = 255
    icon_s = max(16, int(min(width, height) * 0.68))
    emblem = render_atom_icon_private(icon_s) if private else render_atom_icon(icon_s)
    ox = (width - icon_s) // 2
    oy = (height - icon_s) // 2
    for y in range(icon_s):
        for x in range(icon_s):
            ei = (y * icon_s + x) * 4
            a = emblem[ei + 3] / 255.0
            if a <= 0.0:
                continue
            di = ((y + oy) * width + (x + ox)) * 4
            buf[di] = min(255, int(buf[di] * (1.0 - a) + emblem[ei] * a))
            buf[di + 1] = min(255, int(buf[di + 1] * (1.0 - a) + emblem[ei + 1] * a))
            buf[di + 2] = min(255, int(buf[di + 2] * (1.0 - a) + emblem[ei + 2] * a))
    with open(out_path, "wb") as f:
        f.write(encode_png(width, height, buf))


def write_24bit_bmp(width: int, height: int, out_path: str, with_emblem: bool = True) -> None:
    """Write a valid uncompressed 24-bit Windows BMP for NSIS wizHeader / wizWatermark."""
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    row_stride = ((width * 3 + 3) // 4) * 4
    pixel_data = bytearray(row_stride * height)

    emblem_size = min(width, height) - 14
    emblem = render_atom_icon(max(24, emblem_size)) if with_emblem else None
    ex0 = (width - emblem_size) // 2 if with_emblem and width <= 180 and height > 100 else width - emblem_size - 8
    ey0 = (height - emblem_size) // 2

    for y in range(height):
        bmp_y = height - 1 - y
        row_off = bmp_y * row_stride
        for x in range(width):
            grad = (x / max(1, width - 1)) * 0.5 + (y / max(1, height - 1)) * 0.5
            r = int(12 + 14 * grad)
            g = int(12 + 14 * grad)
            b = int(15 + 18 * grad)
            if emblem is not None:
                lx = x - ex0
                ly = y - ey0
                if 0 <= lx < emblem_size and 0 <= ly < emblem_size:
                    e_idx = (ly * emblem_size + lx) * 4
                    a = emblem[e_idx + 3] / 255.0
                    if a > 0.0:
                        r = int(r * (1.0 - a) + emblem[e_idx] * a)
                        g = int(g * (1.0 - a) + emblem[e_idx + 1] * a)
                        b = int(b * (1.0 - a) + emblem[e_idx + 2] * a)
            p = row_off + x * 3
            pixel_data[p] = b
            pixel_data[p + 1] = g
            pixel_data[p + 2] = r

    file_size = 14 + 40 + len(pixel_data)
    bf = struct.pack("<2sIHHI", b"BM", file_size, 0, 0, 54)
    bi = struct.pack("<IIIHHIIIIII", 40, width, height, 1, 24, 0, len(pixel_data), 2835, 2835, 0, 0)
    with open(out_path, "wb") as f:
        f.write(bf)
        f.write(bi)
        f.write(pixel_data)


def main() -> None:
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    brand_dir = os.path.join(root, "branding", "atom")
    content_dir = os.path.join(brand_dir, "content")
    msix_dir = os.path.join(brand_dir, "msix", "Assets")
    os.makedirs(content_dir, exist_ok=True)
    os.makedirs(msix_dir, exist_ok=True)

    for s in [16, 22, 24, 32, 48, 64, 128, 256]:
        write_png_file(s, os.path.join(brand_dir, f"default{s}.png"))

    write_png_file(70, os.path.join(brand_dir, "VisualElements_70.png"))
    write_png_file(150, os.path.join(brand_dir, "VisualElements_150.png"))
    write_png_file(70, os.path.join(brand_dir, "PrivateBrowsing_70.png"), private=True)
    write_png_file(150, os.path.join(brand_dir, "PrivateBrowsing_150.png"), private=True)

    write_png_file(64, os.path.join(content_dir, "icon64.png"))
    write_png_file(128, os.path.join(content_dir, "icon128.png"))
    write_png_file(128, os.path.join(content_dir, "about.png"))
    write_png_file(128, os.path.join(content_dir, "about-logo.png"))
    write_png_file(256, os.path.join(content_dir, "about-logo@2x.png"))
    write_png_file(128, os.path.join(content_dir, "about-logo-private.png"), private=True)
    write_png_file(256, os.path.join(content_dir, "about-logo-private@2x.png"), private=True)

    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    for name, var in [
        ("firefox.ico", "default"),
        ("firefox64.ico", "default"),
        ("newtab.ico", "default"),
        ("newwindow.ico", "default"),
        ("document.ico", "default"),
        ("document_pdf.ico", "default"),
        ("pbmode.ico", "private"),
    ]:
        build_ico_from_sizes(ico_sizes, os.path.join(brand_dir, name), var)

    write_24bit_bmp(150, 57, os.path.join(brand_dir, "wizHeader.bmp"), True)
    write_24bit_bmp(150, 57, os.path.join(brand_dir, "wizHeaderRTL.bmp"), True)
    write_24bit_bmp(164, 314, os.path.join(brand_dir, "wizWatermark.bmp"), True)

    for fname, (w, h) in {
        "Document44x44.png": (44, 44),
        "LargeTile.scale-200.png": (620, 620),
        "MedTile.scale-200.png": (300, 300),
        "SmallTile.scale-200.png": (142, 142),
        "Square150x150Logo.scale-200.png": (300, 300),
        "Square44x44Logo.altform-lightunplated_targetsize-256.png": (256, 256),
        "Square44x44Logo.altform-unplated_targetsize-256.png": (256, 256),
        "Square44x44Logo.scale-200.png": (88, 88),
        "Square44x44Logo.targetsize-256.png": (256, 256),
        "StoreLogo.scale-200.png": (100, 100),
        "Wide310x150Logo.scale-200.png": (620, 300),
    }.items():
        write_rect_png(w, h, os.path.join(msix_dir, fname))

    logo_svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="none">
  <defs>
    <radialGradient id="atomNuc" cx="38%" cy="34%" r="68%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="48%" stop-color="#D7D9DE"/>
      <stop offset="100%" stop-color="#6E727C"/>
    </radialGradient>
    <linearGradient id="atomOrbit" x1="20%" y1="80%" x2="85%" y2="15%">
      <stop offset="0%" stop-color="#999CA4" stop-opacity="0.55"/>
      <stop offset="65%" stop-color="#E4E6EB" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="1"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="56" fill="#08090C"/>
  <rect x="6" y="6" width="244" height="244" rx="50" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="2"/>
  <g transform="rotate(-34 128 128)">
    <ellipse cx="128" cy="128" rx="88" ry="31" stroke="url(#atomOrbit)" stroke-width="7.5" stroke-linecap="round"/>
    <circle cx="210" cy="117" r="7.5" fill="#FFFFFF"/>
  </g>
  <circle cx="128" cy="128" r="24" fill="url(#atomNuc)"/>
</svg>
"""
    with open(os.path.join(content_dir, "about-logo.svg"), "w", encoding="utf-8", newline="\n") as f:
        f.write(logo_svg)

    wordmark_svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 48" fill="none">
  <g transform="rotate(-34 24 24)">
    <ellipse cx="24" cy="24" rx="19" ry="7" stroke="currentColor" stroke-width="2.2" stroke-opacity="0.9"/>
    <circle cx="41.5" cy="21.5" r="2.2" fill="currentColor"/>
  </g>
  <circle cx="24" cy="24" r="5.5" fill="currentColor"/>
  <text x="58" y="31" fill="currentColor" font-family="Inter, Segoe UI, system-ui, sans-serif" font-size="22" font-weight="500" letter-spacing="10">ATOM</text>
</svg>
"""
    for svg_name in ("about-wordmark.svg", "firefox-wordmark.svg"):
        with open(os.path.join(content_dir, svg_name), "w", encoding="utf-8", newline="\n") as f:
            f.write(wordmark_svg)

    print(f"Generated full ATOM branding assets in {brand_dir}")


if __name__ == "__main__":
    main()
