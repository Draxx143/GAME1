/**
 * First-person viewmodel: weapon model + arms + muzzle flash.
 * Phase 1 deliberately keeps the original shapes, but every model rebuild now
 * disposes its previous geometry (the prototype leaked a full weapon's worth of
 * BufferGeometry on every weapon switch / upgrade). Phase 2 replaces the box
 * primitives with high-detail cylindrical/extruded models.
 */

import * as THREE from 'three';
import { MATS } from '../world/materials.js';

export const VM = {
    root: new THREE.Group(),
    gun: new THREE.Group(),
    slide: new THREE.Group(),
    mag: new THREE.Group(),
    leftArm: new THREE.Group(),
    rightArm: new THREE.Group(),
    muzzleFlash: null,
    muzzleLight: null,
    camera: null,
    _ownedGeo: [],
    _ready: false,
    currentId: null
};

export function initViewmodel(camera) {
    if (VM._ready) return VM;
    VM.camera = camera;
    VM.root.position.set(0.24, -0.22, -0.42);
    camera.add(VM.root);
    VM.root.add(VM.gun);

    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7 });
    const armGeo = new THREE.BoxGeometry(0.085, 0.085, 0.34);
    const gloveGeo = new THREE.BoxGeometry(0.075, 0.075, 0.11);

    const makeArm = (grp, side) => {
        const fore = new THREE.Mesh(armGeo, sleeveMat);
        fore.position.set(0, 0, 0.14);
        grp.add(fore);
        const glove = new THREE.Mesh(gloveGeo, gloveMat);
        glove.position.set(0, 0, -0.05);
        grp.add(glove);
        grp.position.set(side * 0.16, -0.14, 0.18);
        VM.root.add(grp);
    };
    makeArm(VM.leftArm, -1);
    makeArm(VM.rightArm, 1);

    // Star-shaped additive muzzle flash.
    const flashGrp = new THREE.Group();
    const flashMat = new THREE.MeshBasicMaterial({
        color: 0xffd27d, transparent: true, opacity: 0.92,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    const flashGeo = new THREE.PlaneGeometry(0.26, 0.09);
    for (let i = 0; i < 3; i++) {
        const p = new THREE.Mesh(flashGeo, flashMat);
        p.rotation.z = (i * Math.PI) / 3;
        flashGrp.add(p);
    }
    flashGrp.position.set(0, 0.03, -0.78);
    flashGrp.visible = false;
    VM.gun.add(flashGrp);
    VM.muzzleFlash = flashGrp;

    VM.muzzleLight = new THREE.PointLight(0xffa94d, 0, 9);
    VM.muzzleLight.position.set(0, 0.06, -0.75);
    VM.gun.add(VM.muzzleLight);

    VM._ready = true;
    return VM;
}

function clearModel() {
    // Remove everything except the persistent groups / flash / light.
    const keep = new Set([VM.slide, VM.mag, VM.muzzleFlash, VM.muzzleLight]);
    for (const child of [...VM.gun.children]) {
        if (keep.has(child)) continue;
        VM.gun.remove(child);
    }
    while (VM.slide.children.length) VM.slide.remove(VM.slide.children[0]);
    while (VM.mag.children.length) VM.mag.remove(VM.mag.children[0]);
    for (const geo of VM._ownedGeo) geo.dispose();
    VM._ownedGeo.length = 0;
}

/** Build (or rebuild) the visible weapon for `id` at upgrade `level`. */
export function buildWeaponModel(WEAPONS, id, level = 1) {
    if (!VM._ready) return;
    clearModel();
    VM.gun.add(VM.slide, VM.mag, VM.muzzleFlash, VM.muzzleLight);
    VM.slide.position.set(0, 0, 0);
    VM.mag.position.set(0, 0, 0);
    VM.gun.rotation.z = 0;
    VM.currentId = id;

    const w = WEAPONS[id];
    if (!w) return;
    const accent = level >= 5 ? MATS.crimsonAccent : level >= 4 ? MATS.cyanAccent : level >= 2 ? MATS.goldAccent : null;

    const add = (parent, bw, bh, bd, x, y, z, mat = MATS.gunmetal, rx = 0, ry = 0, rz = 0) => {
        const geo = new THREE.BoxGeometry(bw, bh, bd);
        VM._ownedGeo.push(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        parent.add(m);
        return m;
    };

    if (w.cat === 'knife') {
        VM.muzzleFlash.position.z = -0.3;
        VM.leftArm.visible = false;
        add(VM.gun, 0.026, 0.032, 0.14, 0, -0.01, 0.05, MATS.polymer);
        if (w.id === 'karambit') {
            add(VM.gun, 0.014, 0.038, 0.16, 0, -0.02, -0.08, MATS.crimsonAccent, 0.35);
            add(VM.gun, 0.012, 0.028, 0.09, 0, -0.07, -0.17, MATS.chrome, 0.85);
        } else {
            add(VM.gun, 0.01, 0.032, 0.24, 0, 0.005, -0.13, w.id === 'butterfly' ? MATS.cyanAccent : MATS.chrome);
        }
        return;
    }
    VM.leftArm.visible = true;

    if (w.cat === 'pistol') {
        VM.muzzleFlash.position.z = w.silenced ? -0.42 : -0.22;
        add(VM.gun, 0.038, 0.032, 0.22, 0, -0.005, 0, MATS.polymer);
        add(VM.gun, 0.036, 0.11, 0.055, 0, -0.06, 0.08, MATS.polymer, 0.22);
        add(VM.slide, 0.042, 0.036, 0.23, 0, 0.025, 0, w.chrome ? MATS.chrome : MATS.gunmetal);
        add(VM.mag, 0.028, 0.10, 0.04, 0, -0.065, 0.08, MATS.gunmetal, 0.22);
        if (w.silenced) add(VM.gun, 0.028, 0.028, 0.22, 0, 0.022, -0.22, MATS.polymer);
        add(VM.slide, 0.006, 0.008, 0.006, 0, 0.048, -0.10, MATS.tritium);
    } else if (w.cat === 'smg') {
        VM.muzzleFlash.position.z = -0.45;
        add(VM.gun, 0.056, 0.07, 0.38, 0, 0.02, -0.05, MATS.polymer);
        add(VM.slide, 0.02, 0.02, 0.08, 0.028, 0.03, -0.02, MATS.chrome);
        add(VM.mag, 0.032, 0.16, 0.044, 0, -0.085, -0.09, MATS.gunmetal, 0.12);
        add(VM.gun, 0.036, 0.1, 0.05, 0, -0.055, 0.09, MATS.polymer, 0.2);
        add(VM.gun, 0.022, 0.022, 0.14, 0, 0.028, -0.29, MATS.gunmetal);
        add(VM.gun, 0.006, 0.006, 0.006, 0, 0.072, -0.05, MATS.redDot);
    } else if (w.cat === 'rifle') {
        VM.muzzleFlash.position.z = -0.68;
        add(VM.gun, 0.056, 0.075, 0.46, 0, 0.02, -0.05, MATS.gunmetal);
        add(VM.gun, 0.052, 0.062, 0.24, 0, 0.02, -0.32, w.wood ? MATS.wood : MATS.polymer);
        add(VM.gun, 0.046, 0.088, 0.24, 0, -0.01, 0.24, w.wood ? MATS.wood : MATS.polymer);
        add(VM.gun, 0.022, 0.022, 0.24, 0, 0.03, -0.52, MATS.chrome);
        add(VM.slide, 0.015, 0.018, 0.09, 0.03, 0.032, -0.02, MATS.chrome);
        add(VM.mag, 0.034, 0.18, 0.055, 0, -0.10, -0.10, MATS.polymer, -0.22);
        add(VM.gun, 0.038, 0.11, 0.05, 0, -0.06, 0.09, MATS.polymer, 0.2);
        add(VM.gun, 0.036, 0.032, 0.07, 0, 0.072, -0.04, MATS.polymer);
        add(VM.gun, 0.005, 0.005, 0.005, 0, 0.075, -0.04, MATS.redDot);
    } else if (w.cat === 'sniper') {
        VM.muzzleFlash.position.z = -0.86;
        add(VM.gun, 0.062, 0.082, 0.56, 0, 0.02, -0.06, w.id === 'awp' ? MATS.oliveGun : MATS.gunmetal);
        add(VM.gun, 0.052, 0.095, 0.28, 0, -0.01, 0.28, w.id === 'awp' ? MATS.oliveGun : MATS.polymer);
        add(VM.gun, 0.024, 0.024, 0.48, 0, 0.04, -0.56, MATS.gunmetal);
        add(VM.gun, 0.042, 0.042, 0.28, 0, 0.096, -0.08, MATS.polymer);
        add(VM.slide, 0.018, 0.018, 0.06, 0.038, 0.04, 0.05, MATS.chrome);
        add(VM.mag, 0.034, 0.11, 0.06, 0, -0.08, -0.08, MATS.polymer);
    }
    if (accent) {
        add(VM.gun, 0.062, 0.01, 0.26, 0, 0.055, -0.08, accent);
    }
}

/** World-space muzzle position — tracers must originate here, not from the eye. */
export function muzzleWorldPosition(target) {
    if (!VM.muzzleFlash) return target.set(0, 0, 0);
    return VM.muzzleFlash.getWorldPosition(target);
}

export function triggerMuzzleFlash(intensity = 5.5) {
    if (!VM.muzzleFlash) return;
    VM.muzzleFlash.visible = true;
    VM.muzzleFlash.rotation.z = Math.random() * Math.PI;
    VM.muzzleLight.intensity = intensity;
}

export function hideMuzzleFlash() {
    if (!VM.muzzleFlash) return;
    VM.muzzleFlash.visible = false;
    VM.muzzleLight.intensity = 0;
}

export function disposeViewmodel() {
    clearModel();
    VM.root.traverse((c) => {
        if (c.isMesh) {
            c.geometry.dispose();
            if (c.material) c.material.dispose();
        }
    });
    VM._ready = false;
}
