/**
 * First-person viewmodel — dual-pass, zero-clipping, fully procedural.
 *
 * The weapon lives in its own THREE.Scene rendered after the world with
 * renderer.clearDepth(), so it can never intersect walls no matter the FOV or
 * how close the player stands to geometry.
 *
 * Models are built from Box / Cylinder / Torus / Lathe / Tube / Extrude
 * geometry with chamfered receivers, rifled barrels, picatinny rails,
 * suppressors, trigger guards, iron sights, tritium dots and glass optics.
 * Upgrades (LVL 1→5) visibly evolve the optic (iron → red dot → holo),
 * add a compensator then suppressor, extend the magazine and finish the gun
 * with an emissive camo accent.
 */

import * as THREE from 'three';
import { MATS } from '../world/materials.js';
import { beveledBox } from '../world/geo.js';

/* parse/track helper — every geometry created here is disposed on rebuild */
const ownedGeo = [];
function track(geo) { ownedGeo.push(geo); return geo; }

function box(g, w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) {
    // small chamfer on every receiver part: catches the rim light like a real
    // machined surface instead of reading as a flat cardboard box
    const r = Math.min(0.006, Math.min(w, h, d) * 0.22);
    const m = new THREE.Mesh(track(beveledBox(w, h, d, r, 1)), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
}

function cyl(g, rt, rb, h, x, y, z, mat, rx = 0, rz = 0, seg = 12) {
    const m = new THREE.Mesh(track(new THREE.CylinderGeometry(rt, rb, h, seg)), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, rz);
    g.add(m);
    return m;
}

function torus(g, radius, tube_, x, y, z, mat, arc = Math.PI * 2, rx = 0) {
    const m = new THREE.Mesh(track(new THREE.TorusGeometry(radius, tube_, 8, 16, arc)), mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    g.add(m);
    return m;
}

function lathe(g, pts, x, y, z, mat, seg = 14) {
    const geo = track(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.x = Math.PI / 2;
    g.add(m);
    return m;
}

function extrude(g, w, h, depth, x, y, z, mat, rx = 0, ry = 0, rz = 0) {
    const shape = new THREE.Shape();
    const r = Math.min(w, h) * 0.28;
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2, -h / 2 + r);
    shape.lineTo(-w / 2, h / 2 - r);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2 + r, h / 2);
    shape.lineTo(w / 2 - r, h / 2);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2, h / 2 - r);
    shape.lineTo(w / 2, -h / 2 + r);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2 - r, -h / 2);
    const geo = track(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 1 }));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
}

function tube(g, points, radius, mat) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const geo = track(new THREE.TubeGeometry(curve, 14, radius, 6, false));
    const m = new THREE.Mesh(geo, mat);
    g.add(m);
    return m;
}

/* ------------------------------------------------------------------ */
/* Hands                                                              */
/* ------------------------------------------------------------------ */
function buildHand(isLeft) {
    const grp = new THREE.Group();
    const glove = new THREE.MeshStandardMaterial({ color: 0x151b23, roughness: 0.78, metalness: 0.08 });
    const skin = new THREE.MeshStandardMaterial({ color: 0x8d6247, roughness: 0.72, metalness: 0.02 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x232d3a, roughness: 0.9, metalness: 0.05 });
    const pad = new THREE.MeshStandardMaterial({ color: 0x2f3b4a, roughness: 0.6, metalness: 0.15 });

    const palmGeo = new THREE.BoxGeometry(0.055, 0.075, 0.085);
    const palm = new THREE.Mesh(palmGeo, glove);
    palm.castShadow = false;
    grp.add(palm);

    // knuckle pad
    const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.022, 0.06), pad);
    knuckle.position.set(0, 0.042, -0.006);
    grp.add(knuckle);

    // Four fingers, two phalanges each, curled around the grip.
    const fingerGeo = new THREE.BoxGeometry(0.014, 0.026, 0.02);
    const tipGeo = new THREE.BoxGeometry(0.012, 0.02, 0.016);
    const fingers = [];
    for (let i = 0; i < 4; i++) {
        const root = new THREE.Group();
        root.position.set(-0.021 + i * 0.014, -0.03, -0.03 + i * 0.004);
        const p1 = new THREE.Mesh(fingerGeo, glove);
        p1.position.y = -0.012;
        const knuckle2 = new THREE.Group();
        knuckle2.position.y = -0.026;
        knuckle2.rotation.x = -1.25;
        const p2 = new THREE.Mesh(tipGeo, glove);
        p2.position.z = -0.008;
        knuckle2.add(p2);
        root.add(p1, knuckle2);
        root.rotation.x = -0.55;
        grp.add(root);
        fingers.push({ root, knuckle: knuckle2 });
    }

    // Thumb
    const thumb = new THREE.Group();
    thumb.position.set(isLeft ? 0.03 : -0.03, -0.012, 0.012);
    const t1 = new THREE.Mesh(fingerGeo, glove);
    t1.position.y = -0.012;
    const tJoint = new THREE.Group();
    tJoint.position.y = -0.024;
    tJoint.rotation.x = -0.9;
    const t2 = new THREE.Mesh(tipGeo, glove);
    t2.position.z = -0.006;
    tJoint.add(t2);
    thumb.add(t1, tJoint);
    thumb.rotation.z = isLeft ? -0.5 : 0.5;
    grp.add(thumb);

    // Wrist + forearm sleeve (armoured cuff + bare wrist)
    const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.032, 0.05, 10), skin);
    wrist.rotation.x = Math.PI / 2;
    wrist.position.z = 0.062;
    grp.add(wrist);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.055, 10), pad);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.z = 0.11;
    grp.add(cuff);

    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.062, 0.32, 10), sleeve);
    arm.rotation.x = Math.PI / 2;
    arm.position.z = 0.28;
    grp.add(arm);

    const elbowPatch = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.05), pad);
    elbowPatch.position.set(0, -0.02, 0.19);
    grp.add(elbowPatch);

    grp.userData.parts = { palm, fingers, thumb, tJoint, arm, cuff };
    return grp;
}

