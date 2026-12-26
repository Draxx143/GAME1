/**
 * Procedural geometry toolkit.
 *
 * The whole map is generated at runtime, so every prop used to be a raw
 * BoxGeometry / SphereGeometry — perfectly straight edges, perfect circles,
 * perfectly flat ground. That reads as "toy". This module gives the art pass
 * chamfered boxes, damaged/ruined shapes, noisy rock and dune geometry, plus a
 * Sobel filter that turns the procedural height canvases into real normal maps.
 *
 * Everything is cached by its parameters so repeated props share buffers.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* ------------------------------------------------------------------ */
/* Deterministic RNG + value noise                                    */
/* ------------------------------------------------------------------ */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return function rand() {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash3(x, y, z) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) { return t * t * (3 - 2 * t); }

/** Cheap 3D value noise in [-1, 1]. */
export function noise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
    let acc = 0;
    for (let dx = 0; dx <= 1; dx++) {
        for (let dy = 0; dy <= 1; dy++) {
            for (let dz = 0; dz <= 1; dz++) {
                const w = (dx ? xf : 1 - xf) * (dy ? yf : 1 - yf) * (dz ? zf : 1 - zf);
                acc += w * hash3(xi + dx, yi + dy, zi + dz);
            }
        }
    }
    return acc * 2 - 1;
}

/** Fractal noise — a couple of octaves is plenty for game props. */
export function fbm3(x, y, z, octaves = 3) {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
        sum += noise3(x * freq, y * freq, z * freq) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.07;
    }
    return sum / norm;
}

/* ------------------------------------------------------------------ */
/* Geometry cache                                                     */
/* ------------------------------------------------------------------ */
const CACHE = new Map();

/** Chamfered box — the default building block for everything man-made. */
export function beveledBox(w, h, d, radius = 0.04, segments = 2) {
    const r = Math.min(radius, Math.min(w, h, d) * 0.45);
    const key = `rb|${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}|${r.toFixed(3)}|${segments}`;
    let g = CACHE.get(key);
    if (!g) {
        g = r > 0.001
            ? new RoundedBoxGeometry(w, h, d, segments, r)
            : new THREE.BoxGeometry(w, h, d);
        CACHE.set(key, g);
    }
    return g;
}

/** Displace a geometry along its normals with fractal noise. Returns a clone. */
export function roughen(geo, amp = 0.04, freq = 1.6, seed = 1) {
    const g = geo.clone();
    const pos = g.attributes.position;
    const nrm = g.attributes.normal;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const rand = mulberry32(seed);
    const off = rand() * 100;
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        n.fromBufferAttribute(nrm, i);
        const s = fbm3(v.x * freq + off, v.y * freq + off, v.z * freq + off);
        const k = s * amp;
        pos.setXYZ(i, v.x + n.x * k, v.y + n.y * k, v.z + n.z * k);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
}

/** Rock / rubble chunk: low-poly icosahedron pushed around by noise. */
export function rockGeometry(radius = 0.5, detail = 1, seed = 7) {
    const key = `rock|${radius}|${detail}|${seed}`;
    let g = CACHE.get(key);
    if (g) return g;
    g = new THREE.IcosahedronGeometry(radius, detail);
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    const rand = mulberry32(seed);
    const off = rand() * 50;
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const s = 1 + fbm3(v.x * 2.4 + off, v.y * 2.4, v.z * 2.4, 3) * 0.42;
        pos.setXYZ(i, v.x * s, v.y * s * 0.82, v.z * s);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    CACHE.set(key, g);
    return g;
}

/**
 * Ruined wall: an extruded slab whose top edge is a jagged, broken profile.
 * Replaces perfectly rectangular cover walls.
 */
export function ruinedWall(w, h, d, seed = 3) {
    const key = `ruin|${w.toFixed(2)}|${h.toFixed(2)}|${d.toFixed(2)}|${seed}`;
    let g = CACHE.get(key);
    if (g) return g;
    const rand = mulberry32(seed);
    const shape = new THREE.Shape();
    const segs = Math.max(4, Math.round(w / 1.1));
    shape.moveTo(-w / 2, 0);
    const top = [];
    for (let i = 0; i <= segs; i++) {
        const x = -w / 2 + (i / segs) * w;
        // broken silhouette: big chunks missing plus small chips
        const chunk = rand() < 0.16 ? 0.45 + rand() * 0.4 : 0;
        const chip = rand() * 0.12;
        top.push({ x, y: h * (1 - chunk) - chip });
    }
    for (const p of top) shape.lineTo(p.x, p.y);
    shape.lineTo(w / 2, 0);
    shape.lineTo(-w / 2, 0);

    const extrude = new THREE.ExtrudeGeometry(shape, {
        depth: d, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.035,
        bevelOffset: 0, bevelSegments: 1, curveSegments: 2
    });
    extrude.translate(0, 0, -d / 2);
    g = roughen(extrude, 0.018, 2.2, seed);
    extrude.dispose();
    CACHE.set(key, g);
    return g;
}

/**
 * Terrain patch: hundreds of little dunes + rocks inside one geometry,
 * used for the ground shell around the flat play area.
 */
