/**
 * Cinematic colour grade + lens effects.
 *
 * Runs as the LAST composer pass (after OutputPass, i.e. in display space):
 *  - radial chromatic aberration (subtle, edge-weighted)
 *  - unsharp mask for crispy edges
 *  - lift / contrast / gain / saturation grade with a per-preset tint
 *  - vignette, film grain
 *  - damage pulse that bleeds red into the corners at low health
 *
 * One pass, no extra render targets, ~0.4ms at 1080p on integrated GPUs.
 */

import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const CinematicGradeShader = {
    name: 'CinematicGradeShader',
    uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uStrength: { value: 1 },
        uVignette: { value: 0.55 },
        uGrain: { value: 0.055 },
        uAberration: { value: 1.0 },
        uSaturation: { value: 1.05 },
        uContrast: { value: 1.09 },
        uSharpen: { value: 1.0 },
        uDamage: { value: 0 },
        uSpeed: { value: 0 },
        uLift: { value: new THREE.Color(0.014, 0.016, 0.026) },
        uGain: { value: new THREE.Color(1.03, 1.0, 0.965) },
        uTint: { value: new THREE.Color(1.0, 1.0, 1.0) }
    },
    vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse;
        uniform float uTime, uStrength, uVignette, uGrain, uAberration;
        uniform float uSaturation, uContrast, uSharpen, uDamage, uSpeed;
        uniform vec3 uLift, uGain, uTint;
        varying vec2 vUv;

        float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }

        void main() {
            vec2 uv = vUv;
            vec2 c = uv - 0.5;
            float r2 = dot(c, c);
            vec3 src = texture2D(tDiffuse, uv).rgb;

            // --- chromatic aberration, stronger toward the corners ------
            float ab = uAberration * 0.0022 * (0.2 + r2 * 2.2);
            vec3 col;
            col.r = texture2D(tDiffuse, uv + c * ab).r;
            col.g = src.g;
            col.b = texture2D(tDiffuse, uv - c * ab).b;

            // --- unsharp mask -------------------------------------------
            vec2 px = vec2(1.0 / 1600.0, 1.0 / 900.0) * 0.85;
            vec3 blur = (
                texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb +
                texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb +
                texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb +
                texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb
            ) * 0.25;
            col += (col - blur) * 0.42 * uSharpen;

            // --- lift / contrast / gain / saturation ---------------------
            col = col * uGain + uLift * (1.0 - col);
            col = (col - 0.5) * uContrast + 0.5;
            float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = mix(vec3(luma), col, uSaturation) * uTint;

            // --- sprint motion smear (radial, 3 extra taps) --------------
            if (uSpeed > 0.02) {
                vec3 acc = col;
                for (int i = 1; i <= 3; i++) {
                    float f = 1.0 + float(i) * 0.0075 * uSpeed;
                    acc += texture2D(tDiffuse, (uv - 0.5) * f + 0.5).rgb;
                }
                col = mix(col, acc * 0.25, clamp(uSpeed, 0.0, 1.0) * 0.5);
            }

            // --- vignette ------------------------------------------------
            float vig = smoothstep(1.05, 0.22, length(c) * 1.22);
            col *= mix(1.0, vig, uVignette);

            // --- low-health damage bleed ---------------------------------
            float dmg = smoothstep(0.16, 0.6, length(c)) * uDamage;
            col = mix(col, vec3(0.45, 0.035, 0.03), clamp(dmg, 0.0, 0.85));

            // --- film grain ----------------------------------------------
            float g = hash(uv * vec2(1387.0, 971.0) + fract(uTime * 0.37) * 91.7) - 0.5;
            col += g * uGrain * (1.0 - luma * 0.55);

            gl_FragColor = vec4(mix(src, col, clamp(uStrength, 0.0, 1.0)), 1.0);
        }
    `
};

/** Create the pass (added after OutputPass so it grades display-space pixels). */
export function createGradePass() {
    const pass = new ShaderPass(CinematicGradeShader);
    pass.material.uniforms.uStrength.value = 1;
    return pass;
}

/** Per-preset grade tinting so each lighting mood keeps its own signature. */
export const GRADE_PRESETS = {
    golden: {
        saturation: 1.02, contrast: 1.10, lift: [0.018, 0.014, 0.024],
        gain: [1.05, 1.0, 0.94], tint: [1.03, 1.0, 0.97], vignette: 0.55, grain: 0.055
    },
    night: {
        saturation: 0.88, contrast: 1.14, lift: [0.006, 0.012, 0.028],
        gain: [0.94, 0.99, 1.08], tint: [0.94, 0.99, 1.08], vignette: 0.68, grain: 0.075
    },
    overcast: {
        saturation: 0.82, contrast: 1.07, lift: [0.022, 0.026, 0.032],
        gain: [1.0, 1.0, 1.02], tint: [0.99, 1.0, 1.02], vignette: 0.5, grain: 0.04
    }
};

/**
 * Apply a preset to the pass.
 * @param {ShaderPass} pass
 * @param {string} presetId
 */
export function applyGradePreset(pass, presetId) {
    const p = GRADE_PRESETS[presetId] || GRADE_PRESETS.golden;
    const u = pass.material.uniforms;
    u.uSaturation.value = p.saturation;
    u.uContrast.value = p.contrast;
    u.uVignette.value = p.vignette;
    u.uGrain.value = p.grain;
    u.uLift.value.setRGB(p.lift[0], p.lift[1], p.lift[2]);
    u.uGain.value.setRGB(p.gain[0], p.gain[1], p.gain[2]);
    u.uTint.value.setRGB(p.tint[0], p.tint[1], p.tint[2]);
}

/** Per-frame uniform updates. */
export function updateGrade(pass, { time = 0, damage = 0, enabled = true, speed = 0 } = {}) {
    if (!pass) return;
    const u = pass.material.uniforms;
    u.uTime.value = time;
    u.uDamage.value = damage;
    u.uSpeed.value = THREE.MathUtils.lerp(u.uSpeed.value, THREE.MathUtils.clamp(speed, 0, 1), 0.12);
    u.uStrength.value = THREE.MathUtils.lerp(u.uStrength.value, enabled ? 1 : 0, 0.2);
}