/* ------------------------------------------------------------------ */
/* Weapon detail kit                                                  */
/* ------------------------------------------------------------------ */
function picatinny(g, length, y, z, mat = MATS.gunmetal) {
    const base = box(g, 0.03, 0.012, length, 0, y, z, mat);
    const notches = [];
    const step = 0.022;
    const count = Math.max(2, Math.floor(length / step));
    for (let i = 0; i < count; i++) {
        notches.push({ z: z - length / 2 + i * step + step / 2 });
    }
    for (const n of notches) box(g, 0.034, 0.008, 0.008, 0, y + 0.008, n.z, mat);
    return base;
}

function ironSights(g, y, z, mat = MATS.gunmetal) {
    box(g, 0.012, 0.028, 0.01, 0, y + 0.02, z, mat);           // front post
    box(g, 0.03, 0.012, 0.012, 0, y + 0.012, z, mat);          // front base
    box(g, 0.006, 0.006, 0.006, 0, y + 0.036, z, MATS.tritium); // tritium dot
    box(g, 0.036, 0.014, 0.012, 0, y + 0.02, z + 0.34, mat);   // rear notch
    box(g, 0.008, 0.014, 0.014, -0.011, y + 0.021, z + 0.34, MATS.gunmetal);
    box(g, 0.008, 0.014, 0.014, 0.011, y + 0.021, z + 0.34, MATS.gunmetal);
}

function redDot(g, y, z) {
    box(g, 0.036, 0.016, 0.05, 0, y + 0.008, z, MATS.polymer);        // mount
    const body = cyl(g, 0.024, 0.024, 0.05, 0, y + 0.042, z, MATS.polymer, Math.PI / 2);
    body.material = MATS.polymer;
    cyl(g, 0.02, 0.02, 0.004, 0, y + 0.042, z - 0.027, MATS.opticGlass, Math.PI / 2);
    cyl(g, 0.02, 0.02, 0.004, 0, y + 0.042, z + 0.027, MATS.opticGlass, Math.PI / 2);
    const dot = box(g, 0.004, 0.004, 0.004, 0, y + 0.042, z - 0.02, MATS.redDot);
    dot.renderOrder = 4;
}

function holoSight(g, y, z) {
    box(g, 0.04, 0.018, 0.07, 0, y + 0.009, z, MATS.polymer);
    // hood
    box(g, 0.046, 0.006, 0.06, 0, y + 0.048, z, MATS.gunmetal);
    box(g, 0.006, 0.05, 0.06, -0.02, y + 0.024, z, MATS.gunmetal);
    box(g, 0.006, 0.05, 0.06, 0.02, y + 0.024, z, MATS.gunmetal);
    const glass = box(g, 0.03, 0.03, 0.002, 0, y + 0.024, z - 0.03, MATS.holoGlass);
    glass.renderOrder = 4;
    const reticle = box(g, 0.01, 0.0016, 0.0016, 0, y + 0.024, z - 0.031, MATS.redDot);
    reticle.renderOrder = 5;
    box(g, 0.0016, 0.008, 0.0016, 0, y + 0.024, z - 0.031, MATS.redDot).renderOrder = 5;
}

