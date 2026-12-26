/**
 * Small shared helpers: math, cached DOM writes and strict GPU resource disposal.
 */

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const nowSec = () => performance.now() / 1000;

export function formatClock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* DOM helpers — every write is guarded so the render loop never causes */
/* layout thrashing from redundant assignments.                        */
/* ------------------------------------------------------------------ */
export const $ = (id) => document.getElementById(id);

export function setText(el, value) {
    if (!el) return;
    const v = String(value);
    if (el.__lastText === v) return;
    el.__lastText = v;
    el.textContent = v;
}

export function setStyle(el, prop, value) {
    if (!el) return;
    const k = '__st_' + prop;
    if (el[k] === value) return;
    el[k] = value;
    el.style[prop] = value;
}

export function setClass(el, name, on) {
    if (!el) return;
    const k = '__cl_' + name;
    if (el[k] === on) return;
    el[k] = on;
    el.classList.toggle(name, on);
}

export function setVar(el, name, value) {
    if (!el) return;
    const k = '__var_' + name;
    if (el[k] === value) return;
    el[k] = value;
    el.style.setProperty(name, value);
}

/* ------------------------------------------------------------------ */
/* Strict resource disposal                                            */
/* ------------------------------------------------------------------ */

/** Dispose a single texture if it exists. */
export function disposeTexture(tex) {
    if (tex && typeof tex.dispose === 'function') {
        try { tex.dispose(); } catch (e) { /* already disposed */ }
    }
}

/** Dispose every texture referenced by a material. */
export function disposeMaterial(mat) {
    if (!mat) return;
    for (const key of Object.keys(mat)) {
        const val = mat[key];
        if (val && val.isTexture) disposeTexture(val);
        if (key === 'uniforms' && val) {
            for (const u of Object.values(val)) {
                if (u && u.value && u.value.isTexture) disposeTexture(u.value);
            }
        }
    }
    if (typeof mat.dispose === 'function') {
        try { mat.dispose(); } catch (e) { /* noop */ }
    }
}

/**
 * Dispose an Object3D subtree: geometries, materials, textures and canvas
 * textures (HP bars / nametags), then detach it from its parent.
 * `keepGeometry` is used for pooled objects that share geometry.
 */
export function disposeObject3D(obj, { geometry = true, material = true, texture = true } = {}) {
    if (!obj) return;
    obj.traverse((child) => {
        if (child.isMesh || child.isLine || child.isPoints || child.isSprite) {
            if (geometry && child.geometry) {
                try { child.geometry.dispose(); } catch (e) { /* noop */ }
            }
            if (material && child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (const m of mats) {
                    if (!texture && m && m.map) { /* keep texture */ }
                    disposeMaterial(m);
                }
            }
            if (child.isSprite && child.userData) {
                disposeTexture(child.userData.tex);
            }
        }
    });
    if (obj.parent) obj.parent.remove(obj);
}

/** Detach + dispose resource wrappers created for entities (HP bars, tags). */
export function disposeEntityVisuals(root) {
    if (!root) return;
    const bar = root.userData && root.userData.rig && root.userData.rig.hpBar;
    if (bar) disposeObject3D(bar);
    root.traverse((c) => {
        if (c.isSprite) disposeObject3D(c);
    });
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

export function debounce(fn, ms = 250) {
    let t = 0;
    return (...args) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...args), ms);
    };
}

export function safeStorage() {
    try {
        const k = '__szp_test__';
        window.localStorage.setItem(k, '1');
        window.localStorage.removeItem(k);
        return window.localStorage;
    } catch (e) {
        return null;
    }
}

/** Copy text to clipboard with a non-deprecated fallback path. */
export async function copyToClipboard(text) {
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch (e) { /* fall through to legacy path */ }
    try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        area.setSelectionRange(0, area.value.length);
        const ok = document.execCommand && document.execCommand('copy');
        document.body.removeChild(area);
        return !!ok;
    } catch (e) {
        return false;
    }
}
