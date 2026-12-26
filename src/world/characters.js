/**
 * Character factory — silhouette-driven operators.
 *
 * Every class gets a readable silhouette at 30m: shoulder pads, chest rig,
 * backpack, helmet/hood, knee pads, and class-specific kit (Heavy pauldrons +
 * ballistic plate, Marksman ghillie cloak, Rusher hood & blade rig).
 *
 * Memory: all geometry is cached by dimensions and shared; only the armour and
 * dark cloth materials are per-instance (they must tint for hit flashes and
 * fade out on death) plus the HP-bar / nametag canvas textures, all of which
 * `disposeRig()` frees.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { disposeTexture, disposeMaterial, disposeObject3D } from '../core/utils.js';
import { MATS } from './materials.js';
import { beveledBox } from './geo.js';

/* ------------------------------------------------------------------ */
/* Shared geometry cache                                              */
/* ------------------------------------------------------------------ */
const GEO_CACHE = new Map();

function box(w, h, d) {
    const key = `b${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = GEO_CACHE.get(key);
    if (!g) {
        // chamfered edges: soft highlights instead of razor-sharp toy boxes
        const r = Math.min(0.026, Math.min(w, h, d) * 0.3);
        g = beveledBox(w, h, d, r, 1);
        GEO_CACHE.set(key, g);
    }
    return g;
}

function cyl(rt, rb, h, seg = 10) {
    const key = `c${rt}|${rb}|${h}|${seg}`;
    let g = GEO_CACHE.get(key);
    if (!g) {
        g = new THREE.CylinderGeometry(rt, rb, h, seg);
        GEO_CACHE.set(key, g);
    }
    return g;
}

function sphere(r, seg = 10) {
    const key = `s${r}|${seg}`;
    let g = GEO_CACHE.get(key);
    if (!g) {
        g = new THREE.SphereGeometry(r, seg, Math.max(6, seg >> 1));
        GEO_CACHE.set(key, g);
    }
    return g;
}

/* ------------------------------------------------------------------ */
/* Materials                                                          */
/* ------------------------------------------------------------------ */
const VISOR_CACHE = new Map();

function visorMaterial(hex) {
    let m = VISOR_CACHE.get(hex);
    if (!m) {
        m = new THREE.MeshStandardMaterial({
            color: hex, emissive: hex, emissiveIntensity: 1.5, metalness: 0.9, roughness: 0.12,
            toneMapped: true
        });
        VISOR_CACHE.set(hex, m);
    }
    return m;
}

/* ------------------------------------------------------------------ */
/* Camouflage textures (cached per base colour)                       */
/* ------------------------------------------------------------------ */
const CAMO_CACHE = new Map();

function camoTexture(hex) {
    let tex = CAMO_CACHE.get(hex);
    if (tex) return tex;
    const base = new THREE.Color(hex);
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = `#${base.getHexString()}`;
    ctx.fillRect(0, 0, 128, 128);

    // two lighter and two darker blotch tones around the base colour
    const tones = [0.72, 1.28, 0.55, 1.45].map((k) => {
        const col = base.clone();
        col.multiplyScalar(k);
        return `#${col.getHexString()}`;
    });
    for (let i = 0; i < 56; i++) {
        ctx.fillStyle = tones[i % tones.length];
        ctx.beginPath();
        const w = 8 + Math.random() * 26;
        const h = 5 + Math.random() * 16;
        ctx.ellipse(Math.random() * 128, Math.random() * 128, w, h, Math.random() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
    }
    // fine speckle for fabric noise
    for (let i = 0; i < 900; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
        ctx.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
    }
    // dirt gradient near the bottom (boots/mud splashes read darker)
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(28,20,12,0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.anisotropy = 4;
    CAMO_CACHE.set(hex, tex);
    return tex;
}

/* ------------------------------------------------------------------ */
/* Merged gear geometry (cached per class + material group)           */
/* ------------------------------------------------------------------ */
const MERGED_CACHE = new Map();

function mergedParts(key, parts) {
    let g = MERGED_CACHE.get(key);
    if (g) return g;
    const geos = [];
    for (const p of parts) {
        const src = p.cyl ? cyl(p.cyl.r, p.cyl.rb ?? p.cyl.r, p.cyl.h, p.cyl.seg || 8) : box(p.w, p.h, p.d);
        const cloned = src.clone();
        const m = new THREE.Matrix4().compose(
            new THREE.Vector3(p.x || 0, p.y || 0, p.z || 0),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx || 0, p.ry || 0, p.rz || 0)),
            new THREE.Vector3(1, 1, 1)
        );
        cloned.applyMatrix4(m);
        geos.push(cloned.toNonIndexed());
    }
    g = mergeGeometries(geos, false);
    for (const x of geos) x.dispose();
    MERGED_CACHE.set(key, g);
    return g;
}

/** One draw call per material group keeps the detail cheap. */
function addMerged(parent, key, parts, material, tag = 'body') {
    if (!parts || !parts.length) return null;
    const mesh = new THREE.Mesh(mergedParts(key, parts), material);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    mesh.userData.part = tag;
    parent.add(mesh);
    return mesh;
}

const SHARED = {
    boot: new THREE.MeshStandardMaterial({ color: 0x0d1117, roughness: 0.85, metalness: 0.15 }),
    strap: new THREE.MeshStandardMaterial({ color: 0x27303c, roughness: 0.8, metalness: 0.2 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.8, roughness: 0.35 }),
    plate: new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.42 })
};

