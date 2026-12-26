/**
 * Headless smoke-test harness (dev only, not shipped).
 * Boots the real game inside jsdom with a mocked WebGL2 context so the entire
 * loop, HUD, pools, collision and combat code can be exercised without a GPU.
 *
 * Run: node scripts/headless-smoke.mjs
 */
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');

/* ---------------- 2D canvas stub ---------------- */
function make2DContext(canvas) {
    const grad = { addColorStop() {} };
    return {
        canvas,
        fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '', textAlign: 'left',
        textBaseline: 'top', globalAlpha: 1, globalCompositeOperation: 'source-over',
        shadowBlur: 0, shadowColor: '', filter: 'none', imageSmoothingEnabled: true,
        fillRect() {}, clearRect() {}, strokeRect() {}, beginPath() {}, closePath() {},
        moveTo() {}, lineTo() {}, arc() {}, ellipse() {}, rect() {}, fill() {}, stroke() {},
        fillText() {}, strokeText() {}, save() {}, restore() {}, translate() {}, rotate() {},
        scale() {}, setTransform() {}, resetTransform() {}, drawImage() {}, putImageData() {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
        createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
        measureText: (t) => ({ width: (t || '').length * 7 })
    };
}

/* ---------------- WebGL2 stub ---------------- */
function makeGL(canvas) {
    class WebGL2RenderingContext {}
    globalThis.WebGL2RenderingContext = WebGL2RenderingContext;

    const stats = { calls: 0 };
    const target = Object.create(WebGL2RenderingContext.prototype);
    const constants = {
        MAX_TEXTURE_SIZE: 16384, MAX_CUBE_MAP_TEXTURE_SIZE: 16384, MAX_TEXTURE_IMAGE_UNITS: 16,
        MAX_VERTEX_TEXTURE_IMAGE_UNITS: 16, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 32,
        MAX_VERTEX_UNIFORM_VECTORS: 4096, MAX_FRAGMENT_UNIFORM_VECTORS: 4096,
        MAX_VARYING_VECTORS: 30, MAX_VERTEX_ATTRIBS: 16, MAX_SAMPLES: 4,
        MAX_TEXTURE_MAX_ANISOTROPY_EXT: 16, VERSION: 0x1F02, VENDOR: 0x1F00, RENDERER: 0x1F01,
        SCISSOR_BOX: 0x0C10, VIEWPORT: 0x0BA2, MAX_DRAW_BUFFERS: 8,
        ALIASED_LINE_WIDTH_RANGE: 0x846E, ALIASED_POINT_SIZE_RANGE: 0x846D,
        MAX_ARRAY_TEXTURE_LAYERS: 256, MAX_3D_TEXTURE_SIZE: 2048, MAX_RENDERBUFFER_SIZE: 16384
    };

    const handler = {
        get(_t, prop) {
            if (prop in constants) return constants[prop];
            if (prop === 'canvas') return canvas;
            if (prop === 'drawingBufferWidth') return 1280;
            if (prop === 'drawingBufferHeight') return 720;
            if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return constants[prop] ?? 1;
            if (prop === 'getParameter') {
                return (p) => {
                    if (p === constants.VERSION) return 'WebGL 2.0 (mock)';
                    if (p === constants.VENDOR) return 'mock';
                    if (p === constants.RENDERER) return 'mock';
                    if (p === constants.SCISSOR_BOX || p === constants.VIEWPORT) return new Int32Array([0, 0, 1280, 720]);
                    if (p === constants.ALIASED_LINE_WIDTH_RANGE) return new Float32Array([1, 1]);
                    if (p === constants.ALIASED_POINT_SIZE_RANGE) return new Float32Array([1, 1]);
                    return 16384;
                };
            }
            if (prop === 'getExtension') return (name) => (name === 'EXT_texture_filter_anisotropic' ? { MAX_TEXTURE_MAX_ANISOTROPY_EXT: constants.MAX_TEXTURE_MAX_ANISOTROPY_EXT } : null);
            if (prop === 'getSupportedExtensions') return () => [];
            if (prop === 'getShaderPrecisionFormat') return () => ({ precision: 23, rangeMin: 127, rangeMax: 127 });
            if (prop === 'getContextAttributes') return () => ({ alpha: false, antialias: true, depth: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
            if (prop === 'getProgramParameter' || prop === 'getShaderParameter') return () => true;
            if (prop === 'getProgramInfoLog' || prop === 'getShaderInfoLog') return () => '';
            if (prop === 'getError') return () => 0;
            if (prop === 'getUniformLocation') return () => ({});
            if (prop === 'getAttribLocation') return () => 0;
            if (prop === 'isContextLost') return () => false;
            if (prop === 'createShader' || prop === 'createProgram' || prop === 'createBuffer' ||
                prop === 'createTexture' || prop === 'createFramebuffer' || prop === 'createRenderbuffer' ||
                prop === 'createVertexArray' || prop === 'createQuery' || prop === 'createSampler' ||
                prop === 'createTransformFeedback') return () => ({});
            if (prop === 'getActiveUniform' || prop === 'getActiveAttrib') return () => ({ name: 'x', size: 1, type: 5126 });
            if (prop === 'getUniformBlockIndex') return () => 0;
            if (prop === 'fenceSync') return () => ({});
            return () => { stats.calls++; };
        }
    };
    const gl = new Proxy(target, handler);
    gl.__stats = stats;
    return gl;
}

/* ---------------- Boot jsdom ---------------- */
const dom = new JSDOM(html, {
    url: 'http://localhost:5173/',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
});
const { window } = dom;

const errors = [];
window.addEventListener('error', (e) => errors.push('window error: ' + (e.message || e)));
window.console = console;

// globals the modules touch
globalThis.window = window;
globalThis.document = window.document;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
globalThis.HTMLElement = window.HTMLElement;
globalThis.HTMLCanvasElement = window.HTMLCanvasElement;
globalThis.Image = window.Image;
globalThis.localStorage = window.localStorage;
globalThis.performance = window.performance;
globalThis.requestAnimationFrame = (cb) => { globalThis.__rafQueue.push(cb); return globalThis.__rafQueue.length; };
globalThis.cancelAnimationFrame = () => {};
globalThis.__rafQueue = [];
globalThis.AudioContext = function () {
    const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
    const node = () => ({
        connect: (n) => n, disconnect() {}, start() {}, stop() {}, gain: param(),
        frequency: param(), Q: param(), threshold: param(), knee: param(), ratio: param(),
        attack: param(), release: param(), type: '', buffer: null, loop: false
    });
    return {
        state: 'running', sampleRate: 44100, currentTime: 0, destination: node(),
        createGain: node, createOscillator: node, createBiquadFilter: node, createBufferSource: node,
        createDynamicsCompressor: node, createConvolver: node, createPanner: node, createStereoPanner: node,
        createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len), length: len }),
        resume() { return Promise.resolve(); }, suspend() { return Promise.resolve(); }
    };
};
globalThis.webkitAudioContext = globalThis.AudioContext;

