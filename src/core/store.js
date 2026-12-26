/**
 * Local persistence layer (offline-first).
 *
 * Persists: settings, keybinds, crosshair presets, career stats / high scores,
 * player XP + rank and unlocked cosmetic weapon skins.
 *
 * `settings` is exported as a *stable object reference*: everything mutates its
 * properties in place, so the game loop never has to chase a re-assigned object.
 */

import { DEFAULT_KEYS, WEAPONS } from '../data/weapons.js';
import { safeStorage, debounce } from './utils.js';

const SAVE_KEY = 'szp_ultra_save_v2';

export const DEFAULT_SETTINGS = {
    graphics: 'high', shadows: true, bloom: true, resScale: 1.0, adaptiveRes: true,
    lightPreset: 'golden', motionFX: true, contactShadows: true, cine: true, ssao: true,
    brightness: 1.05, fov: 82, showFps: false, dmgNums: true, particles: true,
    sens: 1.0, adsSens: 0.6, invertY: false,
    master: 75, sfx: 90, amb: 35, muted: false,
    chCol: '#00ff88', chSize: 8, chThick: 2, chGap: 5, chDot: true, chDyn: true,
    keys: { ...DEFAULT_KEYS }
};

export const settings = { ...DEFAULT_SETTINGS, keys: { ...DEFAULT_KEYS } };

export const DEFAULT_CAREER = {
    bestWave: 0,
    totalKills: 0,
    totalDeaths: 0,
    headshots: 0,
    shotsFired: 0,
    shotsHit: 0,
    damageDealt: 0,
    bestStreak: 0,
    matchesPlayed: 0,
    wins: 0,
    xp: 0,
    unlockedSkins: [],
    equippedSkins: {},
    crosshairPresets: [
        { name: 'کلاسیک سبز', col: '#00ff88', size: 8, thick: 2, gap: 5, dot: true },
        { name: 'تاکتیکی فیروزه‌ای', col: '#06b6d4', size: 6, thick: 2, gap: 4, dot: false },
        { name: 'اسنایپر طلایی', col: '#f59e0b', size: 5, thick: 1, gap: 8, dot: true }
    ]
};

export const career = structuredCloneSafe(DEFAULT_CAREER);

function structuredCloneSafe(value) {
    try { return JSON.parse(JSON.stringify(value)); } catch (e) { return { ...value }; }
}

/* ------------------------------------------------------------------ */
/* Cosmetic skins                                                      */
/* ------------------------------------------------------------------ */
export const SKINS = [
    { id: 'standard', name: 'استاندارد', xp: 0, accent: null },
    { id: 'bronze_ops', name: 'برنز عملیاتی', xp: 400, accent: 0xb45309 },
    { id: 'carbon_cyan', name: 'کربن فیروزه‌ای', xp: 1200, accent: 0x22d3ee },
    { id: 'crimson_proto', name: 'پروتکل سرخ', xp: 2600, accent: 0xf43f5e },
    { id: 'gold_tactical', name: 'طلای تاکتیکی', xp: 4500, accent: 0xfbbf24 }
];

/** XP thresholds that gate a cosmetic for a given weapon. */
export function skinUnlocked(skin) {
    return career.xp >= skin.xp;
}

export function availableSkins() {
    return SKINS.filter(skinUnlocked);
}

export function equipSkin(weaponId, skinId) {
    if (!WEAPONS[weaponId]) return;
    const skin = SKINS.find((s) => s.id === skinId);
    if (!skin || !skinUnlocked(skin)) return;
    career.equippedSkins[weaponId] = skinId;
    if (!career.unlockedSkins.includes(skinId)) career.unlockedSkins.push(skinId);
    scheduleSave();
}

export function skinAccentFor(weaponId) {
    const id = career.equippedSkins[weaponId];
    const skin = SKINS.find((s) => s.id === id);
    return skin ? skin.accent : null;
}

/* ------------------------------------------------------------------ */
/* Rank / XP                                                           */
/* ------------------------------------------------------------------ */
export function rankForXp(xp) {
    return 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 180));
}

export function xpForNextRank(xp) {
    const rank = rankForXp(xp);
    const next = Math.pow(rank, 2) * 180;
    const prev = Math.pow(rank - 1, 2) * 180;
    return { rank, next, prev, progress: Math.min(1, (xp - prev) / Math.max(1, next - prev)) };
}

export function addXp(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const before = rankForXp(career.xp);
    career.xp = Math.round(career.xp + amount);
    for (const skin of SKINS) {
        if (!career.unlockedSkins.includes(skin.id) && skinUnlocked(skin) && skin.id !== 'standard') {
            career.unlockedSkins.push(skin.id);
        }
    }
    const after = rankForXp(career.xp);
    scheduleSave();
    return after > before ? after : 0;
}

/* ------------------------------------------------------------------ */
/* Match statistics                                                    */
/* ------------------------------------------------------------------ */
export function recordShot() { career.shotsFired++; }

