/**
 * Networking boundary.
 *
 * All multiplayer transport lives here — the game loop only ever talks to this
 * module's small surface (room lifecycle + state push). Phase 1 ships the
 * offline implementation: rooms are local lobbies backed by AI bots, and the UI
 * says so honestly instead of promising LAN play that never existed.
 *
 * Phase 6 fills in the real transport (WebRTC data channels via a signalling
 * socket) without touching engine code.
 */

export const NetManager = {
    transport: 'offline',          // 'offline' | 'rtc'
    status: 'offline',
    roomCode: null,
    isHost: false,
    localId: 'local-' + Math.random().toString(36).slice(2, 10).toUpperCase(),
    remotePlayers: new Map(),      // id -> { id, name, team, pos:{x,y,z}, yaw, alive }
    listeners: new Set(),
    lastPush: 0,

    /** Detect whether a real transport can be built (Phase 6). */
    init() {
        const hasRTC = typeof window.RTCPeerConnection === 'function';
        this.transport = 'offline';
        this.status = 'offline';
        this.hasRTC = hasRTC;
        return this;
    },

    get available() {
        return this.status === 'online';
    },

    /** Create a room. Offline: a local lobby that will be filled with bots. */
    createRoom({ name, team, botCount }) {
        this.roomCode = Math.random().toString(36).slice(2, 7).toUpperCase();
        this.isHost = true;
        this.status = this.transport === 'rtc' ? 'online' : 'offline';
        this._emit();
        return { code: this.roomCode, isHost: true, online: this.available, name, team, botCount };
    },

    joinRoom(code) {
        if (!code || code.length !== 5) return { ok: false, reason: 'کد اتاق باید ۵ حرف باشد.' };
        // Offline fallback: no signalling server is bundled, so treat the code
        // as a local match identifier rather than pretending we connected.
        this.roomCode = code.toUpperCase();
        this.isHost = false;
        this.status = this.transport === 'rtc' ? 'online' : 'offline';
        this._emit();
        return {
            ok: true,
            online: this.available,
            notice: 'اتصال شبکه‌ای فعال نیست؛ مچ به‌صورت آفلاین با بات‌ها اجرا می‌شود.'
        };
    },

    leave() {
        this.roomCode = null;
        this.isHost = false;
        this.remotePlayers.clear();
        this.status = 'offline';
        this._emit();
    },

    /** Stream the local player's transform to peers (no-op while offline). */
    pushState(state) {
        if (!this.available) return;
        // Implemented in Phase 6 with an ordered, unreliable data channel.
        this._pendingState = state;
    },

    /** Send a gameplay event (shot / kill / respawn) to peers. */
    send(type, payload) {
        if (!this.available) return;
        this._pendingEvents = this._pendingEvents || [];
        this._pendingEvents.push({ type, payload, t: performance.now() });
    },

    /** Advance interpolation for remote players. */
    update(dt) {
        if (!this.available) return;
        for (const p of this.remotePlayers.values()) {
            if (!p.target) continue;
            p.pos.x += (p.target.x - p.pos.x) * Math.min(1, dt * 12);
            p.pos.y += (p.target.y - p.pos.y) * Math.min(1, dt * 12);
            p.pos.z += (p.target.z - p.pos.z) * Math.min(1, dt * 12);
            p.yaw += (p.target.yaw - p.yaw) * Math.min(1, dt * 12);
        }
    },

    onRemotePlayers(cb) {
        this.listeners.add(cb);
        return () => this.listeners.delete(cb);
    },

    _emit() {
        for (const cb of this.listeners) cb(this);
    },

    /** Honest, Persian-language status line for the lobby banner. */
    statusMessage() {
        if (this.available) return '';
        return 'حالت آفلاین: مچ با بات‌های هوشمند و توازن خودکار تیم‌ها اجرا می‌شود.';
    }
};