/* Contact-shadow blob (one shared radial texture) */
let blobTexture = null;
function blobSprite(radius = 0.55, opacity = 0.5) {
    if (!blobTexture) {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const ctx = c.getContext('2d');
        const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
        g.addColorStop(0, 'rgba(0,0,0,0.85)');
        g.addColorStop(0.45, 'rgba(0,0,0,0.42)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 64, 64);
        blobTexture = new THREE.CanvasTexture(c);
    }
    const mat = new THREE.MeshBasicMaterial({
        map: blobTexture, transparent: true, opacity, depthWrite: false, color: 0x000000
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.015;
    mesh.renderOrder = 1;
    mesh.userData.contactShadow = true;
    return mesh;
}

/* ------------------------------------------------------------------ */
/* Overlays                                                           */
/* ------------------------------------------------------------------ */
export function createNameTag(text, color) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(14, 8, 228, 40, 10) : ctx.rect(14, 8, 228, 40);
    ctx.fill();
    ctx.font = 'bold 22px Vazirmatn, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 29);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.1, 0.46, 1);
    sprite.position.y = 2.42;
    sprite.userData.tex = tex;
    sprite.renderOrder = 10;
    return sprite;
}

export function createHPBar() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 18;
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.15, 0.16, 1);
    sprite.position.y = 2.16;
    sprite.visible = false;
    sprite.renderOrder = 10;
    sprite.userData = { canvas, tex };
    return sprite;
}

export function updateHPBar(sprite, ratio) {
    if (!sprite) return;
    const visible = ratio < 0.99 && ratio > 0;
    if (sprite.visible !== visible) sprite.visible = visible;
    const ctx = sprite.userData.canvas.getContext('2d');
    ctx.clearRect(0, 0, 128, 18);
    ctx.fillStyle = 'rgba(0,0,0,0.76)';
    ctx.fillRect(0, 0, 128, 18);
    ctx.fillStyle = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#f59e0b' : '#ef4444';
    ctx.fillRect(3, 3, Math.max(0, 122 * ratio), 12);
    sprite.userData.tex.needsUpdate = true;
}

/* ------------------------------------------------------------------ */
/* Class kits                                                         */
/* ------------------------------------------------------------------ */
const CLASS_KIT = {
    trooper: {
        helmet: 'combat', hood: false, pauldron: 0.09, backpack: 'small',
        kneePads: true, chestPlate: true, shield: false, cloak: false, antenna: false,
        visor: 'bar', weapon: 'rifle'
    },
    rusher: {
        helmet: 'none', hood: true, pauldron: 0.05, backpack: null,
        kneePads: false, chestPlate: false, shield: false, cloak: false, antenna: false,
        visor: 'goggles', weapon: 'smg'
    },
    heavy: {
        helmet: 'heavy', hood: false, pauldron: 0.2, backpack: 'heavy',
        kneePads: true, chestPlate: true, shield: true, cloak: false, antenna: true,
        visor: 'slit', weapon: 'lmg'
    },
    marksman: {
        helmet: 'boonie', hood: true, pauldron: 0.06, backpack: 'small',
        kneePads: true, chestPlate: false, shield: false, cloak: true, antenna: false,
        visor: 'scope', weapon: 'dmr'
    },
    operator: {
        helmet: 'spec', hood: false, pauldron: 0.1, backpack: 'small',
        kneePads: true, chestPlate: true, shield: false, cloak: false, antenna: false,
        visor: 'visor', weapon: 'rifle'
    },
    boss: {
        helmet: 'juggernaut', hood: false, pauldron: 0.26, backpack: 'heavy',
        kneePads: true, chestPlate: true, shield: true, cloak: false, antenna: true,
        visor: 'slit', weapon: 'lmg'
    }
};

/* ------------------------------------------------------------------ */
/* Rig builder                                                        */
/* ------------------------------------------------------------------ */
/**
 * @param {number} armorCol   armour tint
 * @param {number} visorCol   emissive visor tint
 * @param {number} scale      uniform scale
 * @param {string|null} label nametag text
 * @param {string} labelCol   nametag colour
 * @param {boolean} hasLaser  marksman laser sight
 * @param {string} cls        trooper | rusher | heavy | marksman | operator | boss
 */
/**
 * Blueprint: every class is described once as a list of box/cylinder parts,
 * merged per material into a handful of geometries (cached per class). The
 * result is CoD-grade gear detail at ~15 draw calls per operator instead of 35
 * separate boxes.
 */
const RIG_CACHE = new Map();

function bucketsOf(prefix, buckets) {
    const out = {};
    for (const key of Object.keys(buckets)) {
        const parts = buckets[key];
        out[key] = parts && parts.length ? mergedParts(`${prefix}|${key}`, parts) : null;
    }
    return out;
}

