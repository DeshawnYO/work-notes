"""Generate high-resolution 3D-shaded dog treat & toy PNG icons for the thought-bubble floating pet.

Outputs 128x128 RGBA PNGs (4x supersampled from 512x512) into static/floating-pet/:
  - icon-bone.png  : Golden baked dog bone biscuit (task / 录入待办事项)
  - icon-ball.png  : Bright fuzzy puppy tennis ball toy (note / 录入随手记录)
  - icon-treat.png : Glazed roasted drumstick dog snack (requirement / 录入需求)
"""
from __future__ import annotations

import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "static" / "floating-pet"
SS = 512
OUT_SIZE = 128


def _save_ssaa(rgba_f32: np.ndarray, out_path: Path) -> None:
    """Premultiply, downsample 4x with area filtering, unpremultiply, save crisp RGBA PNG."""
    rgba = np.clip(rgba_f32, 0.0, 1.0).astype(np.float32)
    pre = np.empty_like(rgba)
    pre[:, :, :3] = rgba[:, :, :3] * rgba[:, :, 3:4]
    pre[:, :, 3] = rgba[:, :, 3]
    small = cv2.resize(pre, (OUT_SIZE, OUT_SIZE), interpolation=cv2.INTER_AREA)
    a = np.clip(small[:, :, 3:4], 0.0, 1.0)
    rgb = np.where(a > 1e-4, np.clip(small[:, :, :3] / np.maximum(a, 1e-4), 0.0, 1.0), 0.0)
    out = np.concatenate([rgb, a], axis=2)
    arr = np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr, mode="RGBA").save(out_path, format="PNG", optimize=True)


def _smin(a: np.ndarray, b: np.ndarray, k: float) -> np.ndarray:
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1.0 - h) + a * h - k * h * (1.0 - h)


def _sd_capsule(px: np.ndarray, py: np.ndarray, ax: float, ay: float, bx: float, by: float, r: float) -> np.ndarray:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    h = np.clip((pax * bax + pay * bay) / max(bax * bax + bay * bay, 1e-6), 0.0, 1.0)
    dx = pax - bax * h
    dy = pay - bay * h
    return np.sqrt(dx * dx + dy * dy) - r


def _shade_from_sdf(
    sdf: np.ndarray,
    base_rgb: np.ndarray,
    rim_rgb: np.ndarray,
    spec_power: float = 22.0,
    spec_strength: float = 0.34,
    bevel: float = 0.14,
) -> np.ndarray:
    """Turn a 2D signed distance field into a plump, smooth 3D shaded glossy RGBA icon."""
    edge = 2.2 / SS
    alpha = np.clip(0.5 - sdf / edge, 0.0, 1.0)

    # Height profile from SDF inside shape (plump pillow-like 3D surface)
    depth = np.clip(-sdf / bevel, 0.0, 1.0)
    height = np.sqrt(np.clip(1.0 - (1.0 - depth) ** 2, 0.0, 1.0))

    # Surface gradient -> smooth 3D normal
    gy, gx = np.gradient(height)
    scale = 18.0
    nx = -gx * scale
    ny = -gy * scale
    nz = np.ones_like(nx)
    nlen = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / nlen, ny / nlen, nz / nlen

    # Key light from top-left + gentle bottom bounce
    lx, ly, lz = -0.45, -0.58, 0.68
    ln = math.sqrt(lx * lx + ly * ly + lz * lz)
    lx, ly, lz = lx / ln, ly / ln, lz / ln
    ndotl = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)

    # Half-vector specular
    hx, hy, hz = lx, ly, lz + 1.0
    hn = math.sqrt(hx * hx + hy * hy + hz * hz)
    spec = np.power(np.clip((nx * hx + ny * hy + nz * hz) / hn, 0.0, 1.0), spec_power) * spec_strength

    # Subtle bottom-right bounce & warm ambient occlusion near silhouette rim
    bounce = np.clip(nx * 0.35 + ny * 0.55 + nz * 0.2, 0.0, 1.0) * 0.14
    rim_mask = np.clip((sdf + 0.045) / 0.045, 0.0, 1.0)

    lit = base_rgb * (0.56 + 0.50 * ndotl + bounce)[..., None]
    # Blend crisp darker toasted/outline edge near silhouette for sharp readability at 28px
    lit = lit * (1.0 - rim_mask[..., None] * 0.42) + rim_rgb * (rim_mask[..., None] * 0.42)
    lit = np.clip(lit + spec[..., None] * np.array([1.0, 0.98, 0.92], dtype=np.float32), 0.0, 1.0)

    return np.dstack([lit, alpha]).astype(np.float32)