function scopeOptic(g, y, z, long = false) {
    const len = long ? 0.3 : 0.22;
    box(g, 0.02, 0.03, 0.02, 0, y + 0.014, z - len / 2 + 0.03, MATS.gunmetal);
    box(g, 0.02, 0.03, 0.02, 0, y + 0.014, z + len / 2 - 0.03, MATS.gunmetal);
    const body = cyl(g, 0.028, 0.028, len, 0, y + 0.04, z, MATS.gunmetal, Math.PI / 2, 0, 16);
    cyl(g, 0.034, 0.028, 0.04, 0, y + 0.04, z - len / 2 - 0.018, MATS.gunmetal, Math.PI / 2, 0, 16);
    cyl(g, 0.036, 0.03, 0.03, 0, y + 0.04, z + len / 2 + 0.014, MATS.polymer, Math.PI / 2, 0, 16);
    cyl(g, 0.03, 0.03, 0.003, 0, y + 0.04, z - len / 2 - 0.038, MATS.opticGlass, Math.PI / 2, 0, 16);
    box(g, 0.016, 0.012, 0.012, 0.03, y + 0.042, z + 0.02, MATS.gunmetal); // turret
    box(g, 0.012, 0.012, 0.016, 0, y + 0.072, z + 0.02, MATS.gunmetal);    // elevation
    void body;
    return len;
}

function suppressor(g, z, r = 0.026, len = 0.16) {
    const m = cyl(g, r, r * 0.96, len, 0, 0.02, z, MATS.polymer, Math.PI / 2, 0, 16);
    for (let i = 0; i < 4; i++) {
        cyl(g, r * 1.02, r * 1.02, 0.006, 0, 0.02, z - len / 2 + 0.02 + i * 0.035, MATS.gunmetal, Math.PI / 2, 0, 16);
    }
    cyl(g, r * 0.55, r * 0.55, 0.01, 0, 0.02, z - len / 2 - 0.004, MATS.gunmetal, Math.PI / 2, 0, 12);
    return m;
}

function compensator(g, z) {
    cyl(g, 0.024, 0.026, 0.07, 0, 0.02, z, MATS.gunmetal, Math.PI / 2, 0, 12);
    for (let i = 0; i < 3; i++) {
        box(g, 0.012, 0.028, 0.008, 0, 0.02, z - 0.02 + i * 0.018, MATS.gunmetal);
    }
}

/* ------------------------------------------------------------------ */
/* Main viewmodel object                                              */
/* ------------------------------------------------------------------ */
export const VM = {
    scene: null,
    camera: null,
    root: new THREE.Group(),
    gun: new THREE.Group(),
    slide: new THREE.Group(),
    mag: new THREE.Group(),
    muzzleFlash: null,
    muzzleSmoke: null,
    muzzleLight: null,
    muzzlePoint: null,
    hands: null,
    leftHand: null,
    rightHand: null,
    camera3d: null,
    _ready: false,
    currentId: null,
    currentCategory: null,
    _flashBoost: 0,

    init(mainCamera) {
        if (this._ready) return this;
        this.camera3d = mainCamera;

        // Dedicated scene + camera for the viewmodel (no depth from the world).
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(70, 1, 0.01, 8);
        this.scene.add(this.camera);

        this.camera.add(this.root);
        this.root.position.set(0.24, -0.22, -0.42);
        this.root.rotation.order = 'YXZ';
        this.root.add(this.gun);

        // Muzzle flash: layered star + cone + smoke puff.
        const flashGrp = new THREE.Group();
        const flashMat = new THREE.MeshBasicMaterial({
            color: 0xffd27d, transparent: true, opacity: 0.95,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
        });
        const starGeo = new THREE.PlaneGeometry(0.3, 0.08);
        for (let i = 0; i < 3; i++) {
            const p = new THREE.Mesh(starGeo, flashMat);
            p.rotation.z = (i * Math.PI) / 3;
            flashGrp.add(p);
        }
        const coneGeo = new THREE.ConeGeometry(0.055, 0.26, 10, 1, true);
        const cone = new THREE.Mesh(coneGeo, flashMat.clone());
        cone.rotation.x = Math.PI / 2;
        cone.position.z = -0.1;
        flashGrp.add(cone);
        const coreGeo = new THREE.SphereGeometry(0.03, 8, 6);
        const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff6d8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
        const core = new THREE.Mesh(coreGeo, coreMat);
        flashGrp.add(core);
        flashGrp.position.set(0, 0.03, -0.78);
        flashGrp.visible = false;
        this.gun.add(flashGrp);
        this.muzzleFlash = flashGrp;
        this._flashMats = [flashMat, cone.material, coreMat];

        this.muzzleLight = new THREE.PointLight(0xffa94d, 0, 3.5);
        this.muzzleLight.position.set(0, 0.06, -0.75);
        this.gun.add(this.muzzleLight);

        const smokeMat = new THREE.MeshBasicMaterial({ color: 0xd8d4cc, transparent: true, opacity: 0.22, depthWrite: false });
        const smoke = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), smokeMat);
        smoke.visible = false;
        this.gun.add(smoke);
        this.muzzleSmoke = smoke;

        this.muzzlePoint = new THREE.Object3D();
        this.muzzlePoint.position.set(0, 0.03, -0.8);
        this.gun.add(this.muzzlePoint);

        // Hands
        this.leftHand = buildHand(true);
        this.rightHand = buildHand(false);
        this.leftHand.visible = true;
        this.root.add(this.rightHand, this.leftHand);

        // Viewmodel lighting (independent of the world lighting).
        const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x2a2320, 1.15);
        const key = new THREE.DirectionalLight(0xfff0d8, 1.5);
        key.position.set(-0.6, 1, 0.8);
        const rim = new THREE.DirectionalLight(0x7dd3fc, 0.85);
        rim.position.set(0.9, 0.3, -0.8);
        this.scene.add(hemi, key, rim);
        this._vmHemi = hemi;
        this._vmKey = key;
        this._vmRim = rim;

        this._ready = true;
        return this;
    },

    /** Match the viewmodel camera to the world camera aspect + FOV. */
    syncCamera(fov, aspect) {
        if (!this.camera) return;
        const targetFov = THREE.MathUtils.clamp(fov * 0.92, 30, 120);
        if (Math.abs(this.camera.fov - targetFov) > 0.05 || Math.abs(this.camera.aspect - aspect) > 0.001) {
            this.camera.fov = targetFov;
            this.camera.aspect = aspect;
            this.camera.updateProjectionMatrix();
        }
    },

    /** World-space muzzle position (tracers, casings, smoke). */
    muzzleWorld(target) {
        if (!this.muzzlePoint) return target.set(0, 0, 0);
        this.muzzlePoint.getWorldPosition(target);
        return target;
    },

    flash(intensity = 5.5) {
        if (!this.muzzleFlash) return;
        this.muzzleFlash.visible = true;
        this.muzzleFlash.rotation.z = Math.random() * Math.PI;
        const s = 0.8 + Math.random() * 0.5;
        this.muzzleFlash.scale.set(s, s, s);
        this.muzzleLight.intensity = intensity;
        this._flashBoost = 1;
        if (this.muzzleSmoke) {
            this.muzzleSmoke.visible = true;
            this.muzzleSmoke.position.set((Math.random() - 0.5) * 0.03, 0.05, (this.muzzlePoint ? this.muzzlePoint.position.z : -0.8) + 0.03);
            this.muzzleSmoke.scale.setScalar(0.7);
            this.muzzleSmoke.material.opacity = 0.28;
        }
    },

    hideFlash() {
        if (!this.muzzleFlash) return;
        this.muzzleFlash.visible = false;
        this.muzzleLight.intensity = 0;
    }
};