function rigBlueprint(cls, kit) {
    let bp = RIG_CACHE.get(cls);
    if (bp) return bp;

    const P = { armor: [], dark: [], strap: [], plate: [], metal: [], visor: [] };
    const H = { armor: [], dark: [], strap: [], plate: [], metal: [], visor: [] };

    /* ---------------- torso ---------------- */
    P.armor.push({ w: 0.56, h: 0.62, d: 0.32, x: 0, y: 0.34, z: 0 });
    P.armor.push({ w: 0.62, h: 0.13, d: 0.34, x: 0, y: 0.57, z: 0.01 });
    P.dark.push({ w: 0.5, h: 0.2, d: 0.29, x: 0, y: 0.02, z: 0 });
    P.dark.push({ w: 0.34, h: 0.18, d: 0.24, x: 0, y: -0.09, z: 0 });
    P.dark.push({ cyl: { r: 0.1, h: 0.13, seg: 8 }, x: 0, y: 0.64, z: 0 });

    /* ---------------- belt & webbing ---------------- */
    P.strap.push({ w: 0.53, h: 0.09, d: 0.33, x: 0, y: 0.03, z: 0 });
    P.metal.push({ w: 0.07, h: 0.05, d: 0.03, x: 0, y: 0.03, z: -0.2 });
    for (const side of [-1, 1]) {
        P.strap.push({ w: 0.12, h: 0.38, d: 0.32, x: side * 0.19, y: 0.44, z: 0, rz: -side * 0.07 });
    }

    if (kit.chestPlate) {
        P.plate.push({ w: 0.38, h: 0.34, d: 0.06, x: 0, y: 0.41, z: -0.185 });
        P.plate.push({ w: 0.36, h: 0.3, d: 0.06, x: 0, y: 0.4, z: 0.185 });
        P.plate.push({ w: 0.06, h: 0.28, d: 0.3, x: 0.29, y: 0.4, z: 0 });
        P.plate.push({ w: 0.06, h: 0.28, d: 0.3, x: -0.29, y: 0.4, z: 0 });
        for (const i of [-1, 0, 1]) {
            P.strap.push({ w: 0.1, h: 0.14, d: 0.08, x: i * 0.12, y: 0.27, z: -0.21 });
            P.metal.push({ w: 0.03, h: 0.02, d: 0.02, x: i * 0.12, y: 0.35, z: -0.25 });
        }
    } else {
        P.strap.push({ w: 0.64, h: 0.08, d: 0.34, x: 0, y: 0.5, z: 0 });
        P.strap.push({ w: 0.08, h: 0.44, d: 0.32, x: 0.2, y: 0.34, z: 0 });
        P.strap.push({ w: 0.08, h: 0.44, d: 0.32, x: -0.2, y: 0.34, z: 0 });
        for (const i of [-1, 0, 1]) {
            P.strap.push({ w: 0.1, h: 0.13, d: 0.08, x: i * 0.13, y: 0.2, z: -0.2 });
        }
    }

    // admin pouch, radio + antenna, belt pouches, dump pouch
    P.strap.push({ w: 0.18, h: 0.1, d: 0.06, x: 0, y: 0.5, z: -0.2 });
    P.plate.push({ w: 0.09, h: 0.16, d: 0.06, x: 0.235, y: 0.5, z: -0.17 });
    P.metal.push({ cyl: { r: 0.009, h: 0.34, seg: 5 }, x: 0.235, y: 0.75, z: -0.17 });
    for (const i of [-1, 0, 1]) {
        P.strap.push({ w: 0.1, h: 0.13, d: 0.09, x: i * 0.15, y: 0.02, z: -0.18 });
    }
    P.strap.push({ w: 0.09, h: 0.2, d: 0.16, x: 0.28, y: 0.05, z: 0.08 });
    P.strap.push({ w: 0.09, h: 0.2, d: 0.16, x: -0.28, y: 0.05, z: 0.08 });

    // chest knife + grenades + ID strip
    P.metal.push({ w: 0.045, h: 0.22, d: 0.035, x: -0.245, y: 0.35, z: -0.2, rz: 0.22 });
    P.dark.push({ cyl: { r: 0.048, h: 0.12, seg: 8 }, x: 0.27, y: 0.2, z: -0.12 });
    P.dark.push({ cyl: { r: 0.048, h: 0.12, seg: 8 }, x: -0.27, y: 0.2, z: -0.12 });
    P.visor.push({ w: 0.3, h: 0.05, d: 0.02, x: 0, y: 0.2, z: -0.2 });

    /* ---------------- backpack ---------------- */
    if (kit.backpack === 'small') {
        P.dark.push({ w: 0.34, h: 0.34, d: 0.17, x: 0, y: 0.36, z: 0.24 });
        P.strap.push({ w: 0.3, h: 0.05, d: 0.2, x: 0, y: 0.37, z: 0.25 });
        P.strap.push({ w: 0.06, h: 0.3, d: 0.2, x: 0.13, y: 0.38, z: 0.25 });
        P.strap.push({ w: 0.06, h: 0.3, d: 0.2, x: -0.13, y: 0.38, z: 0.25 });
    } else if (kit.backpack === 'heavy') {
        P.armor.push({ w: 0.46, h: 0.44, d: 0.25, x: 0, y: 0.34, z: 0.27 });
        P.strap.push({ w: 0.4, h: 0.06, d: 0.26, x: 0, y: 0.5, z: 0.28 });
        P.metal.push({ cyl: { r: 0.09, h: 0.12, seg: 8 }, x: 0.16, y: 0.53, z: 0.28 });
        P.dark.push({ cyl: { r: 0.07, h: 0.4, seg: 8 }, x: -0.17, y: 0.4, z: 0.31, rz: Math.PI / 2 });
        if (kit.antenna) {
            P.metal.push({ cyl: { r: 0.012, h: 0.7, seg: 5 }, x: -0.2, y: 0.85, z: 0.28, rz: 0.12 });
        }
    }

    /* ---------------- head ---------------- */
    H.dark.push({ w: 0.3, h: 0.32, d: 0.3, x: 0, y: 0, z: 0 });
    H.dark.push({ w: 0.26, h: 0.1, d: 0.26, x: 0, y: -0.16, z: 0.01 });
    H.dark.push({ cyl: { r: 0.09, h: 0.1, seg: 8 }, x: 0, y: -0.22, z: 0 });

    if (kit.helmet === 'combat') {
        H.armor.push({ w: 0.38, h: 0.19, d: 0.4, x: 0, y: 0.15, z: 0 });
        H.armor.push({ w: 0.4, h: 0.06, d: 0.42, x: 0, y: 0.055, z: 0 });
        H.metal.push({ w: 0.1, h: 0.09, d: 0.1, x: 0, y: 0.24, z: -0.16 });
        H.metal.push({ w: 0.04, h: 0.06, d: 0.2, x: 0.2, y: 0.13, z: 0 });
        H.metal.push({ w: 0.04, h: 0.06, d: 0.2, x: -0.2, y: 0.13, z: 0 });
    } else if (kit.helmet === 'heavy' || kit.helmet === 'juggernaut') {
        H.armor.push({ w: 0.46, h: 0.26, d: 0.46, x: 0, y: 0.16, z: 0 });
        H.armor.push({ w: 0.48, h: 0.07, d: 0.48, x: 0, y: 0.03, z: 0 });
        H.plate.push({ w: 0.36, h: 0.14, d: 0.04, x: 0, y: 0.02, z: -0.21 });
        H.metal.push({ w: 0.05, h: 0.05, d: 0.05, x: 0.22, y: 0.16, z: -0.1 });
        H.metal.push({ w: 0.05, h: 0.05, d: 0.05, x: -0.22, y: 0.16, z: -0.1 });
        if (kit.helmet === 'juggernaut') {
            H.armor.push({ w: 0.18, h: 0.12, d: 0.08, x: 0, y: 0.26, z: -0.2 });
        }
    } else if (kit.helmet === 'boonie') {
        H.armor.push({ cyl: { r: 0.3, h: 0.07, seg: 12 }, x: 0, y: 0.16, z: 0 });
        H.armor.push({ cyl: { r: 0.18, h: 0.14, seg: 12 }, x: 0, y: 0.23, z: 0 });
        H.strap.push({ w: 0.38, h: 0.05, d: 0.38, x: 0, y: 0.15, z: 0 });
    } else if (kit.helmet === 'spec') {
        H.armor.push({ w: 0.34, h: 0.16, d: 0.36, x: 0, y: 0.15, z: 0.01 });
        H.armor.push({ w: 0.3, h: 0.08, d: 0.32, x: 0, y: 0.07, z: 0.02 });
        H.metal.push({ w: 0.09, h: 0.07, d: 0.08, x: 0, y: 0.24, z: -0.13 });
    }
    if (kit.hood) {
        H.dark.push({ w: 0.36, h: 0.38, d: 0.36, x: 0, y: -0.01, z: 0.03 });
    }

    // visor / goggles
    if (kit.visor === 'bar' || kit.visor === 'visor') {
        H.visor.push({ w: 0.3, h: 0.09, d: 0.05, x: 0, y: 0.02, z: -0.17 });
    } else if (kit.visor === 'goggles') {
        H.visor.push({ w: 0.3, h: 0.07, d: 0.06, x: 0, y: 0.06, z: -0.17 });
        H.strap.push({ w: 0.34, h: 0.05, d: 0.34, x: 0, y: 0.06, z: 0 });
    } else if (kit.visor === 'slit') {
        H.visor.push({ w: 0.28, h: 0.045, d: 0.02, x: 0, y: 0.03, z: -0.22 });
    } else if (kit.visor === 'scope') {
        H.metal.push({ cyl: { r: 0.045, h: 0.12, seg: 8 }, x: 0.12, y: 0.06, z: -0.17, rx: Math.PI / 2 });
        H.visor.push({ w: 0.05, h: 0.05, d: 0.02, x: 0.12, y: 0.06, z: -0.24 });
    }

    // headset + mic + chin strap
    H.dark.push({ w: 0.05, h: 0.12, d: 0.12, x: 0.2, y: -0.04, z: 0.02 });
    H.dark.push({ w: 0.05, h: 0.12, d: 0.12, x: -0.2, y: -0.04, z: 0.02 });
    H.metal.push({ cyl: { r: 0.011, h: 0.16, seg: 5 }, x: 0.11, y: -0.09, z: -0.15, rx: 0.5 });
    H.strap.push({ w: 0.03, h: 0.2, d: 0.03, x: 0.13, y: -0.17, z: -0.05, rz: 0.22 });
    H.strap.push({ w: 0.03, h: 0.2, d: 0.03, x: -0.13, y: -0.17, z: -0.05, rz: -0.22 });

    /* ---------------- limbs ---------------- */
    const A = { armor: [], dark: [], strap: [], plate: [], metal: [], visor: [] };
    A.armor.push({ w: 0.15, h: 0.3, d: 0.15, x: 0, y: -0.17, z: 0 });
    if (kit.pauldron > 0) {
        A.armor.push({ w: 0.2 + kit.pauldron, h: 0.14 + kit.pauldron * 0.5, d: 0.26 + kit.pauldron, x: 0, y: 0.02, z: 0 });
        A.plate.push({ w: 0.18 + kit.pauldron, h: 0.05, d: 0.24 + kit.pauldron, x: 0, y: 0.09, z: 0 });
    }
    A.strap.push({ w: 0.16, h: 0.05, d: 0.16, x: 0, y: -0.3, z: 0 });

    const F = { armor: [], dark: [], strap: [], plate: [], metal: [], visor: [] };
    F.dark.push({ w: 0.13, h: 0.28, d: 0.13, x: 0, y: -0.14, z: 0 });
    F.strap.push({ w: 0.14, h: 0.05, d: 0.14, x: 0, y: -0.27, z: 0 });
    F.plate.push({ w: 0.15, h: 0.1, d: 0.15, x: 0, y: 0.01, z: 0 });     // elbow pad
    F.plate.push({ w: 0.12, h: 0.03, d: 0.12, x: 0, y: -0.31, z: -0.02 }); // knuckle plate
    F.strap.push({ w: 0.11, h: 0.12, d: 0.12, x: 0, y: -0.3, z: 0 });      // glove

    const T = { armor: [], dark: [], strap: [], plate: [], metal: [], visor: [] };
    T.armor.push({ w: 0.2, h: 0.42, d: 0.2, x: 0, y: -0.2, z: 0 });
    T.strap.push({ w: 0.21, h: 0.05, d: 0.21, x: 0, y: -0.4, z: 0 });

    const S = { armor: [], dark: [], strap: [], plate: [], metal: [], visor: [] };
    S.dark.push({ w: 0.17, h: 0.4, d: 0.17, x: 0, y: -0.2, z: 0 });
    S.strap.push({ w: 0.18, h: 0.05, d: 0.18, x: 0, y: -0.36, z: 0 });
    S.dark.push({ w: 0.19, h: 0.14, d: 0.28, x: 0, y: -0.44, z: -0.05 });
    S.plate.push({ w: 0.2, h: 0.04, d: 0.3, x: 0, y: -0.51, z: -0.05 });
    if (kit.kneePads) S.plate.push({ w: 0.19, h: 0.12, d: 0.09, x: 0, y: -0.03, z: -0.09 });

    bp = {
        trunk: bucketsOf(`trunk|${cls}`, P),
        head: bucketsOf(`head|${cls}`, H),
        armUpper: bucketsOf(`armU|${cls}`, A),
        armFore: bucketsOf(`armF|${cls}`, F),
        thigh: bucketsOf(`thigh|${cls}`, T),
        shin: bucketsOf(`shin|${cls}`, S)
    };
    RIG_CACHE.set(cls, bp);
    return bp;
}

