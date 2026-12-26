/**
 * Lighting & atmosphere presets.
 *
 * Three hand-tuned looks share one scene graph: switching a preset only swaps
 * light colours/intensities, fog, sky shader uniforms and a small group of
 * floodlight fixtures — no geometry rebuild, no shader recompilation storm.
 */

import * as THREE from 'three';

export const PRESETS = {
    golden: {
        id: 'golden',
        name: 'پاسگاه کویری — ساعت طلایی',
        short: 'ساعت طلایی',
        // harder key light + cooler sky rim: the contrast ratio between lit and
        // shadowed faces is what sells a physically-shot scene
        dir: { color: 0xffdcae, intensity: 3.15, pos: [44, 52, -52] },
        hemi: { sky: 0x8ec5ff, ground: 0xbe9160, intensity: 0.54 },
        rim: { color: 0x8fd8ff, intensity: 0.95, pos: [-40, 25, 45] },
        fog: { color: 0xd8b992, density: 0.0104 },
        exposure: 1.06,
        sky: {
            horizon: 0xffae6a, mid: 0x5ca3eb, zenith: 0x17479e,
            sun: 0xfff2d0, sunDir: [0.55, 0.48, -0.68], sunPower: 2.2, clouds: 1.0,
            ground: 0x735638, stars: 0.0
        },
        floodlights: 0,
        ambientBoost: 0.0
    },
    night: {
        id: 'night',
        name: 'عملیات شبانه — نورافکن تاکتیکی',
        short: 'عملیات شبانه',
        dir: { color: 0x9ec5ff, intensity: 0.6, pos: [30, 60, -40] },
        hemi: { sky: 0x1e3a8a, ground: 0x111827, intensity: 0.42 },
        rim: { color: 0x38bdf8, intensity: 0.85, pos: [-38, 22, 44] },
        fog: { color: 0x0b1220, density: 0.017 },
        exposure: 1.18,
        sky: {
            horizon: 0x152a4a, mid: 0x0a1730, zenith: 0x02060f,
            sun: 0xbfdbfe, sunDir: [-0.42, 0.5, 0.6], sunPower: 0.55, clouds: 0.25,
            ground: 0x0a1018, stars: 1.0
        },
        floodlights: 1,
        ambientBoost: 0.0
    },
    overcast: {
        id: 'overcast',
        name: 'اسکله صنعتی — آسمان ابری',
        short: 'اسکله صنعتی',
        dir: { color: 0xdbeafe, intensity: 1.05, pos: [18, 58, -30] },
        hemi: { sky: 0xbfe4fb, ground: 0x64748b, intensity: 1.0 },
        rim: { color: 0x94a3b8, intensity: 0.45, pos: [-42, 30, 38] },
        fog: { color: 0x9aa8b8, density: 0.013 },
        exposure: 0.98,
        sky: {
            horizon: 0xc2ccd8, mid: 0x9fb2c6, zenith: 0x7d8fa4,
            sun: 0xf1f5f9, sunDir: [0.2, 0.75, 0.35], sunPower: 0.6, clouds: 1.0,
            ground: 0x6b7280, stars: 0.0
        },
        floodlights: 0,
        ambientBoost: 0.12
    }
};

export const PRESET_ORDER = ['golden', 'night', 'overcast'];

