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
        // Wooden supply crates (become destructible in Phase 2).
        this.addRotatedBox(0, 0, 14, 2.4, 2.2, 2.4, 0.12, this.MATS.crate, 'wood');
        this.addRotatedBox(-3, 0, -7, 2.2, 2.0, 2.2, -0.22, this.MATS.crate, 'wood');
        this.addRotatedBox(6, 0, 22, 1.6, 1.4, 1.6, 0.4, this.MATS.crate, 'wood');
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
        this.barrels.length = 0;
        this.awnings.length = 0;
        this.dust = null;
        this.radarDish = null;
        this.beaconLight = null;
    }
};