/**
 * Build one operator rig.
 * @param {number} armorCol   armour tint
 * @param {number} visorCol   emissive visor tint
 * @param {number} scale      uniform scale
 * @param {string|null} label nametag text
 * @param {string} labelCol   nametag colour
 * @param {boolean} hasLaser  marksman laser sight
 * @param {string} cls        trooper | rusher | heavy | marksman | operator | boss
 */
export function createCharacterRig(armorCol, visorCol, scale = 1, label = null, labelCol = '#fff', hasLaser = false, cls = 'trooper') {
    const kit = CLASS_KIT[cls] || CLASS_KIT.trooper;
    const bp = rigBlueprint(cls, kit);
    const root = new THREE.Group();

    // Per-instance materials so hit flashes and death fades stay local.
    const aMat = new THREE.MeshStandardMaterial({
        map: camoTexture(armorCol), roughness: 0.74, metalness: 0.2
    });
    const dMat = new THREE.MeshStandardMaterial({
        map: camoTexture(0x1b232e), roughness: 0.92, metalness: 0.06
    });
    const vMat = visorMaterial(visorCol);
    const owned = [aMat, dMat];

    const attach = (parent, geo, mat, tag = 'body') => {
        if (!geo) return null;
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = true;
        m.receiveShadow = false;
        m.userData.part = tag;
        parent.add(m);
        return m;
    };

    const pelvis = new THREE.Group();
    pelvis.position.y = 0.92;
    root.add(pelvis);

    const torso = attach(pelvis, bp.trunk.armor, aMat);
    attach(pelvis, bp.trunk.dark, dMat);
    attach(pelvis, bp.trunk.strap, SHARED.strap);
    attach(pelvis, bp.trunk.plate, SHARED.plate);
    attach(pelvis, bp.trunk.metal, SHARED.metal);
    const strip = attach(pelvis, bp.trunk.visor, vMat);

    /* ---------------- head ---------------- */
    const headGrp = new THREE.Group();
    headGrp.position.y = 0.76;
    pelvis.add(headGrp);
    headGrp.userData.part = 'head';
    attach(headGrp, bp.head.dark, dMat, 'head');
    attach(headGrp, bp.head.armor, aMat, 'head');
    attach(headGrp, bp.head.plate, SHARED.plate, 'head');
    attach(headGrp, bp.head.strap, SHARED.strap, 'head');
    attach(headGrp, bp.head.metal, SHARED.metal, 'head');
    const visorMesh = attach(headGrp, bp.head.visor, vMat, 'head');
    if (visorMesh && (cls === 'heavy' || cls === 'boss')) visorMesh.userData.weakSpot = true;

    /* ---------------- arms ---------------- */
    const makeArm = (side) => {
        const shoulder = new THREE.Group();
        shoulder.position.set(side * 0.35, 0.6, 0);
        pelvis.add(shoulder);
        attach(shoulder, bp.armUpper.armor, aMat);
        attach(shoulder, bp.armUpper.plate, SHARED.plate);
        attach(shoulder, bp.armUpper.strap, SHARED.strap);

        const elbow = new THREE.Group();
        elbow.position.y = -0.33;
        shoulder.add(elbow);
        attach(elbow, bp.armFore.dark, dMat);
        attach(elbow, bp.armFore.plate, SHARED.plate);
        attach(elbow, bp.armFore.strap, SHARED.strap);

        if (kit.shield && side < 0) {
            const plate = new THREE.Mesh(box(0.09, 0.42, 0.34), SHARED.plate);
            plate.position.set(-0.12, -0.12, 0);
            plate.castShadow = true;
            plate.userData.part = 'body';
            elbow.add(plate);
            const glow = new THREE.Mesh(box(0.02, 0.1, 0.16), vMat);
            glow.position.set(-0.17, -0.06, 0);
            elbow.add(glow);
        }

        const hand = new THREE.Object3D();
        hand.position.y = -0.3;
        elbow.add(hand);
        return { shoulder, elbow, hand };
    };
    const armL = makeArm(-1);
    const armR = makeArm(1);
    armR.shoulder.rotation.x = -1.15;
    armL.shoulder.rotation.x = -0.95;
    armL.elbow.rotation.x = 0.35;

    /* ---------------- legs ---------------- */
    const makeLeg = (side) => {
        const hip = new THREE.Group();
        hip.position.set(side * 0.15, -0.04, 0);
        pelvis.add(hip);
        attach(hip, bp.thigh.armor, aMat);
        attach(hip, bp.thigh.strap, SHARED.strap);
        if (side > 0) {
            // drop-leg holster on the right thigh
            const holster = new THREE.Mesh(box(0.1, 0.22, 0.13), SHARED.strap);
            holster.position.set(0.16, -0.22, 0.02);
            holster.castShadow = true;
            holster.userData.part = 'body';
            hip.add(holster);
            const grip = new THREE.Mesh(box(0.06, 0.1, 0.06), SHARED.metal);
            grip.position.set(0.16, -0.31, 0.06);
            grip.userData.part = 'body';
            hip.add(grip);
        }

        const knee = new THREE.Group();
        knee.position.y = -0.42;
        hip.add(knee);
        attach(knee, bp.shin.dark, dMat);
        attach(knee, bp.shin.plate, SHARED.plate);
        attach(knee, bp.shin.strap, SHARED.strap);
        return { hip, knee };
    };
    const legL = makeLeg(-1);
    const legR = makeLeg(1);

    /* ---------------- weapon ---------------- */
    const weaponGrp = new THREE.Group();
    weaponGrp.position.set(0.24, 0.52, -0.3);
    pelvis.add(weaponGrp);
    buildCharacterWeapon(weaponGrp, kit.weapon);

    /* ---------------- ghillie cloak (marksman) ---------------- */
    const cloakParts = [];
    if (kit.cloak) {
        for (let i = 0; i < 7; i++) {
            const strip = new THREE.Mesh(box(0.13, 0.5 + Math.random() * 0.3, 0.03), MATS.foliage);
            strip.position.set(-0.3 + i * 0.1, 0.2 - Math.random() * 0.1, 0.18 + Math.random() * 0.05);
            strip.rotation.z = (Math.random() - 0.5) * 0.4;
            strip.castShadow = true;
            strip.userData.part = 'body';
            pelvis.add(strip);
            cloakParts.push(strip);
        }
        const mantle = new THREE.Mesh(box(0.62, 0.2, 0.44), MATS.foliage);
        mantle.position.set(0, 0.6, 0.06);
        mantle.castShadow = true;
        mantle.userData.part = 'body';
        pelvis.add(mantle);
        cloakParts.push(mantle);
    }

    /* ---------------- laser sight ---------------- */
    let laser = null;
    if (hasLaser) {
        const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -40)]);
        const mat = new THREE.LineBasicMaterial({ color: 0xff2222, transparent: true, opacity: 0.5 });
        laser = new THREE.Line(geo, mat);
        laser.position.set(0.24, 0.54, -0.42);
        laser.visible = false;
        laser.userData.owned = { geo, mat };
        pelvis.add(laser);
    }

    /* ---------------- overlays & contact shadow ---------------- */
    const shadow = blobSprite(0.58 * Math.max(0.85, scale), 0.5);
    root.add(shadow);

    if (label) root.add(createNameTag(label, labelCol));
    const hpBar = createHPBar();
    root.add(hpBar);

    root.scale.setScalar(scale);
    root.userData.rig = {
        cls, kit, pelvis, torso, headGrp, legL, legR, armL, armR, weaponGrp,
        backpack: null, cloakParts, laser, hpBar, shadow, aMat, dMat, vMat,
        baseCol: new THREE.Color(armorCol),
        owned,
        dead: false,
        fade: 1,
        rest: {
            pelvisY: pelvis.position.y,
            hipL: legL.hip.rotation.x,
            hipR: legR.hip.rotation.x,
            kneeL: legL.knee.rotation.x,
            kneeR: legR.knee.rotation.x,
            shoulderL: armL.shoulder.rotation.x,
            shoulderR: armR.shoulder.rotation.x,
            headX: headGrp.rotation.x,
            headZ: headGrp.rotation.z
        }
    };
    return root;
}

