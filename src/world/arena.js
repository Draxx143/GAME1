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
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
    beveledBox, roughen, rockGeometry, ruinedWall, duneGeometry,
    barrelGeometry, sandbagGeometry, plankGeometry, mulberry32
} from './geo.js';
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
        this._buildDetail();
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

    /**
     * Chamfered + noise-displaced geometry for structural boxes.
     * Straight 90-degree box edges are the biggest "toy render" tell, so every
     * wall / floor / block in the map goes through here.
     */
    _structuralGeo(w, h, d, surface, seedBase) {
        const smallest = Math.min(w, h, d);
        const radius = Math.max(0.02, Math.min(0.07, smallest * 0.16));
        const base = beveledBox(w, h, d, radius, 2);
        const seed = Math.floor(Math.abs(seedBase) * 13.7) % 9973 + 1;
        if (surface === 'stone') return roughen(base, Math.min(0.035, smallest * 0.05), 1.15, seed);
        if (surface === 'concrete') return roughen(base, Math.min(0.022, smallest * 0.03), 1.7, seed);
        if (surface === 'wood') return roughen(base, Math.min(0.012, smallest * 0.02), 3.1, seed);
        if (surface === 'metal') return roughen(base, 0.006, 4.0, seed);
        return base;
    },

    addBox(x, y, z, w, h, d, mat, surface = 'stone', collide = true) {
        const geo = this._structuralGeo(w, h, d, surface, x * 3.1 + z * 1.7);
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
        const mesh = new THREE.Mesh(this._structuralGeo(w, h, d, surface, x + z * 2.3), mat);
        mesh.position.set(x, y + h / 2, z);
        mesh.rotation.y = rotY;
        this._registerMesh(mesh, surface);
        this.scene.add(mesh);
        this._owned.push(mesh);
        if (collide) this.obbs.push(makeOBB(x, z, w / 2, d / 2, y, y + h, rotY));
        return mesh;
    },

    /** Broken-topped wall: jagged silhouette instead of a clean rectangle. */
    addRuin(x, z, w, h, d, rotY, mat, surface = 'stone') {
        const geo = ruinedWall(w, h, d, Math.floor((x * 3 + z * 7) % 97) + 3);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, 0, z);
        mesh.rotation.y = rotY;
        this._registerMesh(mesh, surface);
        this.scene.add(mesh);
        this._owned.push(mesh);
        this.obbs.push(makeOBB(x, z, w / 2, d / 2, 0, h * 0.96, rotY));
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
        const body = new THREE.Mesh(beveledBox(2.8, 2.7, 6.4, 0.045, 2), mat);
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
        const bagGeo = sandbagGeometry(0.42, 3);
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
        // --- 1. far desert shell: real dunes, no seam at the horizon -----
        const shellGeo = duneGeometry(200, 72, 3.4, 21);
        const shell = new THREE.Mesh(shellGeo, this.MATS.sand);
        shell.position.y = -0.06;
        shell.receiveShadow = true;
        shell.castShadow = false;
        this.scene.add(shell);
        this._owned.push(shell);

        // --- 2. play surface: subdivided, gently uneven, vertex-tinted ---
        const geo = new THREE.PlaneGeometry(94, 94, 72, 72);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        const rand = mulberry32(99);
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            // mirror-flat floors read as cheap; a couple of centimetres of
            // relief plus large-scale tint variation fixes that without
            // touching the collision plane.
            const ripple = Math.sin(x * 0.42 + Math.cos(z * 0.31) * 2.1) * 0.011 +
                Math.sin(z * 0.57 + x * 0.13) * 0.009;
            pos.setY(i, ripple);
            // central concrete apron -> sanded edges
            const d = Math.max(Math.abs(x), Math.abs(z));
            const concrete = 1 - Math.min(1, Math.max(0, (d - 12) / 16));
            const tint = 0.82 + concrete * 0.14 + (rand() - 0.5) * 0.06;
            colors[i * 3] = tint * (0.98 + concrete * 0.02);
            colors[i * 3 + 1] = tint * (0.97 + concrete * 0.03);
            colors[i * 3 + 2] = tint * (0.95 + concrete * 0.06);
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geo.computeVertexNormals();

        const mat = this.MATS.ground.clone();
        mat.vertexColors = true;
        mat.needsUpdate = true;
        this._groundMat = mat;
        const ground = new THREE.Mesh(geo, mat);
        ground.position.y = 0.0;
        ground.receiveShadow = true;
        this._registerMesh(ground, 'sand');
        ground.castShadow = false;
        this.scene.add(ground);
        this._owned.push(ground);

        // --- 3. sand drifts piled against the perimeter walls -----------
        const driftGeo = roughen(new THREE.SphereGeometry(1, 12, 8), 0.12, 1.1, 5);
        const drifts = [];
        const driftSpots = [
            [-40, -30, 5.5, 1.1], [-40, -10, 4.2, 0.9], [-40, 12, 6.0, 1.2], [-40, 32, 4.6, 1.0],
            [40, -34, 5.0, 1.0], [40, -12, 4.4, 0.85], [40, 10, 5.8, 1.15], [40, 30, 4.8, 1.0],
            [-24, -40, 6.2, 1.25], [4, -40, 5.4, 1.05], [28, -40, 5.0, 1.0],
            [-28, 40, 5.6, 1.1], [0, 40, 6.4, 1.3], [26, 40, 4.8, 0.95]
        ];
        for (const [x, z, sx, sy] of driftSpots) {
            drifts.push({ x, y: -0.25 * sy, z, ry: Math.random() * Math.PI, sx, sy: sy * 0.55, sz: sx * 0.7 });
        }
        this._instanced(driftGeo, this.MATS.sand, drifts, 'sand', false);

        // --- 4. dry grass + shrubs at the edges -------------------------
        this._buildVegetation();

        // --- 5. puddles / oil pools that catch the sky -------------------
        const puddles = [[-13.5, 15.2, 1.9], [16.2, -16.4, 1.5], [-27, 4.5, 1.3], [9.5, 24.5, 1.1]];
        for (const [x, z, r] of puddles) {
            const puddle = new THREE.Mesh(new THREE.CircleGeometry(r, 20), this.MATS.puddle);
            puddle.rotation.x = -Math.PI / 2;
            puddle.position.set(x, 0.018, z);
            puddle.renderOrder = 1;
            this.scene.add(puddle);
            this._owned.push(puddle);
        }
    },

    /** Dry grass tufts (instanced billboards) + low desert shrubs. */
    _buildVegetation() {
        const tuftGeo = mergeGeometries([
            new THREE.PlaneGeometry(0.85, 0.7).translate(0, 0.35, 0).toNonIndexed(),
            new THREE.PlaneGeometry(0.85, 0.7).rotateY(Math.PI / 2).translate(0, 0.35, 0).toNonIndexed(),
            new THREE.PlaneGeometry(0.85, 0.7).rotateY(Math.PI / 4).translate(0, 0.35, 0).toNonIndexed()
        ], false);
        const rand = mulberry32(17);
        const tufts = [];
        for (let i = 0; i < 220; i++) {
            const a = rand() * Math.PI * 2;
            const r = 20 + rand() * 21;
            tufts.push({
                x: Math.cos(a) * r, y: 0, z: Math.sin(a) * r,
                ry: rand() * Math.PI, sx: 0.7 + rand() * 0.9, sy: 0.6 + rand() * 0.9, sz: 0.7 + rand() * 0.9
            });
        }
        // a few clumps inside the yard so it is not only at the edges
        for (let i = 0; i < 26; i++) {
            tufts.push({
                x: (rand() - 0.5) * 60, y: 0, z: (rand() - 0.5) * 60,
                ry: rand() * Math.PI, sx: 0.6 + rand() * 0.5, sy: 0.5 + rand() * 0.5, sz: 0.6 + rand() * 0.5
            });
        }
        this._instanced(tuftGeo, this.MATS.dryGrass, tufts, 'sand', false);

        const shrubGeo = rockGeometry(0.55, 1, 23);
        const shrubs = [];
        for (let i = 0; i < 34; i++) {
            const a = rand() * Math.PI * 2;
            const r = 24 + rand() * 17;
            shrubs.push({
                x: Math.cos(a) * r, y: 0.12, z: Math.sin(a) * r,
                ry: rand() * Math.PI,
                sx: 0.6 + rand() * 0.8, sy: 0.4 + rand() * 0.5, sz: 0.6 + rand() * 0.8
            });
        }
        this._instanced(shrubGeo, this.MATS.shrub, shrubs, 'sand', false);
    },

    _buildPerimeter() {
        // Each wall is one merged mesh built from dozens of uneven panels,
        // pilasters and a coping course — a 90 m long perfect rectangle is the
        // fastest way to make a map look like placeholder geometry.
        const walls = [
            { axis: 'x', line: -44, x: 0, z: -44, ry: 0 },
            { axis: 'x', line: 44, x: 0, z: 44, ry: Math.PI },
            { axis: 'z', line: -44, x: -44, z: 0, ry: Math.PI / 2 },
            { axis: 'z', line: 44, x: 44, z: 0, ry: -Math.PI / 2 }
        ];
        const rand = mulberry32(303);
        for (const wall of walls) {
            const parts = [];
            const plaster = [];
            const len = 90;
            const seg = 7.5;
            const n = Math.round(len / seg);
            let cursor = -len / 2;
            for (let i = 0; i < n; i++) {
                const w = len / n;
                const h = 7.6 + rand() * 1.9;
                const depth = 1.9 + rand() * 0.5;
                const x = cursor + w / 2;
                // rotate into the wall's local frame
                const px = wall.axis === 'x' ? x : 0;
                const pz = wall.axis === 'x' ? 0 : x;
                parts.push({ w: wall.axis === 'x' ? w + 0.06 : depth, h, d: wall.axis === 'x' ? depth : w + 0.06, x: px, y: h / 2, z: pz });
                // pilaster every other segment
                if (i % 2 === 0) {
                    parts.push({
                        w: wall.axis === 'x' ? 0.55 : depth + 0.35,
                        h: h + 0.25,
                        d: wall.axis === 'x' ? depth + 0.35 : 0.55,
                        x: px, y: (h + 0.25) / 2, z: pz
                    });
                }
                // coping course + occasional broken notch
                parts.push({
                    w: wall.axis === 'x' ? w + 0.1 : depth + 0.2,
                    h: 0.32,
                    d: wall.axis === 'x' ? depth + 0.2 : w + 0.1,
                    x: px, y: h + 0.14, z: pz
                });
                if (rand() < 0.3) {
                    parts.push({
                        w: wall.axis === 'x' ? 0.9 + rand() : depth + 0.1,
                        h: 0.5 + rand() * 0.6,
                        d: wall.axis === 'x' ? depth + 0.1 : 0.9 + rand(),
                        x: px + (wall.axis === 'x' ? 0 : 0.4),
                        y: h + 0.3, z: pz + (wall.axis === 'x' ? 0.4 : 0)
                    });
                }
                // exposed plaster / brick patches
                if (rand() < 0.45) {
                    plaster.push({
                        w: wall.axis === 'x' ? w * 0.55 : 0.06,
                        h: 1.2 + rand() * 1.8,
                        d: wall.axis === 'x' ? 0.06 : w * 0.55,
                        x: px + (wall.axis === 'x' ? (rand() - 0.5) * w * 0.3 : depth / 2 + 0.02),
                        y: 0.9 + rand() * 2.2,
                        z: pz + (wall.axis === 'x' ? depth / 2 + 0.02 : (rand() - 0.5) * w * 0.3)
                    });
                }
                cursor += w;
            }
            const wallMesh = this._staticParts(parts, this.MATS.wall, 'stone');
            wallMesh.position.set(wall.x, 0, wall.z);
            wallMesh.rotation.y = wall.ry;
            const patchMesh = this._staticParts(plaster, this.MATS.plaster, 'stone');
            patchMesh.position.set(wall.x, 0, wall.z);
            patchMesh.rotation.y = wall.ry;

            // gameplay collider stays a single clean slab
            if (wall.axis === 'x') {
                this.colliders.push(makeAABB(0, wall.line, 45, 1.15, 0, 9.4));
            } else {
                this.colliders.push(makeAABB(wall.line, 0, 1.15, 45, 0, 9.4));
            }
        }

        // weathered stencils on the perimeter wall
        this._buildWallStencils();
    },

    /** Faded unit stencils / warning paint breaking up the wall run. */
    _buildWallStencils() {
        const tex = this._signTexture(['منطقه نظامی', 'MILITARY ZONE'], '#e2e8f0');
        const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0.05, transparent: true, opacity: 0.85 });
        const spots = [
            { x: -14, z: -42.9, ry: 0 }, { x: 16, z: -42.9, ry: 0 },
            { x: -42.9, z: -18, ry: Math.PI / 2 }, { x: 42.9, z: 20, ry: -Math.PI / 2 },
            { x: 2, z: 42.9, ry: Math.PI }
        ];
        for (const sp of spots) {
            const m = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 2.6), mat);
            m.position.set(sp.x, 2.6, sp.z);
            m.rotation.y = sp.ry;
            this.scene.add(m);
            this._owned.push(m);
        }
    },

    _buildArchway() {
        this.addBox(-8.5, 0, 0, 6.5, 6.2, 3, this.MATS.wall, 'stone');
        this.addBox(8.5, 0, 0, 6.5, 6.2, 3, this.MATS.wall, 'stone');
        this.addBox(0, 4.8, 0, 23.5, 1.5, 3.2, this.MATS.wall, 'stone');
        this.addBox(0, 6.3, 0, 24.5, 0.4, 3.6, this.MATS.concrete, 'concrete', false);

        // --- checkpoint dressing: booth, barrier arm, lamps, signage ----
        const booth = this.addBox(14.2, 0, 2.2, 3.0, 2.9, 3.0, this.MATS.plaster, 'stone');
        this._staticParts([
            { w: 3.5, h: 0.22, d: 3.5, x: 0, y: 3.0, z: 0 },
            { w: 3.2, h: 0.5, d: 3.2, x: 0, y: 3.35, z: 0 }
        ], this.MATS.concrete, 'concrete').position.set(14.2, 0, 2.2);
        // window opening (dark glass + frame)
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.85), new THREE.MeshStandardMaterial({
            color: 0x0c1a22, metalness: 0.9, roughness: 0.12, envMapIntensity: 1.8
        }));
        glass.position.set(12.68, 1.75, 2.2);
        glass.rotation.y = -Math.PI / 2;
        this.scene.add(glass);
        this._owned.push(glass);
        this._staticParts([
            { w: 0.06, h: 0.1, d: 1.4, x: 12.66, y: 2.26, z: 2.2 },
            { w: 0.06, h: 0.1, d: 1.4, x: 12.66, y: 1.24, z: 2.2 },
            { w: 0.06, h: 1.1, d: 0.08, x: 12.66, y: 1.75, z: 1.52 },
            { w: 0.06, h: 1.1, d: 0.08, x: 12.66, y: 1.75, z: 2.88 }
        ], this.MATS.gunmetal, 'metal');
        // doorway + step
        this._staticParts([
            { w: 0.12, h: 2.1, d: 1.0, x: 15.72, y: 1.05, z: 2.2 },
            { w: 3.2, h: 0.14, d: 3.2, x: 0, y: 0.02, z: 0 }
        ], this.MATS.concrete, 'concrete').position.set(0, 0, 0);

        // raised barrier arm (striped) beside the booth
        const arm = new THREE.Group();
        arm.position.set(11.9, 1.35, 3.9);
        arm.rotation.z = -1.15;
        const stripeTex = this._barrierTexture();
        const armMesh = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.18, 0.18), new THREE.MeshStandardMaterial({
            map: stripeTex, roughness: 0.6, metalness: 0.2
        }));
        armMesh.position.x = 3.2;
        arm.add(armMesh);
        this.scene.add(arm);
        this._owned.push(arm);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.35, 10), this.MATS.paintedMetal);
        post.position.set(11.9, 0.67, 3.9);
        this.scene.add(post);
        this._owned.push(post);

        // hanging work lamp under the lintel
        const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 5), this.MATS.cable);
        cord.position.set(-2, 4.5, 0.6);
        this.scene.add(cord);
        this._owned.push(cord);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), this.MATS.lampWarm);
        bulb.position.set(-2, 4.1, 0.6);
        this.scene.add(bulb);
        this._owned.push(bulb);
        const bulbLight = new THREE.PointLight(0xffd08a, 6, 9, 2);
        bulbLight.position.set(-2, 4.0, 0.6);
        this.scene.add(bulbLight);
        this._owned.push(bulbLight);

        // signage over the passage
        const signTex = this._signTexture(['پاسگاه مرزی', 'CHECKPOINT 09'], '#fca5a5');
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.5), new THREE.MeshStandardMaterial({
            map: signTex, roughness: 0.85, metalness: 0.05
        }));
        sign.position.set(0, 5.8, 1.62);
        this.scene.add(sign);
        this._owned.push(sign);
    },

    _barrierTexture() {
        if (this._barrierTex) return this._barrierTex;
        this._barrierTex = this._detailCanvas(256, (ctx, s) => {
            ctx.fillStyle = '#e5e7eb';
            ctx.fillRect(0, 0, s, s);
            ctx.fillStyle = '#b91c1c';
            for (let i = -s; i < s * 2; i += 44) {
                ctx.save();
                ctx.translate(i, 0);
                ctx.rotate(0.42);
                ctx.fillRect(0, -40, 22, 200);
                ctx.restore();
            }
            for (let i = 0; i < 120; i++) {
                ctx.fillStyle = `rgba(30,25,20,${Math.random() * 0.16})`;
                ctx.fillRect(Math.random() * s, Math.random() * s, 5, 4);
            }
        });
        this._barrierTex.wrapS = this._barrierTex.wrapT = THREE.RepeatWrapping;
        this._barrierTex.repeat.set(2, 1);
        return this._barrierTex;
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
        this.addRuin(-11, -27, 10, 3.8, 1.9, 0, this.MATS.wall, 'stone');
        this.addRuin(11, -27, 10, 3.6, 1.9, 0, this.MATS.wall, 'stone');
        this.addRuin(-11, 27, 10, 3.7, 1.9, 0, this.MATS.wall, 'stone');
        this.addRuin(11, 27, 10, 3.9, 1.9, 0, this.MATS.wall, 'stone');
        // buttresses + rubble skirts so the walls do not float as clean slabs
        for (const [x, z] of [[-15.4, -27], [15.4, -27], [-15.4, 27], [15.4, 27]]) {
            this._staticParts([
                { w: 0.7, h: 3.4, d: 2.3, x: 0, y: 1.7, z: 0 },
                { w: 1.0, h: 0.5, d: 2.6, x: 0, y: 3.5, z: 0 }
            ], this.MATS.wall, 'stone').position.set(x, 0, z);
        }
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

        const bodyGeo = beveledBox(w, h, d, 0.06, 2);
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
        const geo = rockGeometry(0.3, 1, 31);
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
            this._barrelGeo = barrelGeometry(0.42, 1.25, 3);
            this._stripeGeo = new THREE.CylinderGeometry(0.434, 0.434, 0.22, 18, 1, true);
            this._stripeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide });
            this._lidGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.04, 18);
            this._lidMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, metalness: 0.6, roughness: 0.5 });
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
            stripe.position.y = 0.12;
            mesh.add(stripe);
            const lid = new THREE.Mesh(this._lidGeo, this._lidMat);
            lid.position.y = 0.62;
            mesh.add(lid);
            const obj = { mesh, hp: 35, alive: true };
            mesh.userData.barrel = obj;
            mesh.userData.surface = 'metal';
            this.scene.add(mesh);
            this.barrels.push(obj);
        }
    },

    /* ------------------------------------------------------------- */
    /* Static-geometry helpers (merge + instance for GPU budget)     */
    /* ------------------------------------------------------------- */

    /**
     * Merge a list of box/cylinder parts into ONE mesh.
     * parts: { w,h,d | cyl:{r,h,seg}, x,y,z, rx,ry,rz }
     */
    _staticParts(parts, material, surface = 'metal', collideTop = null) {
        const geos = [];
        for (const p of parts) {
            const g = p.cyl
                ? new THREE.CylinderGeometry(p.cyl.r, p.cyl.rb ?? p.cyl.r, p.cyl.h, p.cyl.seg || 8)
                : new THREE.BoxGeometry(p.w, p.h, p.d);
            const m = new THREE.Matrix4().compose(
                new THREE.Vector3(p.x || 0, p.y || 0, p.z || 0),
                new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx || 0, p.ry || 0, p.rz || 0)),
                new THREE.Vector3(1, 1, 1)
            );
            g.applyMatrix4(m);
            geos.push(g.toNonIndexed());
        }
        if (!geos.length) return null;
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        const mesh = new THREE.Mesh(merged, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this._registerMesh(mesh, surface);
        this.scene.add(mesh);
        this._owned.push(mesh);
        if (collideTop) this.colliders.push(collideTop);
        return mesh;
    },

    /** Instanced mesh from transforms: [{x,y,z, ry, sx,sy,sz}] */
    _instanced(geo, material, transforms, surface = 'metal', castShadow = true) {
        const inst = new THREE.InstancedMesh(geo, material, transforms.length);
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const e = new THREE.Euler();
        for (let i = 0; i < transforms.length; i++) {
            const t = transforms[i];
            q.setFromEuler(e.set(t.rx || 0, t.ry || 0, t.rz || 0));
            m.compose(
                new THREE.Vector3(t.x, t.y, t.z),
                q,
                new THREE.Vector3(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1)
            );
            inst.setMatrixAt(i, m);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = castShadow;
        inst.receiveShadow = true;
        this._registerMesh(inst, surface);
        this.scene.add(inst);
        this._owned.push(inst);
        return inst;
    },

    /* ------------------------------------------------------------- */
    /* Procedural detail textures                                    */
    /* ------------------------------------------------------------- */
    _detailCanvas(size, draw) {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        draw(ctx, size);
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        t.needsUpdate = true;
        return t;
    },

    _chainLinkTexture() {
        if (this._chainTex) return this._chainTex;
        this._chainTex = this._detailCanvas(128, (ctx, s) => {
            ctx.clearRect(0, 0, s, s);
            ctx.strokeStyle = 'rgba(196,206,216,0.95)';
            ctx.lineWidth = 3;
            const step = 16;
            for (let i = -s; i < s * 2; i += step) {
                ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + s, s); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(i + s, 0); ctx.lineTo(i, s); ctx.stroke();
            }
        });
        this._chainTex.wrapS = this._chainTex.wrapT = THREE.RepeatWrapping;
        return this._chainTex;
    },

    _camoTexture() {
        if (this._camoTex) return this._camoTex;
        this._camoTex = this._detailCanvas(256, (ctx, s) => {
            ctx.clearRect(0, 0, s, s);
            const cols = ['#3c4a25', '#4f5e2e', '#2b3520', '#6a5a34'];
            for (let i = 0; i < 90; i++) {
                ctx.fillStyle = cols[i % cols.length];
                const w = 22 + Math.random() * 46;
                const h = 12 + Math.random() * 26;
                ctx.beginPath();
                ctx.ellipse(Math.random() * s, Math.random() * s, w, h, Math.random() * Math.PI, 0, Math.PI * 2);
                ctx.fill();
            }
            // punched holes so the net reads as fabric
            ctx.globalCompositeOperation = 'destination-out';
            for (let i = 0; i < 420; i++) {
                ctx.beginPath();
                ctx.arc(Math.random() * s, Math.random() * s, 1.6 + Math.random() * 3.4, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.globalCompositeOperation = 'source-over';
        });
        this._camoTex.wrapS = this._camoTex.wrapT = THREE.RepeatWrapping;
        return this._camoTex;
    },

    _groundDecalTexture(kind) {
        const key = 'decal_' + kind;
        if (this[key]) return this[key];
        const tex = this._detailCanvas(256, (ctx, s) => {
            ctx.clearRect(0, 0, s, s);
            if (kind === 'oil') {
                for (let i = 0; i < 26; i++) {
                    ctx.fillStyle = `rgba(10,9,8,${0.05 + Math.random() * 0.12})`;
                    ctx.beginPath();
                    ctx.ellipse(
                        s / 2 + (Math.random() - 0.5) * 90,
                        s / 2 + (Math.random() - 0.5) * 90,
                        18 + Math.random() * 52, 12 + Math.random() * 34,
                        Math.random() * Math.PI, 0, Math.PI * 2
                    );
                    ctx.fill();
                }
            } else if (kind === 'tracks') {
                for (const off of [-34, 34]) {
                    ctx.fillStyle = 'rgba(30,24,16,0.30)';
                    for (let i = 0; i < 26; i++) {
                        ctx.fillRect(s / 2 + off - 13 + Math.sin(i) * 3, i * 10, 26, 6);
                    }
                }
            } else if (kind === 'cracks') {
                ctx.strokeStyle = 'rgba(18,14,10,0.55)';
                for (let i = 0; i < 16; i++) {
                    ctx.lineWidth = 0.8 + Math.random() * 1.6;
                    ctx.beginPath();
                    let x = Math.random() * s;
                    let y = Math.random() * s;
                    ctx.moveTo(x, y);
                    for (let k = 0; k < 5; k++) {
                        x += (Math.random() - 0.5) * 60;
                        y += (Math.random() - 0.5) * 60;
                        ctx.lineTo(x, y);
                    }
                    ctx.stroke();
                }
            } else if (kind === 'helipad') {
                ctx.strokeStyle = 'rgba(238,238,232,0.62)';
                ctx.lineWidth = 12;
                ctx.beginPath(); ctx.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2); ctx.stroke();
                ctx.fillStyle = 'rgba(238,238,232,0.66)';
                ctx.fillRect(s * 0.34, s * 0.3, 18, s * 0.4);
                ctx.fillRect(s * 0.62, s * 0.3, 18, s * 0.4);
                ctx.fillRect(s * 0.34, s * 0.46, s * 0.34, 16);
            } else if (kind === 'arrow') {
                ctx.fillStyle = 'rgba(240,228,198,0.55)';
                ctx.beginPath();
                ctx.moveTo(s / 2, s * 0.18);
                ctx.lineTo(s * 0.82, s * 0.62);
                ctx.lineTo(s * 0.62, s * 0.62);
                ctx.lineTo(s * 0.62, s * 0.86);
                ctx.lineTo(s * 0.38, s * 0.86);
                ctx.lineTo(s * 0.38, s * 0.62);
                ctx.lineTo(s * 0.18, s * 0.62);
                ctx.closePath();
                ctx.fill();
            }
        });
        this[key] = tex;
        return tex;
    },

    /* ------------------------------------------------------------- */
    /* Detail pass: fortifications, verticality, fences, clutter      */
    /* ------------------------------------------------------------- */
    /**
     * Baked contact-occlusion skirts: a soft dark gradient where every wall
     * meets the ground. This single trick does more for "grounded" realism than
     * any extra prop, because ambient light never reaches those corners.
     */
    _buildContactAO() {
        const tex = this._aoSkirtTexture();
        const mat = new THREE.MeshBasicMaterial({
            map: tex, transparent: true, depthWrite: false, opacity: 0.92,
            blending: THREE.NormalBlending
        });
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;

        const strips = [];
        const push = (x, z, len, depth, rotY) => {
            const g = new THREE.PlaneGeometry(len, depth);
            g.rotateX(-Math.PI / 2);      // lay flat, dark edge toward -z
            g.rotateY(rotY);
            g.translate(x, 0.016, z);
            // scale UVs so the gradient always runs across the strip
            const uv = g.attributes.uv;
            for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 2));
            strips.push(g);
        };
        // perimeter walls (dark edge sits at the wall, fading into the yard)
        push(0, -42.6, 92, 2.6, 0);
        push(0, 42.6, 92, 2.6, Math.PI);
        push(-42.6, 0, 92, 2.6, -Math.PI / 2);
        push(42.6, 0, 92, 2.6, Math.PI / 2);
        // corner bunkers
        for (const [x, z] of [[-33, -33], [33, -33], [-33, 33], [33, 33]]) {
            const sx = Math.sign(x);
            const sz = Math.sign(z);
            push(x + sx * 4.1, z, 9.6, 1.8, sz > 0 ? 0 : Math.PI);
            push(x, z + sz * 4.1, 9.6, 1.8, sx > 0 ? Math.PI / 2 : -Math.PI / 2);
        }
        // ruined cover walls
        for (const [x, z] of [[-11, -27], [11, -27], [-11, 27], [11, 27]]) {
            const sz = Math.sign(z);
            push(x, z + sz * 1.55, 11.0, 1.5, sz > 0 ? 0 : Math.PI);
            push(x, z - sz * 1.55, 11.0, 1.5, sz > 0 ? Math.PI : 0);
        }
        // archway pillars + booth
        push(-8.5, 1.95, 7.6, 1.4, Math.PI);
        push(8.5, 1.95, 7.6, 1.4, Math.PI);
        push(-8.5, -1.95, 7.6, 1.4, 0);
        push(8.5, -1.95, 7.6, 1.4, 0);

        const merged = mergeGeometries(strips, false);
        if (!merged) return;
        const mesh = new THREE.Mesh(merged, mat);
        mesh.renderOrder = 1;
        mesh.frustumCulled = false;
        this.scene.add(mesh);
        this._owned.push(mesh);
    },

    _aoSkirtTexture() {
        if (this._aoTex) return this._aoTex;
        this._aoTex = this._detailCanvas(64, (ctx, s) => {
            const grad = ctx.createLinearGradient(0, 0, 0, s);
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(0.62, 'rgba(0,0,0,0.30)');
            grad.addColorStop(1, 'rgba(0,0,0,0.72)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, s, s);
            // break the gradient with dirt speckle
            for (let i = 0; i < 260; i++) {
                ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.18})`;
                ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
            }
        });
        this._aoTex.wrapS = THREE.RepeatWrapping;
        this._aoTex.wrapT = THREE.ClampToEdgeWrapping;
        return this._aoTex;
    },

    /**
     * Set dressing: the things that make a yard feel lived-in instead of
     * generated. Camo nets, tyre stacks, pallets, rubble, cables, dead trees.
     */
    _buildSetDressing() {
        const rand = mulberry32(77);

        // --- camo netting over two firing positions ---------------------
        const netMat = new THREE.MeshStandardMaterial({
            map: this._camoTexture('#6b6f42', '#4a4d2e', '#8a8d5a'),
            roughness: 0.98, side: THREE.DoubleSide, transparent: false
        });
        const netSpots = [[-11, -27, 11, 5.2], [11, 27, 11, 5.2], [-20, 8, 8, 4.4]];
        for (const [x, z, w, h] of netSpots) {
            const g = duneGeometry(w, 16, 0.55, Math.floor(rand() * 1000), 0);
            g.rotateX(-Math.PI / 2);
            const net = new THREE.Mesh(g, netMat);
            net.position.set(x, 3.1, z);
            net.rotation.y = rand() * 0.4;
            net.castShadow = true;
            net.receiveShadow = true;
            this.scene.add(net);
            this._owned.push(net);
            // support poles
            const poles = [];
            for (const sx of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    poles.push({ cyl: { r: 0.05, h: 3.1, seg: 6 }, x: sx * (w / 2 - 0.4), y: 1.55, z: sz * (h / 2 - 0.4) });
                }
            }
            const poleMesh = this._staticParts(poles, this.MATS.rebar, 'metal');
            poleMesh.position.set(x, 0, z);
        }

        // --- tyre stacks (round silhouettes break the box language) -----
        const tyreGeo = new THREE.TorusGeometry(0.42, 0.17, 8, 16);
        tyreGeo.rotateX(Math.PI / 2);
        const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.92, metalness: 0.02 });
        const tyres = [];
        for (const [x, z, n] of [[-20.5, -14.5, 3], [19.6, 12.4, 2], [-6.4, 21.5, 3], [23.5, -22.5, 2]]) {
            for (let i = 0; i < n; i++) {
                tyres.push({ x, y: 0.17 + i * 0.31, z, ry: rand() * Math.PI, sx: 1, sy: 1, sz: 1 });
            }
        }
        this._instanced(tyreGeo, tyreMat, tyres, 'sand', false);

        // --- pallets & plank stacks ------------------------------------
        const palletSpots = [[-17.5, -8.2, 0.4], [15.2, 19.5, -0.7], [-28.5, 21.5, 1.2]];
        for (const [x, z, ry] of palletSpots) {
            const group = new THREE.Group();
            group.position.set(x, 0, z);
            group.rotation.y = ry;
            const parts = [];
            for (let i = 0; i < 4; i++) parts.push({ w: 1.2, h: 0.06, d: 0.16, x: 0, y: 0.14, z: -0.45 + i * 0.3 });
            for (let i = 0; i < 3; i++) parts.push({ w: 0.14, h: 0.12, d: 1.2, x: -0.5 + i * 0.5, y: 0.06, z: 0 });
            const base = this._staticParts(parts, this.MATS.crate, 'wood');
            group.add(base);
            // loose planks leaning on the stack
            for (let i = 0; i < 3; i++) {
                const plank = new THREE.Mesh(plankGeometry(1.5, 0.05, 0.2, i * 7), this.MATS.crate);
                plank.position.set(-0.35 + i * 0.34, 0.36, 0.75);
                plank.rotation.set(-0.42, (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.2);
                group.add(plank);
            }
            this.scene.add(group);
            this._owned.push(group);
            this.colliders.push(makeAABB(x, z, 0.75, 0.75, 0, 0.4));
        }

        // --- rubble piles at wall feet ---------------------------------
        const rubbleGeo = rockGeometry(0.4, 1, 63);
        const rubble = [];
        for (let i = 0; i < 70; i++) {
            const a = rand() * Math.PI * 2;
            const r = 26 + rand() * 15;
            const sc = 0.35 + rand() * 0.9;
            rubble.push({
                x: Math.cos(a) * r, y: sc * 0.16, z: Math.sin(a) * r,
                ry: rand() * Math.PI, sx: sc, sy: sc * (0.4 + rand() * 0.4), sz: sc
            });
        }
        this._instanced(rubbleGeo, this.MATS.wall, rubble, 'stone', false);

        // --- sagging cables between structures --------------------------
        const cableMat = new THREE.LineBasicMaterial({ color: 0x14161a, transparent: true, opacity: 0.85 });
        const cableRuns = [
            [[-8, 5.4, 1.4], [0, 3.6, 1.6], [8, 5.4, 1.4]],
            [[11.9, 2.4, 3.9], [16, 1.9, 9.5], [22, 2.6, 14]],
            [[-11, 3.6, -27], [-11, 3.0, -21], [-11, 3.6, -15]]
        ];
        for (const run of cableRuns) {
            const pts = [];
            for (let i = 0; i <= 12; i++) {
                const t = i / 12;
                const p = new THREE.Vector3();
                const a = new THREE.Vector3(...run[0]);
                const b = new THREE.Vector3(...run[1]);
                const c = new THREE.Vector3(...run[2]);
                p.copy(a).multiplyScalar((1 - t) * (1 - t))
                    .addScaledVector(b, 2 * (1 - t) * t)
                    .addScaledVector(c, t * t);
                pts.push(p);
            }
            const geo = new THREE.BufferGeometry().setFromPoints(pts);
            const line = new THREE.Line(geo, cableMat);
            this.scene.add(line);
            this._owned.push(line);
        }

        // --- dead acacia trees at the edges ----------------------------
        for (const [x, z, sc] of [[-38.5, -20, 1.15], [37.5, 24, 0.95], [-36, 30.5, 0.85]]) {
            this._buildDeadTree(x, z, sc, rand);
        }
    },

    _buildDeadTree(x, z, scale, rand) {
        const parts = [];
        const trunkH = 3.4 * scale;
        parts.push({ cyl: { r: 0.17 * scale, h: trunkH, seg: 7 }, x: 0, y: trunkH / 2, z: 0, rz: 0.04 });
        const branches = 5;
        for (let i = 0; i < branches; i++) {
            const a = (i / branches) * Math.PI * 2 + rand();
            const len = (1.6 + rand() * 1.2) * scale;
            const tilt = 0.55 + rand() * 0.5;
            const bx = Math.cos(a) * len * 0.42;
            const bz = Math.sin(a) * len * 0.42;
            parts.push({
                cyl: { r: 0.075 * scale, h: len, seg: 5 },
                x: bx, y: trunkH * 0.88 + len * 0.34, z: bz,
                rz: Math.cos(a) * tilt, rx: -Math.sin(a) * tilt
            });
            // twigs
            for (let t = 0; t < 2; t++) {
                parts.push({
                    cyl: { r: 0.035 * scale, h: len * 0.5, seg: 4 },
                    x: bx * 1.7, y: trunkH * 0.9 + len * 0.8 + t * 0.2, z: bz * 1.7,
                    rz: Math.cos(a) * (tilt + 0.4), rx: -Math.sin(a) * (tilt + 0.3)
                });
            }
        }
        const mesh = this._staticParts(parts, this.MATS.rebar, 'metal');
        mesh.position.set(x, 0, z);
        this.colliders.push(makeAABB(x, z, 0.3, 0.3, 0, trunkH));
    },

    _buildDetail() {
        this._buildSandbagEmplacements();
        this._buildWatchtower(-25, -25);
        this._buildScaffold(23, 22);
        this._buildFences();
        this._buildCamoNets();
        this._buildPipes();
        this._buildClutter();
        this._buildWreck(13, 28, 0.34);
        this._buildWreck(-27, 12, -1.2);
        this._buildGroundDetail();
        this._buildContactAO();
        this._buildSetDressing();
        this._decorateContainers();
        this._decorateCornerTowers();
    },

    /** Three-course sandbag walls as a single instanced draw call. */
    _buildSandbagEmplacements() {
        const runs = [
            { x: -12.5, z: 8.5, ry: 0.42, len: 9 },
            { x: 12.5, z: -8.5, ry: -0.42, len: 9 },
            { x: -5.5, z: -30.5, ry: 0.08, len: 11 },
            { x: 5.5, z: 30.5, ry: -0.08, len: 11 },
            { x: -25, z: -18.5, ry: 1.15, len: 7 },
            { x: 27.5, z: -14, ry: -1.05, len: 7 }
        ];
        const bagGeo = sandbagGeometry(0.42, 11);
        const transforms = [];
        for (const run of runs) {
            const courses = 3;
            const count = Math.max(4, Math.round(run.len / 0.72));
            for (let c = 0; c < courses; c++) {
                for (let i = 0; i < count; i++) {
                    const t = (i / (count - 1) - 0.5) * run.len;
                    const jitter = (Math.random() - 0.5) * 0.09;
                    const zOff = c % 2 ? 0.14 : 0;
                    transforms.push({
                        x: run.x + Math.cos(run.ry) * t + Math.sin(run.ry) * zOff + jitter,
                        y: 0.26 + c * 0.4,
                        z: run.z - Math.sin(run.ry) * t + Math.cos(run.ry) * zOff + jitter,
                        ry: run.ry + (Math.random() - 0.5) * 0.22,
                        rz: (Math.random() - 0.5) * 0.1,
                        sx: 1.18 + Math.random() * 0.12,
                        sy: 0.62 + Math.random() * 0.08,
                        sz: 0.86 + Math.random() * 0.1
                    });
                }
            }
            this.obbs.push(makeOBB(run.x, run.z, run.len / 2 + 0.1, 0.52, 0, 1.28, run.ry));
            this.contactBlob(run.x, run.z, run.len * 0.42, 0.34);
        }
        this._instanced(bagGeo, this.MATS.sandbag, transforms, 'sand');
    },

    /** Detailed watchtower: legs, bracing, platform, parapet, roof, light. */
    _buildWatchtower(x, z) {
        const h = 5.6;
        const half = 1.7;
        const metal = [];
        // legs + cross bracing
        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                metal.push({ w: 0.2, h, d: 0.2, x: sx * half, y: h / 2, z: sz * half });
                this.obbs.push(makeOBB(x + sx * half, z + sz * half, 0.16, 0.16, 0, h, 0));
            }
        }
        for (let i = 0; i < 3; i++) {
            const y = 1.0 + i * 1.55;
            metal.push({ w: half * 2, h: 0.09, d: 0.09, x: 0, y, z: half });
            metal.push({ w: half * 2, h: 0.09, d: 0.09, x: 0, y, z: -half });
            metal.push({ w: 0.09, h: 0.09, d: half * 2, x: half, y, z: 0 });
            metal.push({ w: 0.09, h: 0.09, d: half * 2, x: -half, y, z: 0 });
            // diagonal braces on two faces
            metal.push({ w: half * 2.6, h: 0.07, d: 0.07, x: 0, y: y + 0.7, z: half, rz: 0.62 });
            metal.push({ w: half * 2.6, h: 0.07, d: 0.07, x: -half, y: y + 0.7, z: 0, rx: 0.62, ry: Math.PI / 2 });
        }
        // platform frame + deck
        metal.push({ w: half * 2 + 0.9, h: 0.18, d: half * 2 + 0.9, x: 0, y: h, z: 0 });
        // railing posts + rails
        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                metal.push({ w: 0.08, h: 1.05, d: 0.08, x: sx * (half + 0.4), y: h + 0.5, z: sz * (half + 0.4) });
            }
        }
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            metal.push({
                w: dz ? 0.07 : half * 2 + 0.8, h: 0.07, d: dz ? half * 2 + 0.8 : 0.07,
                x: dx * (half + 0.4), y: h + 0.95, z: dz * (half + 0.4)
            });
        }
        // roof posts + roof
        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                metal.push({ w: 0.08, h: 1.5, d: 0.08, x: sx * (half + 0.3), y: h + 1.9, z: sz * (half + 0.3) });
            }
        }
        const tower = this._staticParts(metal, this.MATS.paintedMetal, 'metal');
        tower.position.set(x, 0, z);

        this._staticParts([
            { w: half * 2 + 1.5, h: 0.14, d: half * 2 + 1.5, x: 0, y: h + 2.7, z: 0 },
            { w: half * 2 + 1.9, h: 0.08, d: half * 2 + 1.9, x: 0, y: h + 2.6, z: 0 }
        ], this.MATS.crate, 'wood').position.set(x, 0, z);

        // deck (walkable if someone gets up there)
        const deck = new THREE.Mesh(new THREE.BoxGeometry(half * 2, 0.16, half * 2), this.MATS.crate);
        deck.position.set(x, h + 0.02, z);
        this._registerMesh(deck, 'wood');
        this.scene.add(deck);
        this._owned.push(deck);
        this.obbs.push(makeOBB(x, z, half, half, h - 0.08, h + 0.1, 0));

        // parapet sandbags + searchlight housing
        const bags = [];
        for (let i = 0; i < 14; i++) {
            const t = (i / 13 - 0.5) * (half * 2 + 0.6);
            bags.push({ x: x + t, y: h + 0.28, z: z + half + 0.35, ry: 0, sx: 1.15, sy: 0.6, sz: 0.85 });
            if (i < 12) bags.push({ x: x + half + 0.35, y: h + 0.28, z: z + (i / 11 - 0.5) * (half * 2), ry: Math.PI / 2, sx: 1.15, sy: 0.6, sz: 0.85 });
        }
        this._instanced(sandbagGeometry(0.42, 17), this.MATS.sandbagArt || this.MATS.sandbag, bags, 'sand');

        const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.3, 8), this.MATS.gunmetal);
        lampBase.position.set(x + 0.9, h + 0.95, z - 1.0);
        this.scene.add(lampBase);
        this._owned.push(lampBase);
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.3, 12), this.MATS.lampCool);
        lens.position.set(x + 0.9, h + 1.15, z - 1.0);
        lens.rotation.x = 0.35;
        this.scene.add(lens);
        this._owned.push(lens);

        this.contactBlob(x, z, 2.6, 0.42);
    },

    /** Two-storey scaffold with ramp access — vertical play in the NE quadrant. */
    _buildScaffold(x, z) {
        const w = 7;
        const d = 7;
        const hLow = 2.6;
        this.addBox(x, 0, z, w, hLow, d, this.MATS.concrete, 'concrete');
        // upper deck on half of it
        const hHigh = 5.0;
        this.addBox(x - 1.4, hLow, z - 1.4, w - 3, hHigh - hLow, d - 3, this.MATS.wall, 'stone');
        // ramp from the south
        this.addRamp(x, z - 7.6, 4.6, 9, hLow, 'z+');
        // railings + scaffold poles
        const parts = [];
        for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            parts.push({ w: 0.12, h: hLow + 1.1, d: 0.12, x: sx * (w / 2), y: (hLow + 1.1) / 2, z: sz * (d / 2) });
        }
        for (const sz of [-1, 1]) {
            parts.push({ w: w, h: 0.09, d: 0.09, x: 0, y: hLow + 1.0, z: sz * (d / 2) });
        }
        parts.push({ w: 0.09, h: 0.09, d: d, x: w / 2, y: hLow + 1.0, z: 0 });
        parts.push({ w: 0.09, h: 0.09, d: d, x: -w / 2, y: hLow + 1.0, z: 0 });
        // upper deck railing
        for (const sz of [-1, 1]) {
            parts.push({ w: w - 3, h: 0.09, d: 0.09, x: -1.4, y: hHigh + 1.0, z: sz * ((d - 3) / 2) - 1.4 });
        }
        this._staticParts(parts, this.MATS.paintedMetal, 'metal').position.set(x, 0, z);

        // hazard stripes on the ramp edge
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.1, 0.4), this.MATS.paintStripe);
        stripe.position.set(x, hLow + 0.05, z - 7.4);
        this.scene.add(stripe);
        this._owned.push(stripe);

        const bags = [];
        for (let i = 0; i < 10; i++) {
            bags.push({ x: x - 3.2 + i * 0.72, y: hLow + 0.28, z: z - 3.2, ry: 0, sx: 1.12, sy: 0.6, sz: 0.85 });
        }
        this._instanced(sandbagGeometry(0.42, 17), this.MATS.sandbagArt || this.MATS.sandbag, bags, 'sand');
        this.contactBlob(x, z, 4.4, 0.4);
    },

    _buildFences() {
        const tex = this._chainLinkTexture();
        const mat = new THREE.MeshStandardMaterial({
            map: tex, transparent: false, alphaTest: 0.4, side: THREE.DoubleSide,
            metalness: 0.45, roughness: 0.65, color: 0xaab4c0
        });
        const runs = [
            { x1: -20, z1: -41.2, x2: 20, z2: -41.2 },
            { x1: -41.2, z1: -20, x2: -41.2, z2: 20 }
        ];
        const posts = [];
        for (const run of runs) {
            const dx = run.x2 - run.x1;
            const dz = run.z2 - run.z1;
            const len = Math.hypot(dx, dz);
            const ang = Math.atan2(dz, dx);
            const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, 2.4), mat);
            panel.position.set((run.x1 + run.x2) / 2, 1.25, (run.z1 + run.z2) / 2);
            panel.rotation.y = -ang;
            panel.receiveShadow = false;
            this.scene.add(panel);
            this._owned.push(panel);
            // solid chain-link: thin AABB along the run
            if (Math.abs(dx) > Math.abs(dz)) {
                this.colliders.push(makeAABB((run.x1 + run.x2) / 2, (run.z1 + run.z2) / 2, Math.abs(dx) / 2, 0.1, 0, 2.6));
            } else {
                this.colliders.push(makeAABB((run.x1 + run.x2) / 2, (run.z1 + run.z2) / 2, 0.1, Math.abs(dz) / 2, 0, 2.6));
            }
            const segs = Math.round(len / 3);
            for (let i = 0; i <= segs; i++) {
                const t = i / segs;
                posts.push({ x: run.x1 + dx * t, y: 1.3, z: run.z1 + dz * t });
            }
            // top rail
            const railGeo = new THREE.CylinderGeometry(0.045, 0.045, len, 6);
            railGeo.rotateZ(Math.PI / 2);
            const rail = new THREE.Mesh(railGeo, this.MATS.paintedMetal);
            rail.rotation.y = -ang;
            rail.position.set((run.x1 + run.x2) / 2, 2.5, (run.z1 + run.z2) / 2);
            this.scene.add(rail);
            this._owned.push(rail);
        }
        this._instanced(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 6), this.MATS.paintedMetal, posts, 'metal');
    },

    _buildCamoNets() {
        const tex = this._camoTexture();
        const mat = new THREE.MeshStandardMaterial({
            map: tex, transparent: false, alphaTest: 0.32, side: THREE.DoubleSide,
            roughness: 0.95, color: 0x93a06a
        });
        const nets = [
            { x: -16, y: 3.3, z: 17, w: 8.5, h: 5.5, rx: -0.16, ry: 0.25 },
            { x: 6.5, y: 3.0, z: 23.5, w: 6.5, h: 4.5, rx: -0.2, ry: -0.3 },
            { x: -24.5, y: 2.4, z: -21, w: 5.5, h: 4.2, rx: -0.12, ry: 0.9 }
        ];
        for (const n of nets) {
            const geo = new THREE.PlaneGeometry(n.w, n.h, 8, 6);
            // sag the middle so it hangs like fabric
            const pos = geo.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                const x = pos.getX(i);
                const y = pos.getY(i);
                pos.setZ(i, Math.sin((x / n.w + 0.5) * Math.PI) * Math.sin((y / n.h + 0.5) * Math.PI) * 0.45);
            }
            geo.computeVertexNormals();
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(n.x, n.y, n.z);
            mesh.rotation.set(n.rx, n.ry, 0);
            mesh.castShadow = false;
            mesh.receiveShadow = true;
            this.scene.add(mesh);
            this._owned.push(mesh);

            // poles
            const poles = [];
            for (const sx of [-0.5, 0.5]) {
                poles.push({ x: n.x + sx * n.w * 0.9, y: n.y - n.h * 0.42, z: n.z + (sx > 0 ? 0.6 : -0.6), cyl: { r: 0.05, h: n.h * 1.1, seg: 6 } });
            }
            this._staticParts(poles, this.MATS.paintedMetal, 'metal');
        }
    },

    _buildPipes() {
        const parts = [];
        // horizontal runs along the archway pillars and shop back walls
        const runs = [
            { x: -8.5, z: 1.8, len: 3.2, y: 1.0, ry: Math.PI / 2 },
            { x: 8.5, z: 1.8, len: 3.2, y: 1.0, ry: Math.PI / 2 },
            { x: -8.5, z: 1.8, len: 3.2, y: 1.7, ry: Math.PI / 2 },
            { x: 8.5, z: 1.8, len: 3.2, y: 1.7, ry: Math.PI / 2 },
            { x: -29.4, z: -8.0, len: 8.0, y: 2.2, ry: 0 },
            { x: 29.4, z: 8.0, len: 8.0, y: 2.2, ry: 0 }
        ];
        for (const r of runs) {
            parts.push({ x: r.x, y: r.y, z: r.z, cyl: { r: 0.11, h: r.len, seg: 8 }, rx: Math.PI / 2, rz: 0, ry: r.ry });
            // brackets
            parts.push({ w: 0.16, h: 0.1, d: 0.1, x: r.x, y: r.y - 0.16, z: r.z });
        }
        // vertical risers with valve wheels
        for (const [vx, vz] of [[-8.1, 2.2], [8.1, 2.2], [-30.3, -4], [30.3, 4]]) {
            parts.push({ x: vx, y: 1.2, z: vz, cyl: { r: 0.1, h: 2.4, seg: 8 } });
            parts.push({ x: vx + 0.14, y: 2.1, z: vz, cyl: { r: 0.18, h: 0.05, seg: 10 }, rz: Math.PI / 2 });
        }
        this._staticParts(parts, this.MATS.rustMetal, 'metal');
        // flanges / bolts accents
        const flanges = [];
        for (const r of runs) {
            flanges.push({ x: r.x, y: r.y, z: r.z, cyl: { r: 0.14, h: 0.14, seg: 8 }, rx: Math.PI / 2, ry: r.ry });
        }
        this._staticParts(flanges, this.MATS.gunmetal, 'metal');
    },

    _buildClutter() {
        const rockMat = this.MATS.concrete;
        const ammo = [];
        const cans = [];
        const bottles = [];
        const crates = [];

        const spots = [
            [-13, 19.5], [-11.5, 20.5], [17.5, 15.5], [-19, -15.5], [20, -16],
            [7, 24], [-8, 25.5], [13, -24], [-13, -26], [24, 6]
        ];
        for (const [x, z] of spots) {
            ammo.push({ x, y: 0.19, z, ry: Math.random() * Math.PI, sx: 1, sy: 1, sz: 1 });
        }
        this._instanced(new THREE.BoxGeometry(0.78, 0.36, 0.42), this.MATS.oliveGun || this.MATS.paintedMetal, ammo, 'metal');

        for (let i = 0; i < 16; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = 8 + Math.random() * 26;
            cans.push({ x: Math.cos(a) * r, y: 0.21, z: Math.sin(a) * r, ry: Math.random() * Math.PI });
        }
        this._instanced(new THREE.BoxGeometry(0.34, 0.42, 0.16), this.MATS.paintStripe, cans, 'metal');

        for (let i = 0; i < 9; i++) {
            bottles.push({ x: -18 + Math.random() * 2.4, y: 0.42, z: 14 + Math.random() * 3.2, rz: Math.PI / 2 });
        }
        this._instanced(new THREE.CylinderGeometry(0.17, 0.17, 0.85, 10), this.MATS.gunmetal, bottles, 'metal');

        for (let i = 0; i < 10; i++) {
            crates.push({
                x: -26 + Math.random() * 3.4, y: 0.24, z: -22 + Math.random() * 3.4,
                ry: Math.random() * Math.PI, sx: 0.8 + Math.random() * 0.5, sy: 0.7 + Math.random() * 0.6, sz: 0.8 + Math.random() * 0.5
            });
        }
        this._instanced(new THREE.BoxGeometry(0.6, 0.45, 0.6), this.MATS.crate, crates, 'wood');

        // cable coils
        const coils = [];
        for (let i = 0; i < 6; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = 12 + Math.random() * 18;
            coils.push({ x: Math.cos(a) * r, y: 0.09, z: Math.sin(a) * r, rx: Math.PI / 2, ry: Math.random() });
        }
        this._instanced(new THREE.TorusGeometry(0.42, 0.07, 6, 14), this.MATS.cable, coils, 'metal', false);

        // rubble piles around the perimeter
        const rubble = [];
        const rockGeo = rockGeometry(0.34, 1, 41);
        for (let i = 0; i < 70; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = 14 + Math.random() * 27;
            rubble.push({
                x: Math.cos(a) * r, y: 0.06 + Math.random() * 0.1, z: Math.sin(a) * r,
                rx: Math.random() * 3, ry: Math.random() * 3, rz: Math.random() * 3,
                sx: 0.7 + Math.random() * 1.6, sy: 0.5 + Math.random(), sz: 0.7 + Math.random() * 1.6
            });
        }
        this._instanced(rockGeo, rockMat, rubble, 'stone', false);

        // tarpaulins over crates (soft draped planes)
        const tarpMat = new THREE.MeshStandardMaterial({ color: 0x6b6a4f, roughness: 0.98, side: THREE.DoubleSide });
        for (const [x, z, ry] of [[-3, -7, 0.4], [6, 22, -0.3], [9.5, -12, 0.6]]) {
            const geo = new THREE.PlaneGeometry(2.4, 2.4, 6, 6);
            const pos = geo.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                const px = pos.getX(i);
                const py = pos.getY(i);
                pos.setZ(i, Math.abs(Math.sin(px * 1.6)) * 0.14 + Math.abs(Math.cos(py * 1.6)) * 0.14);
            }
            geo.computeVertexNormals();
            const m = new THREE.Mesh(geo, tarpMat);
            m.rotation.set(-Math.PI / 2 + 0.12, ry, 0);
            m.position.set(x, 1.5, z);
            this.scene.add(m);
            this._owned.push(m);
        }
    },

    /** Derelict technical: chassis, roll cage, wheels, rusted panels. */
    _buildWreck(x, z, ry) {
        const metal = [];
        const dark = [];
        const rust = [];
        // chassis + body
        metal.push({ w: 2.1, h: 0.42, d: 4.5, x: 0, y: 0.72, z: 0 });
        metal.push({ w: 2.02, h: 0.5, d: 1.7, x: 0, y: 1.15, z: -0.5 });     // hood
        metal.push({ w: 2.0, h: 0.72, d: 1.5, x: 0, y: 1.28, z: 0.85 });      // cabin base
        metal.push({ w: 1.94, h: 0.16, d: 1.55, x: 0, y: 1.68, z: 0.85 });    // roof
        metal.push({ w: 2.16, h: 0.18, d: 0.22, x: 0, y: 0.62, z: -2.3 });    // bumper
        metal.push({ w: 2.16, h: 0.16, d: 0.2, x: 0, y: 0.62, z: 2.25 });
        // roll cage
        for (const sx of [-1, 1]) {
            metal.push({ w: 0.08, h: 0.7, d: 0.08, x: sx * 0.9, y: 1.85, z: 0.2 });
            metal.push({ w: 0.08, h: 0.08, d: 1.4, x: sx * 0.9, y: 2.18, z: 0.8 });
        }
        metal.push({ w: 1.9, h: 0.08, d: 0.08, x: 0, y: 2.18, z: 0.15 });
        // wheels
        for (const sx of [-1, 1]) {
            for (const sz of [-1.5, 1.6]) {
                dark.push({ cyl: { r: 0.46, h: 0.3, seg: 12 }, x: sx * 1.02, y: 0.46, z: sz, rz: Math.PI / 2 });
            }
        }
        // rusted panels + door seams
        rust.push({ w: 2.12, h: 0.3, d: 1.9, x: 0, y: 0.82, z: 1.0 });
        rust.push({ w: 2.06, h: 0.2, d: 0.9, x: 0, y: 1.0, z: -1.4 });
        // exhaust + jerry can on the roof
        metal.push({ cyl: { r: 0.06, h: 0.7, seg: 6 }, x: 0.8, y: 0.5, z: 2.2, rx: Math.PI / 2 });
        dark.push({ w: 0.3, h: 0.42, d: 0.2, x: -0.5, y: 1.95, z: 1.2 });

        const body = this._staticParts(metal, this.MATS.paintedMetal, 'metal');
        body.position.set(x, 0, z);
        body.rotation.y = ry;
        const wheels = this._staticParts(dark, this.MATS.rubber, 'metal');
        wheels.position.set(x, 0, z);
        wheels.rotation.y = ry;
        const rustMesh = this._staticParts(rust, this.MATS.rustMetal, 'metal');
        rustMesh.position.set(x, 0, z);
        rustMesh.rotation.y = ry;

        this.obbs.push(makeOBB(x, z, 1.15, 2.4, 0, 1.9, ry));
        this.contactBlob(x, z, 2.6, 0.45);
    },

    _buildGroundDetail() {
        const decals = [
            { kind: 'helipad', x: 0, z: 2, size: 12, rot: 0, opacity: 0.85 },
            { kind: 'oil', x: -14.5, z: 16.5, size: 7, rot: 0.4, opacity: 0.6 },
            { kind: 'oil', x: 16.5, z: -16.5, size: 6, rot: -0.7, opacity: 0.55 },
            { kind: 'tracks', x: -2, z: 26, size: 16, rot: 0.05, opacity: 0.5 },
            { kind: 'tracks', x: 14, z: -28, size: 14, rot: 1.2, opacity: 0.45 },
            { kind: 'cracks', x: -22, z: 4, size: 12, rot: 0.3, opacity: 0.7 },
            { kind: 'cracks', x: 22, z: -2, size: 11, rot: -0.5, opacity: 0.65 },
            { kind: 'arrow', x: -26, z: -4, size: 4.5, rot: 2.4, opacity: 0.7 },
            { kind: 'arrow', x: 26, z: 4, size: 4.5, rot: 0.7, opacity: 0.7 }
        ];
        for (const d of decals) {
            const tex = this._groundDecalTexture(d.kind);
            const mat = new THREE.MeshBasicMaterial({
                map: tex, transparent: true, opacity: d.opacity, depthWrite: false,
                polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
            });
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.size, d.size), mat);
            mesh.rotation.set(-Math.PI / 2, 0, d.rot);
            mesh.position.set(d.x, 0.014 + Math.random() * 0.004, d.z);
            mesh.renderOrder = 1;
            this.scene.add(mesh);
            this._owned.push(mesh);
        }
    },

    _decorateContainers() {
        const containers = [
            { x: -15, z: -18, ry: 0.25, len: 6.4 },
            { x: 15, z: 18, ry: -0.25, len: 6.4 },
            { x: 17, z: -18, ry: 0, len: 6.4 }
        ];
        for (const c of containers) {
            const parts = [];
            // corrugation ribs on the two long faces (x = ±1.42, spread along z)
            for (let i = -6; i <= 6; i++) {
                parts.push({ w: 0.06, h: 2.4, d: 0.07, x: 1.42, y: 1.35, z: i * 0.48 });
                parts.push({ w: 0.06, h: 2.4, d: 0.07, x: -1.42, y: 1.35, z: i * 0.48 });
            }
            // roof lip + corner castings
            parts.push({ w: 2.95, h: 0.1, d: 6.55, x: 0, y: 2.74, z: 0 });
            for (const sz of [-1, 1]) {
                for (const sx of [-1, 1]) {
                    parts.push({ w: 0.22, h: 0.22, d: 0.22, x: sx * 1.34, y: 2.62, z: sz * 3.12 });
                }
            }
            // door frame + handles on one end
            parts.push({ w: 2.7, h: 0.09, d: 0.09, x: 0, y: 2.62, z: 3.24 });
            parts.push({ w: 2.7, h: 0.09, d: 0.09, x: 0, y: 0.12, z: 3.24 });
            parts.push({ w: 0.07, h: 2.5, d: 0.07, x: -0.7, y: 1.35, z: 3.26 });
            parts.push({ w: 0.07, h: 2.5, d: 0.07, x: 0.7, y: 1.35, z: 3.26 });
            parts.push({ w: 0.08, h: 0.5, d: 0.08, x: 0.35, y: 1.3, z: 3.34 });
            const deco = this._staticParts(parts, this.MATS.gunmetal, 'metal');
            deco.position.set(c.x, 0, c.z);
            deco.rotation.y = c.ry;
        }
    },

    _decorateCornerTowers() {
        const corners = [[-33, -33], [33, -33], [-33, 33], [33, 33]];
        for (const [x, z] of corners) {
            // --- facade: window slits, steel door, pilasters, drainpipe ---
            const facade = [];
            const plasterBits = [];
            for (let i = -1; i <= 1; i++) {
                // window slits on the inner faces (local -z and +x)
                facade.push({ w: 0.9, h: 0.32, d: 0.14, x: i * 1.9, y: 4.4, z: -3.53 });
                facade.push({ w: 0.14, h: 0.32, d: 0.9, x: 3.53, y: 4.4, z: i * 1.9 });
                facade.push({ w: 0.9, h: 0.14, d: 0.1, x: i * 1.9, y: 4.15, z: -3.6 });
            }
            // steel door + frame
            facade.push({ w: 1.7, h: 2.4, d: 0.12, x: 0, y: 1.2, z: -3.54 });
            facade.push({ w: 2.0, h: 0.16, d: 0.2, x: 0, y: 2.46, z: -3.56 });
            // pilasters at the corners
            for (const sx of [-1, 1]) {
                facade.push({ w: 0.5, h: 6.4, d: 0.5, x: sx * 3.35, y: 3.2, z: -3.35 });
                facade.push({ w: 0.5, h: 6.4, d: 0.5, x: 3.35, y: 3.2, z: sx * 3.35 });
            }
            // drainpipe
            facade.push({ cyl: { r: 0.11, h: 6.2, seg: 8 }, x: -3.56, y: 3.1, z: -3.2 });
            facade.push({ cyl: { r: 0.16, h: 0.2, seg: 8 }, x: -3.56, y: 0.3, z: -3.2 });
            // weathering patches
            plasterBits.push({ w: 2.2, h: 1.6, d: 0.06, x: -1.6, y: 2.1, z: -3.57 });
            plasterBits.push({ w: 0.06, h: 1.4, d: 2.0, x: 3.57, y: 3.0, z: 1.4 });

            const fac = this._staticParts(facade, this.MATS.gunmetal, 'metal');
            fac.position.set(x, 0, z);
            fac.rotation.y = z > 0 ? 0 : Math.PI;
            const pla = this._staticParts(plasterBits, this.MATS.plaster, 'stone');
            pla.position.set(x, 0, z);
            pla.rotation.y = z > 0 ? 0 : Math.PI;

            const parts = [];
            // roof slab + railing
            parts.push({ w: 7.4, h: 0.22, d: 7.4, x: 0, y: 6.6, z: 0 });
            for (const sx of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    parts.push({ w: 0.1, h: 1.1, d: 0.1, x: sx * 3.4, y: 7.2, z: sz * 3.4 });
                }
            }
            parts.push({ w: 6.9, h: 0.08, d: 0.08, x: 0, y: 7.7, z: 3.4 });
            parts.push({ w: 6.9, h: 0.08, d: 0.08, x: 0, y: 7.7, z: -3.4 });
            parts.push({ w: 0.08, h: 0.08, d: 6.9, x: 3.4, y: 7.7, z: 0 });
            // ladder on the inner face
            for (let i = 0; i < 12; i++) {
                parts.push({ w: 1.0, h: 0.06, d: 0.06, x: 0, y: 0.9 + i * 0.55, z: -3.6 });
            }
            parts.push({ w: 0.07, h: 6.6, d: 0.07, x: -0.55, y: 3.3, z: -3.6 });
            parts.push({ w: 0.07, h: 6.6, d: 0.07, x: 0.55, y: 3.3, z: -3.6 });
            const decor = this._staticParts(parts, this.MATS.paintedMetal, 'metal');
            decor.position.set(x, 0, z);
            decor.rotation.y = z > 0 ? 0 : Math.PI;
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

    /** Nearest free standing point around (x,z) — used to escape geometry. */
    nearestFree(x, z, feetY, rad = 0.42) {
        for (let r = 0.4; r <= 3.6; r += 0.4) {
            for (let i = 0; i < 12; i++) {
                const a = (i / 12) * Math.PI * 2 + r * 0.7;
                const nx = x + Math.cos(a) * r;
                const nz = z + Math.sin(a) * r;
                if (!this.blocked(nx, nz, feetY, rad)) return { x: nx, z: nz };
            }
        }
        return null;
    },

    /**
     * Hard guarantee that an actor never ends a frame inside solid geometry.
     *
     * 1) If the body volume overlaps a solid whose top is within step range,
     *    lift the actor onto that surface (standing up on a crate/walkway).
     * 2) Otherwise, if the actor is still blocked, slide out to the nearest
     *    free point so nobody can ever get welded into a prop.
     *
     * `pos` is the EYE position; `eyeH` converts it to the feet height.
     */
    unstick(pos, eyeH, rad = 0.42, bodyH = 1.8) {
        let feet = pos.y - eyeH;
        let lift = -Infinity;
        const climbLimit = feet + 1.25;
        const consider = (minY, maxY, inside) => {
            if (!inside) return;
            if (maxY <= feet + 0.02) return;              // already on or above it
            if (minY > feet + bodyH * 0.5) return;        // ceiling, not a floor
            if (maxY > climbLimit) return;                // wall too tall to climb
            lift = Math.max(lift, maxY);
        };
        for (const c of this.colliders) {
            const inside = pos.x + rad > c.minX && pos.x - rad < c.maxX &&
                pos.z + rad > c.minZ && pos.z - rad < c.maxZ;
            consider(c.minY, c.maxY, inside);
        }
        for (const o of this.obbs) {
            consider(o.minY, o.maxY, this._insideOBB(o, pos.x, pos.z, rad));
        }
        if (lift > feet + 0.02) {
            pos.y = lift + eyeH;
            return true;
        }
        if (this.blocked(pos.x, pos.z, feet, rad)) {
            const escape = this.nearestFree(pos.x, pos.z, feet, rad);
            if (escape) {
                pos.x = escape.x;
                pos.z = escape.z;
                return true;
            }
        }
        return false;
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
