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
import { disposeTexture, disposeMaterial, disposeObject3D } from '../core/utils.js';
import { MATS } from './materials.js';

/* ------------------------------------------------------------------ */
/* Shared geometry cache                                              */
/* ------------------------------------------------------------------ */
const GEO_CACHE = new Map();

function box(w, h, d) {
    const key = `b${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = GEO_CACHE.get(key);
    if (!g) {
        g = new THREE.BoxGeometry(w, h, d);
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
export function createCharacterRig(armorCol, visorCol, scale = 1, label = null, labelCol = '#fff', hasLaser = false, cls = 'trooper') {
    const kit = CLASS_KIT[cls] || CLASS_KIT.trooper;
    const root = new THREE.Group();

    // Per-instance materials (tint for flashes, fade on death).
    const aMat = new THREE.MeshStandardMaterial({ color: armorCol, roughness: 0.68, metalness: 0.22 });
    const dMat = new THREE.MeshStandardMaterial({ color: 0x1b232e, roughness: 0.9, metalness: 0.08 });
    const vMat = visorMaterial(visorCol);
    const owned = [aMat, dMat];

    const pelvis = new THREE.Group();
    pelvis.position.y = 0.92;
    root.add(pelvis);

    const mesh = (geo, mat, x, y, z, parent = pelvis) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.castShadow = true;
        m.receiveShadow = false;
        parent.add(m);
        return m;
    };

    /* ---------------- torso ---------------- */
    const torso = mesh(box(0.56, 0.6, 0.3), aMat, 0, 0.34, 0);
    torso.userData.part = 'body';

    // abdomen / belt
    mesh(box(0.48, 0.18, 0.28), dMat, 0, 0.03, 0).userData.part = 'body';
    const belt = mesh(box(0.5, 0.07, 0.3), SHARED.strap, 0, 0.0, 0);
    belt.userData.part = 'body';
    mesh(sphere(0.045, 8), SHARED.metal, 0.16, 0.0, -0.16);  // belt buckle detail

    if (kit.chestPlate) {
        const vest = mesh(box(0.6, 0.4, 0.36), dMat, 0, 0.38, 0);
        vest.userData.part = 'body';
        // magazine pouches
        for (let i = -1; i <= 1; i++) {
            mesh(box(0.11, 0.13, 0.07), SHARED.strap, i * 0.14, 0.26, -0.19);
        }
        const plate = mesh(box(0.34, 0.26, 0.05), SHARED.plate, 0, 0.42, -0.2);
        plate.userData.part = 'body';
    } else {
        // webbing straps only
        mesh(box(0.66, 0.07, 0.34), SHARED.strap, 0, 0.5, 0);
        mesh(box(0.07, 0.42, 0.34), SHARED.strap, 0.2, 0.34, 0);
        mesh(box(0.07, 0.42, 0.34), SHARED.strap, -0.2, 0.34, 0);
    }

    // emissive ID strip
    const strip = mesh(box(0.3, 0.05, 0.02), vMat, 0, 0.2, -0.19);
    strip.userData.part = 'body';

    /* ---------------- head ---------------- */
    const headGrp = new THREE.Group();
    headGrp.position.y = 0.76;
    pelvis.add(headGrp);

    const head = mesh(box(0.32, 0.34, 0.32), dMat, 0, 0, 0, headGrp);
    head.userData.part = 'head';
    headGrp.userData.part = 'head';

    if (kit.helmet === 'combat') {
        const h = mesh(box(0.38, 0.2, 0.4), aMat, 0, 0.14, 0, headGrp);
        h.userData.part = 'head';
        // NVG mount + side rails
        mesh(box(0.1, 0.08, 0.1), SHARED.metal, 0, 0.2, -0.2, headGrp);
        mesh(cyl(0.03, 0.03, 0.14, 8), SHARED.metal, 0.19, 0.1, 0, headGrp).rotation.z = Math.PI / 2;
    } else if (kit.helmet === 'heavy' || kit.helmet === 'juggernaut') {
        const h = mesh(box(0.46, 0.26, 0.46), aMat, 0, 0.15, 0, headGrp);
        h.userData.part = 'head';
        // face shield + glowing slit (weak spot)
        mesh(box(0.36, 0.14, 0.04), SHARED.plate, 0, 0.02, -0.19, headGrp);
        const slit = mesh(box(0.28, 0.045, 0.02), vMat, 0, 0.03, -0.21, headGrp);
        slit.userData.part = 'head';
        slit.userData.weakSpot = true;
        if (kit.helmet === 'juggernaut') {
            mesh(box(0.16, 0.1, 0.06), vMat, 0, 0.24, -0.2, headGrp);
        }
    } else if (kit.helmet === 'boonie') {
        mesh(cyl(0.26, 0.3, 0.09, 12), aMat, 0, 0.16, 0, headGrp);
        mesh(cyl(0.17, 0.18, 0.14, 12), aMat, 0, 0.22, 0, headGrp);
    } else if (kit.helmet === 'spec') {
        const h = mesh(sphere(0.21, 12), aMat, 0, 0.11, 0, headGrp);
        h.scale.set(1, 0.85, 1.05);
        h.userData.part = 'head';
    }
    if (kit.hood) {
        const hood = mesh(sphere(0.235, 10), dMat, 0, 0.03, 0.02, headGrp);
        hood.scale.set(1.05, 1.15, 1.15);
        hood.userData.part = 'head';
    }
    if (kit.visor === 'bar' || kit.visor === 'visor') {
        const v = mesh(box(0.3, 0.09, 0.05), vMat, 0, 0.02, -0.17, headGrp);
        v.userData.part = 'head';
    } else if (kit.visor === 'goggles') {
        const v = mesh(box(0.3, 0.07, 0.06), vMat, 0, 0.06, -0.17, headGrp);
        v.userData.part = 'head';
    } else if (kit.visor === 'scope') {
        const v = mesh(cyl(0.045, 0.045, 0.12, 8), SHARED.metal, 0.12, 0.06, -0.17, headGrp);
        v.rotation.x = Math.PI / 2;
        v.userData.part = 'head';
        mesh(sphere(0.03, 8), vMat, 0.12, 0.06, -0.24, headGrp);
    }

    /* ---------------- shoulders / arms ---------------- */
    const makeArm = (side) => {
        const shoulder = new THREE.Group();
        shoulder.position.set(side * 0.35, 0.6, 0);
        pelvis.add(shoulder);

        if (kit.pauldron > 0) {
            const pad = mesh(box(0.2 + kit.pauldron, 0.14 + kit.pauldron * 0.5, 0.26 + kit.pauldron), aMat, side * 0.02, 0.02, 0, shoulder);
            pad.userData.part = 'body';
        }
        const upper = mesh(box(0.15, 0.3, 0.15), aMat, 0, -0.17, 0, shoulder);
        upper.userData.part = 'body';
        const elbow = new THREE.Group();
        elbow.position.y = -0.33;
        shoulder.add(elbow);
        const fore = mesh(box(0.13, 0.28, 0.13), dMat, 0, -0.14, 0, elbow);
        fore.userData.part = 'body';
        const hand = mesh(box(0.11, 0.12, 0.12), SHARED.strap, 0, -0.3, 0, elbow);
        hand.userData.part = 'body';

        if (kit.shield && side < 0) {
            const plate = mesh(box(0.09, 0.42, 0.34), SHARED.plate, -0.12, -0.12, 0, elbow);
            plate.userData.part = 'body';
            mesh(box(0.02, 0.1, 0.16), vMat, -0.17, -0.06, 0, elbow);
        }
        return { shoulder, elbow, hand };
    };
    const armL = makeArm(-1);
    const armR = makeArm(1);
    armR.shoulder.rotation.x = -1.15;
    armL.shoulder.rotation.x = -0.95;
    armL.elbow.rotation.x = 0.35;

    /* ---------------- weapon ---------------- */
    const weaponGrp = new THREE.Group();
    weaponGrp.position.set(0.24, 0.52, -0.3);
    pelvis.add(weaponGrp);
    buildCharacterWeapon(weaponGrp, kit.weapon, aMat);

    /* ---------------- legs ---------------- */
    const makeLeg = (side) => {
        const hip = new THREE.Group();
        hip.position.set(side * 0.15, -0.04, 0);
        pelvis.add(hip);
        const thigh = mesh(box(0.2, 0.42, 0.2), aMat, 0, -0.2, 0, hip);
        thigh.userData.part = 'body';
        if (kit.kneePads) mesh(box(0.19, 0.12, 0.1), SHARED.plate, 0, -0.38, -0.07, hip);
        const knee = new THREE.Group();
        knee.position.y = -0.42;
        hip.add(knee);
        const shin = mesh(box(0.17, 0.4, 0.17), dMat, 0, -0.2, 0, knee);
        shin.userData.part = 'body';
        const boot = mesh(box(0.19, 0.14, 0.28), SHARED.boot, 0, -0.42, -0.04, knee);
        boot.userData.part = 'body';
        return { hip, knee };
    };
    const legL = makeLeg(-1);
    const legR = makeLeg(1);

    /* ---------------- backpack ---------------- */
    let backpack = null;
    if (kit.backpack === 'small') {
        backpack = mesh(box(0.34, 0.34, 0.16), dMat, 0, 0.36, 0.22);
        backpack.userData.part = 'body';
        mesh(box(0.3, 0.05, 0.19), vMat, 0, 0.36, 0.23);
    } else if (kit.backpack === 'heavy') {
        backpack = mesh(box(0.46, 0.44, 0.24), aMat, 0, 0.34, 0.25);
        backpack.userData.part = 'body';
        mesh(cyl(0.09, 0.09, 0.12, 8), SHARED.metal, 0.16, 0.52, 0.26);
        if (kit.antenna) {
            const ant = mesh(cyl(0.012, 0.02, 0.7, 5), SHARED.metal, -0.2, 0.85, 0.28);
            ant.rotation.z = 0.12;
        }
    }

    /* ---------------- ghillie cloak (marksman) ---------------- */
    const cloakParts = [];
    if (kit.cloak) {
        for (let i = 0; i < 7; i++) {
            const strip = new THREE.Mesh(box(0.13, 0.5 + Math.random() * 0.3, 0.03), MATS.foliage);
            strip.position.set(-0.3 + i * 0.1, 0.2 - Math.random() * 0.1, 0.17 + Math.random() * 0.05);
            strip.rotation.z = (Math.random() - 0.5) * 0.4;
            strip.castShadow = true;
            pelvis.add(strip);
            cloakParts.push(strip);
        }
        const mantle = new THREE.Mesh(box(0.62, 0.2, 0.44), MATS.foliage);
        mantle.position.set(0, 0.6, 0.06);
        mantle.castShadow = true;
        pelvis.add(mantle);
        cloakParts.push(mantle);
    }

    /* ---------------- laser sights ---------------- */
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

    /* ---------------- overlays & shadow ---------------- */
    const shadow = blobSprite(0.55 * Math.max(0.85, scale), 0.5);
    root.add(shadow);

    if (label) root.add(createNameTag(label, labelCol));
    const hpBar = createHPBar();
    root.add(hpBar);

    root.scale.setScalar(scale);
    root.userData.rig = {
        cls, kit, pelvis, torso, headGrp, legL, legR, armL, armR, weaponGrp,
        backpack, cloakParts, laser, hpBar, shadow, aMat, dMat, vMat,
        baseCol: new THREE.Color(armorCol),
        owned,
        dead: false,
        fade: 1,
        rest: {
            pelvisY: pelvis.position.y,
            hipL: legL && legL.hip ? legL.hip.rotation.x : 0,
            hipR: legR && legR.hip ? legR.hip.rotation.x : 0,
            kneeL: legL && legL.knee ? legL.knee.rotation.x : 0,
            kneeR: legR && legR.knee ? legR.knee.rotation.x : 0,
            shoulderL: armL && armL.shoulder ? armL.shoulder.rotation.x : 0,
            shoulderR: armR && armR.shoulder ? armR.shoulder.rotation.x : 0,
            headX: headGrp.rotation.x,
            headZ: headGrp.rotation.z
        }
    };
    return root;
}

/**
 * Procedural third-person animation for a living combatant.
 * Drives the run cycle, weapon shouldering, head tracking, flinch and the
 * marksman ghillie flutter from a couple of scalars — no clips, no mixers.
 */
export function animateCharacter(rig, s) {
    if (!rig || rig.dead) return;
    const dt = s.dt || 0.016;
    const time = s.time || 0;
    const speed01 = THREE.MathUtils.clamp(s.speed01 ?? 0, 0, 1);
    const aim = THREE.MathUtils.clamp(s.aim ?? 0, 0, 1);
    const flinch = THREE.MathUtils.clamp(s.flinch ?? 0, 0, 1);
    const stride = 0.62 * speed01;
    const phase = s.phase || 0;
    const smooth = 1 - Math.pow(0.0001, dt);

    const target = (obj, key, value) => {
        obj[key] += (value - obj[key]) * smooth;
    };

    // --- legs: alternating stride, knee bend on the back swing ---------
    target(rig.legL.hip.rotation, 'x', Math.sin(phase) * stride);
    target(rig.legR.hip.rotation, 'x', -Math.sin(phase) * stride);
    target(rig.legL.knee.rotation, 'x', Math.max(0, -Math.sin(phase)) * 0.85 * speed01);
    target(rig.legR.knee.rotation, 'x', Math.max(0, Math.sin(phase)) * 0.85 * speed01);

    // --- pelvis: vertical bob + lateral weight shift -------------------
    rig.pelvis.position.y = 0.92 + Math.abs(Math.sin(phase)) * 0.055 * speed01
        - aim * 0.03 + flinch * 0.04;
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
function buildCharacterWeapon(parent, kind, aMat) {
    const add = (geo, mat, x, y, z, rx = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.x = rx;
        m.castShadow = true;
        parent.add(m);
        return m;
    };

    if (kind === 'smg') {
        add(box(0.07, 0.09, 0.34), SHARED.metal, 0, 0, -0.05);
        add(cyl(0.014, 0.014, 0.16, 8), SHARED.metal, 0, 0.01, -0.28).rotation.x = Math.PI / 2;
        add(box(0.045, 0.14, 0.05), aMat, 0, -0.1, 0.02);
    } else if (kind === 'rifle') {
        add(box(0.075, 0.1, 0.5), SHARED.metal, 0, 0, -0.08);
        add(box(0.06, 0.08, 0.16), aMat, 0, -0.01, 0.16);
        add(cyl(0.016, 0.016, 0.26, 8), SHARED.metal, 0, 0.01, -0.44).rotation.x = Math.PI / 2;
        add(box(0.05, 0.14, 0.06), aMat, 0, -0.11, 0.04);
        add(box(0.04, 0.05, 0.1), SHARED.metal, 0, 0.08, -0.06);
    } else if (kind === 'lmg') {
        add(box(0.1, 0.12, 0.58), SHARED.metal, 0, 0, -0.1);
        add(cyl(0.026, 0.026, 0.42, 10), SHARED.metal, 0, 0.01, -0.5).rotation.x = Math.PI / 2;
        add(cyl(0.09, 0.09, 0.12, 12), aMat, 0, -0.12, 0.02).rotation.z = Math.PI / 2;
        add(box(0.05, 0.2, 0.07), aMat, 0, -0.14, 0.06);
    } else if (kind === 'dmr') {
        add(box(0.07, 0.09, 0.62), SHARED.metal, 0, 0, -0.12);
        add(cyl(0.018, 0.018, 0.36, 8), SHARED.metal, 0, 0.01, -0.56).rotation.x = Math.PI / 2;
        const scope = add(cyl(0.035, 0.035, 0.26, 10), SHARED.metal, 0, 0.1, -0.1);
        scope.rotation.x = Math.PI / 2;
        scope.userData.scopeGlint = true;
        add(box(0.05, 0.13, 0.06), aMat, 0, -0.1, 0.06);
    }
}

/* ------------------------------------------------------------------ */
/* Death + disposal                                                   */
/* ------------------------------------------------------------------ */
/**
 * Directional death collapse.
 * @param {THREE.Group} root          rig root
 * @param {THREE.Vector3} direction  shot direction (world space, normalised)
 * @param {boolean} headshot          triggers the head-snap
 * @param {number} t                  0..1 progress
 */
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
    if (blobTexture) {
        blobTexture.dispose();
        blobTexture = null;
    }
}