/* ------------------------------------------------------------------ */
/* Weapon model building                                              */
/* ------------------------------------------------------------------ */
function clearModel() {
    const keep = new Set([VM.slide, VM.mag, VM.muzzleFlash, VM.muzzleLight, VM.muzzleSmoke, VM.muzzlePoint]);
    for (const child of [...VM.gun.children]) {
        if (keep.has(child)) continue;
        VM.gun.remove(child);
    }
    while (VM.slide.children.length) VM.slide.remove(VM.slide.children[0]);
    while (VM.mag.children.length) VM.mag.remove(VM.mag.children[0]);
    for (const geo of ownedGeo) geo.dispose();
    ownedGeo.length = 0;
}

function accentFor(level, skinAccent) {
    if (skinAccent !== null && skinAccent !== undefined) {
        return new THREE.MeshStandardMaterial({
            color: skinAccent, metalness: 0.9, roughness: 0.22,
            emissive: skinAccent, emissiveIntensity: 0.25
        });
    }
    if (level >= 5) return MATS.crimsonAccent;
    if (level >= 4) return MATS.cyanAccent;
    if (level >= 2) return MATS.goldAccent;
    return null;
}

/**
 * Build the visible weapon.
 * @param {object} WEAPONS catalogue
 * @param {string} id weapon id
 * @param {number} level upgrade level 1..5
 * @param {number|null} skinAccent equipped cosmetic tint
 */
