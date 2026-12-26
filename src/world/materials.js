/**
 * Procedural PBR material set (no external textures).
 * Every CanvasTexture gets anisotropic filtering capped at 8 for crisp
 * surfaces at oblique angles — previously all textures defaulted to 1.
 */

import * as THREE from 'three';
import { disposeTexture } from '../core/utils.js';
import { normalMapFromCanvas, foliageTexture } from './geo.js';

const TEX_SIZE = 512;
const MAX_ANISO = 8;

/** Shared material registry — mutated in place so references stay valid. */
export const MATS = {};

let anisoLevel = 1;

function prep(canvas, repeatX, repeatY, isColor) {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = anisoLevel;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
}

function createPBRSet(drawFn, repeatX = 1, repeatY = 1) {
    const cCol = document.createElement('canvas');
    cCol.width = cCol.height = TEX_SIZE;
    const cBmp = document.createElement('canvas');
    cBmp.width = cBmp.height = TEX_SIZE;
    const cRgh = document.createElement('canvas');
    cRgh.width = cRgh.height = TEX_SIZE;
    drawFn(cCol.getContext('2d'), cBmp.getContext('2d'), cRgh.getContext('2d'));
    // Real tangent-space normal map derived from the height canvas.
    const normal = normalMapFromCanvas(cBmp, 1.7);
    normal.wrapS = THREE.RepeatWrapping;
    normal.wrapT = THREE.RepeatWrapping;
    normal.repeat.set(repeatX, repeatY);
    normal.anisotropy = anisoLevel;
    normal.needsUpdate = true;

    return {
        map: prep(cCol, repeatX, repeatY, true),
        normalMap: normal,
        roughnessMap: prep(cRgh, repeatX, repeatY, false)
    };
}

function disposeSet(set) {
    for (const tex of Object.values(set)) disposeTexture(tex);
}

export function disposeMaterials() {
    for (const key of Object.keys(MATS)) {
        const mat = MATS[key];
        if (!mat) continue;
        for (const prop of ['map', 'bumpMap', 'roughnessMap', 'normalMap', 'emissiveMap']) {
            disposeTexture(mat[prop]);
        }
        mat.dispose();
        delete MATS[key];
    }
}

