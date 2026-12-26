/**
 * Arena construction + collision world.
 *
 * Key Phase-1 changes vs. the prototype:
 *  - `mapMeshes` is collected ONCE at build time (no scene.children.filter in
 *    the render loop or inside shoot()).
 *  - Rotated colliders (OBB) for sandbags, containers and angled props.
 *  - A proper height-field for ramps so characters hug slopes and grenades /
 *    casings bounce off ramps, crates and elevated walkways.
 *  - `clearanceAbove()` for standing up from a crouch, `ceiling` aware.
 *  - Every mesh, geometry, material and texture owned here is disposed by
 *    `World.clear()`.
 */

import * as THREE from 'three';
import { disposeObject3D } from '../core/utils.js';

function MATS_RUBBER_FALLBACK(MATS) {
    return MATS.rubber || new THREE.MeshStandardMaterial({ color: 0x0d0f11, roughness: 0.95 });
}

function makeAABB(cx, cz, hx, hz, minY, maxY) {
    return { minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz, minY, maxY };
}

function makeOBB(cx, cz, hx, hz, minY, maxY, rotY) {
    return {
        obb: true, cx, cz, hx, hz, minY, maxY, rotY,
        cos: Math.cos(rotY), sin: Math.sin(rotY),
        // axis-aligned bounds used by the minimap / broad phase
        minX: cx - (Math.abs(Math.cos(rotY)) * hx + Math.abs(Math.sin(rotY)) * hz),
        maxX: cx + (Math.abs(Math.cos(rotY)) * hx + Math.abs(Math.sin(rotY)) * hz),
        minZ: cz - (Math.abs(Math.sin(rotY)) * hx + Math.abs(Math.cos(rotY)) * hz),
        maxZ: cz + (Math.abs(Math.sin(rotY)) * hx + Math.abs(Math.cos(rotY)) * hz)
    };
}