export function buildWeaponModel(WEAPONS, id, level = 1, skinAccent = null) {
    if (!VM._ready) return;
    clearModel();
    VM.gun.add(VM.slide, VM.mag, VM.muzzleFlash, VM.muzzleLight, VM.muzzleSmoke, VM.muzzlePoint);
    VM.slide.position.set(0, 0, 0);
    VM.mag.position.set(0, 0, 0);
    VM.mag.rotation.set(0, 0, 0);
    VM.gun.rotation.z = 0;
    VM.currentId = id;

    const w = WEAPONS[id];
    if (!w) return;
    const accent = accentFor(level, skinAccent);
    VM.currentCategory = w.cat;
    const muzzleZ = { knife: -0.3, pistol: -0.26, smg: -0.5, rifle: -0.72, sniper: -0.95 }[w.cat] || -0.6;
    VM.muzzleFlash.position.set(0, 0.03, muzzleZ);
    VM.muzzlePoint.position.set(0, 0.03, muzzleZ - 0.02);
    VM.muzzleLight.position.set(0, 0.05, muzzleZ + 0.05);

    const g = VM.gun;
    const steel = MATS.gunSteel;
    const poly = MATS.polymer;
    const wood = MATS.woodFurniture;

    if (w.cat === 'knife') {
        buildKnife(g, w.id, accent);
        layoutHands('knife', w.cat);
        return;
    }

    if (w.cat === 'pistol') {
        // frame + slide + barrel
        const slideMat = w.chrome ? MATS.chrome : steel;
        box(g, 0.038, 0.03, 0.2, 0, -0.004, 0.01, poly);                        // frame
        box(g, 0.03, 0.052, 0.055, 0, -0.045, 0.045, poly, 0.22);               // grip
        box(g, 0.032, 0.05, 0.04, 0, -0.04, 0.05, MATS.rubber, 0.22);           // grip texture
        const slide = box(VM.slide, 0.042, 0.036, 0.215, 0, 0.026, 0.005, slideMat);
        box(VM.slide, 0.03, 0.006, 0.14, 0, 0.046, -0.01, steel);               // slide flat
        for (let i = 0; i < 4; i++) box(VM.slide, 0.043, 0.004, 0.008, 0, 0.03, 0.04 + i * 0.012, steel); // serrations
        cyl(g, 0.011, 0.011, 0.06, 0, 0.026, -0.13, MATS.chrome, Math.PI / 2, 0, 12); // barrel
        // trigger guard + trigger
        torus(g, 0.026, 0.005, 0, -0.045, 0.005, MATS.polymer, Math.PI * 1.25, Math.PI / 2);
        box(g, 0.006, 0.02, 0.006, 0, -0.04, 0.012, MATS.chrome, -0.25);
        // sights
        if (level >= 4) holoSight(VM.slide, 0.045, 0.004);
        else if (level >= 2) redDot(VM.slide, 0.045, 0.004);
        else { ironSights(VM.slide, 0.044, -0.06, steel); }
        // magazine
        box(VM.mag, 0.026, 0.085, 0.036, 0, -0.06, 0.045, steel, 0.22);
        if (level >= 3) box(VM.mag, 0.03, 0.05, 0.04, 0, -0.13, 0.06, steel, 0.22);
        // attachments
        if (level >= 5) suppressor(g, -0.2, 0.021, 0.13);
        else if (level >= 3) compensator(g, -0.16);
        if (w.silenced && level < 5) suppressor(g, -0.2, 0.02, 0.14);
        if (accent) box(g, 0.044, 0.006, 0.09, 0, 0.047, 0.02, accent);
        box(g, 0.005, 0.006, 0.005, 0, 0.05, -0.09, MATS.tritium);
        // under-barrel weapon light
        box(g, 0.02, 0.018, 0.05, 0, -0.03, -0.06, MATS.gunmetal);
        cyl(g, 0.011, 0.011, 0.01, 0, -0.03, -0.085, MATS.lampCool, Math.PI / 2, 0, 8);
        void slide;
        layoutHands('pistol', w.cat);
        return;
    }

    const isSniper = w.cat === 'sniper';
    const bodyLen = isSniper ? 0.56 : w.cat === 'smg' ? 0.38 : 0.46;
    const furniture = w.wood ? wood : poly;

    // Receiver with chamfer
    extrude(g, 0.058, 0.082, bodyLen, 0, 0.02, -0.06, steel);
    box(g, 0.062, 0.014, bodyLen * 0.9, 0, 0.06, -0.06, steel);        // top rail base
    picatinny(g, Math.min(0.26, bodyLen * 0.55), 0.074, -0.1);

    // Handguard with vent slots
    box(g, 0.05, 0.055, bodyLen * 0.55, 0, 0.008, -0.06 - bodyLen * 0.52, furniture);
    for (let i = 0; i < 4; i++) {
        box(g, 0.056, 0.008, 0.014, 0, 0.02, -0.1 - bodyLen * 0.52 - i * 0.03, MATS.polymer);
    }
    // Barrel (rifled look via stacked rings) + gas block
    const barrelLen = isSniper ? 0.5 : 0.3;
    cyl(g, isSniper ? 0.014 : 0.012, isSniper ? 0.016 : 0.014, barrelLen, 0, 0.028, -0.28 - barrelLen / 2, MATS.gunmetal, Math.PI / 2, 0, 14);
    for (let i = 0; i < 3; i++) {
        cyl(g, 0.017, 0.017, 0.008, 0, 0.028, -0.3 - barrelLen * (0.25 + i * 0.22), MATS.gunmetal, Math.PI / 2, 0, 12);
    }
    box(g, 0.03, 0.02, 0.03, 0, 0.05, -0.3 - barrelLen * 0.28, MATS.gunmetal);   // gas block

    // Muzzle device
    if (level >= 5) suppressor(g, -0.3 - barrelLen - 0.05, isSniper ? 0.03 : 0.025, 0.15);
    else if (level >= 3) compensator(g, -0.3 - barrelLen - 0.01);
    else {
        cyl(g, 0.02, 0.018, 0.05, 0, 0.028, -0.3 - barrelLen - 0.02, MATS.gunmetal, Math.PI / 2, 0, 12);
        box(g, 0.012, 0.036, 0.01, 0, 0.028, -0.3 - barrelLen - 0.03, MATS.gunmetal); // brake slot
    }

    // Pistol grip + trigger + guard
    extrude(g, 0.042, 0.12, 0.055, 0, -0.055, 0.075, MATS.polymer, 0.32);
    box(g, 0.045, 0.09, 0.02, 0, -0.055, 0.09, MATS.rubber, 0.32);
    torus(g, 0.03, 0.005, 0, -0.03, 0.0, MATS.gunmetal, Math.PI * 1.2, Math.PI / 2);
    box(g, 0.006, 0.022, 0.006, 0, -0.028, 0.012, MATS.chrome, -0.2);
    // trigger guard via tube for a curved look
    tube(g, [[0, -0.012, 0.03], [0.014, -0.045, 0.02], [0, -0.055, 0.0]], 0.0035, MATS.gunmetal);

    // Stock
    if (w.cat === 'rifle' || isSniper) {
        extrude(g, 0.05, 0.08, isSniper ? 0.24 : 0.2, 0, 0.005, 0.3, furniture, 0, 0, 0);
        box(g, 0.046, 0.032, 0.06, 0, 0.045, 0.26, MATS.rubber);   // cheek rest
        box(g, 0.052, 0.075, 0.02, 0, -0.005, 0.4, MATS.rubber);    // butt pad
    } else {
        box(g, 0.036, 0.05, 0.1, 0, 0.01, 0.26, MATS.polymer);      // collapsed stock
    }

    // Magazine (angled, ribs, extended at LVL3+)
    const magLen = 0.16 + (level >= 3 ? 0.05 : 0);
    box(VM.mag, 0.032, magLen, 0.05, 0, -0.085 - (level >= 3 ? 0.02 : 0), -0.02, w.wood ? wood : MATS.polymer, -0.28);
    for (let i = 0; i < 4; i++) {
        box(VM.mag, 0.034, 0.006, 0.052, 0, -0.05 - i * 0.035, -0.02 - i * 0.01, MATS.gunmetal, -0.28);
    }
    if (level >= 3) box(VM.mag, 0.03, 0.016, 0.056, 0, -0.085 - magLen / 2 - 0.01, -0.02 - magLen * 0.14, accent || MATS.gunmetal, -0.28);

    // Bolt / charging handle
    box(VM.slide, 0.014, 0.014, 0.07, 0.026, 0.04, 0.05, MATS.chrome);
    cyl(VM.slide, 0.008, 0.008, 0.03, 0.038, 0.04, 0.06, MATS.chrome, 0, Math.PI / 2, 8);

    // Optics by level
    if (isSniper) {
        scopeOptic(g, 0.075, -0.06, w.id === 'awp');
        box(g, 0.02, 0.012, 0.02, 0.03, 0.06, -0.02, MATS.gunmetal);
    } else if (level >= 4) holoSight(g, 0.078, -0.1);
    else if (level >= 2) redDot(g, 0.078, -0.1);
    else ironSights(g, 0.078, -0.2, MATS.gunmetal);

    // Underbarrel / rails / tac light at high level
    if (level >= 4) {
        box(g, 0.026, 0.026, 0.06, 0, -0.03, -0.3, MATS.polymer);
        cyl(g, 0.014, 0.016, 0.03, 0, -0.03, -0.33, MATS.chrome, Math.PI / 2, 0, 10);
    }
    if (level >= 5) {
        // laser module + emissive camo stripe
        box(g, 0.02, 0.02, 0.05, 0.032, 0.0, -0.16, MATS.gunmetal);
        box(g, 0.004, 0.004, 0.004, 0.032, 0.0, -0.19, MATS.redDot);
    }
    if (accent) {
        box(g, 0.062, 0.008, bodyLen * 0.7, 0, 0.062, -0.08, accent);
        box(g, 0.05, 0.006, 0.06, 0, -0.02, 0.16, accent);
    }

    // Sling loop
    torus(g, 0.012, 0.003, 0.03, -0.02, 0.24, MATS.metal, Math.PI * 1.4, Math.PI / 2);

    // --- tactical accessories: clamped weapon light + fabric sling ----
    box(g, 0.024, 0.022, 0.07, -0.033, 0.006, -0.3 - bodyLen * 0.12, MATS.gunmetal);
    cyl(g, 0.015, 0.015, 0.012, -0.033, 0.006, -0.34 - bodyLen * 0.12, MATS.lampCool, Math.PI / 2, 0, 10);
    box(g, 0.026, 0.03, 0.02, -0.033, 0.006, -0.26 - bodyLen * 0.12, MATS.gunmetal);  // mount
    box(g, 0.014, 0.006, 0.22, 0.028, -0.045, 0.16, MATS.cable, 0, 0.22, 0.1);        // rear sling run
    box(g, 0.014, 0.006, 0.2, -0.028, -0.02, -0.2, MATS.cable, 0, -0.18, -0.08);      // front sling run
    box(g, 0.058, 0.014, 0.02, 0, 0.0, -0.02, MATS.gunmetal);                         // magwell flare

    layoutHands(w.cat, w.cat);
}