def build_bone_icon(out_path: Path) -> None:
    """Golden baked dog bone biscuit angled playfully at -28 deg."""
    yy, xx = np.mgrid[0:SS, 0:SS].astype(np.float32)
    x = (xx / (SS - 1)) * 2.0 - 1.0
    y = (yy / (SS - 1)) * 2.0 - 1.0

    # Rotate -28 degrees so the bone sits dynamically inside the bubble
    ang = math.radians(28.0)
    ca, sa = math.cos(ang), math.sin(ang)
    rx = x * ca - y * sa
    ry = x * sa + y * ca

    # Bone SDF: thick rounded shaft + 4 plump symmetrical knobs
    shaft = _sd_capsule(rx, ry, -0.44, 0.0, 0.44, 0.0, 0.21)
    k1 = np.sqrt((rx + 0.52) ** 2 + (ry + 0.18) ** 2) - 0.225
    k2 = np.sqrt((rx + 0.52) ** 2 + (ry - 0.18) ** 2) - 0.225
    k3 = np.sqrt((rx - 0.52) ** 2 + (ry + 0.18) ** 2) - 0.225
    k4 = np.sqrt((rx - 0.52) ** 2 + (ry - 0.18) ** 2) - 0.225
    ends = np.minimum(np.minimum(k1, k2), np.minimum(k3, k4))
    sdf = _smin(shaft, ends, 0.09)

    # Golden biscuit base color with warm toasted edge gradient & subtle biscuit dots
    t_warm = np.clip((-sdf) / 0.22, 0.0, 1.0)
    base_rgb = np.zeros((SS, SS, 3), dtype=np.float32)
    # Creamy golden center -> warm honey-caramel edge
    base_rgb[:, :, 0] = 0.89 + 0.09 * t_warm
    base_rgb[:, :, 1] = 0.58 + 0.22 * t_warm
    base_rgb[:, :, 2] = 0.20 + 0.19 * t_warm

    # Cute baked biscuit dimples along the center shaft
    dimples = np.zeros((SS, SS), dtype=np.float32)
    for dx, dy in [(-0.22, 0.0), (0.0, 0.0), (0.22, 0.0)]:
        d = np.sqrt((rx - dx) ** 2 + (ry - dy) ** 2)
        dimples = np.maximum(dimples, np.clip(1.0 - d / 0.048, 0.0, 1.0))
    base_rgb *= (1.0 - 0.22 * dimples[..., None])

    rim_rgb = np.array([0.62, 0.34, 0.09], dtype=np.float32)[None, None, :]
    rgba = _shade_from_sdf(sdf, base_rgb, rim_rgb, spec_power=18.0, spec_strength=0.28, bevel=0.18)
    _save_ssaa(rgba, out_path)