// canvas + GL hooks
window.HTMLCanvasElement.prototype.getContext = function (type) {
    if (type === '2d') {
        if (!this.__ctx2d) this.__ctx2d = make2DContext(this);
        return this.__ctx2d;
    }
    if (!this.__gl) this.__gl = makeGL(this);
    return this.__gl;
};
Object.defineProperty(window.HTMLCanvasElement.prototype, 'width', { get() { return this.__w || 300; }, set(v) { this.__w = v; } });
Object.defineProperty(window.HTMLCanvasElement.prototype, 'height', { get() { return this.__h || 150; }, set(v) { this.__h = v; } });
window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';

// pointer lock
window.HTMLElement.prototype.requestPointerLock = function () {
    window.document.pointerLockElement = this;
    window.document.dispatchEvent(new window.Event('pointerlockchange'));
    return Promise.resolve();
};
window.document.exitPointerLock = function () {
    window.document.pointerLockElement = null;
    window.document.dispatchEvent(new window.Event('pointerlockchange'));
};

const rafQueue = globalThis.__rafQueue;
function tick(frames = 1, dtMs = 16.7) {
    for (let i = 0; i < frames; i++) {
        const cbs = rafQueue.splice(0, rafQueue.length);
        if (!cbs.length) return false;
        globalThis.__now += dtMs;
        window.performance.now = () => globalThis.__now;
        for (const cb of cbs) cb(globalThis.__now);
    }
    return true;
}
globalThis.__now = 1000;
window.performance.now = () => globalThis.__now;

