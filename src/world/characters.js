/**
 * Articulated character rigs (enemies, bots, menu operator).
 *
 * Phase-1 memory work:
 *  - All geometry is module-level and shared (no per-spawn allocations).
 *  - Only the armour material (needed for the hit-flash) and the HP-bar /
 *    nametag canvas textures are per-instance — and `disposeRig()` frees them
 *    the moment an entity leaves the field.
 */

import * as THREE from 'three';
import { disposeTexture, disposeMaterial } from '../core/utils.js';
import { MATS } from './materials.js';

const GEO = {
    torso: new THREE.BoxGeometry(0.58, 0.66, 0.32),
    vest: new THREE.BoxGeometry(0.62, 0.44, 0.38),
    strip: new THREE.BoxGeometry(0.64, 0.06, 0.12),
    head: new THREE.BoxGeometry(0.36, 0.38, 0.36),
    helmet: new THREE.BoxGeometry(0.42, 0.22, 0.42),
    visor: new THREE.BoxGeometry(0.34, 0.11, 0.08),
    thigh: new THREE.BoxGeometry(0.22, 0.44, 0.22),
    shin: new THREE.BoxGeometry(0.19, 0.44, 0.19),
    arm: new THREE.BoxGeometry(0.17, 0.56, 0.17),
    gun: new THREE.BoxGeometry(0.08, 0.1, 0.72)
};

const DARK_MAT = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
const VISOR_CACHE = new Map();

function visorMaterial(colorHex) {
    let mat = VISOR_CACHE.get(colorHex);
    if (!mat) {
        mat = new THREE.MeshStandardMaterial({
            color: colorHex, emissive: colorHex, emissiveIntensity: 1.4, metalness: 0.9, roughness: 0.1
        });
        VISOR_CACHE.set(colorHex, mat);
    }
    return mat;
}

export function createNameTag(text, color) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(16, 10, 224, 36);
    ctx.font = 'bold 22px Vazirmatn, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 28);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.1, 0.46, 1);
    sprite.position.y = 2.4;
    sprite.userData.tex = tex;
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
    sprite.position.y = 2.15;
    sprite.visible = false;
    sprite.userData = { canvas, tex };
    return sprite;
}

export function updateHPBar(sprite, ratio) {
    if (!sprite) return;
    const visible = ratio < 0.99 && ratio > 0;
    if (sprite.visible !== visible) sprite.visible = visible;
    const ctx = sprite.userData.canvas.getContext('2d');
    ctx.clearRect(0, 0, 128, 18);
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(0, 0, 128, 18);
    ctx.fillStyle = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#f59e0b' : '#ef4444';
    ctx.fillRect(3, 3, Math.max(0, 122 * ratio), 12);
    sprite.userData.tex.needsUpdate = true;
}

/**
 * Build a character rig.
 * @param {number} armorCol  armour colour
 * @param {number} visorCol  visor/emissive colour
 * @param {number} scale     uniform scale (class silhouette weight)
 * @param {string|null} label optional nametag text
 * @param {string} labelCol  nametag colour
 * @param {boolean} hasLaser add a marksman laser line
 */