def build_tennis_ball_icon(out_path: Path) -> None:
    """Classic vibrant puppy tennis ball toy with soft 3D sphere shading and crisp white curved seams."""
    yy, xx = np.mgrid[0:SS, 0:SS].astype(np.float32)
    x = (xx / (SS - 1)) * 2.0 - 1.0
    y = (yy / (SS - 1)) * 2.0 - 1.0

    R = 0.68
    r = np.sqrt(x * x + y * y)
    edge = 2.4 / SS
    alpha = np.clip((R - r) / edge + 0.5, 0.0, 1.0)

    # True 3D sphere normal
    rn = np.minimum(r / R, 0.999)
    nx = (x / R)
    ny = (y / R)
    nz = np.sqrt(np.maximum(0.0, 1.0 - rn * rn))

    # Tilt the ball 3D coordinates slightly so the classic S-curve tennis seam looks super iconic
    ang = math.radians(-24.0)
    ca, sa = math.cos(ang), math.sin(ang)
    sx = nx * ca - ny * sa
    sy = nx * sa + ny * ca

    # Two iconic curved white tennis ball seam arcs!
    d_arc1 = np.abs(np.sqrt((sx + 0.88) ** 2 + (sy - 0.05) ** 2) - 0.72)
    d_arc2 = np.abs(np.sqrt((sx - 0.88) ** 2 + (sy + 0.05) ** 2) - 0.72)
    d_seam = np.minimum(d_arc1, d_arc2)
    seam_w = 0.055
    seam_mask = np.clip((seam_w - d_seam) / 0.018 + 0.5, 0.0, 1.0)
    # Subtle groove darkening right beside the white seam
    groove = np.clip(1.0 - np.abs(d_seam - seam_w * 1.15) / 0.035, 0.0, 1.0) * (1.0 - seam_mask)

    # Subtle felt micro-grain
    rng = np.random.default_rng(7)
    felt = rng.normal(0.0, 0.015, size=(SS, SS)).astype(np.float32)

    # Bright sporty lime-yellow tennis ball color (#C8E622)
    ball_col = np.array([0.78, 0.90, 0.14], dtype=np.float32)[None, None, :]
    seam_col = np.array([0.97, 0.98, 0.96], dtype=np.float32)[None, None, :]
    albedo = ball_col * (1.0 - seam_mask[..., None]) + seam_col * seam_mask[..., None]
    albedo = np.clip(albedo * (1.0 - 0.18 * groove[..., None]) + felt[..., None], 0.0, 1.0)

    # Studio softbox lighting
    lx, ly, lz = -0.44, -0.54, 0.72
    ln = math.sqrt(lx * lx + ly * ly + lz * lz)
    lx, ly, lz = lx / ln, ly / ln, lz / ln
    ndotl = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)

    hx, hy, hz = lx, ly, lz + 1.0
    hn = math.sqrt(hx * hx + hy * hy + hz * hz)
    spec = np.power(np.clip((nx * hx + ny * hy + nz * hz) / hn, 0.0, 1.0), 14.0) * 0.28
    bounce = np.clip(nx * 0.3 + ny * 0.6 + nz * 0.1, 0.0, 1.0) * 0.15

    # Slight crisp rim contour so light yellow pops cleanly on white glass too!
    rim = np.clip((rn - 0.88) / 0.12, 0.0, 1.0)
    rim_col = np.array([0.46, 0.58, 0.08], dtype=np.float32)[None, None, :]

    lit = albedo * (0.50 + 0.56 * ndotl + bounce)[..., None]
    lit = lit * (1.0 - rim[..., None] * 0.34) + rim_col * (rim[..., None] * 0.34)
    lit = np.clip(lit + spec[..., None] * np.array([1.0, 1.0, 0.90], dtype=np.float32), 0.0, 1.0)

    rgba = np.dstack([lit, alpha]).astype(np.float32)
    _save_ssaa(rgba, out_path)