/**
 * Build every class blueprint (and weapon geometry) up front so the first
 * spawn of a class never causes a geometry/VBO upload hitch mid-firefight.
 */
export function prewarmCharacterBlueprints() {
    for (const cls of Object.keys(CLASS_KIT)) {
        rigBlueprint(cls, CLASS_KIT[cls]);
    }
    for (const kind of ['smg', 'rifle', 'lmg', 'dmr', 'none']) {
        const M = { metal: [{ w: 0.1, h: 0.1, d: 0.1, x: 0, y: 0, z: 0 }], accent: [{ w: 0.05, h: 0.05, d: 0.05, x: 0, y: 0, z: 0 }] };
        mergedParts(`weapon|${kind}|metal`, M.metal);
        mergedParts(`weapon|${kind}|accent`, M.accent);
    }
}

export function animateCharacter(rig, s) {
    if (!rig || rig.dead) return;
    const dt = s.dt || 0.016;
    const time = s.time || 0;
    const speed01 = THREE.MathUtils.clamp(s.speed01 ?? 0, 0, 1);
    const aim = THREE.MathUtils.clamp(s.aim ?? 0, 0, 1);
    const flinch = THREE.MathUtils.clamp(s.flinch ?? 0, 0, 1);
    const stride = 0.62 * speed01;
    const phase = s.phase || 0;
    const crouch = THREE.MathUtils.clamp(s.crouch ?? 0, 0, 1);
    const prone = THREE.MathUtils.clamp(s.prone ?? 0, 0, 1);
    const smooth = 1 - Math.pow(0.0001, dt);

    const target = (obj, key, value) => {
        obj[key] += (value - obj[key]) * smooth;
    };

    // --- legs: alternating stride, knee bend on the back swing ---------
    const crouchHip = crouch * 0.85 + prone * 1.25;
    const crouchKnee = crouch * 1.35 + prone * 0.15;
    target(rig.legL.hip.rotation, 'x', Math.sin(phase) * stride + crouchHip);
    target(rig.legR.hip.rotation, 'x', -Math.sin(phase) * stride + crouchHip);
    target(rig.legL.knee.rotation, 'x', Math.max(0, -Math.sin(phase)) * 0.85 * speed01 + crouchKnee);
    target(rig.legR.knee.rotation, 'x', Math.max(0, Math.sin(phase)) * 0.85 * speed01 + crouchKnee);

    // --- pelvis: vertical bob, crouch drop, prone lie-down -------------
    rig.pelvis.position.y = THREE.MathUtils.lerp(
        0.92 + Math.abs(Math.sin(phase)) * 0.055 * speed01 - aim * 0.03 + flinch * 0.04,
        0.3, prone
    ) - crouch * 0.3;
    target(rig.pelvis.rotation, 'x', -prone * 1.32 + crouch * 0.05);
    target(rig.pelvis.position, 'x', Math.sin(phase) * 0.025 * speed01);
    target(rig.pelvis.rotation, 'z', -Math.sin(phase) * 0.05 * speed01);

    // --- torso: lean into the run, recoil back when hit ----------------
    target(rig.torso.rotation, 'x', -0.06 * speed01 - flinch * 0.4 + aim * 0.05);
    target(rig.torso.rotation, 'y', -Math.sin(phase) * 0.12 * speed01);

    // --- head: track the target, then idle micro-motion ----------------
    const yaw = THREE.MathUtils.clamp(s.lookYaw || 0, -0.9, 0.9);
    const pitch = THREE.MathUtils.clamp(s.lookPitch || 0, -0.5, 0.4);
    target(rig.headGrp.rotation, 'y', yaw * (1 - aim * 0.5) + Math.sin(time * 0.7) * 0.05 * (1 - speed01));
    target(rig.headGrp.rotation, 'x', pitch - aim * 0.12 + flinch * 0.25);

    // --- arms: shoulder the weapon, or swing while sprinting -----------
    const swing = Math.sin(phase) * 0.45 * speed01 * (1 - aim);
    target(rig.armR.shoulder.rotation, 'x', -1.15 * aim - swing - flinch * 0.35);
    target(rig.armL.shoulder.rotation, 'x', -0.95 * aim + swing * 0.6 - flinch * 0.2);
    target(rig.armR.elbow.rotation, 'x', 0.55 * aim + 0.15 * speed01);
    target(rig.armL.elbow.rotation, 'x', 0.75 * aim + 0.15 * speed01);
    target(rig.armR.shoulder.rotation, 'z', -0.18 * aim);
    target(rig.armL.shoulder.rotation, 'z', 0.22 * aim);

    // --- weapon: bob, aim pitch and shot kick --------------------------
    if (rig.weaponGrp) {
        rig.weaponGrp.position.y = 0.52 + Math.sin(phase * 2) * 0.012 * speed01 - aim * 0.02;
        rig.weaponGrp.position.z = -0.3 - aim * 0.06;
        target(rig.weaponGrp.rotation, 'x', (s.recoil || 0) * 0.25 - aim * 0.02);
    }

    // --- ghillie cloak flutter ----------------------------------------
    if (rig.cloakParts && rig.cloakParts.length) {
        for (let i = 0; i < rig.cloakParts.length; i++) {
            const p = rig.cloakParts[i];
            p.rotation.z = (i % 2 ? 1 : -1) * 0.06 + Math.sin(time * 2.2 + i * 0.7) * 0.1
                + speed01 * Math.sin(time * 6 + i) * 0.08;
        }
    }
}

