"""Build photorealistic desktop-pet sprite strips from chroma-key studio sheets.

Extracts individual poses, applies soft fur-preserving green-screen alpha matting
and VFX green-despill, synthesizes a seamless one-eye wink and gentle tail-wag
variants, normalizes visual head/body scale and ground baseline across actions,
and writes horizontal sprite strips + manifest.json to static/floating-pet/.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Dict, List, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "static" / "floating-pet"

FRAME_W = 256
FRAME_H = 200
GROUND_Y = 186


def load_rgb(path: Path) -> np.ndarray:
    return np.array(Image.open(path).convert("RGB"), dtype=np.float32) / 255.0


def extract_chroma_frames(
    sheet_path: Path,
    expected_rows: int = 2,
    expected_cols: int = 4,
) -> List[np.ndarray]:
    """Return cropped RGBA float32 [0,1] frames (row-major) with soft fur matte."""
    rgb = load_rgb(sheet_path)
    h, w, _ = rgb.shape

    # Sample uniform green background from corners and mid-gap
    samples = np.concatenate([
        rgb[:18, :18].reshape(-1, 3),
        rgb[:18, -18:].reshape(-1, 3),
        rgb[-18:, :18].reshape(-1, 3),
        rgb[h // 2 - 12:h // 2 + 12, w // 2 - 40:w // 2 + 40].reshape(-1, 3),
    ], axis=0)
    bg = np.median(samples, axis=0)

    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    max_rb = np.maximum(r, b)
    g_excess = g - max_rb

    # Connected components on coarse foreground to find exact pose boxes
    coarse_fg = (g_excess < 0.30).astype(np.uint8)
    num, labels, stats, _ = cv2.connectedComponentsWithStats(coarse_fg, connectivity=8)
    comps = []
    expected_total = expected_rows * expected_cols
    row_h = h / float(expected_rows)
    for i in range(1, num):
        x, y, bw, bh, area = stats[i]
        if area > 3000:
            row = min(expected_rows - 1, max(0, int((y + bh * 0.5) / row_h)))
            comps.append((row, i, x, y, bw, bh, area))
    comps.sort(key=lambda c: (c[0], c[2]))
    if len(comps) != expected_total:
        raise RuntimeError(f"Expected {expected_total} components in {sheet_path.name}, found {len(comps)}")

    frames: List[np.ndarray] = []
    pad = 14
    for _, comp_id, x, y, bw, bh, _ in comps:
        x0 = max(0, x - pad)
        y0 = max(0, y - pad)
        x1 = min(w, x + bw + pad)
        y1 = min(h, y + bh + pad)

        crop_rgb = rgb[y0:y1, x0:x1].copy()
        crop_labels = labels[y0:y1, x0:x1]
        cr, cg, cb = crop_rgb[:, :, 0], crop_rgb[:, :, 1], crop_rgb[:, :, 2]
        c_max_rb = np.maximum(cr, cb)
        c_g_ex = cg - c_max_rb

        # Distance in RGB to pure chroma green helps separate wispy white fur
        # from compressed JPEG green edges.
        t_fg = 0.030
        t_bg = 0.39
        alpha = np.clip(1.0 - (c_g_ex - t_fg) / (t_bg - t_fg), 0.0, 1.0)
        # Smooth curve keeping wispy fur soft while eliminating any olive fringe
        alpha = np.power(alpha, 1.15)

        # Restrict to the target connected component (plus a 6px halo for fine whiskers/fur)
        # IMPORTANT: Do NOT fill enclosed green gaps between legs/paws/ears!
        comp_mask = (crop_labels == comp_id).astype(np.uint8)
        not_green = (c_g_ex < 0.28).astype(np.uint8)
        true_body = (comp_mask & not_green).astype(np.uint8)

        # Erode only true non-green body for guaranteed 100% interior opacity (eyes/nose/fur)
        inner_core = cv2.erode(true_body, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
        outer_halo = cv2.dilate(comp_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))

        alpha = np.where(inner_core > 0, np.maximum(alpha, 0.995), alpha)
        alpha = np.where(outer_halo > 0, alpha, 0.0)
        # Force any strongly green enclosed background pocket (between legs, etc.) to 0 alpha
        alpha = np.where(c_g_ex >= 0.44, 0.0, alpha)
        alpha = np.where(alpha < 0.04, 0.0, alpha)

        # VFX Color Unmixing + Neutral Fur Green Despill (no green OR magenta fringe!)
        edge = (alpha > 0.04) & (alpha < 0.985)
        a_safe = np.maximum(alpha, 0.28)[..., None]
        recovered = (crop_rgb - (1.0 - alpha[..., None]) * bg[None, None, :]) / a_safe
        recovered = np.clip(recovered, 0.0, 1.0)
        blend_w = np.clip((0.985 - alpha) / 0.94, 0.0, 1.0)[..., None]
        unmixed = np.where(edge[..., None], crop_rgb * (1.0 - blend_w * 0.65) + recovered * (blend_w * 0.65), crop_rgb)

        ur, ug, ub = unmixed[:, :, 0], unmixed[:, :, 1], unmixed[:, :, 2]
        # Warm neutral fur luminance limit: clamp excess green cleanly without introducing magenta or olive cast
        max_rb = np.maximum(ur, ub)
        min_rb = np.minimum(ur, ub)
        neutral_g = 0.56 * ur + 0.44 * ub
        edge_strength = np.clip(1.0 - alpha, 0.0, 1.0)
        # Near the outer fur rim, pull G strictly to warm neutral between R and B
        near_edge = (alpha < 0.99) | (c_g_ex > 0.015)
        g_limit = np.where(near_edge, max_rb * (1.0 - 0.65 * edge_strength) + neutral_g * (0.65 * edge_strength), max_rb)
        g_limit = np.maximum(g_limit, min_rb)
        ug_clean = np.minimum(ug, g_limit)
        removed = np.maximum(0.0, ug - ug_clean)
        ur_clean = np.clip(ur + removed * 0.14, 0.0, 1.0)
        ub_clean = np.clip(ub + removed * 0.06, 0.0, 1.0)
        ug_clean = np.clip(ug_clean + removed * 0.04, 0.0, np.maximum(ur_clean, ub_clean))

        # Zero RGB on fully transparent pixels so Lanczos / GDI+ interpolation never picks up bg tint
        vis = (alpha > 0.0).astype(np.float32)
        rgba = np.dstack([ur_clean * vis, ug_clean * vis, ub_clean * vis, alpha]).astype(np.float32)

        # Tighten bounding box to non-transparent pixels
        ys, xs = np.where(alpha > 0.04)
        if len(xs) == 0:
            raise RuntimeError("Empty extracted frame")
        rgba = rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        frames.append(rgba)

    return frames


def rgba_to_pil(rgba: np.ndarray) -> Image.Image:
    arr = np.clip(np.round(rgba * 255.0), 0, 255).astype(np.uint8)
    return Image.fromarray(arr, mode="RGBA")


def pil_to_rgba(img: Image.Image) -> np.ndarray:
    return np.array(img.convert("RGBA"), dtype=np.float32) / 255.0


def synthesize_one_eye_wink(sit_open: np.ndarray, sit_blink: np.ndarray) -> np.ndarray:
    """Seamlessly blend the closed viewer-left eye from sit_blink onto sit_open."""
    # Resize sit_blink to match sit_open exact dimensions
    h, w, _ = sit_open.shape
    blink_resized = cv2.resize(sit_blink, (w, h), interpolation=cv2.INTER_LANCZOS4)

    # Align head region via phase correlation on luminance of top 45%
    head_h = int(h * 0.45)
    g1 = cv2.cvtColor(sit_open[:head_h, :, :3], cv2.COLOR_RGB2GRAY)
    g2 = cv2.cvtColor(blink_resized[:head_h, :, :3], cv2.COLOR_RGB2GRAY)
    (dx, dy), _ = cv2.phaseCorrelate(g2, g1)
    dx = float(np.clip(dx, -10.0, 10.0))
    dy = float(np.clip(dy, -10.0, 10.0))
    mat = np.float32([[1, 0, dx], [0, 1, dy]])
    blink_aligned = cv2.warpAffine(blink_resized, mat, (w, h), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)

    # Locate the viewer's left eye patch on the seated puppy:
    # In sit_open, the head spans roughly x in [0.28w, 0.78w], y in [0.02h, 0.36h].
    # Viewer's left eye sits around cx ≈ 0.495 * w, cy ≈ 0.165 * h (since tail extends to left!).
    # Let's detect the head center automatically from top 30% alpha centroid!
    top_alpha = sit_open[:int(h * 0.32), :, 3]
    ys, xs = np.where(top_alpha > 0.5)
    head_cx = float(np.mean(xs))
    head_w = float(xs.max() - xs.min())
    head_top = float(ys.min())
    head_h_est = float(ys.max() - ys.min())

    # Viewer's left eye center relative to head bounding box
    eye_cx = head_cx - head_w * 0.145
    eye_cy = head_top + head_h_est * 0.50
    rx = head_w * 0.135
    ry = head_h_est * 0.21

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt(((xx - eye_cx) / rx) ** 2 + ((yy - eye_cy) / ry) ** 2)
    mask = np.clip(1.0 - (dist - 0.55) / 0.55, 0.0, 1.0)
    mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=4.0, sigmaY=4.0)
    # Never alter pixels past the center white blaze (protect viewer's right open eye!)
    mask = np.where(xx > head_cx - head_w * 0.02, 0.0, mask)
    mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=2.5, sigmaY=2.5)
    mask3 = mask[..., None]

    out = sit_open.copy()
    out[:, :, :3] = sit_open[:, :, :3] * (1.0 - mask3) + blink_aligned[:, :, :3] * mask3
    out[:, :, 3] = np.maximum(sit_open[:, :, 3], blink_aligned[:, :, 3] * mask)
    return out


def synthesize_tail_wag(sit_frame: np.ndarray, angle_deg: float) -> np.ndarray:
    """Gently rotate ONLY the fluffy white tail on the lower-left around its hip root."""
    h, w, _ = sit_frame.shape
    # Find the main seated body x-bounds using top 60% (excludes protruding left tail)
    upper_a = sit_frame[:int(h * 0.62), :, 3]
    _, uxs = np.where(upper_a > 0.5)
    body_left = float(uxs.min())
    # Tail sticks out to the left of body_left in the bottom 36% of the frame
    tail_cut_x = int(body_left + (w - body_left) * 0.08)
    tail_top_y = int(h * 0.62)

    # Create soft mask isolating ONLY the protruding tail region
    tail_mask = np.zeros((h, w), dtype=np.float32)
    tail_mask[tail_top_y:, :tail_cut_x] = 1.0
    # Smooth horizontal feather around tail root so the seam blends invisibly
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    root_x = float(tail_cut_x - 6)
    feather_x = np.clip((root_x + 10.0 - xx) / 18.0, 0.0, 1.0)
    feather_y = np.clip((yy - (tail_top_y - 10.0)) / 20.0, 0.0, 1.0)
    tail_mask = feather_x * feather_y * (sit_frame[:, :, 3] > 0.02).astype(np.float32)

    # Find tail root pivot (rightmost non-empty pixel of tail_mask)
    ty, tx = np.where((tail_mask > 0.5) & (sit_frame[:, :, 3] > 0.3))
    if len(tx) < 30:
        return sit_frame.copy()
    pivot_x = float(tx.max()) + 4.0
    pivot_y = float(np.median(ty[tx >= tx.max() - 12]))

    # Extract tail layer + body-without-tail layer
    tail_layer = sit_frame.copy()
    tail_layer[:, :, 3] *= tail_mask

    body_layer = sit_frame.copy()
    body_layer[:, :, 3] *= (1.0 - tail_mask)

    # Rotate tail around pivot (positive angle_deg lifts tail tip UP -> counter-clockwise on left is negative in cv2!)
    # In image coords (y down): rotating a point to the left of pivot UP requires CW rotation => cv2 angle = -angle_deg.
    rot = cv2.getRotationMatrix2D((pivot_x, pivot_y), -angle_deg, 1.0)
    # Pad top/left slightly if tail swings near edge
    pad = 24
    tail_pad = cv2.copyMakeBorder(tail_layer, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(0, 0, 0, 0))
    rot_pad = cv2.getRotationMatrix2D((pivot_x + pad, pivot_y + pad), -angle_deg, 1.0)
    tail_rot = cv2.warpAffine(
        tail_pad,
        rot_pad,
        (w + 2 * pad, h + 2 * pad),
        flags=cv2.INTER_LANCZOS4,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0, 0),
    )[pad:pad + h, pad:pad + w]

    # Composite body OVER rotated tail (so tail cleanly tucks behind hip!)
    ta = np.clip(tail_rot[:, :, 3:4], 0.0, 1.0)
    ba = np.clip(body_layer[:, :, 3:4], 0.0, 1.0)
    out_a = ba + ta * (1.0 - ba)
    safe_a = np.maximum(out_a, 1e-5)
    out_rgb = (body_layer[:, :, :3] * ba + tail_rot[:, :, :3] * ta * (1.0 - ba)) / safe_a
    out = np.concatenate([np.clip(out_rgb, 0.0, 1.0), np.clip(out_a, 0.0, 1.0)], axis=2)
    return out.astype(np.float32)


def place_on_canvas(
    rgba: np.ndarray,
    scale: float,
    anchor_x_mode: str = "body",
    ground_lift_px: float = 0.0,
) -> Image.Image:
    """Scale and align an RGBA frame onto the standard FRAME_W x FRAME_H canvas."""
    h, w, _ = rgba.shape
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))

    # Premultiply before Lanczos resize to prevent dark/white fringe bleeding at alpha edges!
    premult = np.empty_like(rgba)
    premult[:, :, :3] = rgba[:, :, :3] * rgba[:, :, 3:4]
    premult[:, :, 3] = rgba[:, :, 3]
    resized = cv2.resize(premult, (nw, nh), interpolation=cv2.INTER_LANCZOS4)
    ra = np.clip(resized[:, :, 3:4], 0.0, 1.0)
    rgb = np.where(ra > 1e-4, np.clip(resized[:, :, :3] / np.maximum(ra, 1e-4), 0.0, 1.0), 0.0)
    scaled = np.concatenate([rgb, ra], axis=2)

    alpha = scaled[:, :, 3]
    ys, xs = np.where(alpha > 0.25)
    if len(xs) == 0:
        ys, xs = np.where(alpha > 0.05)

    if anchor_x_mode == "sit_body":
        # Align seated frames horizontally by their upper 65% (head+chest), NOT the protruding left tail!
        top_ys, top_xs = np.where(alpha[:int(nh * 0.65), :] > 0.4)
        cx = float(np.mean(top_xs)) if len(top_xs) else float(np.mean(xs))
    elif anchor_x_mode == "lie_head":
        # Align flat-lying / sphinx frames by their main head+back mass (exclude low-left protruding tail tip)
        top_ys, top_xs = np.where(alpha[:int(nh * 0.62), :] > 0.45)
        if len(top_xs):
            cx = float(np.mean(top_xs))
        else:
            cx = float(np.mean(xs))
    else:
        # Align side-profile frames by solid body alpha-weighted centroid
        weights = np.where(alpha > 0.35, alpha, 0.0)
        total = float(weights.sum())
        if total > 0:
            grid_x = np.arange(nw, dtype=np.float32)[None, :]
            cx = float((weights * grid_x).sum() / total)
        else:
            cx = float(np.mean(xs))

    foot_y = float(ys.max())
    dst_x = int(round(FRAME_W * 0.5 - cx))
    dst_y = int(round((GROUND_Y - ground_lift_px) - foot_y))

    # Ensure no clipping inside canvas
    if dst_x < 4:
        dst_x = 4
    if dst_x + nw > FRAME_W - 4:
        dst_x = FRAME_W - 4 - nw
    if dst_y < 4:
        dst_y = 4
    if dst_y + nh > FRAME_H - 2:
        dst_y = FRAME_H - 2 - nh

    canvas = Image.new("RGBA", (FRAME_W, FRAME_H), (0, 0, 0, 0))
    canvas.alpha_composite(rgba_to_pil(scaled), (dst_x, dst_y))
    return canvas


def build_strip(frames: List[Image.Image], path: Path) -> None:
    strip = Image.new("RGBA", (FRAME_W * len(frames), FRAME_H), (0, 0, 0, 0))
    for i, fr in enumerate(frames):
        strip.paste(fr, (i * FRAME_W, 0))
    path.parent.mkdir(parents=True, exist_ok=True)
    strip.save(path, format="PNG", optimize=True)


def build_yellow_ring_sprite(path: Path, size: int = 96) -> None:
    """Render a realistic 3D-shaded matte yellow foam ring toy matching Photo 1."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    cx = cy = (size - 1) * 0.5
    dx = (xx - cx) / (size * 0.5)
    dy = (yy - cy) / (size * 0.5)
    r = np.sqrt(dx * dx + dy * dy)

    R_major = 0.64  # center of tube
    r_minor = 0.25  # tube thickness radius

    # Distance from torus tube centerline
    d_tube = np.abs(r - R_major)
    inside = d_tube < r_minor
    # Soft anti-aliased edge
    edge_px = 1.6 / (size * 0.5)
    alpha = np.clip((r_minor - d_tube) / edge_px + 0.5, 0.0, 1.0)

    # 3D torus surface normal (nx, ny, nz)
    radial_sign = np.where(r > 1e-5, (r - R_major) / r_minor, 0.0)
    radial_sign = np.clip(radial_sign, -1.0, 1.0)
    nz = np.sqrt(np.maximum(0.0, 1.0 - radial_sign * radial_sign))
    ux = np.where(r > 1e-5, dx / r, 0.0)
    uy = np.where(r > 1e-5, dy / r, 0.0)
    nx = ux * radial_sign
    ny = uy * radial_sign

    # Soft studio lighting (top-left key + soft bottom bounce + subtle rim)
    lx, ly, lz = -0.38, -0.52, 0.76
    ln = math.sqrt(lx * lx + ly * ly + lz * lz)
    lx, ly, lz = lx / ln, ly / ln, lz / ln
    ndotl = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)

    # Specular highlight (soft matte EVA foam sheen)
    hx, hy, hz = lx, ly, lz + 1.0
    hn = math.sqrt(hx * hx + hy * hy + hz * hz)
    spec = np.power(np.clip((nx * hx + ny * hy + nz * hz) / hn, 0.0, 1.0), 16.0) * 0.24

    # Subtle radial grip ridges & realistic foam micro-grain (so rotation is visibly obvious!)
    theta = np.arctan2(dy, dx)
    grooves = 0.5 + 0.5 * np.sin(theta * 14.0)
    groove_shade = 1.0 - 0.045 * grooves * (1.0 - 0.5 * nz)
    rng = np.random.default_rng(42)
    grain = (rng.normal(0.0, 0.014, size=(size, size))).astype(np.float32)

    # Exact warm canary-yellow foam color sampled from user's Photo 1
    base_r, base_g, base_b = 0.96, 0.80, 0.09
    shade = (0.48 + 0.58 * ndotl) * groove_shade + grain
    # Subtle warm amber shadow inside inner ring rim
    inner_ao = 1.0 - 0.16 * np.clip(-radial_sign, 0.0, 1.0)
    shade *= inner_ao

    col_r = np.clip(base_r * shade + spec * 1.0, 0.0, 1.0)
    col_g = np.clip(base_g * shade + spec * 0.96, 0.0, 1.0)
    col_b = np.clip(base_b * shade + spec * 0.55, 0.0, 1.0)

    rgba = np.dstack([col_r, col_g, col_b, alpha]).astype(np.float32)
    img = rgba_to_pil(rgba)
    img.save(path, format="PNG", optimize=True)


