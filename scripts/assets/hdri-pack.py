# Pack a 2K Radiance .hdr (Poly Haven, CC0) as an "HDR-JPEG pair" for the IBL (BRIEF-tour-visual-perf §1):
#   <name>.jpg       sRGB base, 2048x1024: linear / scale, gamma 2.2  (scale = max(1, max channel))
#   <name>_gain.jpg  grayscale 1024x512: log2(scale) / GMAX            (bilinear-upsampled on decode)
# decoded in the browser (src/scene/hdrPair.ts): lin = base^2.2 * 2^(gain * GMAX). ~0.3-0.6 MB per 2K HDRI instead
# of ~6 MB of RGBE, and lighting / reflections only see the PMREM-blurred result anyway.
# Also measures the sun (brightest blurred spot): its direction in three.js equirect space and its colour, so
# the rig can rotate the environment onto the authored key light and tint the sun to match (hdri-manifest.json).
#   python3 -I scripts/assets/hdri-pack.py <in.hdr> <out-dir> <name> [--cap N]  → prints the manifest entry as JSON
# --cap N: soft-clamp highlights above N (night cities: a neon sign at sun strength mirrors as a blown patch on
# every glossy roof; capped, the glow stays and nothing is sun-bright)
import json, math, os, sys
import numpy as np
from PIL import Image

# Radiance reader (same as hdri-small.py)
def read_hdr(path):
    data = open(path, "rb").read()
    end = data.index(b"\n\n") + 2
    i = data.index(b"\n", end)
    dims = data[end:i].split(); h, w = int(dims[1]), int(dims[3]); p = i + 1
    img = np.zeros((h, w, 4), np.uint8)
    for y in range(h):
        if data[p] == 2 and data[p + 1] == 2 and (data[p + 2] << 8 | data[p + 3]) == w:
            p += 4
            for c in range(4):
                x = 0
                while x < w:
                    n = data[p]; p += 1
                    if n > 128:
                        n -= 128; img[y, x:x + n, c] = data[p]; p += 1
                    else:
                        img[y, x:x + n, c] = np.frombuffer(data, np.uint8, n, p); p += n
                    x += n
        else:
            img[y] = np.frombuffer(data, np.uint8, w * 4, p).reshape(w, 4); p += w * 4
    e = img[..., 3].astype(np.float32)
    f = np.where(e > 0, np.ldexp(1.0, (e - 136).astype(np.int32)), 0).astype(np.float32)
    return img[..., :3].astype(np.float32) * f[..., None]

GMAX = 16.0
src, out, name = sys.argv[1:4]
cap = float(sys.argv[sys.argv.index("--cap") + 1]) if "--cap" in sys.argv else None
lin = read_hdr(src)  # h, w, 3 float32 linear
if cap:
    m = lin.max(axis=2, keepdims=True)
    lin = np.where(m > cap, lin / m * (cap + np.log1p(np.maximum(0, m - cap))), lin).astype(np.float32)
h, w = lin.shape[:2]
if w != 2048:
    # box-downscale to 2048 wide
    f = w // 2048
    lin = lin[: (h // f) * f, : (w // f) * f].reshape(h // f, f, w // f, f, 3).mean(axis=(1, 3))
    h, w = lin.shape[:2]

# half floats (the GPU texture) top out at 65504: a 2K sun disc can peak far above that (the 512 px files of
# before got under it by box-averaging). Spread any over-range disc with energy-conserving 3x3 box blurs, in a
# window around it, until it fits: the irradiance and the glints keep the sun's full energy.
LIMIT = 6.0e4
for _ in range(64):
    peak = lin.max()
    if peak <= LIMIT: break
    y0, x0 = np.unravel_index(np.argmax(lin.max(axis=2)), lin.shape[:2])
    y1, y2 = max(1, y0 - 40), min(h - 1, y0 + 40); x1, x2 = max(1, x0 - 40), min(w - 1, x0 + 40)
    win = lin[y1 - 1:y2 + 1, x1 - 1:x2 + 1]
    lin[y1:y2, x1:x2] = sum(win[1 + dy:win.shape[0] - 1 + dy, 1 + dx:win.shape[1] - 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9.0

# gain (half res, from the 2x2 max so a hot pixel's scale covers its neighbours in the upsample)
mx = lin.max(axis=2)
mx2 = mx.reshape(h // 2, 2, w // 2, 2).max(axis=(1, 3))
# 3x3 max-dilate at half res (+ a JPEG-error margin): the bilinear upsample on decode then never under-estimates a
# pixel's scale, so the base never clips — a tiny, extremely bright sun disc keeps its energy (the IBL's sun glints)
g = np.log2(np.maximum(1.0, mx2)) / GMAX
gp = np.pad(g, 1, mode="edge")
g = np.max([gp[dy:dy + g.shape[0], dx:dx + g.shape[1]] for dy in range(3) for dx in range(3)], axis=0)
gq = np.clip(np.ceil(g * 255) + np.where(g > 0, 3, 0), 0, 255).astype(np.uint8)
# the decoder upsamples bilinearly: divide the base by the scale it will actually see
gu = np.array(Image.fromarray(gq).resize((w, h), Image.BILINEAR), dtype=np.float32) / 255.0
scale = np.exp2(gu * GMAX)[..., None]
base = np.clip(lin / scale, 0, 1) ** (1 / 2.2)
clipped = float((np.maximum(0, lin / scale - 1) * scale).sum() / max(1e-6, lin.sum()))
os.makedirs(out, exist_ok=True)
Image.fromarray(np.round(base * 255).astype(np.uint8)).save(os.path.join(out, f"{name}.jpg"), quality=88, optimize=True, progressive=True, subsampling=0)
Image.fromarray(gq).save(os.path.join(out, f"{name}_gain.jpg"), quality=92, optimize=True)

# the sun: brightest spot of a blurred luminance (8x box), refined to the energy-weighted centre around it
lum = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
b = 8
lb = lum[: (h // b) * b, : (w // b) * b].reshape(h // b, b, w // b, b).mean(axis=(1, 3))
y0, x0 = np.unravel_index(np.argmax(lb), lb.shape)
ys, xs = slice(max(0, y0 * b - 24), y0 * b + 32), slice(max(0, x0 * b - 24), x0 * b + 32)
patch = lum[ys, xs]
wts = np.maximum(0, patch - np.percentile(patch, 90))
yy, xx = np.mgrid[ys, xs]
cy = float((yy * wts).sum() / max(1e-6, wts.sum())); cx = float((xx * wts).sum() / max(1e-6, wts.sum()))
u, v = (cx + 0.5) / w, 1 - (cy + 0.5) / h
phi, theta = (u - 0.5) * 2 * math.pi, (v - 0.5) * math.pi
# three.js equirectUv: u = atan(dir.z, dir.x) / 2pi + 0.5, v = asin(dir.y) / pi + 0.5
d = [math.cos(phi) * math.cos(theta), math.sin(theta), math.sin(phi) * math.cos(theta)]
col = (lin[ys, xs] * wts[..., None]).sum(axis=(0, 1)); col = col / max(1e-6, col.max())
peak = float(lb.max()); median = float(np.median(lum))
print(json.dumps({
    "name": name, "gmax": GMAX, "sunDir": [round(x, 4) for x in d], "sunElevDeg": round(math.degrees(theta), 1),
    "sunColor": [round(float(c), 3) for c in col], "sunContrast": round(peak / max(1e-6, median), 1),
    "clippedEnergy": round(clipped, 4), "bytes": os.path.getsize(os.path.join(out, f"{name}.jpg")) + os.path.getsize(os.path.join(out, f"{name}_gain.jpg")),
}))