export const World = {
    scene: null,
    MATS: {},
    colliders: [],
    obbs: [],
    ramps: [],
    mapMeshes: [],
    shopZones: [],
    crates: [],
    lights: [],
    contactBlobs: [],
    barrels: [],
    awnings: [],
    props: [],
    dust: null,
    _owned: [],
    ARENA_HALF: 44,

    build(scene, MATS) {
        this.scene = scene;
        this.MATS = MATS;
        this.colliders.length = 0;
        this.obbs.length = 0;
        this.ramps.length = 0;
        this.mapMeshes.length = 0;
        this.shopZones.length = 0;
        this.crates.length = 0;
        this.lights.length = 0;
        this.contactBlobs.length = 0;
        this.barrels.length = 0;
        this.awnings.length = 0;
        this.props.length = 0;
        this._owned.length = 0;

        this._buildGround();
        this._buildPerimeter();
        this._buildArchway();
        this._buildWalkways();
        this._buildContainers();
        this._buildTruck();
        this._buildCover();
        this._buildTowers();
        this._buildAwningsAndRays();
        this._buildStoryProps();
        this._buildMesas();
        this._buildShopZones();
        this.spawnBarrels();
        this.buildDust();
    },

    /* ------------------------------------------------------------- */
    /* Registration helpers                                          */
    /* ------------------------------------------------------------- */
    _registerMesh(mesh, surface = 'stone') {
        mesh.userData.isMap = true;
        mesh.userData.surface = surface;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.mapMeshes.push(mesh);
        return mesh;
    },

    addBox(x, y, z, w, h, d, mat, surface = 'stone', collide = true) {
        const geo = new THREE.BoxGeometry(w, h, d);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, y + h / 2, z);
        this._registerMesh(mesh, surface);
        this.scene.add(mesh);
        this._owned.push(mesh);
        if (collide) this.colliders.push(makeAABB(x, z, w / 2, d / 2, y, y + h));
        return mesh;
    },

    /** Rotated box prop: visual mesh + OBB collider. */
    addRotatedBox(x, y, z, w, h, d, rotY, mat, surface = 'wood', collide = true) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.set(x, y + h / 2, z);
        mesh.rotation.y = rotY;
        this._registerMesh(mesh, surface);
        this.scene.add(mesh);
        this._owned.push(mesh);
        if (collide) this.obbs.push(makeOBB(x, z, w / 2, d / 2, y, y + h, rotY));
        return mesh;
    },

    addRamp(x, z, w, len, h, dir) {
        const diag = Math.hypot(len, h);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.35, diag), this.MATS.concrete);
        mesh.position.set(x, h / 2 - 0.1, z);
        mesh.rotation.x = dir === 'z+' ? -Math.atan2(h, len) : Math.atan2(h, len);
        this._registerMesh(mesh, 'concrete');
        this.scene.add(mesh);
        this._owned.push(mesh);
        this.ramps.push({
            minX: x - w / 2, maxX: x + w / 2,
            minZ: z - len / 2, maxZ: z + len / 2,
            yStart: dir === 'z+' ? 0 : h,
            yEnd: dir === 'z+' ? h : 0
        });
    },

    addContainer(x, z, rotY, mat) {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = rotY;
        const body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.7, 6.4), mat);
        body.position.y = 1.35;
        this._registerMesh(body, 'metal');
        g.add(body);
        this.scene.add(g);
        this._owned.push(g);
        this.obbs.push(makeOBB(x, z, 1.4, 3.2, 0, 2.7, rotY));
    },

    addSandbags(x, z, rotY = 0) {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = rotY;
        const bagGeo = new THREE.SphereGeometry(0.42, 8, 6);
        for (let row = 0; row < 2; row++) {
            for (let i = -2; i <= 2; i++) {
                const b = new THREE.Mesh(bagGeo, this.MATS.sandbag);
                b.scale.set(1.25, 0.65, 0.85);
                b.position.set(i * 0.72 + (row ? 0.3 : 0), 0.26 + row * 0.42, 0);
                this._registerMesh(b, 'sand');
                g.add(b);
            }
        }
        this.scene.add(g);
        this._owned.push(g);
        // Rotated bounds so the sandbag wall can be angled around corners.
        this.obbs.push(makeOBB(x, z, 1.9, 0.5, 0, 1.05, rotY));
    },

    addArmoredTruck(x, z) {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.0, 5.4), this.MATS.oliveGun);
        chassis.position.y = 0.95;
        this._registerMesh(chassis, 'metal');
        g.add(chassis);
        const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.95, 2.5), this.MATS.oliveGun);
        cab.position.set(0, 1.9, 0.2);
        this._registerMesh(cab, 'metal');
        g.add(cab);
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.9, roughness: 0.1 });
        const glass = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.6, 0.12), glassMat);
        glass.position.set(0, 1.9, -1.04);
        glass.rotation.x = -0.25;
        g.add(glass);
        const wGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 16);
        wGeo.rotateZ(Math.PI / 2);
        [[-1.3, 0.55, -1.7], [1.3, 0.55, -1.7], [-1.3, 0.55, 1.7], [1.3, 0.55, 1.7]].forEach(([wx, wy, wz]) => {
            const wh = new THREE.Mesh(wGeo, this.MATS.polymer);
            wh.position.set(wx, wy, wz);
            wh.castShadow = true;
            g.add(wh);
        });
        this.scene.add(g);
        this._owned.push(g);
        this.colliders.push(makeAABB(x, z, 1.5, 2.8, 0, 2.35));
    },

    /* ------------------------------------------------------------- */
    /* Map construction                                              */
    /* ------------------------------------------------------------- */
    _buildGround() {
        const ground = new THREE.Mesh(new THREE.PlaneGeometry(92, 92), this.MATS.ground);
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        this._registerMesh(ground, 'sand');
        ground.castShadow = false;
        this.scene.add(ground);
        this._owned.push(ground);
    },

    _buildPerimeter() {
        this.addBox(0, 0, -44, 90, 9, 2, this.MATS.wall, 'stone');
        this.addBox(0, 0, 44, 90, 9, 2, this.MATS.wall, 'stone');
        this.addBox(-44, 0, 0, 2, 9, 90, this.MATS.wall, 'stone');
        this.addBox(44, 0, 0, 2, 9, 90, this.MATS.wall, 'stone');
    },

    _buildArchway() {
        this.addBox(-8.5, 0, 0, 6.5, 6.2, 3, this.MATS.wall, 'stone');
        this.addBox(8.5, 0, 0, 6.5, 6.2, 3, this.MATS.wall, 'stone');
        this.addBox(0, 4.8, 0, 23.5, 1.5, 3.2, this.MATS.wall, 'stone');
        this.addBox(0, 6.3, 0, 24.5, 0.4, 3.6, this.MATS.concrete, 'concrete', false);
    },

    _buildWalkways() {
        // Elevated sniper walkways + ramps (both sides, mirrored).
        this.addBox(-30, 0, 0, 10, 3.0, 14, this.MATS.wall, 'stone');
        this.addRotatedBox(-25.5, 3.0, -3.5, 1.2, 1.2, 4, 0, this.MATS.crate, 'wood');
        this.addRotatedBox(-25.5, 3.0, 3.5, 1.2, 1.2, 4, 0, this.MATS.crate, 'wood');
        this.addRamp(-30, -11, 5.5, 8.5, 3.0, 'z+');
        this.addRamp(-30, 11, 5.5, 8.5, 3.0, 'z-');

        this.addBox(30, 0, 0, 10, 3.0, 14, this.MATS.wall, 'stone');
        this.addRotatedBox(25.5, 3.0, -3.5, 1.2, 1.2, 4, 0, this.MATS.crate, 'wood');
        this.addRotatedBox(25.5, 3.0, 3.5, 1.2, 1.2, 4, 0, this.MATS.crate, 'wood');
        this.addRamp(30, -11, 5.5, 8.5, 3.0, 'z+');
        this.addRamp(30, 11, 5.5, 8.5, 3.0, 'z-');
    },

    _buildContainers() {
        this.addContainer(-15, -18, 0.25, this.MATS.contRed);
        this.addContainer(15, 18, -0.25, this.MATS.contBlue);
        this.addContainer(17, -18, 0.0, this.MATS.contOlive);
    },

    _buildTruck() {
        this.addArmoredTruck(-16, 17);
    },

    _buildCover() {
        this.addBox(-11, 0, -27, 10, 3.8, 2, this.MATS.wall, 'stone');
        this.addBox(11, 0, -27, 10, 3.8, 2, this.MATS.wall, 'stone');
        this.addBox(-11, 0, 27, 10, 3.8, 2, this.MATS.wall, 'stone');
        this.addBox(11, 0, 27, 10, 3.8, 2, this.MATS.wall, 'stone');
        // Angled sandbag walls (OBB) instead of invisible axis-aligned boxes.
        this.addSandbags(0, -21, 0.18);
        this.addSandbags(0, 21, -0.18);
        this.addSandbags(-20, 6, Math.PI / 2.4);
        this.addSandbags(20, -6, -Math.PI / 2.4);
        // Wooden supply crates — destructible cover with replaceable colliders.
        this.addDestructibleCrate(0, 0, 14, 2.4, 2.2, 2.4, 0.12);
        this.addDestructibleCrate(-3, 0, -7, 2.2, 2.0, 2.2, -0.22);
        this.addDestructibleCrate(6, 0, 22, 1.6, 1.4, 1.6, 0.4);
        this.addDestructibleCrate(-8.5, 0, 22, 1.8, 1.8, 1.8, -0.3);
        this.addDestructibleCrate(9.5, 0, -12, 2.0, 1.9, 2.0, 0.25);
        this.addDestructibleCrate(-12, 0, -12, 1.5, 1.5, 1.5, 0.6);
    },

    _buildTowers() {
        this.addBox(-33, 0, -33, 7, 6.5, 7, this.MATS.wall, 'stone');
        this.addBox(33, 0, -33, 7, 6.5, 7, this.MATS.wall, 'stone');
        this.addBox(-33, 0, 33, 7, 6.5, 7, this.MATS.wall, 'stone');
        this.addBox(33, 0, 33, 7, 6.5, 7, this.MATS.wall, 'stone');

        const radarDish = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 0.3, 0.8, 16, 1, true), this.MATS.concrete);
        radarDish.position.set(33, 7.6, -33);
        radarDish.rotation.x = 0.5;
        this.scene.add(radarDish);
        this._owned.push(radarDish);
        this.radarDish = radarDish;

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 16, 8), this.MATS.gunmetal);
        pole.position.set(-33, 14, -33);
        this.scene.add(pole);
        this._owned.push(pole);

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
        beacon.position.set(-33, 22, -33);
        this.scene.add(beacon);
        this._owned.push(beacon);
        this.beaconLight = beacon;
    },

    _buildAwningsAndRays() {
        const addAwning = (x, y, z, col) => {
            const geo = new THREE.PlaneGeometry(7, 4, 8, 4);
            geo.rotateX(-Math.PI / 2);
            const mat = new THREE.MeshStandardMaterial({ color: col, side: THREE.DoubleSide, roughness: 0.9 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(x, y, z);
            this.scene.add(mesh);
            this._owned.push(mesh);
            this.awnings.push({ mesh, base: Float32Array.from(geo.attributes.position.array) });
        };
        addAwning(-15, 4.6, 0, 0xd97706);
        addAwning(15, 4.6, 0, 0x0284c7);

        // Stylised god rays.
        const rayMat = new THREE.MeshBasicMaterial({
            color: 0xffe4b5, transparent: true, opacity: 0.055, blending: THREE.AdditiveBlending,
            depthWrite: false, side: THREE.DoubleSide
        });
        const rayGeo = new THREE.PlaneGeometry(14, 34);
        [[-10, 12, -10], [8, 12, 6]].forEach(([rx, ry, rz]) => {
            const rm = new THREE.Mesh(rayGeo, rayMat);
            rm.position.set(rx, ry, rz);
            rm.rotation.set(0.35, 0.4, -0.45);
            this.scene.add(rm);
            this._owned.push(rm);
        });
    },

    _buildMesas() {
        const mesaMat = new THREE.MeshStandardMaterial({ color: 0xb68b60, roughness: 0.95 });
        const positions = [
            [-110, 18, -110, 50, 38], [115, 22, -95, 65, 46], [0, 15, -135, 90, 32],
            [120, 14, 100, 60, 30], [-120, 16, 95, 55, 34]
        ];
        for (const [mx, my, mz, r, h] of positions) {
            const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.65, r, h, 8), mesaMat);
            m.position.set(mx, my - 2, mz);
            this.scene.add(m);
            this._owned.push(m);
        }
    },

    _buildShopZones() {
        const makeZone = (x, z, col, team) => {
            const g = new THREE.Group();
            g.position.set(x, 0, z);
            const ringMat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
            const ring = new THREE.Mesh(new THREE.RingGeometry(6.0, 6.6, 48), ringMat);
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.08;
            g.add(ring);
            const cylMat = new THREE.MeshBasicMaterial({
                color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.16,
                blending: THREE.AdditiveBlending, depthWrite: false
            });
            const cyl = new THREE.Mesh(new THREE.CylinderGeometry(6.3, 6.3, 2.8, 36, 1, true), cylMat);
            cyl.position.y = 1.4;
            g.add(cyl);
            const light = new THREE.PointLight(col, 2.5, 14);
            light.position.y = 2;
            g.add(light);
            g.visible = false;
            this.scene.add(g);
            this._owned.push(g);
            this.shopZones.push({ x, z, r: 6.6, mesh: g, team });
        };
        makeZone(0, -35, 0x06b6d4, 'CT');
        makeZone(0, 35, 0xf59e0b, 'T');
    },

    /* ------------------------------------------------------------- */
    /* Destructible wooden crates                                    */
    /* ------------------------------------------------------------- */
    addDestructibleCrate(x, y, z, w, h, d, rotY = 0) {
        const group = new THREE.Group();
        group.position.set(x, y + h / 2, z);
        group.rotation.y = rotY;

        const bodyGeo = new THREE.BoxGeometry(w, h, d);
        const body = new THREE.Mesh(bodyGeo, this.MATS.crate);
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);

        // plank / bracket detailing for readability
        const bracketMat = this.MATS.paintedMetal;
        const bracketGeo = new THREE.BoxGeometry(w * 0.14, h * 1.02, d * 1.02);
        for (const sx of [-1, 1]) {
            const b = new THREE.Mesh(bracketGeo, bracketMat);
            b.position.x = sx * (w / 2 - w * 0.07);
            b.castShadow = true;
            group.add(b);
        }
        const stripeGeo = new THREE.BoxGeometry(w * 1.01, h * 0.06, d * 1.01);
        const stripe = new THREE.Mesh(stripeGeo, this.MATS.paintStripe);
        stripe.position.y = h * 0.28;
        group.add(stripe);

        this.scene.add(group);
        this._owned.push(group);

        const collider = makeOBB(x, z, w / 2, d / 2, y, y + h, rotY);
        this.obbs.push(collider);

        const crate = {
            group, body, collider, hp: 120, maxHp: 120, broken: false,
            geos: [bodyGeo, bracketGeo, stripeGeo],
            center: new THREE.Vector3(x, y + h / 2, z),
            size: { w, h, d }, rotY
        };
        for (const child of group.children) {
            child.userData.crate = crate;
            child.userData.surface = 'wood';
            child.userData.isMap = true;
            this.mapMeshes.push(child);
        }
        this.crates.push(crate);
        // contact shadow so crates read as grounded even without shadow maps
        this.contactBlob(x, z, Math.max(w, d) * 0.72, 0.5);
        return crate;
    },

    /** Apply damage to a crate; returns true when it shatters. */
    damageCrate(crate, dmg) {
        if (!crate || crate.broken) return false;
        crate.hp -= dmg;
        if (crate.hp > 0) return false;

        crate.broken = true;
        // remove collider
        const ci = this.obbs.indexOf(crate.collider);
        if (ci >= 0) this.obbs.splice(ci, 1);
        // remove raycast targets
        for (const child of crate.group.children) {
            const mi = this.mapMeshes.indexOf(child);
            if (mi >= 0) this.mapMeshes.splice(mi, 1);
        }
        this.scene.remove(crate.group);
        for (const g of crate.geos || []) g.dispose();
        crate.body = null;
        const gi = this._owned.indexOf(crate.group);
        if (gi >= 0) this._owned.splice(gi, 1);
        return true;
    },

    /** Contact shadow blob under a prop/character (shared texture). */
    contactBlob(x, z, radius = 0.8, opacity = 0.45) {
        if (!this._blobTex) {
            const c = document.createElement('canvas');
            c.width = c.height = 64;
            const ctx = c.getContext('2d');
            const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
            g.addColorStop(0, 'rgba(0,0,0,0.8)');
            g.addColorStop(0.5, 'rgba(0,0,0,0.35)');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 64, 64);
            this._blobTex = new THREE.CanvasTexture(c);
        }
        if (!this._blobMat) {
            this._blobMat = new THREE.MeshBasicMaterial({
                map: this._blobTex, transparent: true, depthWrite: false, color: 0x000000
            });
        }
        const mat = this._blobMat.clone();
        mat.opacity = opacity;
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(x, 0.012, z);
        mesh.renderOrder = 1;
        this.scene.add(mesh);
        this._owned.push(mesh);
        this.contactBlobs.push(mesh);
        return mesh;
    },

    /* ------------------------------------------------------------- */
    /* Environmental storytelling props                              */
    /* ------------------------------------------------------------- */
    _buildStoryProps() {
        this._buildSigns();
        this._buildTireStacks();
        this._buildBarriers();
        this._buildCables();
        this._buildLamps();
        this._buildRubble();
        this._buildGroundMarkings();
        this._buildPallets();
    },

    _signTexture(lines, accent) {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 128;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#f5c518';
        ctx.fillRect(0, 0, 256, 128);
        ctx.fillStyle = '#111';
        ctx.fillRect(6, 6, 244, 116);
        ctx.fillStyle = accent;
        ctx.fillRect(12, 12, 232, 104);
        ctx.fillStyle = '#0b0e12';
        ctx.font = 'bold 34px Vazirmatn, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lines[0], 128, 48);
        ctx.font = 'bold 16px monospace';
        ctx.fillText(lines[1], 128, 86);
        // grime
        for (let i = 0; i < 90; i++) {
            ctx.fillStyle = `rgba(30,22,10,${Math.random() * 0.25})`;
            ctx.fillRect(Math.random() * 256, Math.random() * 128, 4, 4);
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return tex;
    },

    _buildSigns() {
        const defs = [
            { x: -18, z: 26, ry: 0.3, t: ['منطقه ممنوعه', 'RESTRICTED AREA'], c: '#e2e8f0' },
            { x: 20, z: -26, ry: -0.5, t: ['خطر ایست', 'STOP / LIVE FIRE'], c: '#fca5a5' },
            { x: 27, z: 9, ry: -1.2, t: ['اسکله شماره ۹', 'DOCK 09'], c: '#a5b4fc' }
        ];
        for (const d of defs) {
            const tex = this._signTexture(d.t, d.c);
            const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.1 });
            const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.8), signMat);
            sign.position.set(d.x, 1.5, d.z);
            sign.rotation.y = d.ry;
            sign.castShadow = false;
            this.scene.add(sign);
            this._owned.push(sign);
            this.mapMeshes.push(sign);
            sign.userData.isMap = true;
            sign.userData.surface = 'metal';

            const frame = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.9, 0.06), this.MATS.paintedMetal);
            frame.position.set(d.x, 1.5, d.z);
            frame.rotation.y = d.ry;
            frame.translateZ(0.04);
            frame.castShadow = true;
            this.scene.add(frame);
            this._owned.push(frame);
            this.mapMeshes.push(frame);
            frame.userData.isMap = true;
            frame.userData.surface = 'metal';

            // posts
            for (const off of [-0.7, 0.7]) {
                const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.5, 6), this.MATS.paintedMetal);
                post.position.set(d.x + Math.cos(d.ry) * off, 0.75, d.z - Math.sin(d.ry) * off);
                post.castShadow = true;
                this.scene.add(post);
                this._owned.push(post);
            }
        }
    },

    _buildTireStacks() {
        const tireGeo = new THREE.TorusGeometry(0.42, 0.16, 8, 14);
        tireGeo.rotateX(Math.PI / 2);
        const positions = [
            { x: -22, z: 8, n: 4 }, { x: -22.6, z: 9.1, n: 3 }, { x: 22, z: -8, n: 4 },
            { x: 22.6, z: -9.1, n: 3 }, { x: 12, z: 26, n: 3 }
        ];
        let total = 0;
        for (const p of positions) total += p.n;
        const inst = new THREE.InstancedMesh(tireGeo, MATS_RUBBER_FALLBACK(this.MATS), total);
        inst.castShadow = true;
        inst.receiveShadow = true;
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        let idx = 0;
        for (const p of positions) {
            for (let i = 0; i < p.n; i++) {
                const jitter = (Math.random() - 0.5) * 0.06;
                m.compose(
                    new THREE.Vector3(p.x + jitter, 0.16 + i * 0.3, p.z + jitter),
                    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI),
                    new THREE.Vector3(1, 1, 1)
                );
                inst.setMatrixAt(idx++, m);
            }
            this.obbs.push(makeOBB(p.x, p.z, 0.55, 0.55, 0, 0.16 + p.n * 0.3, 0));
            this.contactBlob(p.x, p.z, 0.85, 0.4);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.scene.add(inst);
        this._owned.push(inst);
    },

    _buildBarriers() {
        const spots = [
            { x: -6, z: -14, ry: 0.15 }, { x: 7, z: 16, ry: -0.2 },
            { x: -19, z: -2, ry: 1.35 }, { x: 19, z: 3, ry: -1.4 }
        ];
        for (const sp of spots) {
            const h = 1.1;
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.6, h, 0.62), this.MATS.concrete);
            mesh.position.set(sp.x, h / 2, sp.z);
            mesh.rotation.y = sp.ry;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.isMap = true;
            mesh.userData.surface = 'concrete';
            this.scene.add(mesh);
            this._owned.push(mesh);
            this.mapMeshes.push(mesh);
            this.obbs.push(makeOBB(sp.x, sp.z, 1.3, 0.31, 0, h, sp.ry));
            // hazard stripe
            const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.62, 0.16, 0.64), this.MATS.paintStripe);
            stripe.position.set(sp.x, h * 0.72, sp.z);
            stripe.rotation.y = sp.ry;
            this.scene.add(stripe);
            this._owned.push(stripe);
            this.contactBlob(sp.x, sp.z, 1.2, 0.35);
        }
    },

    _buildCables() {
        const defs = [
            [[-33, 8.4, -33], [-16, 6.6, -18], [-5, 8.2, -30], [8, 7.4, -34]],
            [[33, 8.6, 33], [18, 6.8, 20], [4, 8.0, 31], [-9, 7.2, 34]],
            [[-33, 9.2, 33], [-14, 7.0, 18], [2, 8.8, 28], [16, 7.6, 34]]
        ];
        for (const pts of defs) {
            const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
            const geo = new THREE.TubeGeometry(curve, 24, 0.035, 5, false);
            const mesh = new THREE.Mesh(geo, this.MATS.cable);
            mesh.castShadow = false;
            this.scene.add(mesh);
            this._owned.push(mesh);
        }
    },

    _buildLamps() {
        // Only the first two fixtures carry a real point light (perf budget);
        // the rest read as lit lamps through their emissive lens.
        const spots = [[-20, -30, true], [20, 30, true], [-30, 20, false], [30, -20, false]];
        for (const [x, z, lit] of spots) {
            const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 6.2, 7), this.MATS.gunmetal);
            pole.position.set(x, 3.1, z);
            pole.castShadow = true;
            this.scene.add(pole);
            this._owned.push(pole);

            const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6), this.MATS.gunmetal);
            arm.rotation.z = Math.PI / 2;
            arm.position.set(x + 0.55, 6.15, z);
            this.scene.add(arm);
            this._owned.push(arm);

            const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.3), this.MATS.gunmetal);
            head.position.set(x + 1.05, 6.05, z);
            this.scene.add(head);
            this._owned.push(head);

            const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.24), this.MATS.lampWarm);
            lens.rotation.x = Math.PI / 2;
            lens.position.set(x + 1.05, 5.96, z);
            this.scene.add(lens);
            this._owned.push(lens);

            if (lit) {
                const light = new THREE.PointLight(0xffcf8a, 16, 16, 1.8);
                light.position.set(x + 1.05, 5.8, z);
                light.castShadow = false;
                this.scene.add(light);
                this._owned.push(light);
                this.lights.push(light);
            }
        }
    },

    _buildRubble() {
        const geo = new THREE.IcosahedronGeometry(0.22, 0);
        const count = 40;
        const inst = new THREE.InstancedMesh(geo, this.MATS.concrete, count);
        inst.castShadow = true;
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const s = new THREE.Vector3();
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = 12 + Math.random() * 28;
            const x = Math.cos(angle) * dist;
            const z = Math.sin(angle) * dist;
            s.set(0.6 + Math.random() * 1.4, 0.4 + Math.random(), 0.6 + Math.random() * 1.4);
            m.compose(
                new THREE.Vector3(x, 0.05, z),
                q.setFromEuler(new THREE.Euler(Math.random(), Math.random(), Math.random())),
                s
            );
            inst.setMatrixAt(i, m);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.scene.add(inst);
        this._owned.push(inst);
    },

    _buildGroundMarkings() {
        const c = document.createElement('canvas');
        c.width = 512;
        c.height = 512;
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, 512, 512);
        ctx.strokeStyle = 'rgba(240,230,200,0.55)';
        ctx.lineWidth = 10;
        if (ctx.setLineDash) ctx.setLineDash([46, 30]);
        ctx.beginPath();
        ctx.arc(256, 256, 210, 0, Math.PI * 1.7);
        ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        // arrow
        ctx.fillStyle = 'rgba(240,230,200,0.5)';
        ctx.beginPath();
        ctx.moveTo(256, 120);
        ctx.lineTo(300, 190);
        ctx.lineTo(212, 190);
        ctx.closePath();
        ctx.fill();
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(76, 76), mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = 0.011;
        mesh.renderOrder = 1;
        this.scene.add(mesh);
        this._owned.push(mesh);
    },

    _buildPallets() {
        const spots = [[-18, 12, 0.3], [18, -12, -0.4], [4, -20, 0.9]];
        const plankGeo = new THREE.BoxGeometry(1.1, 0.06, 0.16);
        for (const [x, z, ry] of spots) {
            const g = new THREE.Group();
            g.position.set(x, 0, z);
            g.rotation.y = ry;
            for (let i = 0; i < 4; i++) {
                const plank = new THREE.Mesh(plankGeo, this.MATS.crate);
                plank.position.set(0, 0.12, -0.45 + i * 0.3);
                plank.castShadow = true;
                plank.receiveShadow = true;
                g.add(plank);
            }
            for (const off of [-0.45, 0, 0.45]) {
                const rail = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 0.1), this.MATS.crate);
                rail.position.set(0, 0.05, off);
                rail.castShadow = true;
                g.add(rail);
            }
            this.scene.add(g);
            this._owned.push(g);
            this.contactBlob(x, z, 0.8, 0.32);
        }
    },

    spawnBarrels() {
        // Reuse geometry + materials; never rebuild per match.
        if (!this._barrelGeo) {
            this._barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.25, 14);
            this._stripeGeo = new THREE.CylinderGeometry(0.43, 0.43, 0.22, 14);
            this._stripeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
        }
        for (const b of this.barrels) this.scene.remove(b.mesh);
        this.barrels.length = 0;
        const pts = [[-8, -10], [8, 10], [-14, 14], [14, -14], [0, -14]];
        for (const [x, z] of pts) {
            const mesh = new THREE.Mesh(this._barrelGeo, this.MATS.barrelRed);
            mesh.position.set(x, 0.625, z);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            const stripe = new THREE.Mesh(this._stripeGeo, this._stripeMat);
            mesh.add(stripe);
            const obj = { mesh, hp: 35, alive: true };
            mesh.userData.barrel = obj;
            mesh.userData.surface = 'metal';
            this.scene.add(mesh);
            this.barrels.push(obj);
        }
    },

    buildDust() {
        if (this.dust) return;
        const count = 500;
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            pos[i * 3] = (Math.random() - 0.5) * 86;
            pos[i * 3 + 1] = Math.random() * 16 + 0.5;
            pos[i * 3 + 2] = (Math.random() - 0.5) * 86;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const mat = new THREE.PointsMaterial({
            color: 0xffecc7, size: 0.15, transparent: true, opacity: 0.5, depthWrite: false
        });
        this.dust = new THREE.Points(geo, mat);
        this.scene.add(this.dust);
    },

    /* ------------------------------------------------------------- */
    /* Collision queries                                             */
    /* ------------------------------------------------------------- */

    /** Local-space test for a rotated collider. */
    _insideOBB(o, x, z, rad) {
        const dx = x - o.cx;
        const dz = z - o.cz;
        const lx = dx * o.cos - dz * o.sin;
        const lz = dx * o.sin + dz * o.cos;
        return Math.abs(lx) < o.hx + rad && Math.abs(lz) < o.hz + rad;
    },

    _rampHeight(r, x, z) {
        const t = (z - r.minZ) / (r.maxZ - r.minZ);
        return r.yStart + (r.yEnd - r.yStart) * t;
    },

    /** Highest walkable surface under (x,z) that the actor can step onto. */
    getGroundY(x, z, curY) {
        let h = 0;
        for (const r of this.ramps) {
            if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
                const ry = this._rampHeight(r, x, z);
                if (ry <= curY + 0.9) h = Math.max(h, ry);
            }
        }
        const step = 0.65;
        for (const c of this.colliders) {
            if (x >= c.minX - 0.35 && x <= c.maxX + 0.35 && z >= c.minZ - 0.35 && z <= c.maxZ + 0.35 && c.maxY <= curY + step) {
                h = Math.max(h, c.maxY);
            }
        }
        for (const o of this.obbs) {
            if (this._insideOBB(o, x, z, 0.35) && o.maxY <= curY + step) h = Math.max(h, o.maxY);
        }
        return h;
    },

    /** Height of the *solid* geometry at this point (for projectiles). */
    surfaceAt(x, z, y) {
        let h = 0;
        for (const r of this.ramps) {
            if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
                h = Math.max(h, this._rampHeight(r, x, z));
            }
        }
        for (const c of this.colliders) {
            if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && c.maxY <= y + 0.05) {
                h = Math.max(h, c.maxY);
            }
        }
        for (const o of this.obbs) {
            if (this._insideOBB(o, x, z, 0) && o.maxY <= y + 0.05) h = Math.max(h, o.maxY);
        }
        return h;
    },

    /** Smallest free vertical gap above `feetY` at (x,z); Infinity if clear. */
    clearanceAbove(x, z, feetY, rad = 0.35) {
        let gap = Infinity;
        const headY = feetY + 1.85;
        for (const c of this.colliders) {
            if (x + rad > c.minX && x - rad < c.maxX && z + rad > c.minZ && z - rad < c.maxZ) {
                if (c.minY >= feetY - 0.05 && c.minY < headY) gap = Math.min(gap, c.minY - feetY);
            }
        }
        for (const o of this.obbs) {
            if (this._insideOBB(o, x, z, rad) && o.minY >= feetY - 0.05 && o.minY < headY) {
                gap = Math.min(gap, o.minY - feetY);
            }
        }
        return gap;
    },

    blocked(x, z, feetY, rad = 0.45) {
        const half = this.ARENA_HALF - 1.5;
        if (x < -half || x > half || z < -half || z > half) return true;
        const lo = feetY + 0.65;
        const hi = feetY + 1.6;
        for (const c of this.colliders) {
            if (lo < c.maxY && hi > c.minY && x + rad > c.minX && x - rad < c.maxX && z + rad > c.minZ && z - rad < c.maxZ) return true;
        }
        for (const o of this.obbs) {
            if (lo < o.maxY && hi > o.minY && this._insideOBB(o, x, z, rad)) return true;
        }
        return false;
    },

    /** Axis-separated slide movement (keeps wall sliding smooth). */
    moveSlide(pos, dx, dz, feetY, rad = 0.45) {
        let hit = false;
        if (!this.blocked(pos.x + dx, pos.z, feetY, rad)) pos.x += dx;
        else hit = true;
        if (!this.blocked(pos.x, pos.z + dz, feetY, rad)) pos.z += dz;
        else hit = true;
        return hit;
    },

    /**
     * Resolve a small dynamic sphere (grenade, casing) against the world.
     * Bounces off walls, ramps, crates and walkways using the surface normal.
     */
    resolveSphere(pos, vel, radius = 0.1, restitution = 0.45) {
        let hit = false;

        // Ground / elevated surfaces.
        const floor = this.surfaceAt(pos.x, pos.z, pos.y + 0.02);
        if (pos.y - radius < floor) {
            pos.y = floor + radius;
            if (vel.y < 0) {
                vel.y = -vel.y * restitution;
                vel.x *= 0.72;
                vel.z *= 0.72;
                if (Math.abs(vel.y) < 0.6) vel.y = 0;
                hit = true;
            }
        }

        // Ramps: reflect along the slope normal.
        for (const r of this.ramps) {
            if (pos.x >= r.minX && pos.x <= r.maxX && pos.z >= r.minZ && pos.z <= r.maxZ) {
                const sy = this._rampHeight(r, pos.x, pos.z);
                if (pos.y - radius < sy + 0.02) {
                    const slope = (r.yEnd - r.yStart) / (r.maxZ - r.minZ);
                    const inv = 1 / Math.hypot(1, slope);
                    const nx = 0, ny = inv, nz = -slope * inv;
                    const dot = vel.x * nx + vel.y * ny + vel.z * nz;
                    if (dot < 0) {
                        vel.x -= (1 + restitution) * dot * nx;
                        vel.y -= (1 + restitution) * dot * ny;
                        vel.z -= (1 + restitution) * dot * nz;
                        pos.y = sy + radius;
                        hit = true;
                    }
                }
            }
        }

        // Vertical walls (AABB) — push out along the shallowest axis.
        for (const c of this.colliders) {
            if (pos.y - radius > c.maxY || pos.y + radius < c.minY) continue;
            if (pos.x + radius <= c.minX || pos.x - radius >= c.maxX) continue;
            if (pos.z + radius <= c.minZ || pos.z - radius >= c.maxZ) continue;
            const penL = pos.x + radius - c.minX;
            const penR = c.maxX - (pos.x - radius);
            const penB = pos.z + radius - c.minZ;
            const penF = c.maxZ - (pos.z - radius);
            const minPen = Math.min(penL, penR, penB, penF);
            if (minPen === penL) { pos.x = c.minX - radius; if (vel.x > 0) vel.x = -vel.x * restitution; }
            else if (minPen === penR) { pos.x = c.maxX + radius; if (vel.x < 0) vel.x = -vel.x * restitution; }
            else if (minPen === penB) { pos.z = c.minZ - radius; if (vel.z > 0) vel.z = -vel.z * restitution; }
            else { pos.z = c.maxZ + radius; if (vel.z < 0) vel.z = -vel.z * restitution; }
            hit = true;
        }

        // Rotated props (OBB).
        for (const o of this.obbs) {
            if (pos.y - radius > o.maxY || pos.y + radius < o.minY) continue;
            const dx = pos.x - o.cx;
            const dz = pos.z - o.cz;
            const lx = dx * o.cos - dz * o.sin;
            const lz = dx * o.sin + dz * o.cos;
            const ex = o.hx + radius;
            const ez = o.hz + radius;
            if (Math.abs(lx) >= ex || Math.abs(lz) >= ez) continue;
            const penX = ex - Math.abs(lx);
            const penZ = ez - Math.abs(lz);
            let nlx = 0, nlz = 0;
            if (penX < penZ) nlx = Math.sign(lx) || 1;
            else nlz = Math.sign(lz) || 1;
            // back to world space
            const wnx = nlx * o.cos + nlz * o.sin;
            const wnz = -nlx * o.sin + nlz * o.cos;
            const push = Math.min(penX, penZ);
            pos.x += wnx * push;
            pos.z += wnz * push;
            const dot = vel.x * wnx + vel.z * wnz;
            if (dot < 0) {
                vel.x -= (1 + restitution) * dot * wnx;
                vel.z -= (1 + restitution) * dot * wnz;
            }
            hit = true;
        }
        return hit;
    },

    /** Distance from a point to the closest wall — used for cover decisions. */
    nearestColliderDistance(x, z, maxDist = 12) {
        let best = maxDist;
        for (const c of this.colliders) {
            const dx = Math.max(c.minX - x, 0, x - c.maxX);
            const dz = Math.max(c.minZ - z, 0, z - c.maxZ);
            const d = Math.hypot(dx, dz);
            if (d < best) best = d;
        }
        for (const o of this.obbs) {
            const dx = Math.max(o.minX - x, 0, x - o.maxX);
            const dz = Math.max(o.minZ - z, 0, z - o.maxZ);
            const d = Math.hypot(dx, dz);
            if (d < best) best = d;
        }
        return best;
    },

    /* ------------------------------------------------------------- */
    /* Per-frame ambience                                            */
    /* ------------------------------------------------------------- */
    updateAmbience(dt, sec) {
        if (this.radarDish) this.radarDish.rotation.y += dt * 0.8;
        if (this.beaconLight) this.beaconLight.visible = Math.floor(sec * 2) % 2 === 0;
        if (this.dust && this.dust.visible) this.dust.rotation.y += dt * 0.02;
        for (const a of this.awnings) {
            const pos = a.mesh.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                pos.setY(i, a.base[i * 3 + 1] + Math.sin(sec * 2.5 + pos.getX(i) * 0.7) * 0.12);
            }
            pos.needsUpdate = true;
        }
    },

    clear() {
        for (const mesh of this._owned) disposeObject3D(mesh);
        this._owned.length = 0;
        this.mapMeshes.length = 0;
        this.colliders.length = 0;
        this.obbs.length = 0;
        this.ramps.length = 0;
        this.shopZones.length = 0;
        this.crates.length = 0;
        this.lights.length = 0;
        this.contactBlobs.length = 0;
        this.barrels.length = 0;
        this.awnings.length = 0;
        if (this._blobMat) { this._blobMat.dispose(); this._blobMat = null; }
        if (this._blobTex) { this._blobTex.dispose(); this._blobTex = null; }
        this.dust = null;
        this.radarDish = null;
        this.beaconLight = null;
    }
};
