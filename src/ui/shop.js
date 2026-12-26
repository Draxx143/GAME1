/**
 * Tactical shop UI (Endless rest-phase / TDM spawn zone).
 * Pure presentation + economy; the engine injects the player object and the
 * actions it needs. Nothing here mutates engine internals directly.
 */

import { WEAPONS, statsFor, upgradeCost, MAX_LEVEL } from '../data/weapons.js';
import { AudioSys } from '../core/audio.js';
import { career, SKINS, skinUnlocked, equipSkin, rankForXp, scheduleSave } from '../core/store.js';

const SVG_PATHS = {
    knife: 'M4 18L19 3l2 2L9 17l-5 1z',
    pistol: 'M3 8h15v4h-5l-2 7H7l1.5-7H3V8z',
    smg: 'M2 10h16v3h-3v6h-3v-6H8l-1 5H4l1-5H2v-3z',
    rifle: 'M1 10h14l2-2h5v3h-4v2h-5v5h-3v-5H6l-2 4H1v-7z',
    sniper: 'M1 11h15v-2h5v2h2v1h-2v2h-5v-2H8l-2 5H3l1-5H1v-1z M9 6h6v2H9z'
};

function weaponSVG(cat) {
    return `<svg class="w-16 h-8 text-slate-300" fill="currentColor" viewBox="0 0 24 24"><path d="${SVG_PATHS[cat] || SVG_PATHS.rifle}"/></svg>`;
}

const statBar = (label, pct, value, color) =>
    `<div><div class="flex justify-between"><span class="text-slate-400">${label}</span><b class="ltr">${value}</b></div><div class="h-1.5 bg-slate-800 rounded-full overflow-hidden"><div class="h-full ${color}" style="width:${Math.min(100, pct)}%"></div></div></div>`;

const equipRow = (id, title, sub, price, enabled, affordable) =>
    `<div class="glass-card rounded-xl p-3 flex justify-between items-center"><div><div class="font-bold text-sm">${title}</div><div class="text-xs text-slate-400">${sub}</div></div><button id="${id}" ${enabled ? '' : 'disabled'} class="px-4 py-1.5 rounded-xl font-black text-xs ltr ${enabled && affordable ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-500'}">$${price}</button></div>`;