function buildKnife(g, id, accent) {
    if (id === 'karambit') {
        extrude(g, 0.03, 0.035, 0.13, 0, -0.005, 0.06, MATS.polymer);
        const blade = extrude(g, 0.014, 0.045, 0.16, 0, -0.02, -0.09, MATS.chrome, 0.35);
        blade.scale.z = 1;
        box(g, 0.012, 0.03, 0.05, 0, -0.06, -0.14, MATS.chrome, 0.9);
        torus(g, 0.03, 0.006, 0, -0.05, 0.02, accent || MATS.gunmetal, Math.PI * 1.6, Math.PI / 2);
    } else if (id === 'butterfly') {
        extrude(g, 0.024, 0.03, 0.14, 0, -0.005, 0.05, accent || MATS.polymer);
        box(g, 0.012, 0.01, 0.14, -0.018, 0.008, 0.12, MATS.gunmetal);
        box(g, 0.012, 0.01, 0.14, 0.018, 0.008, 0.12, MATS.gunmetal);
        extrude(g, 0.01, 0.034, 0.24, 0, 0.004, -0.13, MATS.chrome);
        box(g, 0.004, 0.004, 0.004, 0, 0.024, -0.02, MATS.tritium);
    } else {
        extrude(g, 0.026, 0.032, 0.13, 0, -0.008, 0.06, MATS.rubber);
        box(g, 0.01, 0.006, 0.05, 0, 0.006, 0.06, MATS.gunmetal);
        extrude(g, 0.009, 0.036, 0.235, 0, 0.006, -0.12, MATS.chrome);
        box(g, 0.011, 0.008, 0.2, 0, 0.028, -0.13, MATS.paintedMetal);  // spine
        box(g, 0.004, 0.004, 0.004, 0, 0.008, 0.02, MATS.tritium);
    }
}

