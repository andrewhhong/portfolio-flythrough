# Downscale a Radiance .hdr 2x (box filter in linear float) and write it gzip-precompressed (.hdr.z) for the
# IBL environment (round nov26a: the 1K HDRIs were 1.5 MB each, raw; the env lighting is PMREM-blurred anyway).
#   python3 -I scripts/assets/hdri-small.py <in.hdr> <out.hdr.z>
import gzip, sys
import numpy as np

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

def write_hdr(rgb, path):
    h, w, _ = rgb.shape
    m = rgb.max(axis=2)
    mant, ex = np.frexp(m)
    scale = np.where(m > 1e-32, mant * 256.0 / np.maximum(m, 1e-32), 0)
    out = np.zeros((h, w, 4), np.uint8)
    out[..., :3] = np.clip(rgb * scale[..., None], 0, 255).astype(np.uint8)
    out[..., 3] = np.where(m > 1e-32, ex + 128, 0).astype(np.uint8)
    head = f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {h} +X {w}\n".encode()
    with gzip.open(path, "wb", 9) as fh:
        fh.write(head + out.tobytes())

rgb = read_hdr(sys.argv[1])
h, w, _ = rgb.shape
small = rgb[: h // 2 * 2, : w // 2 * 2].reshape(h // 2, 2, w // 2, 2, 3).mean(axis=(1, 3))
write_hdr(small, sys.argv[2])
print(sys.argv[2], small.shape)