/**
 * Restore a rig that was killed and is being reused (TDM bot respawn).
 * poseDeath mutates material transparency + joint angles, so everything
 * has to be put back before the character can fight again.
 */
export function resetRig(root) {
    const rig = root && root.userData && root.userData.rig;
    if (!rig) return;
    rig.dead = false;
    rig.fade = 1;
    rig.headshot = false;
    for (const m of rig.owned || []) {
        m.transparent = false;
        m.depthWrite = true;
        m.opacity = 1;
        m.needsUpdate = true;
    }
    const r = rig.rest || {};
    if (rig.pelvis) {
        rig.pelvis.rotation.set(0, 0, 0);
        rig.pelvis.position.y = r.pelvisY ?? 0.92;
    }
    if (rig.headGrp) rig.headGrp.rotation.set(r.headX ?? 0, 0, r.headZ ?? 0);
    if (rig.legL && rig.legL.hip) rig.legL.hip.rotation.x = r.hipL ?? 0;
    if (rig.legR && rig.legR.hip) rig.legR.hip.rotation.x = r.hipR ?? 0;
    if (rig.legL && rig.legL.knee) rig.legL.knee.rotation.x = r.kneeL ?? 0;
    if (rig.legR && rig.legR.knee) rig.legR.knee.rotation.x = r.kneeR ?? 0;
    if (rig.armL && rig.armL.shoulder) rig.armL.shoulder.rotation.x = r.shoulderL ?? 0;
    if (rig.armR && rig.armR.shoulder) rig.armR.shoulder.rotation.x = r.shoulderR ?? 0;
    if (rig.hpBar) {
        rig.hpBar.visible = true;
        updateHPBar(rig.hpBar, 1);
    }
    if (rig.laser) rig.laser.visible = true;
    if (rig.aMat && rig.aMat.emissive) rig.aMat.emissive.setHex(0x000000);
    root.position.y = 0;
    root.rotation.z = 0;
}