/* ------------------------------------------------------------------ */
/* Hand placement + animation                                         */
/* ------------------------------------------------------------------ */
function layoutHands(kind) {
    if (!VM.leftHand) return;
    const R = VM.rightHand;
    const L = VM.leftHand;

    if (kind === 'knife') {
        R.visible = true;
        L.visible = false;
        R.position.set(0.005, -0.075, 0.085);
        R.rotation.set(0.5, -0.08, 0);
        return;
    }
    L.visible = true;

    if (kind === 'pistol') {
        R.position.set(0.004, -0.075, 0.075);
        R.rotation.set(0.42, -0.05, 0);
        L.position.set(-0.028, -0.1, 0.05);
        L.rotation.set(0.5, 0.5, -0.25);
        VM._leftRest = L.position.clone();
        VM._leftRestRot = L.rotation.clone();
        return;
    }

    R.position.set(0.002, -0.08, 0.085);
    R.rotation.set(0.45, -0.04, 0);
    L.position.set(-0.012, -0.075, -0.3);
    L.rotation.set(0.42, 0.25, -0.55);
    VM._leftRest = L.position.clone();
    VM._leftRestRot = L.rotation.clone();
}

/**
 * Per-frame viewmodel animation (bob, sway, recoil, reload, inspect).
 * @param {object} s state snapshot from the engine
 */
