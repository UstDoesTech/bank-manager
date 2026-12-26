"""Procedural textures for the hall. All tileable except the rug. Arrays are H x W x 3, sRGB 0..1, row 0 at the top."""
import numpy as np
from lib import pnoise, hexrgb, TAU


def _grid(n, m=None):
    m = m or n
    y, x = np.mgrid[0:m, 0:n].astype(np.float32)
    return x / n, y / m


def floor(n=1024):
    """2 m x 2 m of floor: four 1 m marble tiles in a checker, brass inlay at the joints."""
    x, y = _grid(n)
    nz = pnoise(n, 4, 6, seed=1); nz2 = pnoise(n, 8, 5, seed=2); nz3 = pnoise(n, 16, 3, seed=3)
    tile = (np.floor(x * 2) + np.floor(y * 2)) % 2
    dark, light = hexrgb(0x173a32), hexrgb(0x2a5747)
    base = np.where(tile[..., None] == 0, dark, light) * (0.86 + 0.28 * nz2[..., None])
    v = np.abs(np.sin((x * 3 + y * 2) * TAU + nz * 9.0))
    vein = (1 - v) ** 10
    v2 = np.abs(np.sin((x * 2 - y * 4) * TAU + nz2 * 7.0)); vein2 = (1 - v2) ** 18
    col = base * (1 - 0.35 * vein[..., None]) + hexrgb(0xb8d6c8) * (0.28 * vein[..., None] + 0.18 * vein2[..., None])
    col *= (0.94 + 0.12 * nz3[..., None])
    # brass inlay, 12 mm wide, with a dark grout line either side
    dx = np.abs(x * 2 - np.round(x * 2)); dy = np.abs(y * 2 - np.round(y * 2)); d = np.minimum(dx, dy)
    brass = hexrgb(0xb8892f) * (0.85 + 0.3 * nz3[..., None])
    col = np.where((d < 0.006)[..., None], brass, col)
    col = np.where(((d >= 0.006) & (d < 0.0085))[..., None], col * 0.45, col)
    return col


def plaster(n=512):
    """Light grey plaster with a faint damask stripe; tinted by the material colour so the refurb can recolour it."""
    x, y = _grid(n)
    nz = pnoise(n, 6, 6, seed=11); fine = pnoise(n, 32, 3, seed=12)
    stripe = 0.5 + 0.5 * np.cos(x * 8 * TAU)
    dam = (0.5 + 0.5 * np.sin(x * 8 * TAU) * np.sin(y * 8 * TAU)) ** 6
    lum = 0.86 + 0.08 * nz + 0.05 * fine + 0.025 * stripe + 0.05 * dam
    return np.repeat(np.clip(lum, 0, 1)[..., None], 3, axis=2)


def wood(n=512, seed=21):
    """1 m of grain running along u. Near white, tinted by the material colour."""
    x, y = _grid(n)
    nz = pnoise(n, 3, 5, seed=seed); fine = pnoise(n, 64, 2, seed=seed + 1); fig = pnoise(n, 2, 4, seed=seed + 2)
    rings = np.sin((y * 22 + nz * 5 + fig * 3) * TAU)
    streak = pnoise(n, 1, 1, seed=seed + 3)
    lum = 0.78 + 0.12 * rings + 0.1 * (fine - 0.5) + 0.12 * (streak - 0.5)
    warm = np.array([1.0, 0.93, 0.84], np.float32)
    return np.clip(lum[..., None] * warm, 0, 1)


def planks(n=1024, seed=31):
    """2 m of floorboards, 20 cm wide, staggered joints."""
    x, y = _grid(n)
    w = wood(n, seed)
    row = np.floor(y * 10)
    tint = 0.85 + 0.3 * ((row * 0.618) % 1)[..., None]
    off = ((row * 0.37) % 1)
    joint = np.abs(((x + off) * 2) - np.round((x + off) * 2)) < 0.003
    seam = np.abs(y * 10 - np.round(y * 10)) < 0.012
    col = w * tint
    col[seam | joint] *= 0.35
    return np.clip(col, 0, 1)


def stone(n=512, seed=41):
    """Green marble for the columns and window surrounds (tinted by the material)."""
    x, y = _grid(n)
    nz = pnoise(n, 4, 6, seed=seed); nz2 = pnoise(n, 8, 4, seed=seed + 1)
    v = np.abs(np.sin((x * 2 + y * 3) * TAU + nz * 10)); vein = (1 - v) ** 12
    lum = 0.8 + 0.2 * nz2
    col = lum[..., None] * np.array([1, 1, 1], np.float32) * (1 - 0.25 * vein[..., None]) + 0.5 * vein[..., None]
    return np.clip(col, 0, 1)


def felt(n=256, seed=51):
    x, y = _grid(n)
    nz = pnoise(n, 32, 3, seed=seed); nz2 = pnoise(n, 4, 3, seed=seed + 1)
    lum = 0.88 + 0.1 * nz + 0.06 * nz2
    return np.repeat(np.clip(lum, 0, 1)[..., None], 3, axis=2)


def rug(w=512, h=1920, seed=61):
    """The queue rug, 2.4 m x 9 m: a burgundy field, brass borders and a run of medallions."""
    x, y = _grid(w, h)
    X, Y = x * 2.4, y * 9.0
    nz = pnoise(w, 16, 3, seed=seed); nz = np.tile(nz, (h // w + 1, 1))[:h]
    field = hexrgb(0x5a2430)
    col = np.broadcast_to(field, (h, w, 3)).copy() * (0.9 + 0.16 * nz[..., None])
    edge = np.minimum(np.minimum(X, 2.4 - X), np.minimum(Y, 9.0 - Y))
    gold, dark, cream = hexrgb(0xc99a3e), hexrgb(0x2e1016), hexrgb(0xe0c890)
    col[(edge < 0.06)] = dark
    col[(edge >= 0.06) & (edge < 0.1)] = gold
    band = (edge >= 0.1) & (edge < 0.3)
    col[band] = hexrgb(0x3a1820) * (0.9 + 0.2 * nz[band][..., None])
    # small diamonds along the band
    t = np.where(np.minimum(X, 2.4 - X) < np.minimum(Y, 9.0 - Y), Y, X)
    dia = (np.abs(((t / 0.3) % 1) - 0.5) + np.abs((edge - 0.2) / 0.1)) < 0.42
    col[band & dia] = gold * 0.9
    col[(edge >= 0.3) & (edge < 0.33)] = gold
    # medallions every 1.5 m down the middle
    cy = (np.round((Y - 0.75) / 1.5) * 1.5) + 0.75
    dx, dy = np.abs(X - 1.2), np.abs(Y - cy)
    inner = edge >= 0.33
    lozenge = (dx / 0.62 + dy / 0.58) < 1
    col[inner & lozenge] = hexrgb(0x7a2a38)
    col[inner & ((dx / 0.62 + dy / 0.58) < 1) & ((dx / 0.62 + dy / 0.58) > 0.9)] = gold
    col[inner & ((dx / 0.3 + dy / 0.28) < 1)] = hexrgb(0x2a3a5a)
    col[inner & ((dx / 0.3 + dy / 0.28) < 1) & ((dx / 0.3 + dy / 0.28) > 0.82)] = cream
    col[inner & ((dx ** 2 + dy ** 2) < 0.06 ** 2)] = gold
    return np.clip(col, 0, 1)