def render_verification_sheet(
    strips: Dict[str, List[Image.Image]],
    ring_img: Image.Image,
    out_dir: Path,
) -> None:
    """Create light + dark background contact sheets & animated GIFs to verify zero halo."""
    out_dir.mkdir(parents=True, exist_ok=True)
    # 1. Contact sheet showing every action row on BOTH light (#F4F6FA) and dark (#151A24)
    rows = [("sit", strips["sit"]), ("walk", strips["walk"]), ("run", strips["run"]), ("play", strips["play"])]
    if "think" in strips:
        rows.insert(1, ("think", strips["think"]))
    if "lie" in strips:
        rows.insert(0, ("lie", strips["lie"]))
    max_cols = max(len(frs) for _, frs in rows)
    cell_w, cell_h = 160, 130
    pad = 8

    for theme, bg_col, ground_col in [
        ("light", (245, 247, 251, 255), (210, 216, 226, 255)),
        ("dark", (21, 26, 36, 255), (48, 56, 72, 255)),
    ]:
        sheet_w = max_cols * (cell_w + pad) + pad
        sheet_h = len(rows) * (cell_h + pad) + pad
        board = Image.new("RGBA", (sheet_w, sheet_h), bg_col)
        draw = ImageDraw.Draw(board)
        for r_idx, (label, frs) in enumerate(rows):
            y0 = pad + r_idx * (cell_h + pad)
            for c_idx, fr in enumerate(frs):
                x0 = pad + c_idx * (cell_w + pad)
                # Subtle ground guide line
                gy = y0 + int(round(GROUND_Y * (cell_h / FRAME_H)))
                draw.line([(x0 + 8, gy), (x0 + cell_w - 8, gy)], fill=ground_col, width=1)
                thumb = fr.resize((cell_w, int(round(FRAME_H * cell_w / FRAME_W))), Image.Resampling.LANCZOS)
                board.alpha_composite(thumb, (x0, y0))
        # Also paste ring sprite on bottom right
        board.alpha_composite(ring_img.resize((44, 44), Image.Resampling.LANCZOS), (sheet_w - 58, sheet_h - 56))
        board.convert("RGB").save(out_dir / f"verify_{theme}.png", format="PNG")

    # 2. Save close-up 1:1 crop of fur edge on dark background to catch any 1% green halo
    zoom = Image.new("RGBA", (FRAME_W * 3, FRAME_H * 2), (18, 22, 30, 255))
    samples = [strips["sit"][0], strips["sit"][4], strips["sit"][5], strips["run"][2], strips["run"][3], strips["play"][2]]
    for i, fr in enumerate(samples):
        zoom.alpha_composite(fr, ((i % 3) * FRAME_W, (i // 3) * FRAME_H))
    zoom.convert("RGB").save(out_dir / "verify_closeup_dark.png", format="PNG")

    # 3. Save GIF previews for gait fluidity checks
    gif_specs = [("run", 75), ("walk", 115), ("play", 125), ("sit", 420)]
    if "lie" in strips:
        gif_specs.append(("lie", 520))
    for name, dur in gif_specs:
        gif_frames = []
        for fr in strips[name]:
            bg = Image.new("RGBA", (FRAME_W, FRAME_H), (242, 245, 250, 255))
            bg.alpha_composite(fr)
            gif_frames.append(bg.convert("P", palette=Image.Palette.ADAPTIVE))
        gif_frames[0].save(
            out_dir / f"preview_{name}.gif",
            save_all=True,
            append_images=gif_frames[1:],
            duration=dur,
            loop=0,
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build photorealistic desktop-pet sprite strips.")
    parser.add_argument("--run-v2", type=Path, required=True)
    parser.add_argument("--run-v1", type=Path, required=True)
    parser.add_argument("--sit", type=Path, required=True)
    parser.add_argument("--think", type=Path, default=None)
    parser.add_argument("--lie", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--verify-dir", type=Path, default=None)
    args = parser.parse_args()

    run_v2 = extract_chroma_frames(args.run_v2)
    run_v1 = extract_chroma_frames(args.run_v1)
    sit_raw = extract_chroma_frames(args.sit)

    # Synthesize seamless photorealistic one-eye wink & gentle tail-wag variants
    sit_wink = synthesize_one_eye_wink(sit_raw[0], sit_raw[1])
    sit_0_wag = synthesize_tail_wag(sit_raw[0], +16.0)
    sit_wink_wag = synthesize_tail_wag(sit_wink, +15.0)
    sit_smile_wag = synthesize_tail_wag(sit_raw[5], +18.0)

    # Consistent visual scale:
    # Side-profile raw frames have body length ~300px, head height ~72px -> scale 0.68 gives length ~204px, head ~49px.
    # Seated raw frames have height ~331px, head height ~108px -> scale 0.46 gives height ~152px, head ~50px (exact match!).
    side_scale = 0.68
    sit_scale = 0.465

    # 1. SIT (10 frames)
    # 0: attentive, 1: attentive_wag, 2: blink, 3: tilt_right, 4: wink_wag,
    # 5: perk_ears, 6: smile, 7: smile_wag, 8: tilt_left, 9: doze_squint
    sit_seq = [
        sit_raw[0],
        sit_0_wag,
        sit_raw[1],
        sit_raw[2],
        sit_wink_wag,
        sit_raw[4],
        sit_raw[5],
        sit_smile_wag,
        sit_raw[6],
        sit_raw[3],
    ]
    sit_frames = [place_on_canvas(fr, sit_scale, anchor_x_mode="sit_body", ground_lift_px=0.0) for fr in sit_seq]

    # 2. WALK (6 biomechanically ordered calm-ear grounded walk/trot frames)
    walk_seq = [
        (run_v1[7], 0.0),
        (run_v1[6], 1.5),
        (run_v2[4], 0.0),
        (run_v1[4], 1.0),
        (run_v2[6], 2.5),
        (run_v1[5], 1.0),
    ]
    walk_frames = [place_on_canvas(fr, side_scale, anchor_x_mode="body", ground_lift_px=lift) for fr, lift in walk_seq]

    # 3. RUN (8-frame full joyful gallop cycle preserving realistic airborne flight arc!)
    run_seq = [
        (run_v2[0], 0.0),   # coiled spring gather
        (run_v2[1], 2.0),   # hind push-off
        (run_v2[2], 9.0),   # explosive drive, ears flying high
        (run_v2[3], 17.0),  # peak airborne full stretch!
        (run_v1[3], 13.0),  # airborne glide descent
        (run_v2[4], 1.0),   # front paws landing reach
        (run_v2[5], 4.0),   # landing bounce recovery
        (run_v1[0], 0.0),   # deep gather looping back into frame 0
    ]
    run_frames = [place_on_canvas(fr, side_scale, anchor_x_mode="body", ground_lift_px=lift) for fr, lift in run_seq]

    # 4. PLAY (6-frame playful crouch -> spring -> paws-up pounce/bat -> hop -> settle)
    play_seq = [
        (run_v2[0], 0.0),   # low play-bow crouch eyeing yellow ring
        (run_v2[1], 2.0),   # tense spring coil
        (run_v2[7], 7.0),   # playful paws-up pounce / paw bat!
        (run_v2[6], 4.0),   # buoyant excited hop
        (run_v2[5], 2.0),   # bouncy landing
        (run_v1[6], 0.0),   # proud playful step
    ]
    play_frames = [place_on_canvas(fr, side_scale, anchor_x_mode="body", ground_lift_px=lift) for fr, lift in play_seq]

    args.out.mkdir(parents=True, exist_ok=True)
    build_strip(sit_frames, args.out / "sit.png")
    build_strip(walk_frames, args.out / "walk.png")
    build_strip(run_frames, args.out / "run.png")
    build_strip(play_frames, args.out / "play.png")
    build_yellow_ring_sprite(args.out / "ring.png", size=96)

    think_frames: List[Image.Image] = []
    if args.think and args.think.is_file():
        think_raw = extract_chroma_frames(args.think)
        think_up_wag = synthesize_tail_wag(think_raw[0], +16.0)
        think_upright_wag = synthesize_tail_wag(think_raw[1], +17.0)
        think_upleft_wag = synthesize_tail_wag(think_raw[2], +17.0)
        think_lick_wag = synthesize_tail_wag(think_raw[3], +17.0)
        think_perk_wag = synthesize_tail_wag(think_raw[4], +16.0)
        think_smile_wag = synthesize_tail_wag(think_raw[5], +18.0)
        # 0: gazeUp, 1: gazeUpRight, 2: gazeUpLeft, 3: lickNose, 4: lickNoseWag,
        # 5: perkEarsUp, 6: smileUp, 7: smileUpWag, 8: dreamySquintUp, 9: gazeUpSparkle,
        # 10: gazeUpRightWag, 11: gazeUpLeftWag, 12: gazeUpWag, 13: perkEarsUpWag
        think_seq = [
            think_raw[0],
            think_raw[1],
            think_raw[2],
            think_raw[3],
            think_lick_wag,
            think_raw[4],
            think_raw[5],
            think_smile_wag,
            think_raw[6],
            think_raw[7],
            think_upright_wag,
            think_upleft_wag,
            think_up_wag,
            think_perk_wag,
        ]
        think_frames = [place_on_canvas(fr, sit_scale, anchor_x_mode="sit_body", ground_lift_px=0.0) for fr in think_seq]
        build_strip(think_frames, args.out / "think.png")

    lie_frames: List[Image.Image] = []
    if args.lie and args.lie.is_file():
        lie_raw = extract_chroma_frames(args.lie, expected_rows=3, expected_cols=4)
        # Flat belly-down frames (rows 0-1, ~306x153) scaled at 0.56 so the head matches sit/think
        # and the puppy's soulful eyes are crisp & unmistakable on desktop;
        # Sphinx chest-up frames (row 2, ~315x320) scaled at 0.435 to bridge smoothly into sit/think.
        lie_flat_scale = 0.56
        lie_sphinx_scale = 0.435
        # 0: flatGaze, 1: flatBlink, 2: flatTilt, 3: pawsGaze, 4: pawsBlink,
        # 5: pawsWink, 6: sphinxEarPerk, 7: sphinxWag, 8: sphinxBlink, 9: sphinxAlertUp
        lie_spec = [
            (lie_raw[0], lie_flat_scale, "lie_head"),
            (lie_raw[1], lie_flat_scale, "lie_head"),
            (lie_raw[2], lie_flat_scale, "lie_head"),
            (lie_raw[4], lie_flat_scale, "lie_head"),
            (lie_raw[5], lie_flat_scale, "lie_head"),
            (lie_raw[7], lie_flat_scale, "lie_head"),
            (lie_raw[8], lie_sphinx_scale, "sit_body"),
            (lie_raw[9], lie_sphinx_scale, "sit_body"),
            (lie_raw[10], lie_sphinx_scale, "sit_body"),
            (lie_raw[11], lie_sphinx_scale, "sit_body"),
        ]
        lie_frames = [place_on_canvas(fr, sc, anchor_x_mode=mode, ground_lift_px=0.0) for fr, sc, mode in lie_spec]
        build_strip(lie_frames, args.out / "lie.png")

    manifest = {
        "version": 4,
        "breed": "Blenheim Cavalier King Charles Spaniel",
        "frameWidth": FRAME_W,
        "frameHeight": FRAME_H,
        "groundY": GROUND_Y,
        "strips": {
            "sit": {
                "file": "sit.png",
                "frames": len(sit_frames),
                "named": {
                    "attentive": 0,
                    "attentiveWag": 1,
                    "blink": 2,
                    "tiltRight": 3,
                    "wink": 4,
                    "perkEars": 5,
                    "smile": 6,
                    "smileWag": 7,
                    "tiltLeft": 8,
                    "doze": 9,
                },
            },
            "walk": {"file": "walk.png", "frames": len(walk_frames), "defaultFps": 9.5},
            "run": {"file": "run.png", "frames": len(run_frames), "defaultFps": 14.5},
            "play": {"file": "play.png", "frames": len(play_frames), "defaultFps": 9.0},
        },
        "props": {
            "ring": {"file": "ring.png", "size": 96},
        },
    }
    if think_frames:
        manifest["strips"]["think"] = {
            "file": "think.png",
            "frames": len(think_frames),
            "named": {
                "gazeUp": 0,
                "gazeUpRight": 1,
                "gazeUpLeft": 2,
                "lickNose": 3,
                "lickNoseWag": 4,
                "perkEarsUp": 5,
                "smileUp": 6,
                "smileUpWag": 7,
                "dreamySquintUp": 8,
                "gazeUpSparkle": 9,
                "gazeUpRightWag": 10,
                "gazeUpLeftWag": 11,
                "gazeUpWag": 12,
                "perkEarsUpWag": 13,
            },
        }
    if lie_frames:
        manifest["strips"]["lie"] = {
            "file": "lie.png",
            "frames": len(lie_frames),
            "named": {
                "flatGaze": 0,
                "flatBlink": 1,
                "flatTilt": 2,
                "pawsGaze": 3,
                "pawsBlink": 4,
                "pawsWink": 5,
                "sphinxEarPerk": 6,
                "sphinxWag": 7,
                "sphinxBlink": 8,
                "sphinxAlertUp": 9,
            },
        }
    (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.verify_dir:
        ring_img = Image.open(args.out / "ring.png").convert("RGBA")
        strips_map = {"sit": sit_frames, "walk": walk_frames, "run": run_frames, "play": play_frames}
        if think_frames:
            strips_map["think"] = think_frames
        if lie_frames:
            strips_map["lie"] = lie_frames
        render_verification_sheet(strips_map, ring_img, args.verify_dir)

    print("Built photorealistic pet sprites in:", args.out)
    for fn in ("sit.png", "think.png", "lie.png", "walk.png", "run.png", "play.png", "ring.png", "manifest.json"):
        p = args.out / fn
        if p.exists():
            print(f"  {fn}: {p.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