export const Lighting = {
    scene: null,
    renderer: null,
    dirLight: null,
    hemiLight: null,
    rimLight: null,
    skyMat: null,
    floodGroup: null,
    floodLights: [],
    current: 'golden',
    _owned: [],

    init(refs) {
        Object.assign(this, refs);
        this._buildFloodlights();
        this.apply('golden');
    },

    _buildFloodlights() {
        if (!this.scene) return;
        const group = new THREE.Group();
        group.visible = false;
        this.scene.add(group);
        this.floodGroup = group;

        const spots = [
            { pos: [-30, 11, -30], target: [-26, 2, -24], color: 0xdbeafe, intensity: 260 },
            { pos: [30, 11, 30], target: [26, 2, 24], color: 0xfef3c7, intensity: 240 },
            { pos: [0, 12, -30], target: [0, 2, -14], color: 0xdbeafe, intensity: 220 },
            { pos: [0, 12, 30], target: [0, 2, 14], color: 0xfef3c7, intensity: 220 }
        ];

        for (const s of spots) {
            const head = new THREE.Mesh(
                new THREE.BoxGeometry(1.1, 0.28, 0.6),
                new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.7, roughness: 0.4 })
            );
            head.position.set(s.pos[0], s.pos[1], s.pos[2]);
            head.lookAt(s.target[0], s.target[1], s.target[2]);
            group.add(head);

            const lens = new THREE.Mesh(
                new THREE.PlaneGeometry(0.9, 0.34),
                new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.95 })
            );
            lens.position.copy(head.position);
            lens.quaternion.copy(head.quaternion);
            lens.translateZ(0.32);
            group.add(lens);

            const spot = new THREE.SpotLight(s.color, s.intensity, 70, Math.PI / 5.2, 0.55, 1.4);
            spot.position.set(s.pos[0], s.pos[1], s.pos[2]);
            spot.target.position.set(s.target[0], s.target[1], s.target[2]);
            spot.castShadow = false;
            group.add(spot, spot.target);
            this.floodLights.push(spot);

            // light cone (fake volumetrics, very cheap)
            const cone = new THREE.Mesh(
                new THREE.ConeGeometry(4.2, 15, 18, 1, true),
                new THREE.MeshBasicMaterial({
                    color: s.color, transparent: true, opacity: 0.045,
                    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
                })
            );
            cone.position.set(s.pos[0], s.pos[1] - 7.2, s.pos[2]);
            cone.rotation.x = Math.PI;
            group.add(cone);
        }
    },

    preset() {
        return PRESETS[this.current] || PRESETS.golden;
    },

    exposureMultiplier() {
        return this.preset().exposure;
    },

    apply(presetId) {
        const p = PRESETS[presetId] ? PRESETS[presetId] : PRESETS.golden;
        this.current = p.id;

        if (this.dirLight) {
            this.dirLight.color.setHex(p.dir.color);
            this.dirLight.intensity = p.dir.intensity;
            this.dirLight.position.set(p.dir.pos[0], p.dir.pos[1], p.dir.pos[2]);
        }
        if (this.hemiLight) {
            this.hemiLight.color.setHex(p.hemi.sky);
            this.hemiLight.groundColor.setHex(p.hemi.ground);
            this.hemiLight.intensity = p.hemi.intensity + p.ambientBoost;
        }
        if (this.rimLight) {
            this.rimLight.color.setHex(p.rim.color);
            this.rimLight.intensity = p.rim.intensity;
            this.rimLight.position.set(p.rim.pos[0], p.rim.pos[1], p.rim.pos[2]);
        }
        if (this.scene && this.scene.fog) {
            this.scene.fog.color.setHex(p.fog.color);
            this.scene.fog.density = p.fog.density;
        }
        if (this.skyMat && this.skyMat.uniforms) {
            const u = this.skyMat.uniforms;
            if (u.uHorizon) u.uHorizon.value.setHex(p.sky.horizon);
            if (u.uMid) u.uMid.value.setHex(p.sky.mid);
            if (u.uZenith) u.uZenith.value.setHex(p.sky.zenith);
            if (u.uGround) u.uGround.value.setHex(p.sky.ground);
            if (u.uSunColor) u.uSunColor.value.setHex(p.sky.sun);
            if (u.uSunPower) u.uSunPower.value = p.sky.sunPower;
            if (u.uClouds) u.uClouds.value = p.sky.clouds;
            if (u.uSunDir) u.uSunDir.value.set(p.sky.sunDir[0], p.sky.sunDir[1], p.sky.sunDir[2]).normalize();
            if (u.uStars) u.uStars.value = p.sky.stars ?? 0;
        }
        if (this.floodGroup) {
            const on = p.floodlights > 0;
            this.floodGroup.visible = on;
            for (const l of this.floodLights) l.visible = on;
        }
        return p;
    }
};
