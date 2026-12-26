/**
 * STRIKE ZONE: PROTOCOL — game engine.
 *
 * Phase 1 responsibilities:
 *  - Clean renderer/scene bootstrap, settings + persistence wiring.
 *  - Physics tuned for tactical movement: coyote time, jump buffering, ledge
 *    detection, crouch ceiling clearance, slope hugging, slide momentum.
 *  - Combat with cached raycast targets, pooled VFX, muzzle-accurate tracers.
 *  - Endless + TDM rules preserved exactly (economy, waves, rest window).
 *  - Pause / pointer-lock lifecycle that never leaves the player stuck.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { createGradePass, applyGradePreset, updateGrade } from '../render/grade.js';

import {
    WEAPONS, DEFAULT_KEYS, KEY_LABELS, RULES, statsFor, keyLabel
} from '../data/weapons.js';
import {
    settings, career, loadSave, scheduleSave, saveNow, bindAutoSave,
    recordShot, recordHit, recordKill, recordDeath, recordMatch, accuracyPercent,
    skinAccentFor
} from '../core/store.js';
import { AudioSys } from '../core/audio.js';
import { Pools } from '../core/pools.js';
import { MATS, buildMaterials } from '../world/materials.js';
import { World } from '../world/arena.js';
import { createCharacterRig, updateHPBar, disposeRig, poseDeath, resetRig, animateCharacter, prewarmCharacterBlueprints } from '../world/characters.js';
import { Lighting } from '../world/lighting.js';
import {
    VM, buildWeaponModel, animateViewmodel, setViewmodelVisible
} from '../player/viewmodel.js';
import { HUD } from '../ui/hud.js';
import { Shop } from '../ui/shop.js';
import { NetManager } from '../net/netmanager.js';
import { $, clamp, setText, copyToClipboard } from '../core/utils.js';

/* ================================================================== */
/* Module state                                                       */
/* ================================================================== */
let renderer, scene, camera, composer, bloomPass, gtaoPass, gradePass, dirLight, hemiLight, rimLight, skyMat, muzzleLight;
let muzzleLightTimer = 0;
let useComposer = true;
let canvasEl;

let gameState = 'menu';           // menu | playing | paused | shop | gameover
let gameMode = 'endless';         // endless | tdm
let isPointerLocked = false;
let lookFallback = false;   // pointer lock blocked (e.g. embedded iframe) -> drag to look
let dragLook = false;
let keysDown = Object.create(null);
let mouseDown = false;
let listenKey = null;

let entities = [];
let entityMeshes = [];
let barrelMeshes = [];
let combatTargets = [];
let grenades = [];
let localBots = [];
let selTeam = 'CT';
let remoteMeshes = {};

let wave = 1;
let currentWaveReward = RULES.ENDLESS_WAVE_REWARD(1);
let isRestTime = false;
let restTimer = 0;
let enemiesToSpawn = 0;
let spawnTimer = 0;
let tdmScore = { CT: 0, T: 0 };
let tdmTimer = RULES.TDM_SECONDS;
let streakCount = 0;
let streakTimer = 0;

let heroOperator = null;
let menuAng = 0;
let lastT = performance.now();
let fpsFrames = 0;
let fpsLast = lastT;
let minimapAccum = 0;
let matchDamage = 0;
let matchHeadshots = 0;
let matchKills = 0;
let matchDeaths = 0;

const COYOTE_TIME = 0.1;
const JUMP_BUFFER_TIME = 0.12;
const GRAVITY = 23;
const JUMP_SPEED = 8.6;
const EYE_STAND = 1.72;
const EYE_CROUCH = 0.98;
const EYE_PRONE = 0.46;

const tmpVecA = new THREE.Vector3();
const tmpVecB = new THREE.Vector3();
const tmpVecC = new THREE.Vector3();
const ray = new THREE.Raycaster();

const player = {
    name: 'Ghost', team: 'CT',
    pos: new THREE.Vector3(0, EYE_STAND, 34),
    vel: new THREE.Vector3(),
    yaw: 0, pitch: 0,
    onGround: false, wasOnGround: false, coyote: 0, jumpBuffer: 0, crouched: false,
    eyeH: EYE_STAND, posture: 'stand', prone: false, proneLatch: false, wantProne: false,
    hp: 100, armor: 0, money: RULES.ENDLESS_START_MONEY, kills: 0, deaths: 0,
    alive: true, respawnTimer: 0,
    grenades: 0, medkits: 0,
    owned: new Set(['combat_knife', 'glock']),
    levels: { combat_knife: 1, glock: 1 },
    slots: { 1: null, 2: 'glock', 3: 'combat_knife' },
    activeSlot: 2, ammo: {},
    lastShot: 0, reloading: false, reloadStart: 0, reloadDur: 1,
    ads: 0, aiming: false, scopeLvl: 0,
    sprinting: false, sliding: false, slideTimer: 0, slideDir: new THREE.Vector3(),
    recoilPos: 0, recoilPitch: 0, swayX: 0, swayY: 0, bobT: 0, stepT: 0,
    landDip: 0, equipAnim: 0, inspectAnim: 0, knifeAnim: 0, shake: 0, spreadBonus: 0,
    lastGroundedAt: 0, lowAmmoWarned: false, hurtPulse: 0
};

