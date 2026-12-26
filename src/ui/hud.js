/**
 * HUD controller.
 *
 * Phase-1 fix: the prototype rebuilt `#ch-preview` innerHTML and rewrote five
 * style blocks on *every frame* (and again for the settings preview) which
 * forced a style recalculation 5× per frame.
 *
 * Now: every element is cached once, crosshair geometry is expressed with CSS
 * custom properties and only written when the gap actually changes, and the
 * settings preview is only touched while the settings modal is open.
 */

import { settings } from '../core/store.js';
import { setText, setStyle, setClass, setVar, formatClock } from '../core/utils.js';

export const HUD = {
    el: {},
    _ready: false,
    _get: {},
    _lastGap: -1,
    _lastFps: -1,
    _lastReload: -1,
    _lastTimer: '',
    _lastDynGap: -1,
    _hmTimer: 0,
    _arcTimer: 0,
    _toastTimer: 0,
    _streakTimer: 0,
    _moneyPopTimer: 0,

    init(getters = {}) {
        if (this._ready) return;
        this._get = getters;
        const ids = [
            'hud', 'hud-hp-text', 'hud-hp-bar', 'hud-armor-text', 'hud-armor-bar',
            'hud-money', 'hud-grenades', 'hud-medkits', 'hud-weapon-name', 'hud-weapon-lvl',
            'hud-ammo-mag', 'hud-ammo-res', 'hud-wave', 'hud-enemies-left', 'hud-wave-payout',
            'hud-score-ct', 'hud-score-t', 'hud-tdm-timer', 'hud-endless-bar', 'hud-tdm-bar',
            'slot-ind-1', 'slot-ind-2', 'slot-ind-3', 'slot-ind-4', 'slot-ind-5',
            'shop-prompt', 'shop-key-hint', 'rest-timer-banner', 'rest-timer-num',
            'kill-feed', 'streak-banner', 'hud-toast', 'hitmarker', 'damage-arc-wrap',
            'damage-vignette', 'lowhp-vignette', 'reload-bar-wrap', 'reload-bar-fill',
            'fps-counter', 'crosshair', 'respawn-overlay', 'respawn-timer',
            'money-popups', 'minimap-canvas', 'scoreboard', 'scoreboard-body',
            'sniper-scope', 'scope-zoom-label'
        ];
        for (const id of ids) this.el[id] = document.getElementById(id);
        this.el.ch = {
            t: document.getElementById('ch-t'),
            b: document.getElementById('ch-b'),
            l: document.getElementById('ch-l'),
            r: document.getElementById('ch-r'),
            d: document.getElementById('ch-d')
        };
        this.el.minimapCtx = this.el['minimap-canvas'] ? this.el['minimap-canvas'].getContext('2d') : null;
        this.buildPreview();
        this.applyCrosshair(true);
        this._ready = true;
    },

    /* ------------------------------------------------------------- */
    /* Crosshair                                                     */
    /* ------------------------------------------------------------- */
    /** Build the settings preview nodes exactly once. */
    buildPreview() {
        const host = document.getElementById('ch-preview');
        if (!host || host.childElementCount) return;
        for (const id of ['pv-t', 'pv-b', 'pv-l', 'pv-r', 'pv-d']) {
            const d = document.createElement('div');
            d.id = id;
            host.appendChild(d);
        }
        this.el.preview = host;
    },

    /** Push the persisted crosshair settings into CSS variables. */
    applyCrosshair(force = false) {
        const root = this.el.crosshair;
        if (!root) return;
        setVar(root, '--col', settings.chCol);
        setVar(root, '--size', settings.chSize + 'px');
        setVar(root, '--thick', settings.chThick + 'px');
        setVar(root, '--dot', settings.chDot ? 'block' : 'none');
        if (force) {
            this._lastGap = -1;
            this.updateCrosshair(settings.chGap);
        }
        // Preview is only updated while the settings dialog is actually open.
        const modal = document.getElementById('settings-modal');
        const open = modal && !modal.classList.contains('hidden');
        if (open && this.el.preview) {
            setVar(this.el.preview, '--col', settings.chCol);
            setVar(this.el.preview, '--size', settings.chSize + 'px');
            setVar(this.el.preview, '--thick', settings.chThick + 'px');
            setVar(this.el.preview, '--dot', settings.chDot ? 'block' : 'none');
            setVar(this.el.preview, '--gap', settings.chGap + 'px');
        }
    },

    /** Called every frame but only writes when the derived gap changes. */
    updateCrosshair(dynamicExtra = 0) {
        const gap = settings.chGap + (settings.chDyn ? dynamicExtra : 0);
        if (gap === this._lastGap) return;
        this._lastGap = gap;
        setVar(this.el.crosshair, '--gap', gap + 'px');
    },

    setCrosshairVisible(visible) {
        setClass(this.el.crosshair, 'hidden', !visible);
    },

    flashKillConfirm() {
        const el = this.el.crosshair;
        if (!el) return;
        el.classList.add('kill-confirm');
        clearTimeout(this._killTimer);
        this._killTimer = setTimeout(() => el.classList.remove('kill-confirm'), 180);
    },

    /* ------------------------------------------------------------- */
    /* Main HUD refresh (event driven, never per-frame)              */
    /* ------------------------------------------------------------- */
    update() {
        const get = this._get;
        const p = get.player ? get.player() : null;
        if (!p) return;

        setText(this.el['hud-hp-text'], p.hp);
        setStyle(this.el['hud-hp-bar'], 'width', p.hp + '%');
        setClass(this.el['lowhp-vignette'], 'low-hp-active', p.hp > 0 && p.hp <= 25);
        if (p.hp > 25) setStyle(this.el['lowhp-vignette'], 'opacity', '0');

        setText(this.el['hud-armor-text'], p.armor);
        setStyle(this.el['hud-armor-bar'], 'width', p.armor + '%');
        setText(this.el['hud-money'], `$${p.money}`);
        setText(this.el['hud-grenades'], p.grenades);
        setText(this.el['hud-medkits'], p.medkits);

        const stats = get.stats ? get.stats() : null;
        if (stats) {
            setText(this.el['hud-weapon-name'], stats.name);
            setText(this.el['hud-weapon-lvl'], `LVL ${stats.lvl}`);
            const ammo = p.ammo[stats.id] || { mag: 0, res: 0 };
            setText(this.el['hud-ammo-mag'], stats.cat === 'knife' ? '∞' : ammo.mag);
            setText(this.el['hud-ammo-res'], stats.cat === 'knife' ? '∞' : ammo.res);
        }

        for (let s = 1; s <= 3; s++) {
            const el = this.el['slot-ind-' + s];
            if (!el) continue;
            const active = s === p.activeSlot;
            const cls = active
                ? 'px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black'
                : 'glass-panel px-2 py-1 rounded-lg text-slate-400';
            if (el.__cls !== cls) {
                el.__cls = cls;
                el.className = cls;
            }
        }

        const mode = get.mode ? get.mode() : 'endless';
        if (mode === 'endless') {
            setText(this.el['hud-wave'], get.wave ? get.wave() : 1);
            setText(this.el['hud-enemies-left'], get.enemiesLeft ? get.enemiesLeft() : 0);
            setText(this.el['hud-wave-payout'], `$${get.waveReward ? get.waveReward() : 0}`);
        } else {
            const score = get.tdmScore ? get.tdmScore() : { CT: 0, T: 0 };
            setText(this.el['hud-score-ct'], score.CT);
            setText(this.el['hud-score-t'], score.T);
        }

        if (this.el['shop-key-hint'] && get.shopKeyLabel) setText(this.el['shop-key-hint'], get.shopKeyLabel());
        setClass(this.el['shop-prompt'], 'hidden', !(get.canShop && get.canShop()));
    },

    setModeBars(mode) {
        setClass(this.el['hud-endless-bar'], 'hidden', mode !== 'endless');
        setClass(this.el['hud-tdm-bar'], 'hidden', mode !== 'tdm');
    },

    setRestBanner(visible, seconds) {
        setClass(this.el['rest-timer-banner'], 'hidden', !visible);
        if (visible) setText(this.el['rest-timer-num'], Math.max(0, Math.ceil(seconds)));
    },

    setTimer(seconds) {
        const text = formatClock(seconds);
        if (text === this._lastTimer) return;
        this._lastTimer = text;
        setText(this.el['hud-tdm-timer'], text);
    },

    setFps(fps) {
        const v = Math.round(fps);
        if (v === this._lastFps) return;
        this._lastFps = v;
        setText(this.el['fps-counter'], 'FPS: ' + v);
    },

    showFps(on) {
        setClass(this.el['fps-counter'], 'hidden', !on);
    },

    setReload(progress) {
        if (progress === null) {
            setClass(this.el['reload-bar-wrap'], 'hidden', true);
            this._lastReload = -1;
            return;
        }
        setClass(this.el['reload-bar-wrap'], 'hidden', false);
        const pct = Math.max(0, Math.min(100, progress * 100));
        if (Math.abs(pct - this._lastReload) < 1) return;
        this._lastReload = pct;
        setStyle(this.el['reload-bar-fill'], 'width', pct + '%');
    },

    /* ------------------------------------------------------------- */
    /* Feedback                                                      */
    /* ------------------------------------------------------------- */
    hitmarker(strong) {
        const el = this.el.hitmarker;
        if (!el) return;
        el.classList.remove('hidden');
        el.classList.remove('hm-show');
        void el.offsetWidth;
        el.classList.add('hm-show');
        const lines = el.children;
        for (const line of lines) line.style.background = strong ? '#ef4444' : '#ffffff';
        clearTimeout(this._hmTimer);
        this._hmTimer = setTimeout(() => {
            el.classList.add('hidden');
            el.classList.remove('hm-show');
        }, 120);
    },

    damageFlash() {
        const vig = this.el['damage-vignette'];
        if (!vig) return;
        vig.style.opacity = '0.9';
        clearTimeout(this._vigTimer);
        this._vigTimer = setTimeout(() => { vig.style.opacity = '0'; }, 160);
    },

    /** Curved directional indicator pointing at the damage source. */
    damageArc(fromPos, player) {
        const arc = this.el['damage-arc-wrap'];
        if (!arc || !fromPos || !player) return;
        const ang = Math.atan2(fromPos.x - player.pos.x, fromPos.z - player.pos.z) - player.yaw + Math.PI;
        arc.style.transform = `translate(-50%,-50%) rotate(${-ang}rad)`;
        arc.style.opacity = '1';
        clearTimeout(this._arcTimer);
        this._arcTimer = setTimeout(() => { arc.style.opacity = '0'; }, 450);
    },

    toast(message) {
        const el = this.el['hud-toast'];
        if (!el) return;
        el.textContent = message;
        el.classList.remove('hidden');
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
    },

    streak(text) {
        const el = this.el['streak-banner'];
        if (!el) return;
        el.textContent = text;
        el.classList.remove('hidden');
        el.classList.remove('anim-streak');
        void el.offsetWidth;
        el.classList.add('anim-streak');
        clearTimeout(this._streakTimer);
        this._streakTimer = setTimeout(() => el.classList.add('hidden'), 1800);
    },

    moneyPopup(amount) {
        const host = this.el['money-popups'];
        if (!host) return;
        const d = document.createElement('div');
        d.className = 'anim-money text-emerald-300 font-black ltr';
        d.textContent = `+$${amount}`;
        host.appendChild(d);
        setTimeout(() => d.remove(), 1100);
    },

    /**
     * Kill feed row. `opts.wallbang` shows the penetration icon, `opts.melee`
     * the blade icon — both are drawn with inline SVG (no image requests).
     */
    killFeed(killer, victim, weaponName, headshot, opts = {}) {
        const host = this.el['kill-feed'];
        if (!host) return;
        const row = document.createElement('div');
        row.className = 'anim-slide glass-panel rounded-lg px-3 py-1 text-xs flex items-center gap-2';

        const k = document.createElement('b');
        k.className = opts.mine ? 'text-amber-300' : 'text-slate-200';
        k.textContent = killer;

        const w = document.createElement('span');
        w.className = 'text-slate-400 text-[10px] ltr';
        w.textContent = `[${weaponName}]`;

        const v = document.createElement('b');
        v.className = opts.mine ? 'text-red-300' : 'text-slate-300';
        v.textContent = victim;

        row.append(k, w);
        if (headshot) {
            const hs = document.createElement('span');
            hs.className = 'text-red-500 font-black';
            hs.textContent = '◎';
            row.append(hs);
        }
        if (opts.wallbang) {
            const wb = document.createElement('span');
            wb.className = 'text-cyan-400';
            wb.title = 'نفوذ از دیوار';
            wb.innerHTML = '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor"><path d="M3 11h7V4H3v7zm0 9h7v-7H3v7zm9 0h7v-7h-7v7zm0-16v7h7V4h-7z"/></svg>';
            row.append(wb);
        }
        if (opts.melee) {
            const mb = document.createElement('span');
            mb.className = 'text-amber-400';
            mb.title = 'ضربه نزدیک';
            mb.innerHTML = '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor"><path d="M4 18L18 4l2 2L6 20z"/></svg>';
            row.append(mb);
        }
        row.append(v);

        host.prepend(row);
        setTimeout(() => row.remove(), 4200);
        while (host.childElementCount > 6) host.lastElementChild.remove();
    },

    showRespawn(visible, seconds) {
        setClass(this.el['respawn-overlay'], 'hidden', !visible);
        if (visible) setText(this.el['respawn-timer'], Math.max(1, Math.ceil(seconds)));
    },

    /* ------------------------------------------------------------- */
    /* Minimap                                                       */
    /* ------------------------------------------------------------- */
    drawMinimap(player, entities, world, mode) {
        const ctx = this.el.minimapCtx;
        const canvas = this.el['minimap-canvas'];
        if (!ctx || !canvas || !player || !world) return;
        const s = canvas.width;
        const scale = s / 88;
        const m = (v) => ((v + 44) / 88) * s;
        ctx.clearRect(0, 0, s, s);

        if (mode === 'tdm') {
            for (const z of world.shopZones) {
                ctx.fillStyle = z.team === 'CT' ? 'rgba(6,182,212,0.35)' : 'rgba(245,158,11,0.35)';
                ctx.beginPath();
                ctx.arc(m(z.x), m(z.z), (z.r / 88) * s, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        ctx.fillStyle = 'rgba(200,175,135,0.45)';
        for (const b of world.colliders) {
            ctx.fillRect(m(b.minX), m(b.minZ), (b.maxX - b.minX) * scale, (b.maxZ - b.minZ) * scale);
        }
        ctx.fillStyle = 'rgba(200,175,135,0.30)';
        for (const o of world.obbs) {
            ctx.fillRect(m(o.minX), m(o.minZ), (o.maxX - o.minX) * scale, (o.maxZ - o.minZ) * scale);
        }

        for (const e of entities) {
            if (!e.alive) continue;
            ctx.fillStyle = e.team === player.team ? '#38bdf8' : '#ef4444';
            ctx.beginPath();
            ctx.arc(m(e.mesh.position.x), m(e.mesh.position.z), 3, 0, Math.PI * 2);
            ctx.fill();
        }

        const px = m(player.pos.x);
        const pz = m(player.pos.z);
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(px, pz, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, pz);
        ctx.lineTo(px - Math.sin(player.yaw) * 11, pz - Math.cos(player.yaw) * 11);
        ctx.stroke();
    },

    /* ------------------------------------------------------------- */
    /* Scoreboard                                                    */
    /* ------------------------------------------------------------- */
    renderScoreboard(rows) {
        const body = this.el['scoreboard-body'];
        if (!body) return;
        const head = '<table class="w-full text-right"><thead class="text-xs text-slate-400 border-b border-white/10"><tr><th class="py-1.5">نام</th><th>تیم</th><th class="ltr">کیل</th><th class="ltr">مرگ</th></tr></thead><tbody>';
        const cells = rows.map((r) => `<tr class="border-b border-white/5"><td class="py-1 font-bold">${r.name}</td><td class="${r.team === 'CT' ? 'text-cyan-400' : 'text-orange-400'} font-bold">${r.team}</td><td class="ltr">${r.k}</td><td class="ltr">${r.d}</td></tr>`).join('');
        body.innerHTML = head + cells + '</tbody></table>';
    },

    showScoreboard(visible) {
        setClass(this.el.scoreboard, 'hidden', !visible);
    },

    setScope(level, maxLevel) {
        if (level <= 0) {
            setClass(this.el['sniper-scope'], 'hidden', true);
            this.setCrosshairVisible(true);
            return;
        }
        setClass(this.el['sniper-scope'], 'hidden', false);
        this.setCrosshairVisible(false);
        setText(this.el['scope-zoom-label'], level === 1 ? 'OPTIC 4.0x' : 'OPTIC 8.0x');
    }
};