export function recordHit(damage, isHead) {
    career.shotsHit++;
    career.damageDealt += Math.max(0, Math.round(damage));
    if (isHead) career.headshots++;
}

export function recordKill(streak) {
    career.totalKills++;
    if (streak > career.bestStreak) career.bestStreak = streak;
    addXp(12);
}

export function recordDeath() { career.totalDeaths++; }

export function recordMatch({ mode, kills, deaths, headshots, damage, accuracy, wave }) {
    career.matchesPlayed++;
    if (mode === 'endless' && wave > career.bestWave) career.bestWave = wave;
    if (mode === 'tdm' && kills > deaths) career.wins++;
    addXp(60 + kills * 6 + (wave || 0) * 20);
    scheduleSave();
}

export function accuracyPercent() {
    if (!career.shotsFired) return 0;
    return Math.round((career.shotsHit / career.shotsFired) * 100);
}

export function headshotPercent() {
    if (!career.totalKills) return 0;
    return Math.round((career.headshots / career.totalKills) * 100);
}

/* ------------------------------------------------------------------ */
/* Crosshair presets                                                   */
/* ------------------------------------------------------------------ */
export function saveCrosshairPreset(name) {
    const preset = {
        name: name || `پریست ${career.crosshairPresets.length + 1}`,
        col: settings.chCol,
        size: settings.chSize,
        thick: settings.chThick,
        gap: settings.chGap,
        dot: settings.chDot
    };
    career.crosshairPresets.push(preset);
    if (career.crosshairPresets.length > 12) career.crosshairPresets.shift();
    scheduleSave();
    return preset;
}

export function applyCrosshairPreset(index) {
    const p = career.crosshairPresets[index];
    if (!p) return false;
    Object.assign(settings, { chCol: p.col, chSize: p.size, chThick: p.thick, chGap: p.gap, chDot: p.dot });
    return true;
}

/* ------------------------------------------------------------------ */
/* Load / save                                                         */
/* ------------------------------------------------------------------ */
const storage = safeStorage();

function sanitizeSettings(raw) {
    const out = {};
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (key === 'keys') continue;
        if (raw[key] === undefined) continue;
        const def = DEFAULT_SETTINGS[key];
        if (typeof def === 'number') {
            const num = Number(raw[key]);
            if (Number.isFinite(num)) out[key] = num;
        } else if (typeof def === 'boolean') {
            out[key] = !!raw[key];
        } else if (typeof def === 'string') {
            out[key] = String(raw[key]).slice(0, 32);
        }
    }
    out.keys = { ...DEFAULT_KEYS, ...(raw.keys || {}) };
    return out;
}

export function loadSave() {
    if (!storage) return false;
    let raw;
    try {
        const txt = storage.getItem(SAVE_KEY);
        if (!txt) return false;
        raw = JSON.parse(txt);
    } catch (e) {
        return false;
    }
    if (!raw || typeof raw !== 'object') return false;

    if (raw.settings) Object.assign(settings, sanitizeSettings(raw.settings));

    if (raw.career && typeof raw.career === 'object') {
        for (const key of Object.keys(DEFAULT_CAREER)) {
            if (raw.career[key] === undefined) continue;
            const val = raw.career[key];
            if (Array.isArray(DEFAULT_CAREER[key])) {
                career[key] = Array.isArray(val) ? val : [];
            } else if (typeof DEFAULT_CAREER[key] === 'object') {
                career[key] = val && typeof val === 'object' ? val : {};
            } else if (typeof DEFAULT_CAREER[key] === 'number') {
                const num = Number(val);
                career[key] = Number.isFinite(num) ? num : DEFAULT_CAREER[key];
            }
        }
        if (!career.crosshairPresets.length) {
            career.crosshairPresets = structuredCloneSafe(DEFAULT_CAREER.crosshairPresets);
        }
    }
    // Never let a corrupted save leave a key binding undefined.
    settings.keys = { ...DEFAULT_KEYS, ...settings.keys };
    return true;
}

export function buildSavePayload() {
    return {
        v: 2,
        savedAt: Date.now(),
        settings: { ...settings, keys: { ...settings.keys } },
        career
    };
}

function writeSave() {
    if (!storage) return;
    try {
        storage.setItem(SAVE_KEY, JSON.stringify(buildSavePayload()));
    } catch (e) { /* quota / private mode — game keeps running */ }
}

export const scheduleSave = debounce(writeSave, 500);

export function saveNow() {
    writeSave();
}

export function resetSave() {
    if (!storage) return;
    try { storage.removeItem(SAVE_KEY); } catch (e) { /* noop */ }
    Object.assign(settings, structuredCloneSafe(DEFAULT_SETTINGS), { keys: { ...DEFAULT_KEYS } });
    Object.assign(career, structuredCloneSafe(DEFAULT_CAREER));
    saveNow();
}

/** Called on tab close so nothing is lost. */
export function bindAutoSave() {
    window.addEventListener('beforeunload', writeSave);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') writeSave();
    });
}
