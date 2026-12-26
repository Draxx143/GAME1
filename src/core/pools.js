/**
 * Object pooling for every short-lived visual effect.
 *
 * Before Phase 1 the game allocated a new BufferGeometry / Mesh / Material for
 * every tracer, particle, casing, decal and bullet hole — hundreds of GPU
 * allocations per second, which caused GC hitches and unbounded VRAM growth.
 *
 * Every pool here is pre-allocated once, reuses its geometry + materials and
 * hides (never destroys) its members. `dispose()` frees the whole pool for a
 * clean map / match teardown.
 */

import * as THREE from 'three';
import { settings } from './store.js';
import { AudioSys } from './audio.js';

const TRACER_COUNT = 64;
const CASING_COUNT = 40;
const DECAL_COUNT = 96;
const PARTICLE_COUNT = 320;
const DMG_NUMBER_COUNT = 28;
const SMOKE_COUNT = 56;
const SHOCK_COUNT = 8;

export const Pools = {
    scene: null,
    camera: null,
    mats: {},
    domLayer: null,
    /** Injected by the engine: (position, velocity, radius, restitution) => boolean */
    collide: null,

    _ready: false,
    _tracers: [],
    _casings: [],
    _decals: [],
    _decalIndex: 0,
    _particles: [],
    _particleIndex: 0,
    _smoke: [],
    _smokeIndex: 0,
    _smokeTex: null,
    _shock: [],
    _shockIndex: 0,
    _particleMats: new Map(),
    _dmg: [],
    _dmgIndex: 0,
    _tracerGeo: null,
    _particleGeo: null,
    _decalGeo: null,
    _casingGeo: null,
    _tmpVec: new THREE.Vector3(),
    _counters: { tracers: 0, particles: 0, casings: 0, decals: 0 },

    init({ scene, camera, mats, domLayer }) {
        if (this._ready) return;
        this.scene = scene;
        this.camera = camera;
        this.mats = mats || {};
        this.domLayer = domLayer || document.getElementById('damage-numbers');

        // ---- Tracers -------------------------------------------------
        this._tracerGeo = new THREE.BufferGeometry();
        this._tracerGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        for (let i = 0; i < TRACER_COUNT; i++) {
            const mat = new THREE.LineBasicMaterial({
                color: 0xffe082, transparent: true, opacity: 0.9, depthWrite: false
            });
            const line = new THREE.Line(this._tracerGeo.clone(), mat);
            line.frustumCulled = false;
            line.visible = false;
            line.renderOrder = 3;
            scene.add(line);
            this._tracers.push({ line, mat, life: 0, maxLife: 0.08, active: false });
        }

        // ---- Casings -------------------------------------------------
        this._casingGeo = new THREE.CylinderGeometry(0.01, 0.01, 0.04, 6);
        this._casingGeo.rotateX(Math.PI / 2);
        const casingMat = this.mats.brass || new THREE.MeshStandardMaterial({ color: 0xd9a036, metalness: 0.9, roughness: 0.22 });
        for (let i = 0; i < CASING_COUNT; i++) {
            const mesh = new THREE.Mesh(this._casingGeo, casingMat);
            mesh.visible = false;
            mesh.frustumCulled = true;
            scene.add(mesh);
            this._casings.push({
                mesh, vel: new THREE.Vector3(), life: 0, active: false, bounced: false, spins: 0
            });
        }

        // ---- Bullet decals ------------------------------------------
        this._decalGeo = new THREE.PlaneGeometry(0.16, 0.16);
        for (let i = 0; i < DECAL_COUNT; i++) {
            const mat = new THREE.MeshBasicMaterial({
                color: 0x111111, transparent: true, opacity: 0.85, depthWrite: false,
                polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
            });
            const mesh = new THREE.Mesh(this._decalGeo, mat);
            mesh.visible = false;
            mesh.renderOrder = 2;
            scene.add(mesh);
            this._decals.push({ mesh, mat, life: 0, active: false });
        }

        // ---- Impact particles ---------------------------------------
        this._particleGeo = new THREE.BoxGeometry(0.085, 0.085, 0.085);
        for (let i = 0; i < PARTICLE_COUNT; i++) {
            const mesh = new THREE.Mesh(this._particleGeo, this._particleMatFor(0xffffff));
            mesh.visible = false;
            scene.add(mesh);
            this._particles.push({
                mesh, vel: new THREE.Vector3(), life: 0, maxLife: 0.4,
                gravity: 16, drag: 0, active: false, shrink: true, baseScale: 1
            });
        }

        // ---- Smoke wisps (billboarded, soft radial sprite) -----------
        {
            const c = document.createElement('canvas');
            c.width = c.height = 64;
            const cx = c.getContext('2d');
            const grad = cx.createRadialGradient(32, 32, 2, 32, 32, 31);
            grad.addColorStop(0, 'rgba(255,255,255,0.95)');
            grad.addColorStop(0.45, 'rgba(220,220,220,0.45)');
            grad.addColorStop(1, 'rgba(200,200,200,0)');
            cx.fillStyle = grad;
            cx.fillRect(0, 0, 64, 64);
            this._smokeTex = new THREE.CanvasTexture(c);
            this._smokeTex.colorSpace = THREE.SRGBColorSpace;
        }
        for (let i = 0; i < SMOKE_COUNT; i++) {
            const mat = new THREE.SpriteMaterial({
                map: this._smokeTex, transparent: true, depthWrite: false, opacity: 0,
                color: 0xd9d5cd, blending: THREE.NormalBlending
            });
            const sp = new THREE.Sprite(mat);
            sp.visible = false;
            sp.renderOrder = 4;
            scene.add(sp);
            this._smoke.push({ sprite: sp, mat, life: 0, maxLife: 1, vel: new THREE.Vector3(), growth: 1, active: false, startScale: 0.2 });
        }

        // ---- Shockwave rings (explosions) ---------------------------
        const shockGeo = new THREE.RingGeometry(0.55, 0.7, 32);
        for (let i = 0; i < SHOCK_COUNT; i++) {
            const mat = new THREE.MeshBasicMaterial({
                color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false,
                blending: THREE.AdditiveBlending, side: THREE.DoubleSide
            });
            const mesh = new THREE.Mesh(shockGeo, mat);
            mesh.visible = false;
            mesh.rotation.x = -Math.PI / 2;
            scene.add(mesh);
            this._shock.push({ mesh, mat, life: 0, maxLife: 0.5, radius: 8, active: false });
        }
        this._shockGeo = shockGeo;

        // ---- Floating damage numbers (pooled DOM nodes) --------------
        if (this.domLayer) {
            for (let i = 0; i < DMG_NUMBER_COUNT; i++) {
                const el = document.createElement('div');
                el.className = 'absolute font-black ltr pointer-events-none will-change-transform';
                el.style.opacity = '0';
                el.style.textShadow = '0 2px 6px rgba(0,0,0,0.9)';
                this.domLayer.appendChild(el);
                this._dmg.push({ el, life: 0, active: false });
            }
        }

        this._ready = true;
    },

    /**
     * One throwaway render that uploads every pooled geometry / shader variant.
     * Without it the first tracer, casing and bullet-hole of a match pay the
     * full shader-compile + buffer-upload cost in the middle of a firefight.
     */
    warmup(renderer) {
        if (this._warmed || !this._ready || !renderer || !this.scene) return;
        this._warmed = true;
        try {
            const sc = new THREE.Scene();
            const cam = new THREE.PerspectiveCamera(55, 1, 0.1, 50);
            cam.position.set(0, 0, 0);
            let i = 0;
            const place = (obj) => {
                obj.position.set((i % 3) * 0.4 - 0.4, 0, -2 - (i % 4) * 0.3);
                i++;
                sc.add(obj);
            };
            const t = this._tracers[0];
            if (t) {
                const line = new THREE.Line(t.line.geometry, t.mat);
                line.geometry.attributes.position.needsUpdate = true;
                place(line);
            }
            const c = this._casings[0];
            if (c) place(new THREE.Mesh(c.mesh.geometry, c.mesh.material));
            const d = this._decals[0];
            if (d) place(new THREE.Mesh(d.mesh.geometry, d.mat));
            if (this._particleGeo && this._particles[0]) place(new THREE.Mesh(this._particleGeo, this._particles[0].mesh.material));
            const sh = this._shock[0];
            if (sh) place(new THREE.Mesh(sh.mesh.geometry, sh.mat));
            const sm = this._smoke[0];
            if (sm) place(new THREE.Sprite(sm.mat));
            renderer.render(sc, cam);
            sc.clear();
        } catch (e) { /* warmup is best-effort */ }
    },

    _particleMatFor(hex) {
        const key = hex >>> 0;
        let mat = this._particleMats.get(key);
        if (!mat) {
            if (this._particleMats.size > 32) {
                // Recycle the oldest colour to keep material count bounded.
                const firstKey = this._particleMats.keys().next().value;
                const dead = this._particleMats.get(firstKey);
                dead.dispose();
                this._particleMats.delete(firstKey);
            }
            mat = new THREE.MeshBasicMaterial({ color: hex });
            this._particleMats.set(key, mat);
        }
        return mat;
    },

    /* ------------------------------------------------------------- */
    /* Spawning                                                       */
    /* ------------------------------------------------------------- */

    tracer(from, to, color = 0xffe082) {
        if (!this._ready) return;
        let slot = null;
        for (const t of this._tracers) {
            if (!t.active) { slot = t; break; }
        }
        if (!slot) slot = this._tracers[this._counters.tracers++ % TRACER_COUNT];
        const arr = slot.line.geometry.attributes.position.array;
        arr[0] = from.x; arr[1] = from.y; arr[2] = from.z;
        arr[3] = to.x; arr[4] = to.y; arr[5] = to.z;
        slot.line.geometry.attributes.position.needsUpdate = true;
        slot.line.geometry.computeBoundingSphere();
        slot.mat.color.setHex(color);
        slot.mat.opacity = 0.9;
        slot.line.visible = true;
        slot.life = slot.maxLife = 0.08;
        slot.active = true;
    },

    casing(origin, right) {
        if (!settings.particles || !this._ready) return;
        let slot = null;
        for (const c of this._casings) { if (!c.active) { slot = c; break; } }
        if (!slot) slot = this._casings[this._counters.casings++ % CASING_COUNT];
        slot.mesh.position.copy(origin);
        slot.mesh.visible = true;
        slot.mesh.rotation.set(0, 0, 0);
        slot.vel.copy(right);
        slot.life = 1.6;
        slot.bounced = false;
        slot.spins = 0;
        slot.active = true;
    },

    decal(point, normal, color = 0x111111) {
        if (!this._ready) return;
        let slot = null;
        for (const d of this._decals) { if (!d.active) { slot = d; break; } }
        if (!slot) {
            slot = this._decals[this._decalIndex++ % DECAL_COUNT];
            slot.active = false;
        }
        slot.mesh.position.copy(point).addScaledVector(normal, 0.016);
        slot.mesh.lookAt(this._tmpVec.copy(point).add(normal));
        slot.mat.color.setHex(color);
        slot.mat.opacity = 0.85;
        slot.mesh.visible = true;
        slot.life = 14;
        slot.active = true;
    },

    /**
     * Generic impact burst.
     * opts: { gravity, drag, life, size, spread, up }
     */
    particles(point, color, count = 6, speed = 5, opts = {}) {
        if (!settings.particles || !this._ready) return;
        const quality = settings.graphics === 'low' ? 0.45 : settings.graphics === 'medium' ? 0.7 : 1;
        const n = Math.max(1, Math.round(count * quality));
        const gravity = opts.gravity ?? 16;
        const drag = opts.drag ?? 0;
        const lifeBase = opts.life ?? 0.4;
        const size = opts.size ?? 1;
        const up = opts.up ?? 1;
        const mat = this._particleMatFor(color);
        for (let i = 0; i < n; i++) {
            let slot = null;
            for (let k = 0; k < PARTICLE_COUNT; k++) {
                const cand = this._particles[(this._particleIndex + k) % PARTICLE_COUNT];
                if (!cand.active) { slot = cand; this._particleIndex = (this._particleIndex + k + 1) % PARTICLE_COUNT; break; }
            }
            if (!slot) {
                slot = this._particles[this._particleIndex++ % PARTICLE_COUNT];
            }
            slot.mesh.material = mat;
            slot.mesh.position.copy(point);
            slot.mesh.visible = true;
            slot.baseScale = size * (0.6 + Math.random() * 0.9);
            slot.mesh.scale.setScalar(slot.baseScale);
            slot.vel.set(
                (Math.random() - 0.5) * speed,
                Math.random() * speed * up,
                (Math.random() - 0.5) * speed
            );
            slot.gravity = gravity;
            slot.drag = drag;
            slot.life = slot.maxLife = lifeBase * (0.7 + Math.random() * 0.6);
            slot.shrink = opts.shrink !== false;
            slot.active = true;
        }
    },

    /** Soft smoke wisp (muzzle smoke, barrel smoke, dust plumes). */
    smoke(point, opts = {}) {
        if (!settings.particles || !this._ready) return;
        let slot = null;
        for (let k = 0; k < SMOKE_COUNT; k++) {
            const cand = this._smoke[(this._smokeIndex + k) % SMOKE_COUNT];
            if (!cand.active) { slot = cand; this._smokeIndex = (this._smokeIndex + k + 1) % SMOKE_COUNT; break; }
        }
        if (!slot) slot = this._smoke[this._smokeIndex++ % SMOKE_COUNT];
        slot.sprite.position.copy(point);
        slot.sprite.visible = true;
        slot.startScale = opts.size ?? 0.12;
        slot.sprite.scale.setScalar(slot.startScale);
        slot.mat.color.setHex(opts.color ?? 0xd9d5cd);
        slot.mat.opacity = opts.opacity ?? 0.35;
        slot.vel.set(
            opts.vx ?? (Math.random() - 0.5) * 0.25,
            opts.vy ?? 0.5 + Math.random() * 0.45,
            opts.vz ?? (Math.random() - 0.5) * 0.25
        );
        slot.growth = opts.growth ?? 1.8;
        slot.life = slot.maxLife = opts.life ?? 0.9;
        slot.drag = opts.drag ?? 1.2;
        slot.active = true;
    },

    /** Expanding shockwave ring for explosions. */
    shockwave(point, radius = 8, color = 0xffd9a0) {
        if (!this._ready) return;
        let slot = null;
        for (let k = 0; k < SHOCK_COUNT; k++) {
            const cand = this._shock[(this._shockIndex + k) % SHOCK_COUNT];
            if (!cand.active) { slot = cand; this._shockIndex = (this._shockIndex + k + 1) % SHOCK_COUNT; break; }
        }
        if (!slot) slot = this._shock[this._shockIndex++ % SHOCK_COUNT];
        slot.mesh.position.copy(point);
        slot.mesh.position.y = Math.max(0.08, point.y - 0.02);
        slot.mesh.visible = true;
        slot.radius = radius;
        slot.mesh.scale.setScalar(0.4);
        slot.mat.color.setHex(color);
        slot.mat.opacity = 0.85;
        slot.life = slot.maxLife = 0.55;
        slot.active = true;
    },

    /** Metal ricochet: a short hot spark line plus a couple of embers. */
    ricochet(point, direction) {
        if (!this._ready) return;
        const dir = this._tmpVec.copy(direction).normalize();
        const end = point.clone().addScaledVector(dir, 1.6 + Math.random() * 2.2);
        end.y += 0.35;
        this.tracer(point, end, 0xffe1a3);
        this.particles(point, 0xffc46b, 4, 7, { life: 0.22, size: 0.55 });
    },

    /** Floating damage number with own (pooled) DOM node. */
    dmgNumber(worldPos, dmg, isHead, camera) {
        if (!settings.dmgNums || !this._ready || !this._dmg.length) return;
        const cam = camera || this.camera;
        if (!cam) return;
        const v = this._tmpVec.copy(worldPos).project(cam);
        if (v.z > 1) return;
        const x = (v.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
        let slot = null;
        for (const d of this._dmg) { if (!d.active) { slot = d; break; } }
        if (!slot) slot = this._dmg[this._dmgIndex++ % DMG_NUMBER_COUNT];
        const el = slot.el;
        el.textContent = isHead ? `${dmg}!` : String(dmg);
        el.className = `absolute font-black ltr pointer-events-none ${isHead ? 'text-amber-300 text-2xl' : 'text-white text-base'}`;
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        el.style.opacity = '1';
        // restart the CSS animation without leaking a timer per hit
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = '';
        el.classList.add('anim-dmg');
        slot.life = 0.8;
        slot.active = true;
    },

    /* ------------------------------------------------------------- */
    /* Simulation                                                     */
    /* ------------------------------------------------------------- */
    update(dt) {
        if (!this._ready) return;

        // Tracers fade fast.
        for (const t of this._tracers) {
            if (!t.active) continue;
            t.life -= dt;
            if (t.life <= 0) {
                t.active = false;
                t.line.visible = false;
                continue;
            }
            t.mat.opacity = Math.max(0, (t.life / t.maxLife) * 0.9);
        }

        // Casings: full collision against arena geometry (walls, ramps, crates).
        for (const c of this._casings) {
            if (!c.active) continue;
            c.vel.y -= 14 * dt;
            const nx = c.mesh.position.x + c.vel.x * dt;
            const ny = c.mesh.position.y + c.vel.y * dt;
            const nz = c.mesh.position.z + c.vel.z * dt;
            c.mesh.position.set(nx, ny, nz);
            if (this.collide && this.collide(c.mesh.position, c.vel, 0.03, 0.35)) {
                if (!c.bounced) {
                    c.bounced = true;
                    AudioSys.playClink();
                }
            }
            c.mesh.rotation.x += 18 * dt;
            c.mesh.rotation.z += 14 * dt;
            c.life -= dt;
            if (c.life <= 0) {
                c.active = false;
                c.mesh.visible = false;
            }
        }

        // Impact particles.
        for (const p of this._particles) {
            if (!p.active) continue;
            p.vel.y -= p.gravity * dt;
            if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
            p.mesh.position.addScaledVector(p.vel, dt);
            p.life -= dt;
            if (p.life <= 0) {
                p.active = false;
                p.mesh.visible = false;
                continue;
            }
            if (p.shrink) {
                const k = Math.max(0.05, p.life / p.maxLife);
                p.mesh.scale.setScalar(p.baseScale * k);
            }
        }

        // Decals gradually fade out so the map never gets polluted.
        for (const d of this._decals) {
            if (!d.active) continue;
            d.life -= dt;
            if (d.life <= 0) {
                d.active = false;
                d.mesh.visible = false;
            } else if (d.life < 3) {
                d.mat.opacity = 0.85 * (d.life / 3);
            }
        }

        // Smoke wisps: rise, expand, fade.
        for (const sm of this._smoke) {
            if (!sm.active) continue;
            sm.life -= dt;
            if (sm.life <= 0) {
                sm.active = false;
                sm.sprite.visible = false;
                continue;
            }
            const k = sm.life / sm.maxLife;
            sm.vel.y += 0.25 * dt;
            if (sm.drag) sm.vel.multiplyScalar(Math.max(0, 1 - sm.drag * dt));
            sm.sprite.position.addScaledVector(sm.vel, dt);
            sm.sprite.scale.setScalar(sm.startScale * (1 + (1 - k) * sm.growth * 3.2));
            sm.mat.opacity = Math.max(0, k * k * 0.4);
        }

        // Shockwave rings expand and fade.
        for (const sh of this._shock) {
            if (!sh.active) continue;
            sh.life -= dt;
            if (sh.life <= 0) {
                sh.active = false;
                sh.mesh.visible = false;
                continue;
            }
            const t = 1 - sh.life / sh.maxLife;
            sh.mesh.scale.setScalar(0.4 + t * sh.radius);
            sh.mat.opacity = Math.max(0, (1 - t) * 0.85);
        }

        // Damage numbers are DOM: expire by timer, hide by opacity.
        for (const d of this._dmg) {
            if (!d.active) continue;
            d.life -= dt;
            if (d.life <= 0) {
                d.active = false;
                d.el.style.opacity = '0';
                d.el.classList.remove('anim-dmg');
            }
        }
    },

    /** Hard reset (new match / map rebuild) — keeps the pools allocated. */
    reset() {
        for (const t of this._tracers) { t.active = false; t.line.visible = false; }
        for (const c of this._casings) { c.active = false; c.mesh.visible = false; }
        for (const d of this._decals) { d.active = false; d.mesh.visible = false; }
        for (const p of this._particles) { p.active = false; p.mesh.visible = false; }
        for (const d of this._dmg) { d.active = false; d.el.style.opacity = '0'; d.el.classList.remove('anim-dmg'); }
        for (const sm of this._smoke) { sm.active = false; sm.sprite.visible = false; }
        for (const sh of this._shock) { sh.active = false; sh.mesh.visible = false; }
    },

    /** Fully release GPU resources (page teardown / HMR). */
    dispose() {
        if (!this._ready) return;
        for (const t of this._tracers) { t.line.geometry.dispose(); t.mat.dispose(); this.scene.remove(t.line); }
        for (const c of this._casings) this.scene.remove(c.mesh);
        for (const d of this._decals) { d.mat.dispose(); this.scene.remove(d.mesh); }
        for (const p of this._particles) this.scene.remove(p.mesh);
        for (const m of this._particleMats.values()) m.dispose();
        for (const sm of this._smoke) { sm.mat.dispose(); this.scene.remove(sm.sprite); }
        for (const sh of this._shock) { sh.mat.dispose(); this.scene.remove(sh.mesh); }
        if (this._shockGeo) this._shockGeo.dispose();
        if (this._smokeTex) this._smokeTex.dispose();
        this._particleGeo.dispose();
        this._decalGeo.dispose();
        if (this._tracerGeo) this._tracerGeo.dispose();
        this._casingGeo.dispose();
        this._particleMats.clear();
        this._tracers.length = 0;
        this._casings.length = 0;
        this._decals.length = 0;
        this._particles.length = 0;
        this._dmg.forEach((d) => d.el.remove());
        this._dmg.length = 0;
        this._ready = false;
    }
};
