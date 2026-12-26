/**
 * Procedural Web Audio engine.
 * Everything is synthesised at runtime (no sample downloads):
 * shot transients, sub-bass punch, desert echo tails, UI beeps, impacts.
 *
 * Phase 1 keeps the original sound design but routes everything through a
 * master bus + limiter so volume changes never click and nothing clips.
 */

import { settings } from './store.js';

export const AudioSys = {
    ctx: null,
    out: null,
    limiter: null,
    ambGain: null,
    _noiseCache: new Map(),

    init() {
        if (!this.ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            this.ctx = new AC();
            this.limiter = this.ctx.createDynamicsCompressor();
            this.limiter.threshold.value = -8;
            this.limiter.knee.value = 8;
            this.limiter.ratio.value = 12;
            this.limiter.attack.value = 0.003;
            this.limiter.release.value = 0.22;
            this.out = this.ctx.createGain();
            this.out.gain.value = 1;
            this.out.connect(this.limiter).connect(this.ctx.destination);
            this.startAmbience();
        }
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },

    vol(v = 1, type = 'sfx') {
        if (settings.muted) return 0;
        const m = settings.master / 100;
        const s = (type === 'amb' ? settings.amb : settings.sfx) / 100;
        return m * s * v * 0.45;
    },

    noise(dur = 0.25) {
        const key = dur.toFixed(2);
        if (this._noiseCache.has(key)) return this._noiseCache.get(key);
        const len = Math.max(64, Math.floor(this.ctx.sampleRate * dur));
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        if (this._noiseCache.size > 24) this._noiseCache.clear();
        this._noiseCache.set(key, buf);
        return buf;
    },

    startAmbience() {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise(3.0);
        src.loop = true;
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 320;
        f.Q.value = 1.4;
        this.ambGain = this.ctx.createGain();
        this.ambGain.gain.value = this.vol(0.08, 'amb');
        src.connect(f).connect(this.ambGain).connect(this.out);
        src.start();
        this._ambSrc = src;
    },

    updateAmb() {
        if (this.ambGain && this.ctx) {
            this.ambGain.gain.setTargetAtTime(this.vol(0.08, 'amb'), this.ctx.currentTime, 0.1);
        }
    },

    /* -------------------------------------------------------------- */
    /* Weapons                                                         */
    /* -------------------------------------------------------------- */
    playShot(w) {
        this.init();
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        const v = this.vol(w.silenced ? 0.35 : w.id === 'awp' ? 1.4 : w.cat === 'rifle' ? 1.0 : 0.8);
        if (v <= 0) return;

        // Crack noise
        const dur = w.id === 'awp' ? 0.65 : w.silenced ? 0.08 : w.cat === 'rifle' ? 0.2 : 0.14;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise(dur);
        const bp = this.ctx.createBiquadFilter();
        bp.type = w.silenced ? 'bandpass' : 'lowpass';
        bp.frequency.setValueAtTime(w.silenced ? 2100 : w.id === 'awp' ? 950 : w.cat === 'pistol' ? 1800 : 1400, now);
        bp.frequency.exponentialRampToValueAtTime(140, now + dur);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(v, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        src.connect(bp).connect(g).connect(this.out);
        src.start(now);

        // Mechanical bolt click
        if (!w.silenced) {
            const click = this.ctx.createBufferSource();
            click.buffer = this.noise(0.03);
            const cf = this.ctx.createBiquadFilter();
            cf.type = 'highpass';
            cf.frequency.value = 3200;
            const cg = this.ctx.createGain();
            cg.gain.setValueAtTime(v * 0.22, now + 0.012);
            cg.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
            click.connect(cf).connect(cg).connect(this.out);
            click.start(now + 0.012);
        }

        // Sub-bass punch
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(w.id === 'awp' ? 120 : w.id === 'deagle' ? 175 : 150, now);
        osc.frequency.exponentialRampToValueAtTime(28, now + 0.13);
        const og = this.ctx.createGain();
        og.gain.setValueAtTime(v * (w.silenced ? 0.25 : 0.9), now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.connect(og).connect(this.out);
        osc.start(now);
        osc.stop(now + 0.15);

        // Desert / urban echo tail
        if (!w.silenced && w.cat !== 'pistol') {
            const echo = this.ctx.createBufferSource();
            echo.buffer = this.noise(0.5);
            const ef = this.ctx.createBiquadFilter();
            ef.type = 'lowpass';
            ef.frequency.value = 600;
            const eg = this.ctx.createGain();
            eg.gain.setValueAtTime(0.001, now + 0.14);
            eg.gain.linearRampToValueAtTime(v * 0.18, now + 0.2);
            eg.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
            echo.connect(ef).connect(eg).connect(this.out);
            echo.start(now + 0.14);
        }
    },

    playKnife() { this.playSlide(); },

    playHit(head) {
        if (head) { this.beep(2600, 0.14, 0.65); this.beep(3900, 0.18, 0.45); }
        else this.beep(1100, 0.04, 0.35, 'triangle');
    },

    playClink() { this.beep(4200 + Math.random() * 900, 0.03, 0.12, 'sine'); },

    /** Footsteps; `surface` is reserved for the Phase-5 material system. */
    playStep(surface = 'sand') {
        const base = surface === 'metal' ? 220 : surface === 'wood' ? 150 : surface === 'concrete' ? 120 : 95;
        this.beep(base + Math.random() * 30, 0.045, 0.14, 'triangle');
    },

    playSlide() {
        this.init();
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise(0.45);
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.setValueAtTime(900, now);
        f.frequency.exponentialRampToValueAtTime(220, now + 0.45);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(this.vol(0.35), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        src.connect(f).connect(g).connect(this.out);
        src.start(now);
    },

    playReload() {
        this.beep(420, 0.05, 0.25, 'square');
        setTimeout(() => this.beep(680, 0.06, 0.25, 'square'), 550);
        setTimeout(() => this.beep(920, 0.05, 0.28, 'sawtooth'), 1050);
    },

    playBuy() {
        this.beep(880, 0.07, 0.35);
        setTimeout(() => this.beep(1320, 0.15, 0.4), 75);
    },

    playHorn() {
        this.beep(185, 0.7, 0.55, 'sawtooth');
        this.beep(277, 0.8, 0.45, 'sawtooth');
    },

    playExplosion() {
        this.init();
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise(1.1);
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(480, now);
        f.frequency.exponentialRampToValueAtTime(35, now + 1.1);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(this.vol(1.8), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
        src.connect(f).connect(g).connect(this.out);
        src.start(now);
    },

    /** Low-ammo warning click. */
    playEmpty() { this.beep(280, 0.035, 0.18, 'square'); },

    beep(f = 600, d = 0.08, v = 0.4, t = 'sine') {
        this.init();
        if (!this.ctx) return;
        const gv = this.vol(v);
        if (gv <= 0) return;
        const now = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        o.type = t;
        o.frequency.setValueAtTime(f, now);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(gv, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + d);
        o.connect(g).connect(this.out);
        o.start(now);
        o.stop(now + d + 0.01);
    }
};
