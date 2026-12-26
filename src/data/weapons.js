/**
 * STRIKE ZONE: PROTOCOL — weapon catalogue, keybind defaults and Persian labels.
 * Pure data: no Three.js / DOM dependencies so it can be imported anywhere.
 */

export const WEAPONS = {
    combat_knife: { id: 'combat_knife', name: 'Combat Knife', cat: 'knife', slot: 3, dmg: 50, rate: 0.42, range: 3.3, price: 0, mag: 0, maxRes: 0, ammoPrice: 0, reload: 0, acc: 100, mob: 100, spread: 0, recoil: 0 },
    karambit: { id: 'karambit', name: 'Karambit', cat: 'knife', slot: 3, dmg: 70, rate: 0.32, range: 3.4, price: 400, mag: 0, maxRes: 0, ammoPrice: 0, reload: 0, acc: 100, mob: 100, spread: 0, recoil: 0 },
    butterfly: { id: 'butterfly', name: 'Butterfly Knife', cat: 'knife', slot: 3, dmg: 95, rate: 0.40, range: 3.5, price: 800, mag: 0, maxRes: 0, ammoPrice: 0, reload: 0, acc: 100, mob: 100, spread: 0, recoil: 0 },
    glock: { id: 'glock', name: 'Glock-18', cat: 'pistol', slot: 2, dmg: 24, rate: 0.15, mag: 20, maxRes: 100, reload: 1.35, spread: 0.022, recoil: 0.024, price: 0, ammoPrice: 20, auto: false, acc: 74, mob: 95 },
    usps: { id: 'usps', name: 'USP-S', cat: 'pistol', slot: 2, dmg: 30, rate: 0.17, mag: 12, maxRes: 72, reload: 1.35, spread: 0.009, recoil: 0.018, price: 300, ammoPrice: 25, auto: false, silenced: true, acc: 90, mob: 95 },
    deagle: { id: 'deagle', name: 'Desert Eagle', cat: 'pistol', slot: 2, dmg: 65, rate: 0.35, mag: 7, maxRes: 42, reload: 1.65, spread: 0.015, recoil: 0.085, price: 700, ammoPrice: 40, auto: false, chrome: true, acc: 82, mob: 88 },
    mp9: { id: 'mp9', name: 'MP9', cat: 'smg', slot: 1, dmg: 22, rate: 0.072, mag: 30, maxRes: 150, reload: 1.55, spread: 0.032, recoil: 0.02, price: 1050, ammoPrice: 35, auto: true, acc: 68, mob: 92 },
    ump45: { id: 'ump45', name: 'UMP-45', cat: 'smg', slot: 1, dmg: 31, rate: 0.105, mag: 25, maxRes: 125, reload: 1.75, spread: 0.025, recoil: 0.026, price: 1200, ammoPrice: 40, auto: true, acc: 76, mob: 88 },
    p90: { id: 'p90', name: 'P90', cat: 'smg', slot: 1, dmg: 24, rate: 0.068, mag: 50, maxRes: 200, reload: 2.1, spread: 0.028, recoil: 0.022, price: 1850, ammoPrice: 55, auto: true, acc: 72, mob: 88 },
    famas: { id: 'famas', name: 'FAMAS', cat: 'rifle', slot: 1, dmg: 30, rate: 0.092, mag: 25, maxRes: 125, reload: 1.95, spread: 0.018, recoil: 0.028, price: 2050, ammoPrice: 50, auto: true, acc: 82, mob: 82 },
    m4a4: { id: 'm4a4', name: 'M4A4', cat: 'rifle', slot: 1, dmg: 35, rate: 0.088, mag: 30, maxRes: 150, reload: 2.0, spread: 0.013, recoil: 0.026, price: 2700, ammoPrice: 60, auto: true, acc: 88, mob: 82 },
    ak47: { id: 'ak47', name: 'AK-47', cat: 'rifle', slot: 1, dmg: 42, rate: 0.102, mag: 30, maxRes: 150, reload: 2.1, spread: 0.02, recoil: 0.046, price: 2700, ammoPrice: 60, auto: true, wood: true, acc: 79, mob: 80 },
    ssg08: { id: 'ssg08', name: 'SSG 08', cat: 'sniper', slot: 1, dmg: 82, rate: 1.0, mag: 10, maxRes: 50, reload: 2.1, spread: 0.003, recoil: 0.07, price: 1700, ammoPrice: 60, auto: false, scope: 1, acc: 95, mob: 86 },
    awp: { id: 'awp', name: 'AWP', cat: 'sniper', slot: 1, dmg: 140, rate: 1.4, mag: 5, maxRes: 25, reload: 2.6, spread: 0.001, recoil: 0.13, price: 3500, ammoPrice: 80, auto: false, scope: 2, acc: 99, mob: 70 },
    g3sg1: { id: 'g3sg1', name: 'G3SG1', cat: 'sniper', slot: 1, dmg: 70, rate: 0.30, mag: 20, maxRes: 80, reload: 2.7, spread: 0.007, recoil: 0.06, price: 4200, ammoPrice: 90, auto: true, scope: 2, acc: 91, mob: 72 }
};

