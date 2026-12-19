"""Generate a crisp multi-resolution Windows .ico for ATOM using the Celestial Orbital Emblem."""
import math
import os
import struct
import zlib


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def encode_png(width: int, height: int, rgba: bytearray) -> bytes:
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        start = y * stride
        raw.extend(rgba[start : start + stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def _rounded_rect_sdf(px: float, py: float, half_w: float, half_h: float, r: float) -> float:
    qx = abs(px) - half_w + r
    qy = abs(py) - half_h + r
    dx = max(qx, 0.0)
    dy = max(qy, 0.0)
    return math.hypot(dx, dy) + min(max(qx, qy), 0.0) - r


def _ellipse_ring_dist(px: float, py: float, rx: float, ry: float, angle_rad: float) -> tuple[float, float]:
    ca = math.cos(angle_rad)
    sa = math.sin(angle_rad)
    u = px * ca + py * sa
    v = -px * sa + py * ca
    nx = u / rx
    ny = v / ry
    f = math.hypot(nx, ny) - 1.0
    gx = u / (rx * rx)
    gy = v / (ry * ry)
    grad = math.hypot(gx, gy)
    dist = min(rx, ry) if grad < 1e-6 else abs(f) / grad
    return dist, math.atan2(ny, nx)


def render_atom_icon(size: int) -> bytearray:
    buf = bytearray(size * size * 4)
    scale = size / 256.0
    half = size * 0.5
    squircle_half = 120.0 * scale
    squircle_r = 54.0 * scale
    border_half = 115.0 * scale
    border_r = 49.0 * scale

    rx = 88.0 * scale
    ry = 31.0 * scale
    orbit_angle = math.radians(-34.0)
    ring_half_thick = max(3.6 * scale, 0.72)
    nuc_r = 25.0 * scale

    # Orbital satellite dot at theta = -0.35 rad in ellipse local coords (upper-right arc)
    dot_theta = -0.35
    ca = math.cos(orbit_angle)
    sa = math.sin(orbit_angle)
    du = rx * math.cos(dot_theta)
    dv = ry * math.sin(dot_theta)
    dot_x = du * ca - dv * sa
    dot_y = du * sa + dv * ca
    dot_r = max(7.2 * scale, 1.35)

    # 3x3 supersampling on small icons, 2x2 on large icons for fast crisp AA
    sub = (-0.33, 0.0, 0.33) if size <= 64 else (-0.25, 0.25)
    inv = 1.0 / (len(sub) * len(sub))

    for y in range(size):
        for x in range(size):
            ar = ag = ab = aa = 0.0
            for sy in sub:
                for sx in sub:
                    px = (x + 0.5 + sx) - half
                    py = (y + 0.5 + sy) - half

                    d_bg = _rounded_rect_sdf(px, py, squircle_half, squircle_half, squircle_r)
                    bg_alpha = max(0.0, min(1.0, 0.5 - d_bg))
                    if bg_alpha <= 0.0:
                        continue

                    # Obsidian cosmic gradient with subtle top-left silver sheen
                    rad_dist = math.hypot(px + 18.0 * scale, py + 22.0 * scale)
                    sheen = max(0.0, 1.0 - rad_dist / (170.0 * scale))
                    r = 8.0 + 18.0 * sheen
                    g = 9.0 + 19.0 * sheen
                    b = 12.0 + 23.0 * sheen

                    # Subtle hairline glass edge highlight
                    d_border = abs(_rounded_rect_sdf(px, py, border_half, border_half, border_r))
                    border_cov = max(0.0, min(1.0, (1.15 * scale + 0.45) - d_border)) * 0.17
                    r = r * (1.0 - border_cov) + 225.0 * border_cov
                    g = g * (1.0 - border_cov) + 228.0 * border_cov
                    b = b * (1.0 - border_cov) + 235.0 * border_cov

                    # Soft ambient glow around central nucleus
                    dist_center = math.hypot(px, py)
                    glow = max(0.0, 1.0 - dist_center / (68.0 * scale)) ** 2.2 * 0.20
                    r = r + (235.0 - r) * glow
                    g = g + (238.0 - g) * glow
                    b = b + (245.0 - b) * glow

                    # Sleek tilted elliptical orbital halo (with subtle luminescence toward satellite)
                    d_ring, theta = _ellipse_ring_dist(px, py, rx, ry, orbit_angle)
                    arc_boost = 0.72 + 0.28 * math.cos(theta - dot_theta)
                    ring_cov = max(0.0, min(1.0, ring_half_thick + 0.55 - d_ring)) * (0.62 + 0.36 * arc_boost)
                    r = r * (1.0 - ring_cov) + 232.0 * ring_cov
                    g = g * (1.0 - ring_cov) + 234.0 * ring_cov
                    b = b * (1.0 - ring_cov) + 240.0 * ring_cov

                    # Spherical pearl/silver central nucleus with soft 3D radial shading
                    d_nuc = dist_center - nuc_r
                    nuc_cov = max(0.0, min(1.0, 0.65 - d_nuc))
                    if nuc_cov > 0.0:
                        lx = (px + nuc_r * 0.28) / max(1e-5, nuc_r)
                        ly = (py + nuc_r * 0.30) / max(1e-5, nuc_r)
                        spec = max(0.0, 1.0 - math.hypot(lx, ly) * 0.78)
                        shade = 138.0 + 117.0 * (spec ** 0.85)
                        nr = min(255.0, shade)
                        ng = min(255.0, shade + 1.0)
                        nb = min(255.0, shade + 4.0)
                        r = r * (1.0 - nuc_cov) + nr * nuc_cov
                        g = g * (1.0 - nuc_cov) + ng * nuc_cov
                        b = b * (1.0 - nuc_cov) + nb * nuc_cov

                    # Bright orbital star satellite + soft halo
                    d_dot_dist = math.hypot(px - dot_x, py - dot_y)
                    dot_glow = max(0.0, 1.0 - d_dot_dist / (dot_r * 2.6)) ** 2.0 * 0.45
                    r = r + (255.0 - r) * dot_glow
                    g = g + (255.0 - g) * dot_glow
                    b = b + (255.0 - b) * dot_glow
                    dot_cov = max(0.0, min(1.0, 0.65 - (d_dot_dist - dot_r)))
                    if dot_cov > 0.0:
                        r = r * (1.0 - dot_cov) + 255.0 * dot_cov
                        g = g * (1.0 - dot_cov) + 255.0 * dot_cov
                        b = b * (1.0 - dot_cov) + 255.0 * dot_cov

                    ar += r * bg_alpha
                    ag += g * bg_alpha
                    ab += b * bg_alpha
                    aa += bg_alpha

            a_final = aa * inv
            idx = (y * size + x) * 4
            if a_final > 1e-4:
                buf[idx] = min(255, int(round(ar * inv / a_final)))
                buf[idx + 1] = min(255, int(round(ag * inv / a_final)))
                buf[idx + 2] = min(255, int(round(ab * inv / a_final)))
                buf[idx + 3] = min(255, int(round(a_final * 255.0)))
    return buf


def build_ico(sizes: list[int], out_path: str) -> None:
    images = []
    for s in sizes:
        rgba = render_atom_icon(s)
        png_bytes = encode_png(s, s, rgba)
        images.append((s, png_bytes))

    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = bytearray()
    payload = bytearray()
    for s, png_bytes in images:
        dim = 0 if s >= 256 else s
        entries.extend(
            struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset)
        )
        payload.extend(png_bytes)
        offset += len(png_bytes)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(header)
        f.write(entries)
        f.write(payload)


if __name__ == "__main__":
    out = os.path.join(os.path.dirname(__file__), "..", "assets", "icons", "atom.ico")
    out = os.path.abspath(out)
    build_ico([16, 24, 32, 48, 64, 128, 256], out)
    print(f"Generated {out} ({os.path.getsize(out)} bytes)")