def build_drumstick_icon(out_path: Path) -> None:
    """Delicious glazed roasted drumstick dog snack angled at -32 deg with crisp ivory bone tip."""
    yy, xx = np.mgrid[0:SS, 0:SS].astype(np.float32)
    x = (xx / (SS - 1)) * 2.0 - 1.0
    y = (yy / (SS - 1)) * 2.0 - 1.0

    # Rotate so plump meaty end is upper-left and crisp bone handle is lower-right
    ang = math.radians(-34.0)
    ca, sa = math.cos(ang), math.sin(ang)
    rx = x * ca - y * sa
    ry = x * sa + y * ca

    # Scale slightly up for uniform optical weight with bone & tennis ball
    rx *= 0.88
    ry *= 0.88

    # 1. Ivory bone handle protruding to the right (+rx)
    bone_stem = _sd_capsule(rx, ry, 0.18, 0.0, 0.62, 0.0, 0.105)
    bk1 = np.sqrt((rx - 0.67) ** 2 + (ry + 0.105) ** 2) - 0.125
    bk2 = np.sqrt((rx - 0.67) ** 2 + (ry - 0.105) ** 2) - 0.125
    bone_sdf = _smin(bone_stem, np.minimum(bk1, bk2), 0.05)

    bone_base = np.full((SS, SS, 3), [0.97, 0.94, 0.87], dtype=np.float32)
    bone_rim = np.array([0.70, 0.63, 0.54], dtype=np.float32)[None, None, :]
    bone_rgba = _shade_from_sdf(bone_sdf, bone_base, bone_rim, spec_power=20.0, spec_strength=0.26, bevel=0.11)

    # 2. Plump juicy roasted meat drumstick body on the left (-rx)
    meat_bulb = np.sqrt(((rx + 0.25) / 1.12) ** 2 + (ry / 0.92) ** 2) - 0.44
    meat_taper = _sd_capsule(rx, ry, -0.22, 0.0, 0.22, 0.0, 0.22)
    meat_sdf = _smin(meat_bulb, meat_taper, 0.12)

    # Rich savory caramelized roasted amber-terracotta color
    t_meat = np.clip((-meat_sdf) / 0.32, 0.0, 1.0)
    meat_base = np.zeros((SS, SS, 3), dtype=np.float32)
    meat_base[:, :, 0] = 0.76 + 0.14 * t_meat
    meat_base[:, :, 1] = 0.34 + 0.15 * t_meat
    meat_base[:, :, 2] = 0.13 + 0.08 * t_meat

    # Subtle savory grill marks across the plump meat
    grill = np.zeros((SS, SS), dtype=np.float32)
    for gx_c in (-0.36, -0.14):
        g_line = np.abs((rx - gx_c) + ry * 0.22)
        g_span = np.clip(1.0 - np.abs(ry) / 0.25, 0.0, 1.0)
        grill = np.maximum(grill, np.clip(1.0 - g_line / 0.042, 0.0, 1.0) * g_span)
    meat_base *= (1.0 - 0.22 * grill[..., None])

    meat_rim = np.array([0.46, 0.17, 0.06], dtype=np.float32)[None, None, :]
    meat_rgba = _shade_from_sdf(meat_sdf, meat_base, meat_rim, spec_power=28.0, spec_strength=0.40, bevel=0.24)

    # Composite plump meat OVER bone handle
    ma = meat_rgba[:, :, 3:4]
    ba = bone_rgba[:, :, 3:4]
    out_a = ma + ba * (1.0 - ma)
    safe_a = np.maximum(out_a, 1e-5)
    out_rgb = (meat_rgba[:, :, :3] * ma + bone_rgba[:, :, :3] * ba * (1.0 - ma)) / safe_a
    rgba = np.concatenate([np.clip(out_rgb, 0.0, 1.0), np.clip(out_a, 0.0, 1.0)], axis=2)
    _save_ssaa(rgba, out_path)


def render_preview(out_path: Path) -> None:
    icons = [
        Image.open(OUT_DIR / "icon-bone.png").convert("RGBA"),
        Image.open(OUT_DIR / "icon-ball.png").convert("RGBA"),
        Image.open(OUT_DIR / "icon-treat.png").convert("RGBA"),
    ]
    board = Image.new("RGBA", (420, 220), (242, 246, 252, 255))
    # Bottom half dark obsidian
    dark = Image.new("RGBA", (420, 110), (24, 32, 48, 255))
    board.paste(dark, (0, 110))
    for row_y in (18, 128):
        for i, ic in enumerate(icons):
            # Big 72px + actual 30px side by side
            board.alpha_composite(ic.resize((72, 72), Image.Resampling.LANCZOS), (24 + i * 132, row_y))
            board.alpha_composite(ic.resize((30, 30), Image.Resampling.LANCZOS), (100 + i * 132, row_y + 22))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    board.convert("RGB").save(out_path, format="PNG")


def main() -> None:
    build_bone_icon(OUT_DIR / "icon-bone.png")
    build_tennis_ball_icon(OUT_DIR / "icon-ball.png")
    build_drumstick_icon(OUT_DIR / "icon-treat.png")
    preview = Path(r"C:\Users\杨景南\.gemini\antigravity\brain\42ffb89e-befd-46e8-87a2-b35b9538d777\scratch\icons_preview.png")
    render_preview(preview)
    for fn in ("icon-bone.png", "icon-ball.png", "icon-treat.png"):
        p = OUT_DIR / fn
        print(f"Built {fn}: {p.stat().st_size:,} bytes")
    print("Preview:", preview)


if __name__ == "__main__":
    main()