/* ------------------------------------------------------------------ */
/* Per-class weapon silhouettes (third person)                        */
/* ------------------------------------------------------------------ */
function buildCharacterWeapon(parent, kind) {
    const M = { metal: [], accent: [] };
    const metal = (w, h, d, x, y, z, rx = 0) => M.metal.push({ w, h, d, x, y, z, rx });
    const tube = (r, h, x, y, z) => M.metal.push({ cyl: { r, h, seg: 8 }, x, y, z, rx: Math.PI / 2 });
    const accent = (w, h, d, x, y, z, rz = 0) => M.accent.push({ w, h, d, x, y, z, rz });

    if (kind === 'smg') {
        metal(0.07, 0.09, 0.34, 0, 0, -0.05);
        tube(0.014, 0.16, 0, 0.01, -0.28);
        accent(0.045, 0.14, 0.05, 0, -0.1, 0.02);
        accent(0.05, 0.05, 0.14, 0, 0.06, -0.02);      // optic rail
    } else if (kind === 'rifle') {
        metal(0.075, 0.1, 0.5, 0, 0, -0.08);
        tube(0.016, 0.26, 0, 0.01, -0.44);
        accent(0.06, 0.08, 0.16, 0, -0.01, 0.16);
        accent(0.05, 0.14, 0.06, 0, -0.11, 0.04);
        metal(0.04, 0.05, 0.1, 0, 0.08, -0.06);
        accent(0.04, 0.06, 0.18, 0, -0.06, -0.22);      // handguard
    } else if (kind === 'lmg') {
        metal(0.1, 0.12, 0.58, 0, 0, -0.1);
        tube(0.026, 0.42, 0, 0.01, -0.5);
        accent(0.09, 0.09, 0.12, 0, -0.12, 0.02, Math.PI / 2);
        accent(0.05, 0.2, 0.07, 0, -0.14, 0.06);
        metal(0.04, 0.04, 0.24, 0, 0.09, -0.2);         // carry handle
    } else if (kind === 'dmr') {
        metal(0.07, 0.09, 0.62, 0, 0, -0.12);
        tube(0.018, 0.36, 0, 0.01, -0.56);
        metal(0.035, 0.035, 0.26, 0, 0.1, -0.1, Math.PI / 2);  // scope body
        metal(0.05, 0.07, 0.06, 0, 0.05, -0.1);                // mount
        accent(0.05, 0.13, 0.06, 0, -0.1, 0.06);
    }

    for (const key of Object.keys(M)) {
        if (!M[key].length) continue;
        const mesh = new THREE.Mesh(mergedParts(`weapon|${kind}|${key}`, M[key]),
            key === 'metal' ? SHARED.metal : SHARED.strap);
        mesh.castShadow = true;
        mesh.userData.part = 'body';
        parent.add(mesh);
    }
}