process.on('uncaughtException', (e) => {
    console.log('UNCAUGHT:', e && e.stack ? e.stack.split('\n').slice(0, 6).join('\n') : e);
    failed = true;
});
process.on('unhandledRejection', (e) => {
    console.log('UNHANDLED REJECTION:', e && e.stack ? e.stack.split('\n').slice(0, 6).join('\n') : e);
    failed = true;
});
let failed = false;

/* ---------------- Drive the game ---------------- */
const { startGame, getDebugState } = await import('../src/game/engine.js');
const dbg = getDebugState();
startGame();
tick(3);
console.log('booted; menu frames ok');

const $ = (id) => window.document.getElementById(id);
const click = (id) => { const el = $(id); if (!el) throw new Error('missing element ' + id); el.click(); };

click('btn-start');
click('card-endless');
tick(5);
console.log('endless started; state ok');

// simulate shooting + movement for ~6 seconds of frames
const press = (code, down = true) => {
    const ev = new window.KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true });
    window.document.dispatchEvent(ev);
};
const mouse = (type, button = 0) => window.document.dispatchEvent(new window.MouseEvent(type, { button, bubbles: true }));
const moveMouse = (dx, dy) => {
    const ev = new window.MouseEvent('mousemove', { bubbles: true });
    Object.defineProperty(ev, 'movementX', { value: dx });
    Object.defineProperty(ev, 'movementY', { value: dy });
    window.document.dispatchEvent(ev);
};

press('KeyW');
mouse('mousedown', 0);
tick(120);
mouse('mouseup', 0);
press('Space', true);
tick(20);
press('Space', false);
press('KeyW', false);
moveMouse(40, -10);
tick(60);
console.log('movement + shooting frames ok');

// skip the rest window and fight a wave
click('btn-skip-rest');
tick(400);
console.log('wave combat frames ok');

// open shop (endless: only during rest — expect a toast, not a crash)
press('KeyB');
tick(10);
press('KeyB', false);

// settings interaction
click('btn-pause-settings');
tick(2);
const setSens = $('set-sens');
setSens.value = '2.2';
setSens.dispatchEvent(new window.Event('input'));
tick(2);
const gfxUltra = window.document.querySelector('.gfx-btn[data-gfx="ultra"]');
gfxUltra.click();
tick(2);
const gfxLow = window.document.querySelector('.gfx-btn[data-gfx="low"]');
gfxLow.click();
tick(2);
$('set-ch-gap').value = '9';
$('set-ch-gap').dispatchEvent(new window.Event('input'));
click('btn-close-settings');
tick(5);
console.log('settings applied ok');

// kill a bot scenario: start TDM through the lobby
click('btn-start');           // hidden but clickable
click('card-multiplayer');
click('btn-host-room');
click('btn-start-mp');
tick(200);
console.log('tdm frames ok');

// verify balancing
const ct = window.document.querySelectorAll('#mp-list-ct li').length;
const t = window.document.querySelectorAll('#mp-list-t li').length;
console.log('lobby rows CT/T (before start):', ct, t);

// pause/resume + scoreboard + slots
press('Escape');
tick(5);
press('Escape');
tick(5);
press('Tab', true);
tick(3);
press('Tab', false);
press('Digit1');
press('Digit3');
press('KeyR');
press('Digit4');
press('Digit5');
tick(60);
console.log('pause/scoreboard/slots ok');