export function buildMaterials(renderer) {
    anisoLevel = Math.min(MAX_ANISO, renderer ? renderer.capabilities.getMaxAnisotropy() : 1);

    /* 1. Weathered sandstone wall ---------------------------------- */
    const wall = createPBRSet((c, b, r) => {
        c.fillStyle = '#d7be98'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#d8d8d8'; r.fillRect(0, 0, 512, 512);
        const gr = c.createLinearGradient(0, 340, 0, 512);
        gr.addColorStop(0, 'rgba(70,50,30,0)'); gr.addColorStop(1, 'rgba(60,42,24,0.42)');
        c.fillStyle = gr; c.fillRect(0, 340, 512, 172);
        c.strokeStyle = 'rgba(130,102,70,0.35)'; b.strokeStyle = '#303030';
        c.lineWidth = 3; b.lineWidth = 4;
        for (let y = 0; y < 512; y += 64) {
            c.beginPath(); c.moveTo(0, y); c.lineTo(512, y); c.stroke();
            b.beginPath(); b.moveTo(0, y); b.lineTo(512, y); b.stroke();
            const off = (y / 64) % 2 === 0 ? 0 : 64;
            for (let x = off; x < 512; x += 128) {
                c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 64); c.stroke();
                b.beginPath(); b.moveTo(x, y); b.lineTo(x, y + 64); b.stroke();
            }
        }
        for (let i = 0; i < 4000; i++) {
            const x = Math.random() * 512, y = Math.random() * 512, v = Math.random();
            c.fillStyle = v > 0.5 ? 'rgba(255,245,225,0.1)' : 'rgba(95,72,45,0.1)';
            c.fillRect(x, y, 3, 3);
            b.fillStyle = v > 0.5 ? '#9a9a9a' : '#666666'; b.fillRect(x, y, 3, 3);
        }
        c.strokeStyle = 'rgba(75,55,35,0.45)'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(110, 90); c.lineTo(145, 160); c.lineTo(130, 220); c.stroke();
    });
    MATS.wall = new THREE.MeshStandardMaterial({
        ...wall, normalScale: new THREE.Vector2(0.85, 0.85), roughness: 0.92, envMapIntensity: 0.7
    });

    /* 2. Desert plaza tiles + reflective puddles -------------------- */
    const ground = createPBRSet((c, b, r) => {
        c.fillStyle = '#c9a97c'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#e0e0e0'; r.fillRect(0, 0, 512, 512);
        for (let y = 0; y < 512; y += 128) {
            for (let x = 0; x < 512; x += 128) {
                c.fillStyle = (x + y) % 256 === 0 ? 'rgba(255,245,220,0.08)' : 'rgba(110,80,45,0.08)';
                c.fillRect(x + 2, y + 2, 124, 124);
                c.strokeStyle = 'rgba(100,75,45,0.28)'; c.lineWidth = 3; c.strokeRect(x, y, 128, 128);
                b.strokeStyle = '#3a3a3a'; b.lineWidth = 4; b.strokeRect(x, y, 128, 128);
            }
        }
        for (let i = 0; i < 6000; i++) {
            c.fillStyle = Math.random() > 0.5 ? 'rgba(255,248,230,0.12)' : 'rgba(110,80,45,0.1)';
            c.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
        }
        const pg = r.createRadialGradient(256, 256, 10, 256, 256, 75);
        pg.addColorStop(0, '#181818'); pg.addColorStop(1, 'rgba(224,224,224,0)');
        r.fillStyle = pg; r.beginPath(); r.arc(256, 256, 75, 0, Math.PI * 2); r.fill();
        const pc = c.createRadialGradient(256, 256, 10, 256, 256, 75);
        pc.addColorStop(0, 'rgba(80,70,55,0.25)'); pc.addColorStop(1, 'rgba(80,70,55,0)');
        c.fillStyle = pc; c.beginPath(); c.arc(256, 256, 75, 0, Math.PI * 2); c.fill();
    }, 14, 14);
    MATS.ground = new THREE.MeshStandardMaterial({
        ...ground, normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.88, metalness: 0.06, envMapIntensity: 0.65
    });

    /* 3. Corrugated shipping containers ---------------------------- */
    const makeContainer = (hex, label) => {
        const s = createPBRSet((c, b, r) => {
            c.fillStyle = hex; c.fillRect(0, 0, 512, 512);
            r.fillStyle = '#999999'; r.fillRect(0, 0, 512, 512);
            for (let x = 0; x < 512; x += 32) {
                c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(x, 0, 12, 512);
                c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(x + 12, 0, 6, 512);
                b.fillStyle = '#222222'; b.fillRect(x, 0, 12, 512);
                b.fillStyle = '#dddddd'; b.fillRect(x + 12, 0, 18, 512);
            }
            for (let i = 0; i < 40; i++) {
                c.fillStyle = 'rgba(120,53,15,0.28)';
                c.fillRect(Math.random() * 512, Math.random() * 512, 18, 45);
            }
            c.fillStyle = 'rgba(255,255,255,0.65)'; c.font = 'bold 42px monospace';
            c.fillText(label, 40, 110);
        });
        return new THREE.MeshStandardMaterial({
            ...s, normalScale: new THREE.Vector2(1.0, 1.0), roughness: 0.58, metalness: 0.45, envMapIntensity: 1.15
        });
    };
    MATS.contRed = makeContainer('#8c2323', 'SZ-04');
    MATS.contBlue = makeContainer('#1e3a5f', 'OPS-9');
    MATS.contOlive = makeContainer('#3f4f2c', 'MIL-2');

    /* 4. Reinforced military crate --------------------------------- */
    const crate = createPBRSet((c, b, r) => {
        c.fillStyle = '#7c5329'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#c8c8c8'; r.fillRect(0, 0, 512, 512);
        for (let y = 0; y < 512; y += 64) {
            c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(0, y, 512, 5);
            b.fillStyle = '#202020'; b.fillRect(0, y, 512, 6);
        }
        c.strokeStyle = '#4e3317'; c.lineWidth = 34; c.strokeRect(17, 17, 478, 478);
        b.strokeStyle = '#e0e0e0'; b.lineWidth = 34; b.strokeRect(17, 17, 478, 478);
        c.fillStyle = '#27272a';
        [[0, 0], [442, 0], [0, 442], [442, 442]].forEach(([x, y]) => c.fillRect(x, y, 70, 70));
    });
    MATS.crate = new THREE.MeshStandardMaterial({
        ...crate, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.84, envMapIntensity: 0.7
    });

    /* 5. Weapon & character materials ------------------------------ */
    MATS.gunmetal = new THREE.MeshStandardMaterial({ color: 0x2b303a, metalness: 0.82, roughness: 0.32 });
    MATS.polymer = new THREE.MeshStandardMaterial({ color: 0x16181d, metalness: 0.25, roughness: 0.65 });
    MATS.chrome = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.96, roughness: 0.14 });
    MATS.wood = new THREE.MeshStandardMaterial({ color: 0x7c3412, metalness: 0.08, roughness: 0.42 });
    MATS.oliveGun = new THREE.MeshStandardMaterial({ color: 0x425225, metalness: 0.2, roughness: 0.55 });
    MATS.brass = new THREE.MeshStandardMaterial({ color: 0xd9a036, metalness: 0.9, roughness: 0.22 });
    MATS.concrete = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.92 });
    MATS.sandbag = new THREE.MeshStandardMaterial({ color: 0xa8926d, roughness: 0.96 });
    MATS.barrelRed = new THREE.MeshStandardMaterial({ color: 0xb91c1c, metalness: 0.55, roughness: 0.35 });
    MATS.tritium = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    MATS.redDot = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
    MATS.goldAccent = new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.95, roughness: 0.18, emissive: 0x92400e, emissiveIntensity: 0.35 });
    MATS.cyanAccent = new THREE.MeshStandardMaterial({ color: 0x22d3ee, metalness: 0.85, roughness: 0.2, emissive: 0x0891b2, emissiveIntensity: 0.7 });
    MATS.crimsonAccent = new THREE.MeshStandardMaterial({ color: 0xf43f5e, metalness: 0.85, roughness: 0.2, emissive: 0xbe123c, emissiveIntensity: 0.7 });

    /* 6. Scratched gunmetal (weapons) ------------------------------ */
    const gunWear = createPBRSet((c, b, r) => {
        c.fillStyle = '#3a4048'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#4a4a4a'; r.fillRect(0, 0, 512, 512);
        // brushed horizontal grain
        for (let i = 0; i < 1400; i++) {
            const y = Math.random() * 512;
            const len = 40 + Math.random() * 220;
            const x = Math.random() * 512;
            c.strokeStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)';
            c.lineWidth = 1;
            c.beginPath(); c.moveTo(x, y); c.lineTo(x + len, y + (Math.random() - 0.5) * 2); c.stroke();
        }
        // chipped paint / scratches revealing bare metal
        for (let i = 0; i < 260; i++) {
            const x = Math.random() * 512;
            const y = Math.random() * 512;
            const w = 2 + Math.random() * 16;
            c.fillStyle = Math.random() > 0.45 ? 'rgba(210,220,230,0.5)' : 'rgba(10,10,12,0.5)';
            c.fillRect(x, y, w, 1 + Math.random() * 2);
            b.fillStyle = Math.random() > 0.5 ? '#f0f0f0' : '#101010';
            b.fillRect(x, y, w, 2);
            r.fillStyle = 'rgba(30,30,30,0.55)';
            r.fillRect(x, y, w, 2);
        }
        // edge darkening
        const g = c.createLinearGradient(0, 0, 0, 512);
        g.addColorStop(0, 'rgba(0,0,0,0.35)');
        g.addColorStop(0.15, 'rgba(0,0,0,0)');
        g.addColorStop(0.85, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,0.35)');
        c.fillStyle = g; c.fillRect(0, 0, 512, 512);
    }, 1, 1);
    MATS.gunSteel = new THREE.MeshStandardMaterial({
        ...gunWear, metalness: 0.92, roughness: 0.42, color: 0x9aa4b2
    });

    /* 7. Wood grain (AK furniture / crates) ------------------------ */
    const woodgrain = createPBRSet((c, b, r) => {
        c.fillStyle = '#6d3b18'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#6a6a6a'; r.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 90; i++) {
            const y = i * 6 + Math.random() * 3;
            c.strokeStyle = `rgba(${40 + Math.random() * 40},${18 + Math.random() * 16},6,${0.25 + Math.random() * 0.35})`;
            c.lineWidth = 1 + Math.random() * 3;
            c.beginPath();
            c.moveTo(0, y);
            for (let x = 0; x <= 512; x += 32) c.lineTo(x, y + Math.sin(x * 0.02 + i) * 3.5);
            c.stroke();
            b.strokeStyle = Math.random() > 0.5 ? '#cfcfcf' : '#4a4a4a';
            b.lineWidth = 2;
            b.beginPath(); b.moveTo(0, y); b.lineTo(512, y); b.stroke();
        }
        // knots
        for (let i = 0; i < 5; i++) {
            const x = Math.random() * 512;
            const y = Math.random() * 512;
            const rg = c.createRadialGradient(x, y, 2, x, y, 26);
            rg.addColorStop(0, 'rgba(30,12,4,0.85)');
            rg.addColorStop(1, 'rgba(30,12,4,0)');
            c.fillStyle = rg; c.beginPath(); c.arc(x, y, 26, 0, Math.PI * 2); c.fill();
        }
    }, 1, 1);
    MATS.woodFurniture = new THREE.MeshStandardMaterial({
        ...woodgrain, metalness: 0.06, roughness: 0.5, color: 0xb06a32
    });

    /* 8. Glass, holo optics, rubber, painted metal, foliage --------- */
    MATS.opticGlass = new THREE.MeshPhysicalMaterial({
        color: 0x7fd4ff, metalness: 0, roughness: 0.06, transparent: true, opacity: 0.35,
        transmission: 0.65, thickness: 0.05, emissive: 0x0e7490, emissiveIntensity: 0.35
    });
    MATS.holoGlass = new THREE.MeshBasicMaterial({
        color: 0x22d3ee, transparent: true, opacity: 0.22, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false
    });
    MATS.rubber = new THREE.MeshStandardMaterial({ color: 0x0d0f11, roughness: 0.95, metalness: 0.02 });
    MATS.paintedMetal = new THREE.MeshStandardMaterial({ color: 0x8a939e, metalness: 0.55, roughness: 0.55 });
    MATS.rustMetal = new THREE.MeshStandardMaterial({ color: 0x8a4a22, metalness: 0.35, roughness: 0.85 });
    MATS.foliage = new THREE.MeshStandardMaterial({ color: 0x3f4a26, roughness: 0.95, metalness: 0.02, side: THREE.DoubleSide });
    MATS.lampWarm = new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffb84d, emissiveIntensity: 2.4, roughness: 0.4 });
    MATS.lampCool = new THREE.MeshStandardMaterial({ color: 0xd6f2ff, emissive: 0x7dd3fc, emissiveIntensity: 2.4, roughness: 0.4 });
    MATS.cable = new THREE.MeshStandardMaterial({ color: 0x11161c, roughness: 0.8, metalness: 0.3 });
    MATS.paintStripe = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.7, metalness: 0.1 });

    /* 9. Art-pass materials: vegetation, rubble, cloth, glass ---------- */
    const sand = createPBRSet((c, b, r) => {
        c.fillStyle = '#c2a279'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#eaeaea'; r.fillRect(0, 0, 512, 512);
        // wind ripples
        for (let y = 0; y < 512; y += 10) {
            const off = Math.sin(y * 0.12) * 14;
            c.strokeStyle = 'rgba(255,246,225,0.10)';
            c.lineWidth = 3;
            c.beginPath();
            for (let x = 0; x <= 512; x += 16) c.lineTo(x, y + Math.sin(x * 0.04 + y) * 3 + off * 0.06);
            c.stroke();
            b.strokeStyle = 'rgba(190,190,190,0.5)';
            b.lineWidth = 2;
            b.beginPath();
            for (let x = 0; x <= 512; x += 16) b.lineTo(x, y + Math.sin(x * 0.04 + y) * 3);
            b.stroke();
        }
        for (let i = 0; i < 9000; i++) {
            c.fillStyle = Math.random() > 0.5 ? 'rgba(255,248,232,0.16)' : 'rgba(120,92,58,0.14)';
            c.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
            b.fillStyle = Math.random() > 0.5 ? '#b0b0b0' : '#565656';
            b.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
        }
    }, 22, 22);
    MATS.sand = new THREE.MeshStandardMaterial({
        ...sand, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.95, envMapIntensity: 0.5
    });

    const plaster = createPBRSet((c, b, r) => {
        c.fillStyle = '#a89c86'; c.fillRect(0, 0, 512, 512);
        b.fillStyle = '#808080'; b.fillRect(0, 0, 512, 512);
        r.fillStyle = '#d0d0d0'; r.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 220; i++) {
            // peeling patches revealing brick below
            const x = Math.random() * 512;
            const y = Math.random() * 512;
            const w = 8 + Math.random() * 40;
            const h = 6 + Math.random() * 30;
            c.fillStyle = 'rgba(112,84,62,0.55)';
            c.fillRect(x, y, w, h);
            b.fillStyle = '#3a3a3a';
            b.fillRect(x, y, w, h);
        }
        for (let y = 0; y < 512; y += 26) {
            c.strokeStyle = 'rgba(80,60,44,0.22)';
            c.lineWidth = 2;
            c.beginPath(); c.moveTo(0, y); c.lineTo(512, y); c.stroke();
        }
        for (let i = 0; i < 5000; i++) {
            c.fillStyle = Math.random() > 0.5 ? 'rgba(255,250,240,0.08)' : 'rgba(70,56,40,0.1)';
            c.fillRect(Math.random() * 512, Math.random() * 512, 3, 3);
        }
    }, 2, 2);
    MATS.plaster = new THREE.MeshStandardMaterial({
        ...plaster, normalScale: new THREE.Vector2(1.0, 1.0), roughness: 0.95, envMapIntensity: 0.5
    });

    MATS.sandbagArt = new THREE.MeshStandardMaterial({ color: 0xb59a72, roughness: 0.97, envMapIntensity: 0.5 });
    MATS.dryGrass = new THREE.MeshStandardMaterial({
        map: foliageTexture('#8d9058'), alphaTest: 0.42, side: THREE.DoubleSide,
        roughness: 0.95, color: 0xc9c79a, transparent: false
    });
    MATS.shrub = new THREE.MeshStandardMaterial({ color: 0x5c6538, roughness: 0.95, flatShading: true });
    MATS.rebar = new THREE.MeshStandardMaterial({ color: 0x6b4a34, metalness: 0.55, roughness: 0.8 });
    MATS.brick = new THREE.MeshStandardMaterial({ color: 0x9a6a4e, roughness: 0.95 });
    MATS.clothTarp = new THREE.MeshStandardMaterial({ color: 0x6d6a4a, roughness: 0.98, side: THREE.DoubleSide });
    MATS.puddle = new THREE.MeshStandardMaterial({
        color: 0x2b3138, metalness: 0.9, roughness: 0.08, transparent: true, opacity: 0.55,
        envMapIntensity: 1.6, depthWrite: false
    });

    return MATS;
}

/** Dispose the procedural texture sets of one material (used on map rebuild). */
export function disposeMaterialSet(mat) {
    if (!mat) return;
    for (const prop of ['map', 'bumpMap', 'roughnessMap']) disposeTexture(mat[prop]);
    mat.dispose();
}

export { disposeSet };