/* ================================================================== */
/* Renderer / scene                                                   */
/* ================================================================== */
function createProceduralEnv() {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const geo = new THREE.SphereGeometry(50, 24, 16);
    const mat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: 'varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `varying vec3 vPos; void main(){
            float h = normalize(vPos).y;
            vec3 col = h > 0.0 ? mix(vec3(1.0,0.72,0.42), vec3(0.18,0.48,0.88), pow(h, 0.55))
                               : mix(vec3(0.75,0.58,0.38), vec3(0.32,0.24,0.16), pow(-h, 0.5));
            gl_FragColor = vec4(col, 1.0);
        }`
    });
    envScene.add(new THREE.Mesh(geo, mat));
    const rt = pmrem.fromScene(envScene);
    scene.environment = rt.texture;
    pmrem.dispose();
    geo.dispose();
    mat.dispose();
}

function createSkyDome() {
    skyMat = new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false,
        uniforms: {
            uTime: { value: 0 },
            uSunDir: { value: new THREE.Vector3(0.55, 0.48, -0.68).normalize() },
            uHorizon: { value: new THREE.Color(0xffae6a) },
            uMid: { value: new THREE.Color(0x5ca3eb) },
            uZenith: { value: new THREE.Color(0x17479e) },
            uGround: { value: new THREE.Color(0x735638) },
            uSunColor: { value: new THREE.Color(0xfff2d0) },
            uSunPower: { value: 2.2 },
            uClouds: { value: 1.0 },
            uStars: { value: 0.0 }
        },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `
            uniform float uTime; uniform vec3 uSunDir; varying vec3 vDir;
            uniform vec3 uHorizon; uniform vec3 uMid; uniform vec3 uZenith; uniform vec3 uGround;
            uniform vec3 uSunColor; uniform float uSunPower; uniform float uClouds; uniform float uStars;
            float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
            float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
                return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
            void main(){
                vec3 d = normalize(vDir);
                float h = max(d.y, 0.0);
                vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.3, h));
                col = mix(col, uZenith, smoothstep(0.26, 0.9, h));
                if(d.y < 0.0) col = mix(uHorizon, uGround, smoothstep(0.0, -0.35, d.y));

                float sunAmt = max(dot(d, uSunDir), 0.0);
                col += uSunColor * pow(sunAmt, 10.0) * 0.45 * uSunPower;
                col += uSunColor * smoothstep(0.9955, 0.9992, sunAmt) * 2.4 * uSunPower;

                if(d.y > 0.04 && uClouds > 0.02){
                    vec2 uv = d.xz / (d.y + 0.15) * 1.4 + vec2(uTime * 0.015, uTime * 0.008);
                    float cl = noise(uv) * 0.6 + noise(uv * 2.3) * 0.4;
                    cl = smoothstep(0.56, 0.82, cl) * smoothstep(0.04, 0.22, d.y) * uClouds;
                    col = mix(col, mix(vec3(1.0, 0.94, 0.88), uHorizon, 0.35), cl * 0.55);
                }
                if(uStars > 0.02 && d.y > 0.02){
                    float st = hash(floor(d.xz * 220.0 + d.y * 90.0));
                    float twinkle = 0.55 + 0.45 * sin(uTime * 2.0 + st * 60.0);
                    float mask = smoothstep(0.9975, 0.9995, st) * smoothstep(0.05, 0.35, d.y);
                    col += vec3(0.85, 0.92, 1.0) * mask * twinkle * uStars;
                }
                gl_FragColor = vec4(col, 1.0);
            }`
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(280, 32, 20), skyMat);
    scene.add(dome);
    return dome;
}

function initThree() {
    canvasEl = $('game-canvas');
    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xe2c49e, 0.0075);

    camera = new THREE.PerspectiveCamera(settings.fov, window.innerWidth / window.innerHeight, 0.08, 400);
    camera.rotation.order = 'YXZ';
    scene.add(camera);

    renderer = new THREE.WebGLRenderer({
        canvas: canvasEl, antialias: true, powerPreference: 'high-performance',
        stencil: false, alpha: false, preserveDrawingBuffer: false
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // --- lighting preset + atmospheric exposure ---------------------
    if (applied.lightPreset !== settings.lightPreset) {
        applied.lightPreset = settings.lightPreset;
        Lighting.apply(settings.lightPreset || 'golden');
        if (gradePass) applyGradePreset(gradePass, settings.lightPreset || 'golden');
    }
    const exposureMul = Lighting.exposureMultiplier ? Lighting.exposureMultiplier() : 1;
    renderer.toneMappingExposure = settings.brightness * exposureMul;
    if (renderer.shadowMap.enabled !== settings.shadows) renderer.shadowMap.enabled = settings.shadows;
    renderer.shadowMap.enabled = settings.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = true;

    try {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        // Ambient occlusion is what makes contact points read as real; keep it
        // optional and fail soft so weak GPUs / headless runs still start.
        if (settings.ssao !== false) {
            try {
                const size = renderer.getDrawingBufferSize(new THREE.Vector2());
                gtaoPass = new GTAOPass(scene, camera, size.x, size.y);
                gtaoPass.output = GTAOPass.OUTPUT.Default;
                gtaoPass.blendIntensity = 0.85;
                gtaoPass.updateGtaoMaterial({
                    radius: 0.62, distanceExponent: 1.1, thickness: 1.0,
                    scale: 1.0, samples: 12, distanceFallOff: 1.0, screenSpaceRadius: false
                });
                composer.addPass(gtaoPass);
            } catch (e) {
                gtaoPass = null;
            }
        }
        bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.30, 0.4, 0.88);
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
        gradePass = createGradePass();          // display-space grade, runs last
        composer.addPass(gradePass);
    } catch (e) {
        useComposer = false;
        composer = null;
    }

    createProceduralEnv();
    createSkyDome();
    buildMaterials(renderer);

    hemiLight = new THREE.HemisphereLight(0x8ec5ff, 0xc29563, 0.85);
    scene.add(hemiLight);

    dirLight = new THREE.DirectionalLight(0xffe1b3, 2.2);
    dirLight.position.set(44, 52, -52);
    dirLight.castShadow = settings.shadows;
    dirLight.shadow.mapSize.set(2048, 2048);
    const d = 52;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.camera.near = 10;
    dirLight.shadow.camera.far = 180;
    dirLight.shadow.bias = -0.0004;
    scene.add(dirLight);

    rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.55);
    rimLight.position.set(-40, 25, 45);
    scene.add(rimLight);

    // live muzzle flash light: briefly lights the world around the gun
    muzzleLight = new THREE.PointLight(0xffb257, 0, 12, 2);
    scene.add(muzzleLight);

    World.build(scene, MATS);
    prewarmCharacterBlueprints();

    Lighting.init({ scene, renderer, dirLight, hemiLight, rimLight, skyMat });
    Lighting.apply(settings.lightPreset || 'golden');

    VM.init(camera);
    VM.syncCamera(settings.fov, window.innerWidth / window.innerHeight);
    initHeroMenuOperator();
    Pools.init({
        scene,
        camera,
        mats: MATS,
        domLayer: $('damage-numbers')
    });
    Pools.collide = (pos, vel, radius, restitution) => World.resolveSphere(pos, vel, radius, restitution);
    Pools.warmup(renderer);

    window.addEventListener('resize', onResize, { passive: true });
}

function initHeroMenuOperator() {
    heroOperator = createCharacterRig(0x1e3a5f, 0x22d3ee, 1.15, 'OPERATOR', '#67e8f9', false, 'operator');
    heroOperator.position.set(4, 0, 12);
    heroOperator.rotation.y = 0.5;
    scene.add(heroOperator);
}

function onResize() {
    if (!renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (composer) composer.setSize(window.innerWidth, window.innerHeight);
    if (bloomPass) bloomPass.setSize(window.innerWidth, window.innerHeight);
    if (gtaoPass) gtaoPass.setSize(window.innerWidth, window.innerHeight);
    VM.syncCamera(camera.fov, camera.aspect);
}

/* ================================================================== */
/* Weapon helpers                                                     */
/* ================================================================== */
function currentWeaponId() { return player.slots[player.activeSlot] || 'combat_knife'; }
function currentWeapon() { return WEAPONS[currentWeaponId()]; }
function currentStats() { return statsFor(currentWeaponId(), player.levels[currentWeaponId()] || 1); }

function refreshWeaponModel() {
    const id = currentWeaponId();
    VM.syncCamera(camera ? camera.fov : settings.fov, camera ? camera.aspect : window.innerWidth / window.innerHeight);
    buildWeaponModel(WEAPONS, id, player.levels[id] || 1, skinAccentFor(id));
}

/* ================================================================== */
/* Player lifecycle                                                   */
/* ================================================================== */
function resetGear(keep = false) {
    if (!keep) {
        player.owned = new Set(['combat_knife', 'glock']);
        player.levels = { combat_knife: 1, glock: 1 };
        player.slots = { 1: null, 2: 'glock', 3: 'combat_knife' };
        player.activeSlot = 2;
        player.ammo = { glock: { mag: WEAPONS.glock.mag, res: WEAPONS.glock.maxRes } };
        player.grenades = 0;
        player.medkits = 0;
        player.armor = 0;
    }
    player.hp = 100;
    player.alive = true;
    player.reloading = false;
    player.scopeLvl = 0;
    player.aiming = false;
    player.crouched = false;
    player.prone = false;
    player.posture = 'stand';
    player.eyeH = EYE_STAND;
    player.sliding = false;
    player.onGround = false;
    player.vel.set(0, 0, 0);
    updateScopeUI();
    refreshWeaponModel();
    HUD.setReload(null);
}

function safeSpawnPoint(x, z) {
    // Nudge out of geometry so a spawn never starts inside a wall.
    let px = x;
    let pz = z;
    for (let i = 0; i < 12; i++) {
        if (!World.blocked(px, pz, 0, 0.5)) break;
        px += (Math.random() - 0.5) * 3;
        pz += (Math.random() - 0.5) * 3;
    }
    return { x: clamp(px, -40, 40), z: clamp(pz, -40, 40) };
}

function spawnPlayer() {
    let x;
    let z;
    if (gameMode === 'endless') {
        x = 0;
        z = 34;
        player.yaw = 0;
    } else {
        const baseZ = player.team === 'CT' ? -35 : 35;
        x = (Math.random() - 0.5) * 5;
        z = baseZ + (Math.random() - 0.5) * 2;
        player.yaw = player.team === 'CT' ? Math.PI : 0;
    }
    const p = safeSpawnPoint(x, z);
    player.pos.set(p.x, EYE_STAND, p.z);
    player.pitch = 0;
    player.vel.set(0, 0, 0);
    player.hp = 100;
    player.alive = true;
    player.onGround = false;
    player.coyote = 0;
    player.jumpBuffer = 0;
    player.crouched = false;
    player.prone = false;
    player.posture = 'stand';
    player.eyeH = EYE_STAND;
    HUD.showRespawn(false);
}

function clearWorld() {
    for (const e of entities) {
        if (e.mesh) disposeRig(e.mesh);
    }
    entities = [];
    entityMeshes = [];
    for (const g of grenades) {
        if (g.mesh) {
            scene.remove(g.mesh);
            g.mesh.geometry.dispose();
        }
    }
    grenades = [];
    for (const m of Object.values(remoteMeshes)) disposeRig(m);
    remoteMeshes = {};
    World.spawnBarrels();
    rebuildBarrelTargets();
    Pools.reset();
    rebuildCombatTargets();
}

/* ================================================================== */
/* Cached raycast target lists                                        */
/* ================================================================== */
function rebuildBarrelTargets() {
    barrelMeshes = [];
    for (const b of World.barrels) if (b.alive) barrelMeshes.push(b.mesh);
    rebuildCombatTargets();
}

function rebuildCombatTargets() {
    combatTargets = entityMeshes.concat(barrelMeshes, World.mapMeshes);
}

/* ================================================================== */
/* Entities                                                           */
/* ================================================================== */
const ENEMY_CONFIG = {
    trooper: { name: 'Trooper', hp: 75, spd: 4.2, dmg: 10, rate: 1.05, col: 0x475569, vis: 0xf59e0b, sc: 1.0, weapon: 'Rifle' },
    rusher: { name: 'Rusher', hp: 55, spd: 6.6, dmg: 11, rate: 0.65, col: 0x7f1d1d, vis: 0xef4444, sc: 0.92, weapon: 'Combat Knife', melee: true },
    heavy: { name: 'Heavy', hp: 185, spd: 2.8, dmg: 17, rate: 1.35, col: 0x1e293b, vis: 0xf97316, sc: 1.25, weapon: 'LMG' },
    marksman: { name: 'Marksman', hp: 65, spd: 3.5, dmg: 24, rate: 1.9, col: 0x365314, vis: 0xff2222, sc: 1.0, laser: true, weapon: 'DMR' }
};

function spawnWaveEnemy() {
    const r = Math.random();
    let cls = 'trooper';
    if (wave >= 2 && r < 0.28) cls = 'rusher';
    else if (wave >= 3 && r > 0.78) cls = 'heavy';
    else if (wave >= 4 && r >= 0.56 && r <= 0.72) cls = 'marksman';

    const cfg = ENEMY_CONFIG[cls];
    const hpM = 1 + (wave - 1) * 0.22;
    const dmgM = 1 + (wave - 1) * 0.14;
    const mesh = createCharacterRig(cfg.col, cfg.vis, cfg.sc, null, '#fff', !!cfg.laser, cls);
    const spawns = [[-34, -34], [34, -34], [0, -36], [-36, 0], [36, 0], [-22, -22], [22, -22]];
    const sp = spawns[Math.floor(Math.random() * spawns.length)];
    const p = safeSpawnPoint(sp[0] + (Math.random() - 0.5) * 3, sp[1] + (Math.random() - 0.5) * 3);
    mesh.position.set(p.x, 0, p.z);
    scene.add(mesh);

    const maxHp = Math.round(cfg.hp * hpM);
    const ent = {
        id: 'e_' + Math.random().toString(36).slice(2),
        team: 'ENEMY', name: cfg.name, cls, mesh,
        hp: maxHp, maxHp, speed: cfg.spd, dmg: Math.round(cfg.dmg * dmgM), rate: cfg.rate,
        weaponName: cfg.weapon,
        lastFire: performance.now() + 900,
        alive: true, dying: false, deathT: 0, flinch: 0,
        strafe: Math.random() > 0.5 ? 1 : -1, strafeT: 1.5, phase: Math.random() * 6,
        knock: new THREE.Vector3(), meleeWind: 0
    };
    mesh.traverse((c) => { if (c.isMesh) c.userData.entity = ent; });
    entities.push(ent);
    entityMeshes.push(mesh);
    rebuildCombatTargets();
    return ent;
}

function spawnBot(bot) {
    const isCT = bot.team === 'CT';
    const mesh = createCharacterRig(
        isCT ? 0x1e3a5f : 0x573b26,
        isCT ? 0x22d3ee : 0xf59e0b,
        1.0, bot.name, isCT ? '#38bdf8' : '#fb923c', false, isCT ? 'operator' : 'trooper'
    );
    const x = (Math.random() - 0.5) * 14;
    const z = isCT ? -34 : 34;
    const p = safeSpawnPoint(x, z);
    mesh.position.set(p.x, 0, p.z);
    scene.add(mesh);

    const ent = {
        id: bot.id, isBot: true, team: bot.team, name: bot.name, cls: 'trooper', mesh,
        hp: 100, maxHp: 100, speed: 5.0, dmg: 12, rate: 0.75, weaponName: 'Rifle',
        lastFire: performance.now() + 900,
        alive: true, dying: false, deathT: 0, respawnT: 0, kills: 0, deaths: 0,
        flinch: 0, strafe: 1, strafeT: 1.5, phase: Math.random() * 6,
        knock: new THREE.Vector3(), meleeWind: 0
    };
    mesh.traverse((c) => { if (c.isMesh) c.userData.entity = ent; });
    entities.push(ent);
    entityMeshes.push(mesh);
    rebuildCombatTargets();
    return ent;
}

function removeEntity(index) {
    const e = entities[index];
    if (!e) return;
    if (e.mesh) {
        disposeRig(e.mesh);              // frees HP-bar + nametag canvas textures
        const mi = entityMeshes.indexOf(e.mesh);
        if (mi >= 0) entityMeshes.splice(mi, 1);
    }
    entities.splice(index, 1);
    rebuildCombatTargets();
}

/* ================================================================== */
/* Match flow                                                         */
/* ================================================================== */
function hideMenus() {
    for (const id of ['start-menu', 'mode-select-menu', 'mp-lobby', 'pause-menu', 'shop-modal', 'end-modal', 'hud']) {
        const el = $(id);
        if (el) el.classList.add('hidden');
    }
}

function startEndless() {
    gameMode = 'endless';
    hideMenus();
    if (heroOperator) heroOperator.visible = false;
    $('hud').classList.remove('hidden');
    HUD.setModeBars('endless');
    for (const z of World.shopZones) z.mesh.visible = false;
    clearWorld();
    player.money = RULES.ENDLESS_START_MONEY;
    player.kills = 0;
    player.deaths = 0;
    matchDamage = 0;
    matchHeadshots = 0;
    matchKills = 0;
    matchDeaths = 0;
    streakCount = 0;
    resetGear(false);
    spawnPlayer();
    wave = 1;
    enemiesToSpawn = 0;
    spawnTimer = 0;
    startRest();
    gameState = 'playing';
    requestLock();
    updateHUD();
}

function startRest() {
    isRestTime = true;
    restTimer = RULES.ENDLESS_REST_SECONDS;
    currentWaveReward = RULES.ENDLESS_WAVE_REWARD(wave);
    HUD.setRestBanner(true, restTimer);
    World.spawnBarrels();
    rebuildBarrelTargets();
    updateHUD();
}

function startWave() {
    isRestTime = false;
    HUD.setRestBanner(false, 0);
    if (gameState === 'shop') closeShop();
    currentWaveReward = RULES.ENDLESS_WAVE_REWARD(wave);
    addMoney(currentWaveReward);
    AudioSys.playHorn();
    enemiesToSpawn = 4 + wave * 2;
    spawnTimer = 0.4;
    HUD.toast(`موج ${wave} آغاز شد! پاداش: +$${currentWaveReward}`);
    updateHUD();
}

/** Bots are auto-balanced so both teams have equal players (human included). */
function buildBalancedBots(team, perTeam) {
    const bots = [];
    const other = team === 'CT' ? 'T' : 'CT';
    for (let i = 1; i <= perTeam; i++) {
        bots.push({ id: `b_${team}_${i}`, name: `${team}-Bot ${i}`, team });
    }
    // The human occupies a slot, so the opposing team needs one extra bot.
    for (let i = 1; i <= perTeam + 1; i++) {
        bots.push({ id: `b_${other}_${i}`, name: `${other}-Bot ${i}`, team: other });
    }
    return bots;
}

function startTDM(next = false) {
    gameMode = 'tdm';
    hideMenus();
    if (heroOperator) heroOperator.visible = false;
    $('hud').classList.remove('hidden');
    HUD.setModeBars('tdm');
    HUD.setRestBanner(false, 0);
    for (const z of World.shopZones) z.mesh.visible = true;
    clearWorld();
    if (!next) {
        player.money = RULES.TDM_START_MONEY;
        player.kills = 0;
        player.deaths = 0;
        matchDamage = 0;
        matchHeadshots = 0;
        matchKills = 0;
        matchDeaths = 0;
        resetGear(false);
    } else {
        resetGear(true);
    }
    tdmScore = { CT: 0, T: 0 };
    tdmTimer = RULES.TDM_SECONDS;
    isRestTime = false;
    enemiesToSpawn = 0;
    if (!localBots.length) localBots = buildBalancedBots(player.team, 3);
    spawnPlayer();
    for (const b of localBots) spawnBot(b);
    gameState = 'playing';
    requestLock();
    updateHUD();
}

function submitCareer(mode) {
    recordMatch({
        mode,
        kills: matchKills,
        deaths: matchDeaths,
        headshots: matchHeadshots,
        damage: matchDamage,
        accuracy: accuracyPercent(),
        wave
    });
    saveNow();
}

function endEndless() {
    gameState = 'gameover';
    document.exitPointerLock?.();
    submitCareer('endless');
    setText($('end-title'), 'شکست خوردید');
    setText($('end-subtitle'), 'در برابر امواج دشمنان دوام نیاوردید.');
    $('end-stats').innerHTML = `
        <div class="flex justify-between"><span>موج:</span><b class="ltr text-amber-400">${wave}</b></div>
        <div class="flex justify-between"><span>کیل:</span><b class="ltr text-emerald-400">${player.kills}</b></div>
        <div class="flex justify-between"><span>دقت تیر:</span><b class="ltr text-cyan-300">${accuracyPercent()}%</b></div>
        <div class="flex justify-between"><span>هدشات:</span><b class="ltr text-rose-300">${matchHeadshots}</b></div>`;
    const btn = $('btn-end-primary');
    btn.textContent = 'تلاش مجدد';
    btn.onclick = startEndless;
    $('end-modal').classList.remove('hidden');
}

function checkTDMEnd() {
    if (gameState !== 'playing') return;
    if (tdmScore.CT >= RULES.TDM_TARGET_KILLS || tdmScore.T >= RULES.TDM_TARGET_KILLS || tdmTimer <= 0) {
        gameState = 'gameover';
        document.exitPointerLock?.();
        const win = tdmScore.CT > tdmScore.T ? 'CT' : tdmScore.T > tdmScore.CT ? 'T' : 'DRAW';
        const won = win === player.team;
        if (won) player.money += RULES.TDM_WIN_PRIZE;
        submitCareer('tdm');
        setText($('end-title'), win === 'DRAW' ? 'مساوی!' : won ? 'پیروزی!' : 'شکست!');
        setText($('end-subtitle'), `برنده: ${win}`);
        $('end-stats').innerHTML = `
            <div class="flex justify-between"><span>نتیجه:</span><b class="ltr">CT ${tdmScore.CT} - ${tdmScore.T} T</b></div>
            <div class="flex justify-between"><span>جایزه:</span><b class="ltr text-emerald-400">+$${won ? RULES.TDM_WIN_PRIZE : 0}</b></div>
            <div class="flex justify-between"><span>کیل / مرگ:</span><b class="ltr">${matchKills} / ${matchDeaths}</b></div>
            <div class="flex justify-between"><span>دقت تیر:</span><b class="ltr text-cyan-300">${accuracyPercent()}%</b></div>`;
        const btn = $('btn-end-primary');
        btn.textContent = 'مچ بعدی';
        btn.onclick = () => startTDM(true);
        $('end-modal').classList.remove('hidden');
    }
}

/* ================================================================== */
/* Economy & feedback                                                 */
/* ================================================================== */
function addMoney(amount) {
    player.money += amount;
    HUD.moneyPopup(amount);
    updateHUD();
}

function showToast(message) { HUD.toast(message); }
function showStreak(text) { HUD.streak(text); }
function showHitmarker(strong) { HUD.hitmarker(strong); }
function addKillFeed(killer, victim, weaponName, headshot, opts = {}) {
    HUD.killFeed(killer, victim, weaponName, headshot, opts);
}

function updateHUD() { HUD.update(); }

/* ================================================================== */
/* Shop plumbing                                                      */
/* ================================================================== */
function canShop() {
    if (gameMode === 'endless') return isRestTime;
    return World.shopZones.some((z) => z.team === player.team && Math.hypot(player.pos.x - z.x, player.pos.z - z.z) <= z.r);
}

function openShop() {
    if (gameState !== 'playing') return;
    if (!canShop()) {
        showToast(gameMode === 'endless' ? 'فروشگاه فقط در ۱۰ ثانیه استراحت باز است!' : 'وارد شاپ زون تیم خود شوید!');
        return;
    }
    gameState = 'shop';
    mouseDown = false;
    document.exitPointerLock?.();
    $('pointer-lock-overlay').classList.add('hidden');
    Shop.open();
}

function closeShop() {
    if (gameState !== 'shop') return;
    Shop.close();
    gameState = 'playing';
    requestLock();
    updateHUD();
}

/* ================================================================== */
/* Combat                                                             */
/* ================================================================== */
function spawnImpact(point, normal, surface, dir) {
    if (surface === 'metal') {
        Pools.particles(point, 0xffb703, 8, 6, { life: 0.3, size: 0.8 });
        Pools.particles(point, 0xfff3c4, 4, 9, { life: 0.18, size: 0.6 });
        Pools.decal(point, normal, 0x1a1a1a);
        // ricochets: spark line bouncing off the plate
        if (Math.random() < 0.55) {
            const bounce = (dir ? dir.clone() : ray.ray.direction.clone())
                .reflect(normal).normalize();
            Pools.ricochet(point, bounce);
        }
        Pools.smoke(point, { size: 0.08, life: 0.5, opacity: 0.18, vy: 0.3, color: 0xcfd4d8 });
    } else if (surface === 'wood') {
        Pools.particles(point, 0x9a6b3a, 9, 5.5, { life: 0.5, size: 1, gravity: 12 });
        Pools.particles(point, 0x6b4a24, 3, 3, { life: 0.7, size: 1.4, gravity: 9 });
        Pools.decal(point, normal, 0x2a1c10);
        Pools.smoke(point, { size: 0.1, life: 0.6, opacity: 0.2, color: 0xc7ad8a });
    } else if (surface === 'sand') {
        Pools.particles(point, 0xd6c2a1, 7, 4, { life: 0.65, size: 1.3, gravity: 6, drag: 2 });
        Pools.smoke(point, { size: 0.16, life: 0.8, opacity: 0.3, color: 0xe4d3b0 });
        Pools.decal(point, normal, 0x2b2118);
    } else {
        Pools.particles(point, 0xd6c2a1, 6, 5, { life: 0.45, size: 1 });
        Pools.particles(point, 0xffffff, 2, 8, { life: 0.12, size: 0.5 });
        Pools.decal(point, normal, 0x151515);
        Pools.smoke(point, { size: 0.12, life: 0.7, opacity: 0.22, color: 0xd8d2c8 });
    }
}

function shoot(heavyMelee = false) {
    if (!player.alive || player.reloading || gameState !== 'playing') return;
    const now = performance.now() / 1000;
    const stats = currentStats();
    if (!stats) return;
    if (now - player.lastShot < stats.rate) return;

    if (stats.cat === 'knife') {
        player.lastShot = now;
        player.knifeAnim = 1.0;
        AudioSys.playKnife();
        ray.setFromCamera(new THREE.Vector2(0, 0), camera);
        ray.far = stats.range;
        const hits = ray.intersectObjects(entityMeshes, true);
        if (hits.length) {
            const hit = hits[0];
            const e = hit.object.userData.entity;
            const head = hit.object.userData.part === 'head';
            if (e && e.alive) {
                damageEntity(e, Math.round(stats.dmg * (heavyMelee ? 1.55 : 1) * (head ? 1.5 : 1)), head,
                    player.name, heavyMelee ? 'Heavy Slash' : 'Combat Knife', hit.point, true, { melee: true });
            }
        }
        return;
    }

    const ammo = player.ammo[stats.id];
    if (!ammo || ammo.mag <= 0) {
        player.lastShot = now;
        AudioSys.playEmpty();
        if (ammo && ammo.res > 0) startReload();
        return;
    }

    ammo.mag--;
    player.lastShot = now;
    recordShot();
    AudioSys.playShot(stats);

    // --- muzzle flash + smoke + casing ------------------------------
    camera.updateMatrixWorld(true);
    VM.flash(stats.silenced ? 1.4 : 5.2);
    const muzzlePos = VM.muzzleWorld(tmpVecA).clone();
    muzzleLight.position.copy(muzzlePos);
    muzzleLight.intensity = stats.silenced ? 6 : 22;
    muzzleLightTimer = 0.055;
    if (settings.particles) {
        Pools.smoke(muzzlePos, {
            size: 0.07, life: 0.55, opacity: stats.silenced ? 0.16 : 0.26,
            vy: 0.55, growth: 2.4, vx: (Math.random() - 0.5) * 0.2, vz: (Math.random() - 0.5) * 0.2,
            color: stats.silenced ? 0xdfe3e6 : 0xe9e2d6
        });
    }
    const camRightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const camUpVec = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const ejectOrigin = muzzlePos.clone()
        .addScaledVector(camRightVec, 0.16)
        .addScaledVector(camUpVec, 0.07)
        .addScaledVector(ray.ray.direction, -0.9);
    Pools.casing(ejectOrigin, new THREE.Vector3(1, 0.45, 0.1).applyQuaternion(camera.quaternion).multiplyScalar(2.6 + Math.random()));

    // --- recoil / spread -------------------------------------------
    const moving = Math.hypot(player.vel.x, player.vel.z) > 1.2;
    const spread = (player.aiming ? stats.spread * 0.25 : stats.spread) + (moving ? 0.022 : 0) + player.spreadBonus;
    player.pitch = Math.min(Math.PI / 2 - 0.05, player.pitch + stats.recoil * (player.aiming ? 0.55 : 1));
    player.recoilPos = Math.min(0.14, player.recoilPos + 0.075);
    player.spreadBonus = Math.min(0.06, player.spreadBonus + 0.012);
    player.shake = Math.min(0.06, player.shake + stats.recoil * 0.35);

    ray.setFromCamera(new THREE.Vector2((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread), camera);
    ray.far = 180;

    let end = muzzlePos.clone().addScaledVector(ray.ray.direction, 120);

    const hits = ray.intersectObjects(combatTargets, true);
    if (hits.length) {
        const hit = hits[0];
        end = hit.point.clone();
        const obj = hit.object;
        if (obj.userData.entity) {
            const e = obj.userData.entity;
            const head = obj.userData.part === 'head';
            damageEntity(e, Math.round(stats.dmg * (head ? 2.2 : 1)), head, player.name, stats.name, hit.point, true, { dir: ray.ray.direction });
            Pools.particles(hit.point, head ? 0xfbbf24 : 0xdc2626, head ? 10 : 6, 6, { life: 0.35 });
        } else if (obj.userData.crate) {
            const crate = obj.userData.crate;
            const normal = hit.face
                ? hit.face.normal.clone().transformDirection(obj.matrixWorld)
                : ray.ray.direction.clone().negate();
            const broke = World.damageCrate(crate, stats.dmg);
            Pools.particles(hit.point, 0xb08050, broke ? 16 : 8, 6, { life: 0.55, size: 1.1, gravity: 11 });
            Pools.particles(hit.point, 0x6b4a24, broke ? 10 : 4, 4, { life: 0.8, size: 1.6, gravity: 8 });
            Pools.decal(hit.point, normal, 0x2a1c10);
            Pools.smoke(hit.point, { size: 0.2, life: 1.0, opacity: 0.3, color: 0xbfa887, growth: 3 });
            if (broke) {
                Pools.shockwave(new THREE.Vector3(crate.center.x, crate.center.y - 0.4, crate.center.z), 2.5, 0xd9b487);
                AudioSys.playClink();
                rebuildCombatTargets();
            }
        } else if (obj.userData.barrel || (obj.parent && obj.parent.userData.barrel)) {
            const barrel = obj.userData.barrel || obj.parent.userData.barrel;
            barrel.hp -= stats.dmg;
            Pools.particles(hit.point, 0xffa500, 6, 7, { life: 0.3 });
            if (barrel.hp <= 0 && barrel.alive) {
                barrel.alive = false;
                barrel.mesh.visible = false;
                rebuildBarrelTargets();
                explode(barrel.mesh.position.clone(), 8.5, 160, player.name);
            }
        } else {
            const surface = obj.userData.surface || 'stone';
            const normal = hit.face
                ? hit.face.normal.clone().transformDirection(obj.matrixWorld)
                : ray.ray.direction.clone().negate();
            spawnImpact(hit.point, normal, surface, ray.ray.direction);
        }
    }

    Pools.tracer(muzzlePos, end, stats.cat === 'sniper' ? 0x38bdf8 : 0xffe082);
    if (!stats.auto) mouseDown = false;

    // low-ammo click feedback
    if (ammo.mag === 0) AudioSys.playEmpty();
    else if (ammo.mag === 1 && !player.lowAmmoWarned) {
        player.lowAmmoWarned = true;
        AudioSys.playEmpty();
    }
    updateHUD();
}

function explode(center, radius, maxDamage, sourceName) {
    AudioSys.playExplosion();
    Pools.particles(center, 0xff6b00, 22, 13, { life: 0.5, size: 1.6, gravity: 8 });
    Pools.particles(center, 0x333333, 14, 7, { life: 1.1, size: 2.2, gravity: 2, drag: 1.5 });
    Pools.particles(center, 0xffe0a3, 10, 17, { life: 0.25, size: 1.1 });
    Pools.shockwave(center, radius * 0.9, 0xffd6a0);
    Pools.shockwave(center, radius * 0.5, 0xfff0c8);
    for (let i = 0; i < 6; i++) {
        Pools.smoke(
            new THREE.Vector3(center.x + (Math.random() - 0.5) * 2, center.y + Math.random() * 1.5, center.z + (Math.random() - 0.5) * 2),
            { size: 0.6, life: 1.8 + Math.random(), opacity: 0.35, growth: 5, vy: 0.8 + Math.random() * 0.6, color: 0x4a4640, drag: 0.9 }
        );
    }
    const distP = player.pos.distanceTo(center);
    if (distP < 25) player.shake = Math.max(player.shake, (1 - distP / 25) * 0.25);
    // Scorch mark on the ground.
    Pools.decal(new THREE.Vector3(center.x, World.getGroundY(center.x, center.z, center.y) + 0.01, center.z),
        new THREE.Vector3(0, 1, 0), 0x0b0b0b);

    for (const e of entities) {
        if (!e.alive) continue;
        const d = e.mesh.position.distanceTo(center);
        if (d < radius) {
            damageEntity(e, Math.round((1 - d / radius) * maxDamage), false, sourceName, 'Explosion',
                e.mesh.position.clone().add(new THREE.Vector3(0, 1.4, 0)), true, {});
        }
    }
    const dP = player.pos.distanceTo(center);
    if (dP < radius && sourceName !== player.name) {
        damagePlayer(Math.round((1 - dP / radius) * maxDamage * 0.8), sourceName, center, 'Explosion');
    }
}

function damageEntity(e, dmg, isHead, killer, weaponName, hitPoint, byPlayer, opts = {}) {
    if (!e || !e.alive) return;
    e.hp -= dmg;
    e.flinch = 1.0;
    const rig = e.mesh.userData.rig;
    if (rig) updateHPBar(rig.hpBar, Math.max(0, e.hp / e.maxHp));

    if (byPlayer) {
        recordHit(dmg, isHead);
        matchDamage += dmg;
        AudioSys.playHit(isHead || e.hp <= 0);
        showHitmarker(isHead || e.hp <= 0);
        Pools.dmgNumber(hitPoint, dmg, isHead, camera);
    }

    if (e.hp <= 0) {
        e.alive = false;
        e.dying = true;
        e.deathT = 0;
        e.deathHead = !!isHead;
        const kd = opts.dir
            ? opts.dir.clone()
            : (hitPoint ? hitPoint.clone().sub(e.mesh.position) : new THREE.Vector3(0, 0, 1));
        kd.y = 0;
        if (kd.lengthSq() < 1e-4) kd.set(0, 0, 1);
        e.deathDir = kd.normalize();
        if (rig) {
            if (rig.hpBar) rig.hpBar.visible = false;
            if (rig.laser) rig.laser.visible = false;
        }
        addKillFeed(killer, e.name, weaponName, isHead, { mine: byPlayer, wallbang: opts.wallbang, melee: opts.melee });

        if (byPlayer) {
            player.kills++;
            matchKills++;
            streakCount++;
            streakTimer = 4.0;
            recordKill(streakCount);
            if (streakCount > career.bestStreak) career.bestStreak = streakCount;
            if (isHead) {
                matchHeadshots++;
                showStreak('HEADSHOT!');
            } else if (streakCount === 2) showStreak('DOUBLE KILL');
            else if (streakCount === 3) showStreak('TRIPLE KILL');
            else if (streakCount >= 4) showStreak('UNSTOPPABLE!');
            HUD.flashKillConfirm();

            const reward = gameMode === 'endless'
                ? Math.round(currentWaveReward * RULES.ENDLESS_KILL_REWARD_RATIO)
                : Math.round(RULES.TDM_WIN_PRIZE * RULES.TDM_KILL_REWARD_RATIO);
            addMoney(reward);
        }

        if (gameMode === 'endless') {
            const remaining = entities.filter((x) => x.alive).length + enemiesToSpawn;
            if (remaining === 0) {
                wave++;
                startRest();
            }
        } else {
            e.deaths = (e.deaths || 0) + 1;
            e.respawnT = 3.0;
            tdmScore[e.team === 'CT' ? 'T' : 'CT']++;
            checkTDMEnd();
        }
        updateHUD();
    }
}

function damagePlayer(dmg, attackerName, fromPos, weaponName = 'Rifle') {
    if (!player.alive || gameState !== 'playing') return;
    let remaining = dmg;
    if (player.armor > 0) {
        const absorbed = Math.min(player.armor, Math.round(dmg * 0.55));
        player.armor -= absorbed;
        remaining -= absorbed;
    }
    player.hp = Math.max(0, player.hp - remaining);
    player.hurtPulse = 1;
    player.shake = Math.max(player.shake, 0.08);
    HUD.damageFlash();
    if (fromPos) HUD.damageArc(fromPos, player);

    if (player.hp <= 0) {
        player.alive = false;
        player.deaths++;
        matchDeaths++;
        recordDeath();
        player.scopeLvl = 0;
        player.aiming = false;
        updateScopeUI();
        addKillFeed(attackerName, player.name, weaponName, false, {});
        if (gameMode === 'endless') {
            endEndless();
        } else {
            player.respawnTimer = 3.0;
            tdmScore[player.team === 'CT' ? 'T' : 'CT']++;
            HUD.showRespawn(true, player.respawnTimer);
            checkTDMEnd();
        }
    }
    updateHUD();
}

/* ================================================================== */
/* Player actions                                                     */
/* ================================================================== */
function startReload() {
    const stats = currentStats();
    if (!stats || stats.cat === 'knife' || player.reloading) return;
    const ammo = player.ammo[stats.id];
    if (!ammo || ammo.mag >= stats.mag || ammo.res <= 0) return;
    player.reloading = true;
    player.reloadStart = performance.now() / 1000;
    player.reloadDur = stats.reload;
    player.aiming = false;
    player.scopeLvl = 0;
    player.lowAmmoWarned = false;
    updateScopeUI();
    AudioSys.playReload();
    HUD.setReload(0);
}

function throwGrenade() {
    if (!player.alive || player.grenades <= 0) return;
    player.grenades--;
    const geo = new THREE.SphereGeometry(0.14, 10, 10);
    const mesh = new THREE.Mesh(geo, MATS.oliveGun);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    mesh.position.copy(player.pos).addScaledVector(dir, 0.9);
    scene.add(mesh);
    grenades.push({
        mesh,
        vel: dir.multiplyScalar(19).add(new THREE.Vector3(0, 4.5, 0)),
        fuse: 2.0
    });
    AudioSys.playKnife();
    updateHUD();
}

function useMedkit() {
    if (!player.alive || player.medkits <= 0 || player.hp >= 100) return;
    player.medkits--;
    player.hp = Math.min(100, player.hp + 50);
    AudioSys.playBuy();
    showToast('+۵۰ سلامت بازیابی شد');
    updateHUD();
}

function switchSlot(slot) {
    if (slot === 4) { throwGrenade(); return; }
    if (slot === 5) { useMedkit(); return; }
    if (!player.slots[slot] || player.activeSlot === slot) return;
    player.activeSlot = slot;
    player.reloading = false;
    player.aiming = false;
    player.scopeLvl = 0;
    player.equipAnim = 1.0;
    player.lowAmmoWarned = false;
    HUD.setReload(null);
    updateScopeUI();
    refreshWeaponModel();
    updateHUD();
}

function updateScopeUI() {
    const weapon = currentWeapon();
    const maxScope = weapon && weapon.scope ? weapon.scope : 0;
    HUD.setScope(player.scopeLvl, maxScope);
    setViewmodelVisible(player.scopeLvl === 0);
}

/* ================================================================== */
/* Settings                                                           */
/* ================================================================== */
const applied = { graphics: null, shadows: null, resScale: null, bloom: null, lightPreset: null };
let adaptiveScale = 1;

function applyPixelRatio() {
    if (!renderer) return;
    const base = Math.min(2, window.devicePixelRatio || 1);
    const ratio = clamp(base * settings.resScale * adaptiveScale, 0.5, 2);
    renderer.setPixelRatio(ratio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (composer) {
        composer.setPixelRatio(ratio);
        composer.setSize(window.innerWidth, window.innerHeight);
    }
}

function applySettings(initial = false) {
    if (!renderer) return;

    // --- shadow / graphics preset changes ONLY ---------------------
    const shadowDirty = applied.graphics !== settings.graphics || applied.shadows !== settings.shadows;
    if (shadowDirty) {
        const shadowSize = { low: 512, medium: 1024, high: 2048, ultra: 2048 }[settings.graphics] || 2048;
        if (dirLight) {
            dirLight.castShadow = settings.shadows;
            if (dirLight.shadow.mapSize.x !== shadowSize) {
                dirLight.shadow.mapSize.set(shadowSize, shadowSize);
                if (dirLight.shadow.map) {
                    dirLight.shadow.map.dispose();
                    dirLight.shadow.map = null;
                }
            }
            dirLight.shadow.needsUpdate = true;
        }
        renderer.shadowMap.enabled = settings.shadows;
        renderer.shadowMap.needsUpdate = true;
        applied.graphics = settings.graphics;
        applied.shadows = settings.shadows;
    }

    if (applied.resScale !== settings.resScale) {
        applied.resScale = settings.resScale;
        adaptiveScale = 1;
        applyPixelRatio();
    }
    if (initial) applyPixelRatio();

    // --- lighting preset + atmospheric exposure ---------------------
    if (applied.lightPreset !== settings.lightPreset) {
        applied.lightPreset = settings.lightPreset;
        Lighting.apply(settings.lightPreset || 'golden');
        if (gradePass) applyGradePreset(gradePass, settings.lightPreset || 'golden');
    }
    const exposureMul = Lighting.exposureMultiplier ? Lighting.exposureMultiplier() : 1;
    renderer.toneMappingExposure = settings.brightness * exposureMul;
    if (renderer.shadowMap.enabled !== settings.shadows) renderer.shadowMap.enabled = settings.shadows;
    if (Math.abs(camera.fov - settings.fov) > 0.01 && player.scopeLvl === 0) {
        camera.fov = settings.fov;
        camera.updateProjectionMatrix();
    }
    if (World.dust) World.dust.visible = settings.particles;
    for (const blob of World.contactBlobs || []) blob.visible = settings.contactShadows !== false;
    for (const ent of entities) {
        const r = ent.mesh && ent.mesh.userData.rig;
        if (r && r.shadow) r.shadow.visible = settings.contactShadows !== false;
    }
    if (heroOperator) {
        const hr = heroOperator.userData.rig;
        if (hr && hr.shadow) hr.shadow.visible = settings.contactShadows !== false;
    }
    HUD.showFps(settings.showFps);
    AudioSys.updateAmb();
    HUD.applyCrosshair(true);

    // --- settings panel sync ---------------------------------------
    const gfxBtns = document.querySelectorAll('.gfx-btn');
    for (const b of gfxBtns) {
        const cls = `gfx-btn py-2 rounded-xl font-bold text-xs border ${b.dataset.gfx === settings.graphics ? 'border-amber-400 bg-amber-500/20 text-amber-300' : 'border-slate-700 bg-slate-900 text-slate-400'}`;
        if (b.__cls !== cls) { b.__cls = cls; b.className = cls; }
    }
    syncInput('set-res', settings.resScale, 'val-res', settings.resScale.toFixed(2));
    syncInput('set-bright', settings.brightness, 'val-bright', settings.brightness.toFixed(2));
    syncInput('set-fov', settings.fov, 'val-fov', settings.fov + '°');
    syncCheck('set-shadows', settings.shadows);
    syncCheck('set-bloom', settings.bloom);
    syncCheck('set-particles', settings.particles);
    syncCheck('set-dmgnums', settings.dmgNums);
    syncCheck('set-fps', settings.showFps);
    syncCheck('set-adaptive', settings.adaptiveRes);
    syncCheck('set-motionfx', settings.motionFX);
    syncCheck('set-cine', settings.cine !== false);
    const presetBtns = document.querySelectorAll('.light-preset-btn');
    for (const b of presetBtns) {
        const cls = `light-preset-btn py-2 rounded-xl font-bold text-xs border ${b.dataset.preset === settings.lightPreset ? 'border-sky-400 bg-sky-500/20 text-sky-200' : 'border-slate-700 bg-slate-900 text-slate-400'}`;
        if (b.__cls !== cls) { b.__cls = cls; b.className = cls; }
    }
    syncInput('set-sens', settings.sens, 'val-sens', settings.sens.toFixed(1));
    syncInput('set-adssens', settings.adsSens, 'val-adssens', settings.adsSens.toFixed(2));
    syncCheck('set-invert', settings.invertY);
    syncInput('set-master', settings.master, 'val-master', settings.master + '%');
    syncInput('set-sfx', settings.sfx, 'val-sfx', settings.sfx + '%');
    syncInput('set-amb', settings.amb, 'val-amb', settings.amb + '%');
    const muteBtn = $('btn-mute');
    if (muteBtn) setText(muteBtn, settings.muted ? 'وصل صدا' : 'بی‌صدا کردن');
    setValue('set-ch-col', settings.chCol);
    syncInput('set-ch-size', settings.chSize, 'val-chs', settings.chSize);
    syncInput('set-ch-thick', settings.chThick, 'val-cht', settings.chThick);
    syncInput('set-ch-gap', settings.chGap, 'val-chg', settings.chGap);
    syncCheck('set-ch-dot', settings.chDot);
    syncCheck('set-ch-dyn', settings.chDyn);

    renderKeybinds();
}

function setValue(id, value) {
    const el = $(id);
    if (el && el.value !== String(value)) el.value = value;
}

function syncInput(inputId, value, labelId, labelValue) {
    setValue(inputId, value);
    const label = $(labelId);
    if (label) setText(label, labelValue);
}

function syncCheck(id, checked) {
    const el = $(id);
    if (el && el.checked !== !!checked) el.checked = !!checked;
}

function renderKeybinds() {
    const host = $('keybinds-list');
    if (!host) return;
    host.innerHTML = '';
    for (const key of Object.keys(KEY_LABELS)) {
        const row = document.createElement('div');
        row.className = 'flex justify-between items-center bg-slate-900/80 border border-white/10 rounded-xl px-3 py-1.5 text-xs';
        const label = document.createElement('span');
        label.textContent = KEY_LABELS[key];
        const btn = document.createElement('button');
        const listening = listenKey === key;
        btn.className = `px-2.5 py-1 rounded font-mono font-bold ltr ${listening ? 'bg-amber-500 text-slate-950 animate-pulse' : 'bg-slate-800 text-cyan-300'}`;
        btn.textContent = listening ? '...' : keyLabel(settings.keys[key]);
        btn.onclick = () => { listenKey = key; applySettings(); };
        row.append(label, btn);
        host.appendChild(row);
    }
}

let aoDegraded = false;
let aoLowSamples = 0;

function applyAdaptiveResolution(dt) {
    if (!settings.adaptiveRes || !renderer) return;
    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum < 1.0) return;
    const fps = fpsFrames / fpsAccum;
    fpsAccum = 0;
    fpsFrames = 0;
    // AO is the most expensive post effect: drop it before resolution
    if (gtaoPass && settings.ssao !== false) {
        if (fps < 42) {
            aoLowSamples++;
            if (aoLowSamples >= 2 && !aoDegraded) { aoDegraded = true; aoLowSamples = 0; }
        } else {
            aoLowSamples = 0;
            if (aoDegraded && fps > 57) aoDegraded = false;
        }
    }
    if (fps < 52 && adaptiveScale > 0.62) {
        adaptiveScale = Math.max(0.62, adaptiveScale - 0.06);
        applyPixelRatio();
    } else if (fps > 58 && adaptiveScale < 1) {
        adaptiveScale = Math.min(1, adaptiveScale + 0.03);
        applyPixelRatio();
    }
}
let fpsAccum = 0;

/* ================================================================== */
/* Pointer lock / pause                                               */
/* ================================================================== */
function enableLookFallback() {
    if (lookFallback) return;
    lookFallback = true;
    dragLook = false;
    $('pointer-lock-overlay').classList.add('hidden');
    HUD.toast('قفل نشانگر در دسترس نیست — برای چرخش دید کلیک کنید و ماوس را بکشید.');
}

function requestLock() {
    if (!canvasEl) return;
    if (lookFallback) return;
    try {
        const p = canvasEl.requestPointerLock?.();
        if (p && p.catch) p.catch(() => enableLookFallback());
    } catch (e) {
        // Thrown synchronously => the lock is unavailable in this context.
        enableLookFallback();
    }
    // If the browser refuses the lock (sandboxed iframe / permissions policy),
    // fall back to drag-look so the game is never unplayable.
    setTimeout(() => {
        if (!isPointerLocked && gameState === 'playing') enableLookFallback();
    }, 350);
}

function pauseGame() {
    if (gameState !== 'playing') return;
    gameState = 'paused';
    mouseDown = false;
    keysDown = Object.create(null);
    $('pause-menu').classList.remove('hidden');
    $('pointer-lock-overlay').classList.add('hidden');
}

function resumeGame() {
    if (gameState !== 'paused') return;
    $('pause-menu').classList.add('hidden');
    gameState = 'playing';
    requestLock();
    if (!isPointerLocked) $('pointer-lock-overlay').classList.remove('hidden');
}

function goMainMenu() {
    NetManager.leave();
    clearWorld();
    hideMenus();
    $('start-menu').classList.remove('hidden');
    gameState = 'menu';
    document.exitPointerLock?.();
    saveNow();
}

/* ================================================================== */
/* Loop                                                               */
/* ================================================================== */
function animate() {
    requestAnimationFrame(animate);
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    const sec = now / 1000;

    fpsFrameCounter++;
    if (now - fpsLast >= 500) {
        HUD.setFps((1000 * fpsFrameCounter) / (now - fpsLast));
        fpsFrameCounter = 0;
        fpsLast = now;
    }
    applyAdaptiveResolution(dt);

    if (skyMat) skyMat.uniforms.uTime.value = sec;
    if (World.radarDish || World.beaconLight || World.awnings.length) World.updateAmbience(dt, sec);

    if (gameState === 'menu') {
        menuAng += dt * 0.16;
        if (heroOperator) {
            heroOperator.visible = true;
            heroOperator.userData.rig.pelvis.position.y = 0.92 + Math.sin(sec * 2) * 0.02;
            camera.position.set(4 + Math.sin(menuAng) * 5.2, 2.2 + Math.sin(menuAng * 1.4) * 0.25, 12 + Math.cos(menuAng) * 5.2);
            camera.lookAt(4, 1.35, 12);
        }
        setViewmodelVisible(false);
        Pools.update(dt);
        renderFrame();
        return;
    }

    if (gameState === 'playing') {
        if (streakTimer > 0) {
            streakTimer -= dt;
            if (streakTimer <= 0) streakCount = 0;
        }
        updatePlayer(dt, sec);
        updateEntities(dt, now);
        updateEffects(dt);

        if (gameMode === 'endless') {
            if (isRestTime) {
                restTimer -= dt;
                HUD.setRestBanner(true, restTimer);
                if (restTimer <= 0) startWave();
            } else if (enemiesToSpawn > 0) {
                spawnTimer -= dt;
                if (spawnTimer <= 0 && entities.filter((e) => e.alive).length < 16) {
                    spawnWaveEnemy();
                    enemiesToSpawn--;
                    spawnTimer = Math.max(0.45, 1.25 - wave * 0.07);
                    updateHUD();
                }
            }
        } else {
            tdmTimer = Math.max(0, tdmTimer - dt);
            HUD.setTimer(tdmTimer);
            if (tdmTimer <= 0) checkTDMEnd();
        }

        // Minimap at 20 Hz is plenty and saves CPU on integrated GPUs.
        minimapAccum += dt;
        if (minimapAccum >= 0.05) {
            minimapAccum = 0;
            HUD.drawMinimap(player, entities, World, gameMode);
        }

        if (mouseDown && isPointerLocked && player.alive) shoot(false);
    } else if (gameState === 'paused' || gameState === 'shop') {
        Pools.update(dt * 0.2);
    }

    if (gameState === 'gameover') Pools.update(dt);
    renderFrame();
}
let fpsFrameCounter = 0;

function renderFrame() {
    const gfxHigh = settings.graphics === 'high' || settings.graphics === 'ultra';
    const useBloom = !!(settings.bloom && gfxHigh);
    const useGrade = settings.cine !== false;
    const usePost = useComposer && composer && settings.graphics !== 'low' && (useBloom || useGrade);

    if (usePost) {
        if (bloomPass) bloomPass.enabled = useBloom;
        if (gtaoPass) gtaoPass.enabled = gfxHigh && settings.ssao !== false && !aoDegraded;
        if (gradePass) {
            const hpFactor = player.alive ? Math.max(0, 1 - player.hp / 42) : 0.9;
            const damage = Math.min(1, hpFactor * 0.75 + (player.hurtPulse || 0) * 0.55);
            const speedFactor = (player.alive && player.sprinting
                ? Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 10.6)
                : 0) * (settings.motionFX === false ? 0 : 1);
            updateGrade(gradePass, {
                time: performance.now() / 1000,
                damage,
                speed: speedFactor,
                enabled: useGrade && gfxHigh || (useGrade && settings.graphics === 'medium')
            });
        }
        composer.render();
    } else {
        renderer.render(scene, camera);
    }

    // --- first-person viewmodel: own scene/camera, drawn on top -----
    if (VM.scene && VM.camera) {
        renderer.autoClear = false;
        renderer.clearDepth();
        const prevShadow = renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = false;
        renderer.render(VM.scene, VM.camera);
        renderer.shadowMap.enabled = prevShadow;
        renderer.autoClear = true;
    }
}

/* ================================================================== */
/* Player update (movement, camera, viewmodel)                        */
/* ================================================================== */
function updatePlayer(dt, sec) {
    if (!player.alive) {
        if (gameMode === 'tdm') {
            player.respawnTimer -= dt;
            HUD.showRespawn(true, player.respawnTimer);
            if (player.respawnTimer <= 0) {
                spawnPlayer();
                resetGear(true);
                HUD.showRespawn(false);
            }
        }
        return;
    }

    // --- reload ---------------------------------------------------
    if (player.reloading) {
        const progress = (sec - player.reloadStart) / player.reloadDur;
        HUD.setReload(progress);
        if (progress >= 1) {
            const stats = currentStats();
            const ammo = player.ammo[stats.id];
            if (ammo) {
                const take = Math.min(stats.mag - ammo.mag, ammo.res);
                ammo.mag += take;
                ammo.res -= take;
            }
            player.reloading = false;
            HUD.setReload(null);
            updateHUD();
        }
    }

    // --- posture: prone / crouch / stand ---------------------------
    // The feet are the authoritative contact point. Changing eye height
    // must never move the feet, otherwise standing up on a crate would
    // drop the actor through its top surface (the old bug).
    const crouchKey = !!keysDown[settings.keys.crouch] || !!keysDown['ControlLeft'] || !!keysDown['KeyC'];
    const proneKey = !!keysDown[settings.keys.prone || 'KeyZ'];
    const feetPosture = player.pos.y - player.eyeH;

    if (proneKey && !player.proneLatch && player.onGround && !player.sliding) {
        player.proneLatch = true;
        player.prone = !player.prone;
        if (player.prone) {
            AudioSys.playStep(surfaceAt(player.pos.x, player.pos.z));
            Pools.particles(player.pos.clone().add(new THREE.Vector3(0, -1.6, 0)), 0xd6c2a1, 5, 2.2, { life: 0.45, size: 1.1, gravity: 4, drag: 2 });
        }
    }
    if (!proneKey) player.proneLatch = false;
    if (crouchKey && player.prone) player.prone = false;

    let wantEye = player.prone ? EYE_PRONE : (crouchKey || player.sliding) ? EYE_CROUCH : EYE_STAND;

    // Blocked stand-up: only grow when there is real headroom at the feet.
    if (wantEye > player.eyeH + 0.002) {
        const gap = World.clearanceAbove(player.pos.x, player.pos.z, feetPosture, 0.42);
        if (gap < wantEye + 0.08) wantEye = player.eyeH;
    }
    // Smooth the transition but keep the feet pinned.
    const prevEye = player.eyeH;
    player.eyeH = THREE.MathUtils.damp(player.eyeH, wantEye, 17, dt);
    if (Math.abs(player.eyeH - prevEye) > 1e-5) player.pos.y += player.eyeH - prevEye;
    player.crouched = player.eyeH < EYE_STAND - 0.08;
    player.posture = player.prone ? 'prone' : player.crouched ? 'crouch' : 'stand';

    const wantSprint = !!keysDown[settings.keys.sprint] && !!keysDown[settings.keys.forward] &&
        !player.aiming && !player.reloading && !player.crouched && !player.prone;

    if (crouchKey && !player.prone && player.sprinting && player.onGround && !player.sliding) {
        player.sliding = true;
        player.slideTimer = 0.65;
        player.slideDir.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)).normalize();
        AudioSys.playSlide();
        Pools.particles(player.pos.clone().add(new THREE.Vector3(0, -1.5, 0)), 0xd6c2a1, 10, 4, { life: 0.5, size: 1.2, gravity: 6, drag: 2 });
    }
    if (player.sliding) {
        player.slideTimer -= dt;
        if (player.slideTimer <= 0 || !crouchKey) player.sliding = false;
    }
    player.sprinting = wantSprint && !player.sliding;

    let speed = player.sliding ? 12.5
        : player.prone ? 1.25
            : player.crouched ? 3.6
                : player.sprinting ? 10.6 : 7.4;
    if (player.aiming) speed *= player.prone ? 0.85 : 0.6;

    // Slope boost while sliding downhill.
    let slope = 0;
    for (const r of World.ramps) {
        if (player.pos.x >= r.minX && player.pos.x <= r.maxX && player.pos.z >= r.minZ && player.pos.z <= r.maxZ) {
            slope = (r.yEnd - r.yStart) / (r.maxZ - r.minZ);
            break;
        }
    }
    if (player.sliding && Math.abs(slope) > 0.01) {
        const downDir = -Math.sign(slope);
        const moveSign = Math.sign(player.slideDir.z);
        if (downDir === moveSign) speed *= 1 + Math.min(0.45, Math.abs(slope) * 0.6);
    }

    const fwd = tmpVecA.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    const right = tmpVecB.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    const move = new THREE.Vector3();
    if (player.sliding) {
        move.copy(player.slideDir).multiplyScalar(speed * Math.max(0.35, player.slideTimer / 0.65));
    } else {
        if (keysDown[settings.keys.forward]) move.add(fwd);
        if (keysDown[settings.keys.backward]) move.sub(fwd);
        if (keysDown[settings.keys.right]) move.add(right);
        if (keysDown[settings.keys.left]) move.sub(right);
        if (move.lengthSq() > 0) move.normalize().multiplyScalar(speed);
    }

    const accel = player.onGround ? 12 : 4.5;
    player.vel.x = THREE.MathUtils.lerp(player.vel.x, move.x, dt * accel);
    player.vel.z = THREE.MathUtils.lerp(player.vel.z, move.z, dt * accel);

    // --- vertical: gravity, coyote time, jump buffering ------------
    player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
    if (player.onGround) player.coyote = COYOTE_TIME;
    else player.coyote = Math.max(0, player.coyote - dt);

    if (player.jumpBuffer > 0 && player.coyote > 0) {
        player.prone = false;          // jumping always gets you off the ground
        player.vel.y = JUMP_SPEED;
        player.onGround = false;
        player.coyote = 0;
        player.jumpBuffer = 0;
        player.sliding = false;
    }

    player.vel.y -= GRAVITY * dt;

    const feetBefore = player.pos.y - player.eyeH;
    const hitWall = World.moveSlide(player.pos, player.vel.x * dt, player.vel.z * dt, feetBefore, 0.45);
    if (hitWall) {
        // kill horizontal velocity into the wall so we don't "stick"
        player.vel.x *= 0.6;
        player.vel.z *= 0.6;
    }
    player.pos.y += player.vel.y * dt;

    const groundY = World.getGroundY(player.pos.x, player.pos.z, feetBefore);
    const feetNow = player.pos.y - player.eyeH;
    player.wasOnGround = player.onGround;

    if (feetNow <= groundY + 0.001) {
        if (!player.onGround && player.vel.y < -6) {
            player.landDip = 0.1;
            const surfLand = surfaceAt(player.pos.x, player.pos.z);
            AudioSys.playStep(surfLand);
            if (settings.particles) {
                const land = new THREE.Vector3(player.pos.x, groundY + 0.06, player.pos.z);
                Pools.particles(land, 0xd6c2a1, 8, 2.6, { life: 0.45, size: 1.2, gravity: 4, drag: 2.2 });
                Pools.smoke(land, { size: 0.22, life: 0.7, opacity: 0.26, growth: 3.2, vy: 0.2, color: 0xd9c9ac });
            }
        }
        player.pos.y = groundY + player.eyeH;
        player.vel.y = 0;
        player.onGround = true;
        player.coyote = COYOTE_TIME;
    } else if (player.onGround && player.vel.y <= 0 && feetNow - groundY < 0.45) {
        // slope hugging — stick to ramps while walking downhill
        player.pos.y = groundY + player.eyeH;
        player.vel.y = 0;
        player.coyote = COYOTE_TIME;
    } else {
        // Stepped off a ledge: immediately allow the player to be airborne and
        // start the coyote window so a last-moment jump still works.
        if (player.onGround) player.lastGroundedAt = sec;
        player.onGround = false;
    }

    player.onGround = player.onGround || (feetNow - groundY <= 0.02);

    // --- hard guarantee: never end a frame inside solid geometry -----
    World.unstick(player.pos, player.eyeH, 0.42, player.prone ? 0.62 : player.crouched ? 1.12 : 1.82);

    // --- camera ---------------------------------------------------
    const targetFov = player.scopeLvl === 1 ? 22 : player.scopeLvl === 2 ? 11
        : player.aiming ? settings.fov * 0.72
            : player.sprinting ? settings.fov + 7 : settings.fov;
    if (Math.abs(camera.fov - targetFov) > 0.01) {
        camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 12);
        camera.updateProjectionMatrix();
    }

    player.hurtPulse = Math.max(0, (player.hurtPulse || 0) - dt * 2.6);
    player.shake = Math.max(0, player.shake - dt * 0.9);
    const sx = (Math.random() - 0.5) * player.shake;
    const sy = (Math.random() - 0.5) * player.shake;
    const planarNow = Math.hypot(player.vel.x, player.vel.z);
    const idleBreath = Math.sin(sec * 1.7) * 0.007 * Math.max(0, 1 - planarNow / 3.5) *
        (settings.motionFX === false ? 0 : 1);
    camera.position.set(
        player.pos.x + sx,
        player.pos.y + sy - player.landDip * 0.45 + idleBreath + (player.prone ? -0.03 : 0),
        player.pos.z
    );
    const strafeRoll = ((keysDown[settings.keys.left] ? 1 : 0) - (keysDown[settings.keys.right] ? 1 : 0)) * 0.025 +
        (player.sliding ? 0.12 : 0);
    camera.rotation.set(player.pitch, player.yaw, THREE.MathUtils.lerp(camera.rotation.z, strafeRoll, dt * 10));

    // --- viewmodel spring -----------------------------------------
    player.ads = THREE.MathUtils.lerp(player.ads, player.aiming ? 1 : 0, dt * 14);
    player.recoilPos = THREE.MathUtils.lerp(player.recoilPos, 0, dt * 14);
    player.landDip = THREE.MathUtils.lerp(player.landDip, 0, dt * 10);
    player.swayX = THREE.MathUtils.lerp(player.swayX, 0, dt * 10);
    player.swayY = THREE.MathUtils.lerp(player.swayY, 0, dt * 10);
    player.equipAnim = Math.max(0, player.equipAnim - dt * 3.5);
    player.inspectAnim = Math.max(0, player.inspectAnim - dt * 0.65);
    player.knifeAnim = Math.max(0, player.knifeAnim - dt * 4.5);
    player.spreadBonus = Math.max(0, player.spreadBonus - dt * 0.08);

    const planarSpeed = Math.hypot(player.vel.x, player.vel.z);
    if (planarSpeed > 1.0 && player.onGround && !player.sliding) {
        player.bobT += dt * planarSpeed * 1.4;
        player.stepT += dt * planarSpeed;
        if (player.stepT > 3.2) {
            player.stepT = 0;
            const surf = surfaceAt(player.pos.x, player.pos.z);
            AudioSys.playStep(surf);
            if (settings.particles) {
                const foot = tmpVecC.set(player.pos.x, player.pos.y - player.eyeH + 0.06, player.pos.z);
                const dusty = surf === 'sand' || surf === 'concrete';
                Pools.smoke(foot, {
                    size: 0.1, life: 0.5, opacity: dusty ? 0.2 : 0.12, growth: 2.2,
                    vy: 0.25, color: dusty ? 0xd6c2a1 : 0xb9c2cc
                });
                if (player.sprinting && dusty) {
                    Pools.particles(foot, 0xd6c2a1, 3, 1.6, { life: 0.4, size: 0.9, gravity: 3, drag: 2 });
                }
            }
        }
    }

    const bobX = Math.sin(player.bobT) * 0.011 * (1 - player.ads * 0.7);
    const bobY = Math.abs(Math.cos(player.bobT)) * 0.013 * (1 - player.ads * 0.7);
    const stats = currentStats();

    // Fully procedural first-person animation: bob, sway, recoil, slide,
    // reload choreography, knife slash, inspect spin and equip raise.
    animateViewmodel({
        ads: player.ads,
        sprinting: player.sprinting && !player.aiming,
        crouch: player.crouched,
        recoilPos: player.recoilPos,
        swayX: player.swayX,
        swayY: player.swayY,
        landDip: player.landDip,
        equipAnim: player.equipAnim,
        inspectAnim: player.inspectAnim,
        knifeAnim: player.knifeAnim,
        bobX, bobY,
        reloading: player.reloading,
        reloadProgress: player.reloading ? (sec - player.reloadStart) / player.reloadDur : 0,
        time: sec,
        category: stats ? stats.cat : 'pistol',
        adsAmount: player.ads,
        prone: player.prone,
        crouchAmount: player.crouched && !player.prone ? 1 : 0
    });

    // Scope parallax: hide the gun body while fully scoped.
    if (stats && stats.scope && player.scopeLvl > 0) setViewmodelVisible(player.scopeLvl === 0);
    else setViewmodelVisible(true);

    if (muzzleLightTimer > 0) {
        muzzleLightTimer -= dt;
        muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 260);
        if (muzzleLightTimer <= 0) muzzleLight.intensity = 0;
    }

    HUD.updateCrosshair(Math.round(planarSpeed * 0.8 + player.spreadBonus * 260));
}

function surfaceAt(x, z) {
    // Best-effort surface lookup for footstep timbre.
    for (const o of World.obbs) {
        if (x > o.minX && x < o.maxX && z > o.minZ && z < o.maxZ) return 'metal';
    }
    if (x > -35 && x < -25 && z > -8 && z < 8) return 'concrete';
    if (x > 25 && x < 35 && z > -8 && z < 8) return 'concrete';
    return 'sand';
}

/* ================================================================== */
/* Entity AI                                                          */
/* ================================================================== */
function updateEntities(dt, now) {
    for (let i = entities.length - 1; i >= 0; i--) {
        const e = entities[i];
        const rig = e.mesh.userData.rig;

        if (e.dying) {
            e.deathT += dt;
            poseDeath(e.mesh, e.deathDir, e.deathHead, e.deathT, dt);
            if (e.deathT > 3.8) {
                if (gameMode === 'endless') removeEntity(i);
                else { e.dying = false; e.mesh.visible = false; }
            }
            continue;
        }

        if (!e.alive) {
            if (e.isBot) {
                e.respawnT -= dt;
                if (e.respawnT <= 0) {
                    e.alive = true;
                    e.hp = e.maxHp;
                    e.mesh.visible = true;
                    resetRig(e.mesh);
                    const spawn = safeSpawnPoint((Math.random() - 0.5) * 14, e.team === 'CT' ? -34 : 34);
                    e.mesh.position.set(spawn.x, 0, spawn.z);
                }
            }
            continue;
        }

        // hit flash
        if (e.flinch > 0) {
            e.flinch = Math.max(0, e.flinch - dt * 8);
            rig.aMat.emissive.setHex(e.flinch > 0.4 ? 0xffffff : 0x000000);
        } else {
            rig.aMat.emissive.setHex(0x000000);
        }

        // target selection
        let targetPos = null;
        let targetEnt = null;
        let best = Infinity;
        if (e.team !== player.team && player.alive) {
            best = e.mesh.position.distanceTo(player.pos);
            targetPos = player.pos;
        }
        if (gameMode === 'tdm') {
            for (const other of entities) {
                if (!other.alive || other === e || other.team === e.team) continue;
                const d = e.mesh.position.distanceTo(other.mesh.position);
                if (d < best) {
                    best = d;
                    targetPos = other.mesh.position;
                    targetEnt = other;
                }
            }
        }
        if (!targetPos) continue;

        const dir = new THREE.Vector3().subVectors(targetPos, e.mesh.position);
        dir.y = 0;
        const dist = dir.length();
        if (dist > 0.1) dir.normalize();
        e.mesh.rotation.y = Math.atan2(-dir.x, -dir.z);

        // --- rusher: real melee lunge, no rifle --------------------
        if (e.cls === 'rusher') {
            if (e.meleeWind > 0) {
                e.meleeWind -= dt;
                World.moveSlide(e.mesh.position, dir.x * dt * 9, dir.z * dt * 9, e.mesh.position.y, 0.45);
                e.mesh.position.y = World.getGroundY(e.mesh.position.x, e.mesh.position.z, e.mesh.position.y);
                if (e.meleeWind <= 0) {
                    if (dist < 3.2) {
                        if (targetEnt) damageEntity(targetEnt, e.dmg, false, e.name, 'Combat Knife', targetPos.clone(), false, { melee: true });
                        else damagePlayer(Math.round(e.dmg * 1.35), e.name, e.mesh.position.clone(), 'Combat Knife');
                        player.shake = Math.max(player.shake, 0.12);
                    }
                    e.lastFire = now + 380;
                }
                continue;
            }
            if (dist < 3.0 && now - e.lastFire > e.rate * 1000) {
                e.meleeWind = 0.32;      // telegraphed wind-up
                e.lastFire = now;
            }
        }

        // --- movement ---------------------------------------------
        e.strafeT -= dt;
        if (e.strafeT <= 0) {
            e.strafe *= -1;
            e.strafeT = 1.2 + Math.random() * 1.5;
        }
        const strafe = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(e.strafe * 0.45);
        const preferred = e.cls === 'marksman' ? 24 : e.cls === 'rusher' ? 2.2 : 12;
        const want = dist > preferred ? dir.clone().add(strafe) : strafe;
        if (want.lengthSq() > 0) {
            want.normalize().multiplyScalar(e.speed * dt);
            World.moveSlide(e.mesh.position, want.x, want.z, e.mesh.position.y, 0.5);
        }
        e.mesh.position.y = World.getGroundY(e.mesh.position.x, e.mesh.position.z, e.mesh.position.y);

        // run cycle + weapon handling (procedural, in characters.js)
        e.phase += dt * e.speed * 2.1;
        const strideSpeed = dist > 3.2 ? 1 : 0.45;
        animateCharacter(rig, {
            dt, time: now / 1000, phase: e.phase,
            speed01: strideSpeed,
            aim: e.cls === 'rusher' ? 0.15 : 0.9,
            flinch: e.flinch,
            recoil: Math.max(0, 1 - (now - e.lastFire) / 140),
            lookYaw: 0,
            lookPitch: THREE.MathUtils.clamp((player.pos.y - e.mesh.position.y) * -0.05, -0.3, 0.3)
        });

        // marksman laser telegraph
        if (rig.laser) {
            const telegraph = dist < 44 && now - e.lastFire > e.rate * 650;
            if (rig.laser.visible !== telegraph) rig.laser.visible = telegraph;
        }

        if (e.cls === 'rusher') continue;

        // --- ranged attack with LOS ---------------------------------
        if (now - e.lastFire > e.rate * 1000 && dist < 44) {
            const origin = e.mesh.position.clone().add(new THREE.Vector3(0, 1.45, 0));
            const aim = targetPos.clone().add(new THREE.Vector3(0, targetEnt ? 1.25 : -0.15, 0));
            ray.set(origin, new THREE.Vector3().subVectors(aim, origin).normalize());
            ray.far = dist;
            if (ray.intersectObjects(World.mapMeshes, false).length === 0) {
                e.lastFire = now;
                Pools.tracer(origin, aim, 0xf87171);
                Pools.particles(origin, 0xffb703, 3, 4, { life: 0.15, size: 0.7 });
                const accuracy = e.cls === 'marksman' ? 0.52 : 0.38;
                if (Math.random() < accuracy) {
                    if (targetEnt) {
                        damageEntity(targetEnt, e.dmg, false, e.name, e.weaponName, aim, false, {});
                    } else {
                        damagePlayer(e.dmg, e.name, origin, e.weaponName);
                    }
                }
            }
        }
    }
}

/* ================================================================== */
/* Effects                                                            */
/* ================================================================== */
function updateEffects(dt) {
    Pools.update(dt);
    for (let i = grenades.length - 1; i >= 0; i--) {
        const g = grenades[i];
        g.vel.y -= 20 * dt;
        g.mesh.position.addScaledVector(g.vel, dt);
        World.resolveSphere(g.mesh.position, g.vel, 0.14, 0.5);
        g.fuse -= dt;
        if (g.fuse <= 0) {
            explode(g.mesh.position.clone(), 8.5, 145, player.name);
            scene.remove(g.mesh);
            g.mesh.geometry.dispose();
            grenades.splice(i, 1);
        }
    }
}

/* ================================================================== */
/* Events                                                             */
/* ================================================================== */
function bindEvents() {
    // main menu
    $('btn-start').onclick = () => {
        AudioSys.init();
        $('start-menu').classList.add('hidden');
        $('mode-select-menu').classList.remove('hidden');
    };
    $('btn-mode-back').onclick = () => {
        $('mode-select-menu').classList.add('hidden');
        $('start-menu').classList.remove('hidden');
    };
    $('btn-settings-main').onclick = () => $('settings-modal').classList.remove('hidden');
    $('btn-exit').onclick = () => $('exit-confirm-modal').classList.remove('hidden');
    $('btn-exit-no').onclick = () => $('exit-confirm-modal').classList.add('hidden');
    $('btn-exit-yes').onclick = () => {
        $('exit-confirm-modal').classList.add('hidden');
        saveNow();
        $('goodbye-screen').classList.remove('hidden');
        try { window.close(); } catch (e) { /* not script-opened */ }
    };
    $('btn-return-game').onclick = () => $('goodbye-screen').classList.add('hidden');
    $('card-endless').onclick = startEndless;
    $('card-multiplayer').onclick = () => {
        $('mode-select-menu').classList.add('hidden');
        $('mp-lobby').classList.remove('hidden');
        const banner = $('mp-status-banner');
        banner.textContent = NetManager.statusMessage();
        banner.classList.remove('hidden');
        $('mp-userid').textContent = NetManager.localId;
    };
    $('btn-mp-back').onclick = () => {
        NetManager.leave();
        $('mp-lobby').classList.add('hidden');
        $('mode-select-menu').classList.remove('hidden');
    };

    // lobby
    $('btn-copy-uid').onclick = async () => {
        const ok = await copyToClipboard($('mp-userid').textContent || '');
        if (ok) showToast('شناسه کپی شد');
    };
    $('btn-copy-code').onclick = async () => {
        const ok = await copyToClipboard(NetManager.roomCode || '');
        if (ok) showToast('کد اتاق کپی شد');
    };
    $('mp-bot-count').oninput = (e) => setText($('mp-bot-count-val'), e.target.value);
    $('btn-team-ct').onclick = () => {
        selTeam = 'CT';
        $('btn-team-ct').className = 'py-2.5 rounded-xl font-black text-sm border-2 border-cyan-400 bg-cyan-500/20 text-cyan-300';
        $('btn-team-t').className = 'py-2.5 rounded-xl font-black text-sm border border-slate-700 bg-slate-900 text-slate-400';
    };
    $('btn-team-t').onclick = () => {
        selTeam = 'T';
        $('btn-team-t').className = 'py-2.5 rounded-xl font-black text-sm border-2 border-orange-400 bg-orange-500/20 text-orange-300';
        $('btn-team-ct').className = 'py-2.5 rounded-xl font-black text-sm border border-slate-700 bg-slate-900 text-slate-400';
    };
    $('btn-host-room').onclick = () => {
        player.name = ($('mp-player-name').value || '').trim() || 'Ghost';
        player.team = selTeam;
        const perTeam = +$('mp-bot-count').value;
        const lobby = NetManager.createRoom({ name: player.name, team: selTeam, botCount: perTeam });
        localBots = buildBalancedBots(selTeam, perTeam);
        $('mp-setup-view').classList.add('hidden');
        $('mp-room-view').classList.remove('hidden');
        $('mp-room-code-display').textContent = lobby.code;
        renderLobby();
    };
    $('btn-join-room').onclick = () => {
        const code = ($('mp-room-input').value || '').trim().toUpperCase();
        const res = NetManager.joinRoom(code);
        if (!res.ok) {
            const banner = $('mp-status-banner');
            banner.textContent = res.reason;
            banner.classList.remove('hidden');
            return;
        }
        player.name = ($('mp-player-name').value || '').trim() || 'Ghost';
        player.team = selTeam;
        const perTeam = +$('mp-bot-count').value;
        localBots = buildBalancedBots(selTeam, perTeam);
        $('mp-setup-view').classList.add('hidden');
        $('mp-room-view').classList.remove('hidden');
        $('mp-room-code-display').textContent = NetManager.roomCode;
        const banner = $('mp-status-banner');
        banner.textContent = res.notice || '';
        banner.classList.remove('hidden');
        renderLobby();
    };
    $('btn-leave-room').onclick = () => {
        NetManager.leave();
        localBots = [];
        remoteMeshes = {};
        $('mp-room-view').classList.add('hidden');
        $('mp-setup-view').classList.remove('hidden');
    };
    $('btn-start-mp').onclick = () => startTDM(false);

    // shop & pause
    $('btn-skip-rest').onclick = () => { if (isRestTime) startWave(); };
    $('btn-pause-resume').onclick = resumeGame;
    $('btn-pause-settings').onclick = () => $('settings-modal').classList.remove('hidden');
    $('btn-pause-main').onclick = goMainMenu;
    $('btn-end-main').onclick = goMainMenu;

    // settings tabs
    document.querySelectorAll('.set-tab').forEach((b) => {
        b.onclick = () => {
            document.querySelectorAll('.set-tab').forEach((x) => {
                x.className = 'set-tab px-4 py-2 rounded-xl bg-slate-800 text-slate-300';
            });
            b.className = 'set-tab px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 font-black';
            for (const t of ['graphics', 'controls', 'audio', 'crosshair']) {
                $('stab-' + t).classList.toggle('hidden', t !== b.dataset.stab);
            }
            HUD.applyCrosshair();
        };
    });
    const graphicsTab = document.querySelector('.set-tab[data-stab="graphics"]');
    if (graphicsTab) graphicsTab.click();

    document.querySelectorAll('.gfx-btn').forEach((b) => {
        b.onclick = () => {
            const g = b.dataset.gfx;
            settings.graphics = g;
            settings.shadows = g !== 'low';
            settings.bloom = g === 'high' || g === 'ultra';
            settings.resScale = g === 'low' ? 0.7 : g === 'medium' ? 0.85 : 1.0;
            applySettings();
            scheduleSave();
        };
    });
    $('set-res').oninput = (e) => { settings.resScale = +e.target.value; applySettings(); scheduleSave(); };
    $('set-bright').oninput = (e) => { settings.brightness = +e.target.value; applySettings(); scheduleSave(); };
    $('set-fov').oninput = (e) => { settings.fov = +e.target.value; applySettings(); scheduleSave(); };
    $('set-shadows').onchange = (e) => { settings.shadows = e.target.checked; applySettings(); scheduleSave(); };
    $('set-bloom').onchange = (e) => { settings.bloom = e.target.checked; applySettings(); scheduleSave(); };
    $('set-particles').onchange = (e) => { settings.particles = e.target.checked; applySettings(); scheduleSave(); };
    $('set-dmgnums').onchange = (e) => { settings.dmgNums = e.target.checked; applySettings(); scheduleSave(); };
    $('set-fps').onchange = (e) => { settings.showFps = e.target.checked; applySettings(); scheduleSave(); };
    $('set-adaptive').onchange = (e) => { settings.adaptiveRes = e.target.checked; applySettings(); scheduleSave(); };
    const motionEl = $('set-motionfx');
    if (motionEl) motionEl.onchange = (e) => { settings.motionFX = e.target.checked; applySettings(); scheduleSave(); };
    const cineEl = $('set-cine');
    if (cineEl) cineEl.onchange = (e) => { settings.cine = e.target.checked; applySettings(); scheduleSave(); };
    document.querySelectorAll('.light-preset-btn').forEach((b) => {
        b.onclick = () => {
            settings.lightPreset = b.dataset.preset;
            applySettings();
            scheduleSave();
        };
    });
    $('set-sens').oninput = (e) => { settings.sens = +e.target.value; applySettings(); scheduleSave(); };
    $('set-adssens').oninput = (e) => { settings.adsSens = +e.target.value; applySettings(); scheduleSave(); };
    $('set-invert').onchange = (e) => { settings.invertY = e.target.checked; applySettings(); scheduleSave(); };
    $('set-master').oninput = (e) => { settings.master = +e.target.value; applySettings(); scheduleSave(); };
    $('set-sfx').oninput = (e) => { settings.sfx = +e.target.value; applySettings(); scheduleSave(); };
    $('set-amb').oninput = (e) => { settings.amb = +e.target.value; applySettings(); scheduleSave(); };
    $('btn-mute').onclick = () => { settings.muted = !settings.muted; applySettings(); scheduleSave(); };
    $('set-ch-col').oninput = (e) => { settings.chCol = e.target.value; applySettings(); scheduleSave(); };
    document.querySelectorAll('[data-chc]').forEach((b) => {
        b.onclick = () => { settings.chCol = b.dataset.chc; applySettings(); scheduleSave(); };
    });
    $('set-ch-size').oninput = (e) => { settings.chSize = +e.target.value; applySettings(); scheduleSave(); };
    $('set-ch-thick').oninput = (e) => { settings.chThick = +e.target.value; applySettings(); scheduleSave(); };
    $('set-ch-gap').oninput = (e) => { settings.chGap = +e.target.value; applySettings(); scheduleSave(); };
    $('set-ch-dot').onchange = (e) => { settings.chDot = e.target.checked; applySettings(); scheduleSave(); };
    $('set-ch-dyn').onchange = (e) => { settings.chDyn = e.target.checked; applySettings(); scheduleSave(); };
    $('btn-reset-keys').onclick = () => { settings.keys = { ...DEFAULT_KEYS }; applySettings(); scheduleSave(); };
    $('btn-close-settings').onclick = () => {
        listenKey = null;
        $('settings-modal').classList.add('hidden');
        renderKeybinds();
        saveNow();
        if (gameState === 'paused' || gameState === 'menu') { /* stay where we are */ }
    };

    $('pointer-lock-overlay').onclick = requestLock;
    canvasEl.addEventListener('click', () => {
        if (gameState === 'playing' && !isPointerLocked) requestLock();
    });

    document.addEventListener('pointerlockchange', () => {
        isPointerLocked = document.pointerLockElement === canvasEl;
        if (isPointerLocked) {
            $('pointer-lock-overlay').classList.add('hidden');
            if (gameState === 'paused') gameState = 'playing';
        } else {
            // Single clean pause on ESC / tab-out; never leave the player stuck.
            if (gameState === 'playing') pauseGame();
        }
    });
    document.addEventListener('pointerlockerror', () => {
        enableLookFallback();
    });

    document.addEventListener('mousemove', (e) => {
        const canLook = isPointerLocked || (lookFallback && dragLook);
        if (!canLook || gameState !== 'playing' || !player.alive) return;
        const sens = 0.0022 * settings.sens * (player.aiming ? settings.adsSens : 1) * (player.scopeLvl > 0 ? 0.45 : 1);
        player.yaw -= e.movementX * sens;
        const pitchDelta = e.movementY * sens * (settings.invertY ? -1 : 1);
        player.pitch = clamp(player.pitch - pitchDelta, -Math.PI / 2 + 0.05, Math.PI / 2 - 0.05);
        player.swayX = clamp(player.swayX - e.movementX * 0.00018, -0.025, 0.025);
        player.swayY = clamp(player.swayY + e.movementY * 0.00018, -0.025, 0.025);
    }, { passive: true });

    document.addEventListener('mousedown', (e) => {
        if (lookFallback && !isPointerLocked && e.button === 0) dragLook = true;
        if (gameState !== 'playing' || !(isPointerLocked || (lookFallback && dragLook)) || !player.alive) return;
        if (e.button === 0) {
            mouseDown = true;
            shoot(false);
        }
        if (e.button === 2) {
            const weapon = currentWeapon();
            if (!weapon) return;
            if (weapon.cat === 'knife') { shoot(true); return; }
            if (weapon.scope) {
                player.scopeLvl = (player.scopeLvl + 1) % (weapon.scope + 1);
                player.aiming = player.scopeLvl > 0;
                updateScopeUI();
            } else {
                player.aiming = true;
            }
        }
    });

    document.addEventListener('mouseup', (e) => {
        if (e.button === 0) { mouseDown = false; dragLook = false; }
        if (e.button === 2) {
            const weapon = currentWeapon();
            if (weapon && !weapon.scope) player.aiming = false;
        }
    });
    document.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('keydown', (e) => {
        if (listenKey) {
            e.preventDefault();
            settings.keys[listenKey] = e.code;
            listenKey = null;
            applySettings();
            scheduleSave();
            return;
        }

        if (e.code === settings.keys.scoreboard && gameState === 'playing') {
            e.preventDefault();
            HUD.renderScoreboard(buildScoreboardRows());
            HUD.showScoreboard(true);
        }

        keysDown[e.code] = true;

        if (e.code === 'Escape') {
            if (gameState === 'shop') closeShop();
            else if (gameState === 'playing') {
                pauseGame();
                document.exitPointerLock?.();
            } else if (gameState === 'paused') {
                resumeGame();
            }
            return;
        }

        if ((gameState === 'playing' || gameState === 'shop') && e.code === settings.keys.shop) {
            if (gameState === 'shop') closeShop();
            else openShop();
            return;
        }

        if (gameState !== 'playing') return;
        if (e.code === settings.keys.jump) player.jumpBuffer = JUMP_BUFFER_TIME;
        if (e.code === settings.keys.reload) startReload();
        if (e.code === settings.keys.inspect) player.inspectAnim = 1.0;
        if (e.code === settings.keys.slot1) switchSlot(1);
        if (e.code === settings.keys.slot2) switchSlot(2);
        if (e.code === settings.keys.slot3) switchSlot(3);
        if (e.code === settings.keys.slot4) switchSlot(4);
        if (e.code === settings.keys.slot5) switchSlot(5);
    });

    document.addEventListener('keyup', (e) => {
        keysDown[e.code] = false;
        if (e.code === settings.keys.scoreboard) HUD.showScoreboard(false);
    });

    window.addEventListener('blur', () => {
        keysDown = Object.create(null);
        mouseDown = false;
        if (gameState === 'playing' && !document.pointerLockElement) pauseGame();
    });

    // touch/desktop safeguard
    const notice = $('mobile-notice');
    const isCoarse = window.matchMedia('(pointer: coarse)').matches;
    if (notice && isCoarse && Math.min(window.innerWidth, window.innerHeight) < 820) {
        notice.classList.remove('hidden');
    }
    const dismiss = $('btn-mobile-continue');
    if (dismiss && notice) dismiss.onclick = () => notice.classList.add('hidden');
}

function buildScoreboardRows() {
    const rows = [{ name: player.name + ' (شما)', team: player.team, k: player.kills, d: player.deaths }];
    for (const e of entities) {
        rows.push({ name: e.name, team: e.team, k: e.kills || 0, d: e.deaths || 0 });
    }
    return rows.sort((a, b) => b.k - a.k);
}

function renderLobby() {
    const ct = $('mp-list-ct');
    const t = $('mp-list-t');
    ct.innerHTML = '';
    t.innerHTML = '';
    const add = (team, name, tag) => {
        const li = document.createElement('li');
        li.className = 'flex justify-between bg-black/35 px-3 py-1.5 rounded-lg';
        const b = document.createElement('b');
        b.textContent = name;
        const span = document.createElement('span');
        span.className = 'text-[10px] text-slate-400';
        span.textContent = tag;
        li.append(b, span);
        (team === 'CT' ? ct : t).appendChild(li);
    };
    add(player.team, player.name, NetManager.isHost ? 'شما (میزبان)' : 'شما');
    for (const b of localBots) add(b.team, b.name, 'بات');
}

/* ================================================================== */
/* Bootstrap                                                          */
/* ================================================================== */
export function startGame() {
    loadSave();
    initThree();
    HUD.init({
        player: () => player,
        stats: currentStats,
        mode: () => gameMode,
        wave: () => wave,
        waveReward: () => currentWaveReward,
        enemiesLeft: () => entities.filter((e) => e.alive).length + enemiesToSpawn,
        tdmScore: () => tdmScore,
        canShop,
        shopKeyLabel: () => keyLabel(settings.keys.shop)
    });
    Shop.init({
        player,
        currentWeaponId,
        equip: (id, slot) => {
            player.slots[slot] = id;
            if (player.activeSlot !== slot) switchSlot(slot);
            else refreshWeaponModel();
            updateHUD();
        },
        rebuild: (id) => { if (id === currentWeaponId()) refreshWeaponModel(); },
        close: closeShop
    });
    NetManager.init();
    resetGear(false);
    bindEvents();
    bindAutoSave();
    applySettings(true);
    HUD.update();
    requestAnimationFrame(animate);
}

/** Dev/debug introspection (also used by the headless smoke test). */
export function getDebugState() {
    return {
        gameState: () => gameState,
        gameMode: () => gameMode,
        player,
        entities: () => entities,
        grenades: () => grenades,
        scene: () => scene,
        renderer: () => renderer,
        world: World,
        wave: () => wave,
        isPointerLocked: () => isPointerLocked,
        balance: () => localBots.reduce((acc, b) => { acc[b.team] = (acc[b.team] || 0) + 1; return acc; }, {})
    };
}

export { player, settings };