export const WEAPON_CATS = ['knife', 'pistol', 'smg', 'rifle', 'sniper'];
export const MAX_LEVEL = 5;

/** Upgrade price curve — identical economy to the original prototype. */
export function upgradeCost(weapon, level) {
    return Math.round((weapon.price * 0.35 + 350) * level);
}

/** Level-scaled weapon stats (LVL 1 → 5). */
export function statsFor(id, level) {
    const base = WEAPONS[id];
    const lvl = Math.min(MAX_LEVEL, Math.max(1, level || 1));
    if (!base) return null;
    return {
        ...base,
        lvl,
        dmg: Math.round(base.dmg * (1 + (lvl - 1) * 0.18)),
        mag: base.cat === 'knife' ? 0 : base.mag + Math.floor((lvl - 1) * Math.max(1, base.mag * 0.15)),
        reload: Math.max(0.7, base.reload * (1 - (lvl - 1) * 0.08))
    };
}

export const DEFAULT_KEYS = {
    forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD',
    jump: 'Space', sprint: 'ShiftLeft', crouch: 'ControlLeft', prone: 'KeyZ',
    reload: 'KeyR', shop: 'KeyB', inspect: 'KeyF', scoreboard: 'Tab',
    slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', slot4: 'Digit4', slot5: 'Digit5'
};

export const KEY_LABELS = {
    forward: 'جلو', backward: 'عقب', left: 'چپ', right: 'راست',
    jump: 'پرش', sprint: 'دویدن تاکتیکی (Sprint)', crouch: 'نشستن / اسلاید', prone: 'دَراز کشیدن (Prone)',
    reload: 'تعویض خشاب', shop: 'فروشگاه', inspect: 'بازرسی سلاح', scoreboard: 'جدول امتیازات',
    slot1: 'اسلات 1 (سلاح اصلی)', slot2: 'اسلات 2 (کلت)', slot3: 'اسلات 3 (چاقو)',
    slot4: 'اسلات 4 (نارنجک)', slot5: 'اسلات 5 (مدکیت)'
};

/** Pretty key label for the UI (respects Persian RTL context with .ltr spans). */
export function keyLabel(code) {
    if (!code) return '—';
    return code.replace('Key', '').replace('Digit', '').replace('Left', ' L').replace('Right', ' R');
}

/** Game rules — preserved verbatim from the original design doc. */
export const RULES = {
    ENDLESS_START_MONEY: 500,
    ENDLESS_WAVE_REWARD: (wave) => 1000 + (wave - 1) * 250,
    ENDLESS_KILL_REWARD_RATIO: 0.05,
    ENDLESS_REST_SECONDS: 10,
    TDM_START_MONEY: 1200,
    TDM_WIN_PRIZE: 2000,
    TDM_KILL_REWARD_RATIO: 0.1,
    TDM_TARGET_KILLS: 30,
    TDM_SECONDS: 240
};