export function duneGeometry(size, segments, height, seed = 11, flatRadius = 46) {
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const v = new THREE.Vector3();
    const rand = mulberry32(seed);
    const off = rand() * 30;
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        // everything inside flatRadius stays perfectly flat so the play surface
        // and the collision plane never disagree
        const edge = Math.max(0, Math.min(1, (Math.hypot(v.x, v.z) - flatRadius) / 14));
        const base = fbm3(v.x * 0.06 + off, 0, v.z * 0.06, 3);
        const ripple = Math.sin(v.x * 0.9 + fbm3(v.z * 0.2, 0, 0, 2) * 3) * 0.055;
        pos.setY(i, base * height * (0.25 + edge * 0.9) + ripple * (0.4 + edge));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
}

/** Barrel: lathe profile with rolled rims and two reinforcing ribs. */
export function barrelGeometry(radius = 0.34, height = 1.0, seed = 1) {
    const key = `barrel|${radius}|${height}|${seed}`;
    let g = CACHE.get(key);
    if (g) return g;
    const pts = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const y = t * height;
        let r = radius;
        // rims top & bottom
        if (t < 0.05) r = radius * 0.92;
        else if (t > 0.95) r = radius * 0.94;
        // two ribs
        const rib1 = Math.abs(t - 0.3);
        const rib2 = Math.abs(t - 0.72);
        if (rib1 < 0.05) r *= 1.045;
        if (rib2 < 0.05) r *= 1.045;
        pts.push(new THREE.Vector2(r, y));
    }
    g = new THREE.LatheGeometry(pts, 18);
    CACHE.set(key, g);
    return g;
}

/** Sandbag: squashed noise blob with a flat-ish bottom. */
export function sandbagGeometry(radius = 0.42, seed = 5) {
    const key = `bag|${radius}|${seed}`;
    let g = CACHE.get(key);
    if (g) return g;
    g = new THREE.SphereGeometry(radius, 10, 7);
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const n = fbm3(v.x * 7 + seed, v.y * 7, v.z * 7, 2);
        pos.setXYZ(i, v.x * (1 + n * 0.08), v.y * 0.66 + Math.max(0, -0.04), v.z * 0.86 + n * 0.03);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    CACHE.set(key, g);
    return g;
}

/** Thin twisted plank for debris. */
export function plankGeometry(w, h, d, seed = 1) {
    const g = new THREE.BoxGeometry(w, h, d, 2, 1, 1);
    const pos = g.attributes.position;
    const rand = mulberry32(seed);
    const jitter = rand() * 0.4;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setY(i, pos.getY(i) + Math.sin(x * 3 + jitter) * 0.02);
        pos.setZ(i, pos.getZ(i) + Math.sin(x * 2 + jitter) * 0.015);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
}

/* ------------------------------------------------------------------ */
/* Normal maps from procedural height canvases                        */
/* ------------------------------------------------------------------ */
/**
 * Sobel-filter a grayscale height canvas into a tangent-space normal map.
 * Real normal maps give direction-dependent lighting on flat-ish geometry,
 * which is the single biggest "cheap render" giveaway.
 */
export function normalMapFromCanvas(canvas, strength = 2.0) {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    let src;
    try {
        src = ctx.getImageData(0, 0, w, h).data;
    } catch (e) {
        src = null;
    }
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d');
    const img = octx.createImageData(w, h);
    const data = img.data;
    if (!src) {
        // headless/mocked canvas: neutral normal map
        for (let i = 0; i < data.length; i += 4) {
            data[i] = 128; data[i + 1] = 128; data[i + 2] = 255; data[i + 3] = 255;
        }
    } else {
        const hAt = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const tl = hAt(x - 1, y - 1), t = hAt(x, y - 1), tr = hAt(x + 1, y - 1);
                const l = hAt(x - 1, y), r = hAt(x + 1, y);
                const bl = hAt(x - 1, y + 1), b = hAt(x, y + 1), br = hAt(x + 1, y + 1);
                const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
                const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
                let nx = -dx * strength;
                let ny = -dy * strength;
                let nz = 1;
                const len = Math.hypot(nx, ny, nz) || 1;
                nx /= len; ny /= len; nz /= len;
                const i = (y * w + x) * 4;
                data[i] = (nx * 0.5 + 0.5) * 255;
                data[i + 1] = (ny * 0.5 + 0.5) * 255;
                data[i + 2] = (nz * 0.5 + 0.5) * 255;
                data[i + 3] = 255;
            }
        }
    }
    octx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(out);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
}

/** Alpha map for dry grass / shrub billboards. */
export function foliageTexture(tint = '#8a8f57') {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 128, 128);
    const rand = mulberry32(42);
    for (let i = 0; i < 46; i++) {
        const x = 64 + (rand() - 0.5) * 74;
        const h = 34 + rand() * 78;
        const bend = (rand() - 0.5) * 40;
        ctx.strokeStyle = i % 3 === 0 ? '#6f7442' : tint;
        ctx.lineWidth = 1.6 + rand() * 2.4;
        ctx.beginPath();
        ctx.moveTo(x, 128);
        if (ctx.quadraticCurveTo) ctx.quadraticCurveTo(x + bend * 0.4, 128 - h * 0.6, x + bend, 128 - h);
        else ctx.lineTo(x + bend, 128 - h);
        ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

export function disposeGeometryCache() {
    for (const g of CACHE.values()) g.dispose();
    CACHE.clear();
}