export const Shop = {
    tab: 'pistol',
    player: null,
    ctx: {},
    _ready: false,

    init(ctx) {
        if (this._ready) return;
        this.ctx = ctx;
        this.player = ctx.player;
        document.querySelectorAll('.shop-tab').forEach((b) => {
            b.onclick = () => { this.tab = b.dataset.tab; this.render(); };
        });
        document.getElementById('btn-close-shop').onclick = () => this.ctx.close();
        this._ready = true;
    },

    open() {
        document.getElementById('shop-modal').classList.remove('hidden');
        this.render();
    },

    close() {
        document.getElementById('shop-modal').classList.add('hidden');
    },

    isOpen() {
        const m = document.getElementById('shop-modal');
        return m && !m.classList.contains('hidden');
    },

    render() {
        const player = this.player;
        const content = document.getElementById('shop-content');
        if (!player || !content) return;

        document.getElementById('shop-balance').textContent = `$${player.money}`;
        document.querySelectorAll('.shop-tab').forEach((b) => {
            b.className = `shop-tab px-4 py-2 rounded-xl transition ${b.dataset.tab === this.tab ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`;
        });

        content.innerHTML = '';
        if (this.tab === 'equip') {
            this.renderEquip(content);
            return;
        }

        const grid = document.createElement('div');
        grid.className = 'grid grid-cols-1 md:grid-cols-3 gap-4';

        for (const w of Object.values(WEAPONS)) {
            if (w.cat !== this.tab) continue;
            const owned = player.owned.has(w.id);
            const equipped = player.slots[w.slot] === w.id;
            const stats = statsFor(w.id, player.levels[w.id] || 1);
            const upCost = upgradeCost(w, stats.lvl);

            const card = document.createElement('div');
            card.className = `glass-card rounded-2xl p-5 flex flex-col justify-between ${equipped ? 'border-amber-400 bg-amber-500/10' : ''}`;
            card.innerHTML = `
                <div>
                    <div class="flex justify-between items-center mb-2">
                        ${weaponSVG(w.cat)}
                        <span class="text-xs font-black px-2 py-0.5 rounded-full ltr ${owned ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-amber-400'}">${owned ? 'LVL ' + stats.lvl : '$' + w.price}</span>
                    </div>
                    <h3 class="text-lg font-black text-white ltr">${w.name}</h3>
                    <div class="space-y-1.5 mt-3 text-[11px]">
                        ${statBar('آسیب', (stats.dmg / 140) * 100, stats.dmg, 'bg-red-500')}
                        ${statBar('سرعت تیر', (1 / w.rate) * 7, Math.round(1 / w.rate) + '/s', 'bg-amber-400')}
                        ${statBar('دقت', w.acc, w.acc + '%', 'bg-cyan-400')}
                        ${statBar('تحرک', w.mob, w.mob + '%', 'bg-emerald-400')}
                    </div>
                </div>
                <div class="mt-4 flex gap-2">
                    <button class="btn-main flex-1 py-2 rounded-xl font-black text-xs ${equipped ? 'bg-slate-700 text-slate-400' : owned ? 'bg-cyan-500 text-slate-950' : player.money >= w.price ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-500'}">${equipped ? 'تجهیز شده' : owned ? 'تجهیز' : 'خرید ($' + w.price + ')'}</button>
                    ${owned && stats.lvl < MAX_LEVEL ? `<button class="btn-up px-3 py-2 rounded-xl font-black text-xs ${player.money >= upCost ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-500'}">لول‌آپ $${upCost}</button>` : ''}
                </div>`;

            card.querySelector('.btn-main').onclick = () => {
                if (equipped) return;
                if (owned) {
                    this.ctx.equip(w.id, w.slot);
                    this.render();
                } else if (player.money >= w.price) {
                    player.money -= w.price;
                    player.owned.add(w.id);
                    player.levels[w.id] = 1;
                    if (w.cat !== 'knife') player.ammo[w.id] = { mag: w.mag, res: w.maxRes };
                    this.ctx.equip(w.id, w.slot);
                    AudioSys.playBuy();
                    this.render();
                }
            };

            const upBtn = card.querySelector('.btn-up');
            if (upBtn) {
                upBtn.onclick = () => {
                    if (player.money >= upCost && stats.lvl < MAX_LEVEL) {
                        player.money -= upCost;
                        player.levels[w.id] = stats.lvl + 1;
                        if (equipped) this.ctx.rebuild(w.id);
                        AudioSys.playBuy();
                        this.render();
                    }
                };
            }
            grid.appendChild(card);
        }
        content.appendChild(grid);
    },

    renderEquip(content) {
        const player = this.player;
        const currentId = this.ctx.currentWeaponId();
        const cw = statsFor(currentId, player.levels[currentId] || 1);
        const ammo = player.ammo[cw.id];
        const canAmmo = cw.cat !== 'knife' && ammo && ammo.res < cw.maxRes;
        const canBuy = (price) => player.money >= price;

        content.innerHTML = `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div class="space-y-3">
                    <h3 class="font-black text-cyan-400">تجهیزات</h3>
                    ${equipRow('eq-kev', 'جلیقه ضدگلوله', '+50 زره', 350, player.armor < 100, canBuy(350))}
                    ${equipRow('eq-hel', 'کلاه‌خود و جلیقه کامل', 'پر کردن 100 زره', 650, player.armor < 100, canBuy(650))}
                    ${equipRow('eq-med', 'کیت پزشکی', `+50 سلامت (${player.medkits}/3)`, 250, player.medkits < 3, canBuy(250))}
                    ${equipRow('eq-grn', 'نارنجک انفجاری', `انفجار ناحیه‌ای (${player.grenades}/3)`, 300, player.grenades < 3, canBuy(300))}
                </div>
                <div class="space-y-3">
                    <h3 class="font-black text-amber-400">خرید مهمات</h3>
                    <div class="glass-card rounded-xl p-4 space-y-3">
                        <div class="text-xs text-slate-300">سلاح فعلی: <b class="text-white ltr">${cw.name}</b></div>
                        <button id="ba-1" class="w-full py-2.5 rounded-xl font-black text-sm ${canAmmo && canBuy(cw.ammoPrice) ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-500'}">خرید ۱ خشاب (${cw.cat === 'knife' ? '-' : '$' + cw.ammoPrice})</button>
                        <button id="ba-f" class="w-full py-2.5 rounded-xl font-black text-sm ${canAmmo ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-500'}">پر کردن کامل ذخیره تیر</button>
                    </div>
                    ${this.renderSkins(currentId)}
                </div>
            </div>`;

        const buyEquip = (price, enabled, fn) => {
            if (enabled && player.money >= price) {
                player.money -= price;
                fn();
                AudioSys.playBuy();
                this.render();
            }
        };

        document.getElementById('eq-kev').onclick = () => buyEquip(350, player.armor < 100, () => { player.armor = Math.min(100, player.armor + 50); });
        document.getElementById('eq-hel').onclick = () => buyEquip(650, player.armor < 100, () => { player.armor = 100; });
        document.getElementById('eq-med').onclick = () => buyEquip(250, player.medkits < 3, () => { player.medkits++; });
        document.getElementById('eq-grn').onclick = () => buyEquip(300, player.grenades < 3, () => { player.grenades++; });

        document.getElementById('ba-1').onclick = () => {
            if (!canAmmo || player.money < cw.ammoPrice) return;
            player.money -= cw.ammoPrice;
            ammo.res = Math.min(cw.maxRes, ammo.res + cw.mag);
            AudioSys.playBuy();
            this.render();
        };
        document.getElementById('ba-f').onclick = () => {
            if (!canAmmo) return;
            const cost = Math.ceil((cw.maxRes - ammo.res) / cw.mag) * cw.ammoPrice;
            if (player.money < cost) return;
            player.money -= cost;
            ammo.res = cw.maxRes;
            AudioSys.playBuy();
            this.render();
        };

        // Skin picker (XP-gated cosmetic progression).
        for (const btn of content.querySelectorAll('[data-skin]')) {
            btn.onclick = () => {
                equipSkin(currentId, btn.dataset.skin);
                scheduleSave();
                this.ctx.rebuild(currentId);
                this.render();
            };
        }
    },

    renderSkins(weaponId) {
        const equipped = career.equippedSkins[weaponId] || 'standard';
        const xp = career.xp;
        const rows = SKINS.map((s) => {
            const unlocked = skinUnlocked(s);
            const active = equipped === s.id;
            const swatch = s.accent ? `#${s.accent.toString(16).padStart(6, '0')}` : '#64748b';
            return `<button data-skin="${s.id}" ${unlocked ? '' : 'disabled'} class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${active ? 'border-amber-400 bg-amber-500/15 text-amber-200' : unlocked ? 'border-white/15 bg-slate-900/70 text-slate-200 hover:border-cyan-400/60' : 'border-white/5 bg-slate-900/40 text-slate-600'}">
                <span class="w-3 h-3 rounded-full" style="background:${swatch}"></span>
                ${s.name}${unlocked ? '' : ` <span class="ltr opacity-70">(${s.xp} XP)</span>`}
            </button>`;
        }).join('');
        return `<div class="glass-card rounded-xl p-4 space-y-2">
            <div class="flex justify-between items-center">
                <span class="text-xs font-black text-emerald-300">اسکین‌های سلاح (آرموری)</span>
                <span class="ltr text-[10px] text-slate-400">RANK ${rankForXp(xp)} • ${xp} XP</span>
            </div>
            <div class="flex flex-wrap gap-1.5">${rows}</div>
        </div>`;
    }
};