export function poseDeath(root, direction, headshot, t, dt) {
    const rig = root.userData && root.userData.rig;
    if (!rig) return;
    if (!rig.dead) {
        rig.dead = true;
        rig.deathDir = direction ? direction.clone().normalize() : new THREE.Vector3(0, 0, -1);
        rig.headshot = !!headshot;
        rig.fade = 1;
        rig.armL.shoulder.rotation.x = -0.2;
        rig.armR.shoulder.rotation.x = -0.2;
        if (rig.hpBar) rig.hpBar.visible = false;
        if (rig.laser) rig.laser.visible = false;
        for (const m of rig.owned) {
            m.transparent = true;
            m.depthWrite = false;
        }
        if (rig.aMat.emissive) rig.aMat.emissive.setHex(0x000000);
    }

    // Fall along the shot vector: rotate the pelvis around the impact axis.
    const local = rig.deathDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -root.rotation.y);
    const lean = THREE.MathUtils.clamp(local.z * 1.1, -1.6, 1.6);
    const roll = THREE.MathUtils.clamp(-local.x * 0.8, -0.9, 0.9);
    const k = 1 - Math.pow(0.001, dt * 1.6);   // frame-rate independent ease
    rig.pelvis.rotation.x += (lean - rig.pelvis.rotation.x) * k;
    rig.pelvis.rotation.z += (roll - rig.pelvis.rotation.z) * k;
    rig.pelvis.position.y += (0.22 - rig.pelvis.position.y) * k;
    rig.legL.hip.rotation.x += (0.35 - rig.legL.hip.rotation.x) * k;
    rig.legR.hip.rotation.x += (0.12 - rig.legR.hip.rotation.x) * k;
    rig.legL.knee.rotation.x += (0.5 - rig.legL.knee.rotation.x) * k;

    if (rig.headshot) {
        // violent head snap away from the impact, then settle
        const target = THREE.MathUtils.clamp(-local.z * 1.4, -1.1, 1.1);
        rig.headGrp.rotation.x += (target - rig.headGrp.rotation.x) * Math.min(1, dt * 26);
        rig.headGrp.rotation.z += (Math.sin(t * 26) * 0.12 * Math.max(0, 1 - t * 2) - rig.headGrp.rotation.z) * Math.min(1, dt * 20);
    }

    // Sink + fade after the body has settled.
    if (t > 1.6) {
        rig.fade = Math.max(0, 1 - (t - 1.6) / 1.9);
        for (const m of rig.owned) m.opacity = rig.fade;
        root.position.y -= dt * 0.12;
    }
}

/** Free everything an entity owns (per-instance materials + canvas textures). */
export function disposeRig(root) {
    if (!root) return;
    const rig = root.userData && root.userData.rig;
    if (rig) {
        for (const res of rig.owned || []) disposeMaterial(res);
        if (rig.laser && rig.laser.userData.owned) {
            rig.laser.userData.owned.geo.dispose();
            rig.laser.userData.owned.mat.dispose();
        }
        if (rig.shadow) {
            // shared blob texture must survive; only the plane/material is owned
            if (rig.shadow.geometry) rig.shadow.geometry.dispose();
            if (rig.shadow.material) rig.shadow.material.dispose();
        }
    }
    root.traverse((c) => {
        if (c.isSprite) {
            if (c.material) {
                disposeTexture(c.material.map);
                c.material.dispose();
            }
            if (c.userData && c.userData.tex) disposeTexture(c.userData.tex);
        }
    });
    if (root.parent) root.parent.remove(root);
}

/** Release the shared caches (page teardown / HMR only). */
export function disposeCharacterMaterials() {
    for (const mat of Object.values(SHARED)) mat.dispose();
    for (const m of VISOR_CACHE.values()) m.dispose();
    VISOR_CACHE.clear();
    for (const g of GEO_CACHE.values()) g.dispose();
    GEO_CACHE.clear();
    for (const g of MERGED_CACHE.values()) g.dispose();
    MERGED_CACHE.clear();
    for (const t of CAMO_CACHE.values()) t.dispose();
    CAMO_CACHE.clear();
    RIG_CACHE.clear();
    if (blobTexture) {
        blobTexture.dispose();
        blobTexture = null;
    }
}