// back to main menu and start endless again (teardown path)
press('Escape');
tick(2);
click('btn-pause-main');
tick(5);
click('btn-start');
click('card-endless');
tick(100);
console.log('restart after teardown ok');


/* ---------------- Phase-1 guarantee checks ---------------- */
const results = [];
const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ' :: ' + detail : ''}`);
    if (!ok) failed = true;
};

const scene = dbg.scene();
const renderer = dbg.renderer();

// 1) Object pooling: firing hundreds of rounds must not grow the scene graph.
const beforeChildren = scene.children.length;
const beforeGeo = renderer.info.memory.geometries;
const beforeTex = renderer.info.memory.textures;
mouse('mousedown', 0);
tick(600);
mouse('mouseup', 0);
const afterChildren = scene.children.length;
const afterGeo = renderer.info.memory.geometries;
const afterTex = renderer.info.memory.textures;
check('pooled VFX keep scene children bounded', afterChildren - beforeChildren <= 2, `${beforeChildren} -> ${afterChildren}`);
check('pooled VFX keep GPU geometries bounded', afterGeo - beforeGeo <= 2, `${beforeGeo} -> ${afterGeo}`);
check('textures are not re-created per shot', afterTex - beforeTex <= 2, `${beforeTex} -> ${afterTex}`);

// 2) Pools pre-allocated
const tracerCount = scene.children.filter((c) => c.isLine).length;
check('tracer pool pre-allocated', tracerCount >= 60, `lines=${tracerCount}`);

// 3) Team balance incl. the human player
press('Escape');
tick(2);
click('btn-pause-main');
tick(3);
click('btn-start');
click('card-multiplayer');
const botRange = $('mp-bot-count');
botRange.value = '2';
botRange.dispatchEvent(new window.Event('input'));
click('btn-host-room');
const balBots = dbg.balance();
check('TDM bot balance offsets the human slot', (balBots.T || 0) === (balBots.CT || 0) + 1, JSON.stringify(balBots));
click('btn-start-mp');
tick(120);
const ents = dbg.entities();
const ctCount = ents.filter((e) => e.team === 'CT').length;
const tCount = ents.filter((e) => e.team === 'T').length;
check('spawned teams are equal (human + bots)', ctCount + 1 === tCount, `CT=${ctCount + 1} T=${tCount}`);

// 4) Persistence
const raw = window.localStorage.getItem('szp_ultra_save_v2');
check('localStorage save written', !!raw);
const parsed = raw ? JSON.parse(raw) : { settings: {}, career: {} };
check('settings persisted', parsed.settings && Number(parsed.settings.sens) === 2.2, 'sens=' + (parsed.settings || {}).sens);
check('career block persisted', !!parsed.career && typeof parsed.career.xp === 'number', 'xp=' + (parsed.career || {}).xp);
check('keybinds persisted', !!parsed.settings.keys && !!parsed.settings.keys.forward);

// 5) Pause lifecycle
press('Escape');
tick(2);
check('pointer-lock loss pauses cleanly', dbg.gameState() === 'paused', dbg.gameState());
check('pause menu visible', !$('pause-menu').classList.contains('hidden'));
press('Escape');
tick(2);
check('second ESC resumes', dbg.gameState() === 'playing', dbg.gameState());

// 6) Geometry stability across a long combat run
const geoBeforeClear = renderer.info.memory.geometries;
tick(240);
check('geometry count stable while fighting', Math.abs(renderer.info.memory.geometries - geoBeforeClear) <= 4, `${geoBeforeClear} -> ${renderer.info.memory.geometries}`);

// 7) Jump physics actually leaves the ground
const p = dbg.player;
p.pos.set(0, 1.72, 30);
p.vel.set(0, 0, 0);
p.onGround = true;
tick(2);
press('Space', true);
tick(3);
check('jump produces upward velocity', p.vel.y > 1, 'vy=' + p.vel.y.toFixed(2));
press('Space', false);
tick(60);
check('player lands again (onGround)', p.onGround === true);

// 7b) Posture on an elevated platform: standing up must never drop the
//     actor through the crate it is standing on (the reported bug).
const crate = dbg.world.crates.find((c) => !c.broken);
const crateTop = crate.size.h;
p.pos.set(crate.center.x, crateTop + 1.72, crate.center.z);
p.eyeH = 1.72;
p.vel.set(0, 0, 0);
p.onGround = true;
tick(6);
const feetOnCrate = p.pos.y - p.eyeH;
check('player settles on top of a crate', Math.abs(feetOnCrate - crateTop) < 0.06, `feet=${feetOnCrate.toFixed(2)} top=${crateTop.toFixed(2)}`);

press('ControlLeft', true);
tick(14);
const feetCrouched = p.pos.y - p.eyeH;
check('crouching on a platform keeps the feet on the surface', Math.abs(feetCrouched - crateTop) < 0.06, `feet=${feetCrouched.toFixed(2)} top=${crateTop.toFixed(2)}`);

press('ControlLeft', false);
tick(16);
const feetStood = p.pos.y - p.eyeH;
check('standing up on a platform does not clip inside it',
    Math.abs(feetStood - crateTop) < 0.08 && p.eyeH > 1.55,
    `feet=${feetStood.toFixed(2)} top=${crateTop.toFixed(2)} eye=${p.eyeH.toFixed(2)}`);

// 7c) Prone toggle
press('KeyZ', true);
tick(3);
press('KeyZ', false);
tick(22);
check('prone drops the eye line and keeps the feet grounded',
    p.posture === 'prone' && Math.abs((p.pos.y - p.eyeH) - crateTop) < 0.08 && p.eyeH < 0.6,
    `posture=${p.posture} eye=${p.eyeH.toFixed(2)}`);
press('KeyZ', true);
tick(3);
press('KeyZ', false);
tick(26);
check('getting up from prone restores standing eye height',
    p.posture === 'stand' && p.eyeH > 1.6 && Math.abs((p.pos.y - p.eyeH) - crateTop) < 0.1,
    `posture=${p.posture} eye=${p.eyeH.toFixed(2)} feet=${(p.pos.y - p.eyeH).toFixed(2)}`);

// back to flat ground for the remaining physics checks
p.pos.set(0, 1.72, 30);
p.eyeH = 1.72;
p.posture = 'stand';
p.vel.set(0, 0, 0);
tick(4);

// 8) Aim / scope
mouse('mousedown', 2);
tick(4);
const adsState = { aiming: p.aiming, scope: p.scopeLvl };
mouse('mouseup', 2);
tick(2);
check('right mouse ADS toggles', adsState.aiming === true || adsState.scope > 0, 'aiming=' + adsState.aiming + ' scope=' + adsState.scope);

// 8b) Coyote time: a jump within 100ms of leaving the ground still fires
p.pos.set(0, 3.0, 20);   // 1.28m above the ground, as if we just stepped off a ledge
p.vel.set(0, 0, 0);
p.onGround = true;
p.jumpBuffer = 0;
tick(1);
const airborneNow = !p.onGround;
press('Space', true);
tick(2);
check('coyote time allows a jump right after leaving a ledge', airborneNow && p.vel.y > 1, `airborne=${airborneNow} vy=${p.vel.y.toFixed(2)}`);
press('Space', false);
tick(50);

// 8b2) ...but not after the coyote window has expired
p.pos.set(0, 3.0, 20);
p.vel.set(0, 0, 0);
p.onGround = true;
p.jumpBuffer = 0;
tick(10);               // ~170ms airborne: coyote window (100ms) long gone
const vyBefore = p.vel.y;
const stillAirborne = !p.onGround;
press('Space', true);
tick(1);
press('Space', false);
check('no mid-air double jump once coyote expires',
    !stillAirborne || p.vel.y < vyBefore + 0.5,
    `airborne=${stillAirborne} vy ${vyBefore.toFixed(2)} -> ${p.vel.y.toFixed(2)}`);
tick(60);

// 8c) Jump buffering: a jump pressed just before landing executes on contact
//     (combat state is reset so a bot killing us mid-test cannot mask physics)
p.hp = 100;
p.alive = true;
p.pos.set(0, 0.45 + 1.72, 30);
p.vel.set(0, -6, 0);
p.onGround = false;
p.coyote = 0;
p.jumpBuffer = 0.12;
tick(6);
check('buffered jump fires on landing', p.vel.y > 1, 'vy=' + p.vel.y.toFixed(2));
tick(60);

// 9) Grenade + medkit slots do not throw
if (dbg.gameState() !== 'playing') {
    if (!$('end-modal').classList.contains('hidden')) click('btn-end-main');
    click('btn-start');
    click('card-endless');
    tick(4);
}
p.alive = true;
p.hp = 40;
p.grenades = 2;
p.medkits = 1;
p.hp = 40;
press('Digit4');
tick(10);
press('Digit5');
tick(10);
check('grenade slot consumed a grenade', p.grenades === 1, 'grenades=' + p.grenades);
check('medkit slot healed the player', p.hp > 40, 'hp=' + p.hp);

// 10) Grenade physics: bounces off the world instead of falling through it
p.grenades = 3;
press('Digit4');
tick(90);
const grenades = dbg.grenades();
const g = grenades[0];
check('grenade resolved against arena geometry', !g || (g.mesh.position.y > 0.05 && Math.abs(g.mesh.position.x) < 44 && Math.abs(g.mesh.position.z) < 44),
    g ? `pos=(${g.mesh.position.x.toFixed(1)},${g.mesh.position.y.toFixed(2)},${g.mesh.position.z.toFixed(1)})` : 'already detonated');

// 11) Weapon switching reuses/disposes geometry (no per-switch leak)
// warm up one full cycle first, then measure steady-state
const cycle = () => { press('Digit2'); tick(1); press('Digit3'); tick(1); press('Digit1'); tick(1); };
cycle();
const geoBeforeSwitch = renderer.info.memory.geometries;
for (let i = 0; i < 30; i++) cycle();
check('weapon switching keeps geometry count flat', Math.abs(renderer.info.memory.geometries - geoBeforeSwitch) <= 2,
    `${geoBeforeSwitch} -> ${renderer.info.memory.geometries}`);

// 12) Long combat soak: 1200 frames, geometry + children stable
// Settle uploads first: geometry is uploaded on first *visible* render, so a
// full turn of the camera before the baseline keeps frustum uploads out of the
// steady-state measurement (this is a warmup, not a tolerance change).
for (let i = 0; i < 12; i++) { p.yaw = (i / 12) * Math.PI * 2; p.pitch = 0.05; tick(2); }
const soakChildren = scene.children.length;
const soakGeo = renderer.info.memory.geometries;
p.grenades = 3;
mouse('mousedown', 0);
tick(1200);
mouse('mouseup', 0);
check('1200-frame soak: scene graph stable', Math.abs(scene.children.length - soakChildren) <= 6, `${soakChildren} -> ${scene.children.length}`);
check('1200-frame soak: geometry stable', Math.abs(renderer.info.memory.geometries - soakGeo) <= 8, `${soakGeo} -> ${renderer.info.memory.geometries}`);

// 13) Pointer-lock refusal (sandboxed iframe) falls back to drag-look
window.HTMLElement.prototype.requestPointerLock = function () { throw new Error('blocked by permissions policy'); };
window.document.exitPointerLock();
tick(3);
if (dbg.gameState() === 'paused') press('Escape');
tick(40);
const yawBefore = p.yaw;
mouse('mousedown', 0);
moveMouse(80, 0);
tick(2);
mouse('mouseup', 0);
check('drag-look fallback keeps the camera controllable when pointer lock is blocked',
    Math.abs(p.yaw - yawBefore) > 0.01, `yaw ${yawBefore.toFixed(3)} -> ${p.yaw.toFixed(3)}`);

console.log('runtime errors:', errors.length ? errors : 'none');
console.log(failed ? 'SMOKE TEST FAILED' : 'SMOKE TEST PASSED');
process.exit(failed || errors.length ? 1 : 0);
