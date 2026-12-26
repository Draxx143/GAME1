/**
 * Procedural PBR material set (no external textures).
 * Every CanvasTexture gets anisotropic filtering capped at 8 for crisp
 * surfaces at oblique angles — previously all textures defaulted to 1.
 */

import * as THREE from 'three';
import { disposeTexture } from '../core/utils.js';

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
    return {
        map: prep(cCol, repeatX, repeatY, true),
        bumpMap: prep(cBmp, repeatX, repeatY, false),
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
    MATS.wall = new THREE.MeshStandardMaterial({ ...wall, bumpScale: 0.04, roughness: 0.9 });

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
    MATS.ground = new THREE.MeshStandardMaterial({ ...ground, bumpScale: 0.03, roughness: 0.85, metalness: 0.08 });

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
        return new THREE.MeshStandardMaterial({ ...s, bumpScale: 0.08, roughness: 0.58, metalness: 0.45 });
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
    MATS.crate = new THREE.MeshStandardMaterial({ ...crate, bumpScale: 0.06, roughness: 0.82 });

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

    return MATS;
}

/** Dispose the procedural texture sets of one material (used on map rebuild). */
export function disposeMaterialSet(mat) {
    if (!mat) return;
    for (const prop of ['map', 'bumpMap', 'roughnessMap']) disposeTexture(mat[prop]);
    mat.dispose();
}

export { disposeSet };