export function createCharacterRig(armorCol, visorCol, scale = 1, label = null, labelCol = '#fff', hasLaser = false) {
    const root = new THREE.Group();
    const aMat = new THREE.MeshStandardMaterial({ color: armorCol, roughness: 0.65, metalness: 0.25 });
    const dMat = DARK_MAT;
    const vMat = visorMaterial(visorCol);

    const pelvis = new THREE.Group();
    pelvis.position.y = 0.92;
    root.add(pelvis);

    const torso = new THREE.Mesh(GEO.torso, aMat);
    torso.position.y = 0.36;
    torso.castShadow = true;
    torso.userData.part = 'body';
    pelvis.add(torso);

    const vest = new THREE.Mesh(GEO.vest, dMat);
    vest.position.y = 0.38;
    vest.userData.part = 'body';
    pelvis.add(vest);

    const strip = new THREE.Mesh(GEO.strip, vMat);
    strip.position.y = 0.58;
    pelvis.add(strip);

    const headGrp = new THREE.Group();
    headGrp.position.y = 0.78;
    pelvis.add(headGrp);

    const head = new THREE.Mesh(GEO.head, dMat);
    head.castShadow = true;
    head.userData.part = 'head';
    headGrp.add(head);

    const helmet = new THREE.Mesh(GEO.helmet, aMat);
    helmet.position.y = 0.12;
    helmet.userData.part = 'head';
    headGrp.add(helmet);

    const visor = new THREE.Mesh(GEO.visor, vMat);
    visor.position.set(0, 0.02, -0.18);
    visor.userData.part = 'head';
    headGrp.add(visor);

    const makeLeg = (x) => {
        const hip = new THREE.Group();
        hip.position.set(x, -0.02, 0);
        pelvis.add(hip);
        const thigh = new THREE.Mesh(GEO.thigh, aMat);
        thigh.position.y = -0.22;
        thigh.castShadow = true;
        thigh.userData.part = 'body';
        hip.add(thigh);
        const knee = new THREE.Group();
        knee.position.y = -0.44;
        hip.add(knee);
        const shin = new THREE.Mesh(GEO.shin, dMat);
        shin.position.y = -0.22;
        shin.castShadow = true;
        shin.userData.part = 'body';
        knee.add(shin);
        return { hip, knee };
    };
    const legL = makeLeg(-0.16);
    const legR = makeLeg(0.16);

    const armL = new THREE.Mesh(GEO.arm, aMat);
    armL.position.set(-0.39, 0.36, -0.12);
    armL.rotation.x = 0.7;
    armL.castShadow = true;
    pelvis.add(armL);

    const armR = new THREE.Mesh(GEO.arm, aMat);
    armR.position.set(0.39, 0.36, -0.22);
    armR.rotation.x = 1.25;
    armR.castShadow = true;
    pelvis.add(armR);

    const gun = new THREE.Mesh(GEO.gun, MATS.gunmetal || dMat);
    gun.position.set(0.34, 0.32, -0.58);
    pelvis.add(gun);

    let laser = null;
    if (hasLaser) {
        const lGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -40)]);
        const lMat = new THREE.LineBasicMaterial({ color: 0xff2222, transparent: true, opacity: 0.45 });
        laser = new THREE.Line(lGeo, lMat);
        laser.position.set(0.34, 0.34, -0.9);
        laser.visible = false;
        laser.userData.owned = { geo: lGeo, mat: lMat };
        pelvis.add(laser);
    }

    if (label) root.add(createNameTag(label, labelCol));
    const hpBar = createHPBar();
    root.add(hpBar);

    root.scale.setScalar(scale);
    root.userData.rig = {
        pelvis, torso, headGrp, legL, legR, armL, armR, gun, laser, hpBar, aMat, dMat, vMat,
        baseCol: new THREE.Color(armorCol),
        // per-instance resources that must be freed with the entity
        owned: [aMat]
    };
    return root;
}

/**
 * Free everything an entity owns. Shared geometry/materials are untouched;
 * the armour material, nametag texture and HP-bar texture are disposed.
 */
export function disposeRig(root) {
    if (!root) return;
    const rig = root.userData && root.userData.rig;
    if (rig) {
        for (const res of rig.owned || []) disposeMaterial(res);
        if (rig.laser) {
            const o = rig.laser.userData.owned;
            if (o) {
                o.geo.dispose();
                o.mat.dispose();
            }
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

/** Free cached shared materials (page teardown only). */
export function disposeCharacterMaterials() {
    DARK_MAT.dispose();
    for (const m of VISOR_CACHE.values()) m.dispose();
    VISOR_CACHE.clear();
    for (const g of Object.values(GEO)) g.dispose();
}