export function animateViewmodel(s) {
    if (!VM._ready) return;
    const { ads, sprinting, crouch, recoilPos, swayX, swayY, landDip, equipAnim, inspectAnim,
        knifeAnim, bobX, bobY, reloading, reloadProgress, time, category } = s;
    // posture: prone tucks the weapon in and cants it, crouch hugs it slightly
    const proneK = s.prone ? 1 : 0;
    const crouchK = s.crouchAmount ? 1 : (crouch ? 1 : 0);

    const baseX = THREE.MathUtils.lerp(0.24, 0.0, ads) + proneK * 0.015 - crouchK * 0.008;
    const baseY = THREE.MathUtils.lerp(-0.22, -0.095, ads) - proneK * 0.075 - crouchK * 0.012;
    const baseZ = THREE.MathUtils.lerp(-0.42, -0.32, ads) + proneK * 0.085 - crouchK * 0.01;

    VM.root.position.set(
        baseX + bobX + swayX + Math.sin(time * 1.5) * 0.004 - Math.sin(knifeAnim * Math.PI) * 0.18 + (sprinting ? -0.08 : 0),
        baseY - bobY + swayY - landDip - equipAnim * 0.25 + Math.cos(time * 3) * 0.002 + (sprinting ? -0.04 : 0),
        baseZ + recoilPos - Math.sin(knifeAnim * Math.PI) * 0.22
    );
    VM.root.rotation.set(
        recoilPos * 1.4 + (sprinting ? 0.55 : 0) - equipAnim * 0.6 + proneK * 0.16 + crouchK * 0.03,
        (sprinting ? 0.65 : 0) + Math.sin(inspectAnim * Math.PI * 2) * 0.65 + Math.sin(knifeAnim * Math.PI) * 0.9 + proneK * 0.1,
        (crouch && !ads ? 0.18 : 0) + Math.sin(inspectAnim * Math.PI) * 0.5 + proneK * 0.22
    );

    // Slide reciprocation synced with visual recoil.
    VM.slide.position.z = recoilPos * 0.55;
    VM.gun.rotation.z = 0;

    // --- reload: magazine out, left hand follows it, then seats it -----
    if (reloading) {
        const p = THREE.MathUtils.clamp(reloadProgress, 0, 1);
        let magDrop = 0;
        if (p < 0.3) magDrop = -p / 0.3;
        else if (p < 0.55) magDrop = -1 + (p - 0.3) / 0.25 * 0.15;
        else magDrop = THREE.MathUtils.lerp(-0.85, 0, (p - 0.55) / 0.45);
        VM.mag.position.y = magDrop * 0.22;
        VM.mag.position.z = magDrop * -0.05;
        VM.mag.rotation.x = -magDrop * 0.5;
        VM.gun.rotation.z = Math.sin(p * Math.PI) * 0.42;
        // left hand rides the magazine
        const rest = VM._leftRest || new THREE.Vector3();
        VM.leftHand.position.set(rest.x + magDrop * 0.03, rest.y + magDrop * 0.2 - 0.03, rest.z + 0.06 + (1 - Math.abs(magDrop)) * 0.0);
        VM.leftHand.rotation.set(0.5 - magDrop * 0.5, 0.25, -0.55 + magDrop * 0.2);
        // right hand tilts the weapon during the chunky mag pull
        VM.rightHand.rotation.x = 0.45 + Math.sin(p * Math.PI) * 0.15;
    } else {
        VM.mag.position.y = 0;
        VM.mag.position.z = 0;
        VM.mag.rotation.x = 0;
        if (VM._leftRest) {
            VM.leftHand.position.lerp(VM._leftRest, 0.25);
            if (VM._leftRestRot) {
                VM.leftHand.rotation.x += (VM._leftRestRot.x - VM.leftHand.rotation.x) * 0.25;
                VM.leftHand.rotation.y += (VM._leftRestRot.y - VM.leftHand.rotation.y) * 0.25;
                VM.leftHand.rotation.z += (VM._leftRestRot.z - VM.leftHand.rotation.z) * 0.25;
            }
        }
        VM.rightHand.rotation.x += (0.45 - VM.rightHand.rotation.x) * 0.2;
    }

    // --- inspection (F): rotate the weapon and open the left palm ------
    if (inspectAnim > 0) {
        const t = Math.sin(inspectAnim * Math.PI);
        VM.gun.rotation.y = t * 0.9;
        VM.gun.rotation.x = t * 0.25;
        if (category !== 'knife') {
            VM.leftHand.position.y -= t * 0.05;
            VM.leftHand.rotation.z -= t * 0.5;
        }
    } else {
        VM.gun.rotation.y += (0 - VM.gun.rotation.y) * 0.18;
        VM.gun.rotation.x += (0 - VM.gun.rotation.x) * 0.18;
    }

    // --- muzzle flash decay + smoke drift ------------------------------
    if (VM._flashBoost > 0) {
        VM._flashBoost = Math.max(0, VM._flashBoost - s.dt * 22);
        const f = VM._flashBoost;
        for (const m of VM._flashMats || []) m.opacity = 0.15 + f * 0.8;
    }
    if (VM.muzzleSmoke && VM.muzzleSmoke.visible) {
        VM.muzzleSmoke.position.y += s.dt * 0.12;
        VM.muzzleSmoke.position.z -= s.dt * 0.05;
        VM.muzzleSmoke.scale.multiplyScalar(1 + s.dt * 1.8);
        VM.muzzleSmoke.material.opacity -= s.dt * 0.5;
        if (VM.muzzleSmoke.material.opacity <= 0.01) VM.muzzleSmoke.visible = false;
    }
}

/** Hide everything for the scoped view. */
export function setViewmodelVisible(visible) {
    if (VM.root) VM.root.visible = visible;
}

export function disposeViewmodel() {
    clearModel();
    VM.root.traverse((c) => {
        if (c.isMesh) {
            c.geometry.dispose();
            if (c.material) c.material.dispose();
        }
    });
    for (const m of VM._flashMats || []) m.dispose();
    if (VM.scene) {
        VM.scene.remove(VM.root);
    }
    VM._ready = false;
}
