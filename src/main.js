import * as THREE from 'three';
import { World, groundHeight } from './world.js';
import { PostFX } from './post.js';
import { HorrorAudio } from './audio.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const $ = (id) => document.getElementById(id);

const isTouch =
  window.matchMedia('(pointer: coarse)').matches ||
  navigator.maxTouchPoints > 0 ||
  window.innerWidth < 760;
document.body.classList.toggle('is-touch', isTouch);

const canvas = $('game');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: 'high-performance',
  alpha: false,
  stencil: false,
});
const maxPixelRatio = isTouch ? 1.25 : 1.6;
let renderScale = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
renderer.setPixelRatio(renderScale);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setClearColor(0x07000b, 1);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0e0211, 0.045);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.07, 96);
camera.rotation.order = 'YXZ';
scene.add(camera);

const world = new World(scene, renderer);
const post = new PostFX(renderer, scene, camera);
const audio = new HorrorAudio();

// ——— flashlight ———
const flashlight = new THREE.SpotLight(0xffd3dd, 132, 36, 0.52, 0.9, 1.32);
flashlight.position.set(0.22, -0.14, 0);
flashlight.castShadow = false;
const flashlightTarget = new THREE.Object3D();
flashlightTarget.position.set(0, -0.1, -10);
camera.add(flashlight);
camera.add(flashlightTarget);
flashlight.target = flashlightTarget;
const flashAmbient = new THREE.PointLight(0xffb4c8, 2.8, 7, 2);
flashAmbient.position.set(0.2, -0.2, -0.4);
camera.add(flashAmbient);

// ——— the Hollow ———
let entityGlowTexture = null;
const entity = createEntity();
scene.add(entity.group);

const game = {
  state: 'intro',
  sigils: 0,
  time: 0,
  fear: 0,
  flash: 0,
  glitch: 0,
  shake: 0,
  exposure: 1,
  flashlightOn: true,
  pausedFrom: 'playing',
  deathTimer: 0,
  deathShown: false,
  winTimer: 0,
  pendingSpawn: -1,
  activeInteraction: null,
  waypoint: null,
  introT: 0,
};

const player = {
  pos: new THREE.Vector3(0, groundHeight(0, 12.5), 12.5),
  velocity: new THREE.Vector3(),
  yaw: 0,
  pitch: 0.02,
  stamina: 1,
  bob: 0,
  bobPhase: 0,
  stepTimer: 0,
  moving: false,
  sprinting: false,
  speed: 0,
  eye: 1.68,
};

const keys = new Set();
const touchInput = { x: 0, y: 0, sprint: false, active: false };
const lookState = { pointerId: null, lastX: 0, lastY: 0, dragging: false };
let lastTime = performance.now();
let elapsed = 0;
let spawnRepositionTimer = 0;
let toastTimeout = null;
let hintTimeout = null;
let pointerLockRequested = false;
let qualityTime = 0;
let qualityFrames = 0;

// ——— DOM ———
const dom = {
  boot: $('boot'),
  intro: $('intro'),
  startBtn: $('startBtn'),
  hud: $('hud'),
  objectiveText: $('objectiveText'),
  sigilCount: $('sigilCount'),
  sigilPips: [...document.querySelectorAll('#sigilPips i')],
  presence: $('presence'),
  presenceText: $('presenceText'),
  waypoint: $('waypoint'),
  waypointName: $('waypointName'),
  waypointDist: $('waypointDist'),
  reticle: $('reticle'),
  interactWrap: $('interactWrap'),
  interactText: $('interactText'),
  interactKey: $('interactKey'),
  staminaFill: $('staminaFill'),
  batteryLabel: $('batteryLabel'),
  hintLine: $('hintLine'),
  toast: $('toast'),
  toastKicker: $('toastKicker'),
  toastText: $('toastText'),
  hitFlash: $('hitFlash'),
  fearVignette: $('fearVignette'),
  touchControls: $('touchControls'),
  joystick: $('joystick'),
  joystickKnob: $('joystickKnob'),
  runBtn: $('runBtn'),
  flashBtn: $('flashBtn'),
  useBtn: $('useBtn'),
  soundBtn: $('soundBtn'),
  pauseBtn: $('pauseBtn'),
  pause: $('pause'),
  resumeBtn: $('resumeBtn'),
  quitBtn: $('quitBtn'),
  death: $('death'),
  retryBtn: $('retryBtn'),
  win: $('win'),
  againBtn: $('againBtn'),
  winTime: $('winTime'),
  rotateHint: $('rotateHint'),
};

// ——— entity construction ———
function createEntity() {
  const group = new THREE.Group();
  group.visible = false;
  group.position.set(0, -100, 0);

  const uniforms = { uTime: { value: 0 } };
  const flesh = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      uniform float uTime;
      void main() {
        float ndv = clamp(dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 3.15);
        float vein = smoothstep(0.78, 1.0, sin(vWorldPos.y * 4.2 - uTime * 1.25 + sin(vWorldPos.x * 2.1) * 1.4) * 0.5 + 0.5);
        vec3 purple = vec3(0.2, 0.012, 0.48);
        vec3 red = vec3(0.78, 0.004, 0.105);
        vec3 edge = mix(purple, red, 0.5 + 0.5 * sin(vWorldPos.y * 0.7 + uTime * 0.45));
        float pulse = 0.72 + 0.28 * sin(uTime * 1.4 + vWorldPos.y * 1.1);
        vec3 c = vec3(0.0025, 0.0004, 0.0055);
        c += edge * (rim * 0.62 + vein * 0.055) * pulse;
        c += red * pow(rim, 3.0) * 0.22;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });

  const bone = new THREE.MeshStandardMaterial({
    color: 0x6a4560,
    emissive: 0x6a0028,
    emissiveIntensity: 1.9,
    roughness: 0.68,
    metalness: 0.05,
  });
  const tipMat = new THREE.MeshBasicMaterial({ color: 0xff3b62 });
  const tipGeo = new THREE.SphereGeometry(0.025, 5, 4);
  const cloth = new THREE.MeshStandardMaterial({
    color: 0x07030a,
    emissive: 0x13000b,
    emissiveIntensity: 0.4,
    roughness: 0.92,
  });

  // Hunched torso.
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 1.55, 4, 8), flesh);
  body.position.y = 2.68;
  body.rotation.x = -0.08;
  body.scale.set(0.9, 1.15, 0.55);
  group.add(body);

  const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.37, 8, 6), flesh);
  shoulders.position.y = 3.32;
  shoulders.scale.set(1.35, 0.52, 0.75);
  group.add(shoulders);

  // A ragged, floor-length shroud instead of legs.
  const robe = new THREE.Mesh(new THREE.ConeGeometry(0.62, 2.65, 9, 2, true), cloth);
  robe.position.y = 1.42;
  robe.rotation.y = 0.35;
  group.add(robe);

  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU;
    const length = 0.36 + ((i * 7) % 5) * 0.13;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.075, length, 0.02), cloth);
    strip.position.set(Math.cos(a) * 0.53, 0.26 + length * 0.35, Math.sin(a) * 0.53);
    strip.rotation.y = -a;
    strip.rotation.z = Math.sin(a * 2.3) * 0.18;
    group.add(strip);
  }

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.5, 6), flesh);
  neck.position.y = 3.58;
  neck.rotation.x = -0.15;
  group.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), flesh);
  head.position.set(0, 3.94, 0.1);
  head.scale.set(0.7, 1.28, 0.72);
  head.rotation.x = 0.12;
  group.add(head);

  const jaw = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 5), flesh);
  jaw.position.set(0, 3.68, 0.2);
  jaw.rotation.x = Math.PI;
  jaw.scale.set(0.8, 1, 0.65);
  group.add(jaw);

  const limbs = { arms: [], legs: [] };
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.44, 3.27, 0.02);
    arm.rotation.z = side * 0.19;
    arm.rotation.x = side * 0.06;
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 1.42, 3, 6), flesh);
    upper.position.y = -0.79;
    arm.add(upper);
    const forearm = new THREE.Group();
    forearm.position.y = -1.5;
    forearm.rotation.x = 0.22;
    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 1.05, 3, 6), flesh);
    lower.position.y = -0.58;
    forearm.add(lower);
    for (let c = 0; c < 3; c++) {
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.48, 4), bone);
      claw.position.set((c - 1) * 0.06, -1.2, 0.02);
      claw.rotation.z = (c - 1) * 0.16;
      claw.rotation.x = 0.12;
      forearm.add(claw);
    }
    arm.add(forearm);
    group.add(arm);
    limbs.arms.push(arm);
  }

  // Crown of antlers.
  const antlers = new THREE.Group();
  const addBranch = (start, dir, length, radius) => {
    const geo = new THREE.CylinderGeometry(radius * 0.45, radius, length, 4);
    geo.translate(0, length * 0.5, 0);
    const mesh = new THREE.Mesh(geo, bone);
    mesh.position.copy(start);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    antlers.add(mesh);
    const endpoint = start.clone().addScaledVector(dir.clone().normalize(), length);
    const tip = new THREE.Mesh(tipGeo, tipMat);
    tip.position.copy(endpoint);
    antlers.add(tip);
    return endpoint;
  };
  for (const side of [-1, 1]) {
    const base = new THREE.Vector3(side * 0.13, 4.06, 0.02);
    const mainDir = new THREE.Vector3(side * 0.42, 0.9, -0.08).normalize();
    const tip = addBranch(base, mainDir, 1.15, 0.075);
    addBranch(tip, new THREE.Vector3(side * 0.85, 0.45, 0.18).normalize(), 0.7, 0.034);
    addBranch(tip, new THREE.Vector3(side * 0.24, 0.88, 0.36).normalize(), 0.82, 0.03);
    const fork = base.clone().addScaledVector(mainDir, 0.62);
    addBranch(fork, new THREE.Vector3(side * 0.95, 0.35, -0.2).normalize(), 0.64, 0.028);
    addBranch(fork, new THREE.Vector3(side * 0.3, 0.82, -0.48).normalize(), 0.72, 0.026);
    const low = base.clone().addScaledVector(mainDir, 0.28);
    addBranch(low, new THREE.Vector3(side * 0.98, 0.15, 0.22).normalize(), 0.5, 0.022);
  }
  group.add(antlers);

  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff254d });
  const eyes = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 6), eyeMat);
    eye.position.set(side * 0.095, 3.98, 0.285);
    eye.scale.set(0.62, 1.45, 0.55);
    group.add(eye);
    eyes.push(eye);
    const glint = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getEntityGlow(),
        color: 0xff2c54,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    glint.position.copy(eye.position);
    glint.scale.setScalar(0.38);
    group.add(glint);
  }

  const mouth = new THREE.Mesh(
    new THREE.BoxGeometry(0.13, 0.02, 0.025),
    new THREE.MeshBasicMaterial({ color: 0xff1d45 })
  );
  mouth.position.set(0, 3.74, 0.295);
  group.add(mouth);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.95, 24),
    new THREE.MeshBasicMaterial({ color: 0x020003, transparent: true, opacity: 0.6, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  group.add(shadow);

  const aura = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getEntityGlow(),
      color: 0x52137e,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    })
  );
  aura.position.y = 2.4;
  aura.scale.set(5.4, 7.2, 1);
  group.add(aura);

  const light = new THREE.PointLight(0xff1647, 3.4, 9, 1.8);
  light.position.y = 2.8;
  group.add(light);

  return {
    group,
    body,
    head,
    arms: limbs.arms,
    legs: limbs.legs,
    antlers,
    eyes,
    eyeMat,
    aura,
    light,
    uniforms,
    active: false,
    mode: 'stalk',
    pos: new THREE.Vector3(),
    lastSeen: new THREE.Vector3(),
    lostTimer: 0,
    wanderTimer: 0,
    wanderAngle: Math.random() * TAU,
    phase: Math.random() * TAU,
    eyeGlow: 1,
  };
}

function getEntityGlow() {
  if (entityGlowTexture) return entityGlowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,90,125,0.85)');
  g.addColorStop(0.6, 'rgba(180,20,80,0.18)');
  g.addColorStop(1, 'rgba(120,0,50,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  entityGlowTexture = new THREE.CanvasTexture(c);
  entityGlowTexture.colorSpace = THREE.SRGBColorSpace;
  return entityGlowTexture;
}

// ——— reset / start ———
function resetPlayer() {
  player.pos.set(0, groundHeight(0, 12.5), 12.5);
  player.velocity.set(0, 0, 0);
  player.yaw = 0;
  player.pitch = 0.02;
  player.stamina = 1;
  player.bob = 0;
  player.bobPhase = 0;
  player.stepTimer = 0;
  player.speed = 0;
  player.moving = false;
  player.sprinting = false;
}

function resetEntity() {
  entity.active = false;
  entity.group.visible = false;
  entity.group.position.set(0, -100, 0);
  entity.group.scale.set(1, 1, 1);
  entity.group.rotation.set(0, 0, 0);
  entity.pos.set(0, -100, 0);
  entity.mode = 'stalk';
  entity.lastSeen.set(0, 0, 0);
  entity.lostTimer = 0;
  entity.wanderTimer = 0;
  spawnRepositionTimer = 0;
}

function resetGame() {
  world.reset();
  resetPlayer();
  resetEntity();
  game.sigils = 0;
  game.time = 0;
  game.fear = 0;
  game.flash = 0;
  game.glitch = 0;
  game.shake = 0;
  game.exposure = 1;
  game.pendingSpawn = -1;
  game.activeInteraction = null;
  game.deathTimer = 0;
  game.deathShown = false;
  game.winTimer = 0;
  game.flashlightOn = true;
  flashlight.intensity = 132;
  flashAmbient.intensity = 2.8;
  dom.flashBtn.classList.remove('off');
  dom.batteryLabel.textContent = 'LIGHT ON';
  dom.sigilPips.forEach((p) => p.classList.remove('on'));
  dom.sigilCount.textContent = '0 / 4';
  dom.objectiveText.textContent = 'CLAIM THE BLOOD SIGILS';
  dom.interactWrap.classList.remove('show');
  dom.useBtn.classList.remove('ready');
  dom.waypoint.classList.remove('show');
  dom.presence.classList.remove('danger');
  dom.hintLine.classList.remove('danger');
  dom.presenceText.textContent = 'THE WOODS ARE LISTENING';
  dom.hintLine.textContent = 'FOLLOW THE RED LIGHT';
  dom.fearVignette.style.opacity = '0';
  hideToast();
}

function startGame() {
  audio.resume();
  audio.click();
  resetGame();
  game.state = 'playing';
  game.introT = 0;
  dom.intro.classList.add('hidden');
  dom.hud.classList.add('visible');
  dom.hud.setAttribute('aria-hidden', 'false');
  dom.boot.classList.add('hidden');
  hideAllModals();
  requestPointerLock();
  setTimeout(() => {
    if (game.state === 'playing') {
      showToast('THE RITUAL BEGINS', 'Four sigils. One buried god. Do not let it reach you.', 4600);
    }
  }, 1600);
}

function returnToIntro() {
  game.state = 'intro';
  resetGame();
  hideAllModals();
  dom.hud.classList.remove('visible');
  dom.hud.setAttribute('aria-hidden', 'true');
  dom.intro.classList.remove('hidden');
  dom.rotateHint.classList.remove('show');
  if (document.pointerLockElement) document.exitPointerLock();
}

// ——— input ———
function requestPointerLock() {
  if (isTouch) return;
  if (document.pointerLockElement) return;
  if (pointerLockRequested) return;
  pointerLockRequested = true;
  try {
    const result = canvas.requestPointerLock?.();
    if (result?.catch) result.catch(() => {});
  } catch {
    /* pointer lock can be denied without a direct gesture */
  }
  setTimeout(() => { pointerLockRequested = false; }, 800);
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Tab') return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyF' && (game.state === 'playing' || game.state === 'paused')) toggleFlashlight();
  if (e.code === 'KeyE' && game.state === 'playing') interact();
  if (e.code === 'KeyM') toggleSound();
  if (e.code === 'Escape') {
    if (game.state === 'playing') pauseGame();
    else if (game.state === 'paused') resumeGame();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  touchInput.x = 0;
  touchInput.y = 0;
  touchInput.sprint = false;
  touchInput.active = false;
  dom.joystickKnob.style.transform = 'translate(-50%, -50%)';
  dom.runBtn.classList.remove('running', 'pressed');
});

document.addEventListener('mousemove', (e) => {
  if (game.state !== 'playing') return;
  if (document.pointerLockElement === canvas) {
    const sensitivity = 0.0021;
    player.yaw -= e.movementX * sensitivity;
    player.pitch -= e.movementY * sensitivity;
    player.pitch = clamp(player.pitch, -1.32, 1.18);
    return;
  }
  if (lookState.dragging && lookState.pointerId === 'mouse') {
    const dx = e.clientX - lookState.lastX;
    const dy = e.clientY - lookState.lastY;
    lookState.lastX = e.clientX;
    lookState.lastY = e.clientY;
    player.yaw -= dx * 0.0042;
    player.pitch = clamp(player.pitch - dy * 0.0042, -1.32, 1.18);
  }
});

document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) return;
  if (game.state === 'playing' && !isTouch && !pointerLockRequested) {
    pauseGame();
  }
});

canvas.addEventListener('pointerdown', (e) => {
  if (game.state !== 'playing') return;
  if (e.pointerType === 'mouse') {
    if (!document.pointerLockElement) requestPointerLock();
    lookState.dragging = true;
    lookState.pointerId = 'mouse';
    lookState.lastX = e.clientX;
    lookState.lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
    return;
  }
  lookState.dragging = true;
  lookState.pointerId = e.pointerId;
  lookState.lastX = e.clientX;
  lookState.lastY = e.clientY;
  canvas.setPointerCapture?.(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (game.state !== 'playing') return;
  if (!lookState.dragging || lookState.pointerId !== e.pointerId) return;
  const dx = e.clientX - lookState.lastX;
  const dy = e.clientY - lookState.lastY;
  lookState.lastX = e.clientX;
  lookState.lastY = e.clientY;
  const sensitivity = e.pointerType === 'touch' ? 0.0048 : 0.0042;
  player.yaw -= dx * sensitivity;
  player.pitch = clamp(player.pitch - dy * sensitivity, -1.32, 1.18);
});

const endLook = (e) => {
  if (lookState.pointerId === e.pointerId || (e.pointerType === 'mouse' && lookState.pointerId === 'mouse')) {
    lookState.dragging = false;
    lookState.pointerId = null;
  }
};
canvas.addEventListener('pointerup', endLook);
canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Joystick.
function setJoystickFromEvent(e) {
  const rect = dom.joystick.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const max = rect.width * 0.33;
  const len = Math.hypot(dx, dy);
  if (len > max) {
    dx = (dx / len) * max;
    dy = (dy / len) * max;
  }
  dom.joystickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  const nx = dx / max;
  const ny = dy / max;
  touchInput.x = Math.abs(nx) < 0.09 ? 0 : nx;
  touchInput.y = Math.abs(ny) < 0.09 ? 0 : ny;
  touchInput.active = true;
}

dom.joystick.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dom.joystick.setPointerCapture(e.pointerId);
  setJoystickFromEvent(e);
});
dom.joystick.addEventListener('pointermove', (e) => {
  if (!dom.joystick.hasPointerCapture(e.pointerId)) return;
  e.preventDefault();
  e.stopPropagation();
  setJoystickFromEvent(e);
});
const endJoystick = (e) => {
  e.preventDefault();
  e.stopPropagation();
  touchInput.x = 0;
  touchInput.y = 0;
  touchInput.active = false;
  dom.joystickKnob.style.transform = 'translate(-50%, -50%)';
};
dom.joystick.addEventListener('pointerup', endJoystick);
dom.joystick.addEventListener('pointercancel', endJoystick);
dom.joystick.addEventListener('lostpointercapture', () => {
  touchInput.x = 0;
  touchInput.y = 0;
  touchInput.active = false;
  dom.joystickKnob.style.transform = 'translate(-50%, -50%)';
});

dom.runBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dom.runBtn.setPointerCapture(e.pointerId);
  touchInput.sprint = true;
  dom.runBtn.classList.add('running', 'pressed');
});
const stopRun = () => {
  touchInput.sprint = false;
  dom.runBtn.classList.remove('running', 'pressed');
};
dom.runBtn.addEventListener('pointerup', stopRun);
dom.runBtn.addEventListener('pointercancel', stopRun);
dom.runBtn.addEventListener('lostpointercapture', stopRun);

dom.flashBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleFlashlight();
});
dom.useBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  interact();
});
dom.soundBtn.addEventListener('click', toggleSound);
dom.pauseBtn.addEventListener('click', () => {
  if (game.state === 'playing') pauseGame();
});
dom.startBtn.addEventListener('click', startGame);
dom.resumeBtn.addEventListener('click', resumeGame);
dom.quitBtn.addEventListener('click', returnToIntro);
dom.retryBtn.addEventListener('click', () => {
  hideAllModals();
  resetGame();
  game.state = 'playing';
  dom.hud.classList.add('visible');
  requestPointerLock();
});
dom.againBtn.addEventListener('click', () => {
  hideAllModals();
  resetGame();
  game.state = 'playing';
  dom.hud.classList.add('visible');
  requestPointerLock();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') pauseGame();
});

function toggleFlashlight() {
  if (game.state !== 'playing' && game.state !== 'paused') return;
  game.flashlightOn = !game.flashlightOn;
  audio.click();
  dom.flashBtn.classList.toggle('off', !game.flashlightOn);
  dom.batteryLabel.textContent = game.flashlightOn ? 'LIGHT ON' : 'LIGHT OFF';
  dom.hintLine.textContent = game.flashlightOn ? 'THE LIGHT DRAWS IT CLOSER' : 'THE DARK IS NOT SAFE';
}

function toggleSound() {
  audio.init();
  audio.setMuted(!audio.muted);
  dom.soundBtn.classList.toggle('muted', audio.muted);
  dom.soundBtn.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  if (!audio.muted) audio.resume();
}

// ——— game state ———
function pauseGame() {
  if (game.state !== 'playing') return;
  game.pausedFrom = game.state;
  game.state = 'paused';
  dom.pause.classList.add('show');
  keys.clear();
  touchInput.sprint = false;
  dom.runBtn.classList.remove('running');
  if (document.pointerLockElement) document.exitPointerLock();
}

function resumeGame() {
  if (game.state !== 'paused') return;
  audio.resume();
  dom.pause.classList.remove('show');
  game.state = 'playing';
  requestPointerLock();
}

function hideAllModals() {
  dom.pause.classList.remove('show');
  dom.death.classList.remove('show');
  dom.win.classList.remove('show');
}

function showToast(kicker, text, duration = 3400) {
  dom.toastKicker.textContent = kicker;
  dom.toastText.textContent = text;
  dom.toast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    dom.toast.classList.remove('show');
  }, duration);
}

function hideToast() {
  clearTimeout(toastTimeout);
  dom.toast.classList.remove('show');
}

function flashScreen(strength = 1) {
  game.flash = Math.max(game.flash, strength);
  dom.hitFlash.classList.remove('fire');
  void dom.hitFlash.offsetWidth;
  dom.hitFlash.classList.add('fire');
}

function spawnEntity() {
  if (game.state !== 'playing' || entity.active) return;
  const angle = Math.random() * TAU;
  const radius = 22 + Math.random() * 8;
  let x = player.pos.x + Math.cos(angle) * radius;
  let z = player.pos.z + Math.sin(angle) * radius;
  const r = Math.hypot(x, z);
  if (r > 42) {
    x *= 42 / r;
    z *= 42 / r;
  }
  entity.pos.set(x, groundHeight(x, z), z);
  entity.lastSeen.copy(player.pos);
  entity.lostTimer = 0;
  entity.wanderTimer = 0;
  entity.group.position.copy(entity.pos);
  entity.group.visible = true;
  entity.group.scale.set(1, 1, 1);
  entity.active = true;
  entity.mode = 'stalk';
  entity.phase = Math.random() * TAU;
  spawnRepositionTimer = 0;
  game.fear = Math.max(game.fear, 0.35);
  game.shake = Math.max(game.shake, 0.22);
  flashScreen(0.38);
  audio.roar();
  showToast('SOMETHING WOKE UP', 'It hunts by light. Kill your flashlight and keep moving.', 4200);
}

function claimSigil(index) {
  const sigil = world.sigils[index];
  if (!sigil || sigil.collected) return;
  world.collectSigil(index);
  game.sigils++;
  game.flash = 1;
  game.shake = 0.32;
  audio.pickup();
  flashScreen(1);
  dom.sigilPips.forEach((p, i) => p.classList.toggle('on', i < game.sigils));
  dom.sigilCount.textContent = `${game.sigils} / 4`;

  if (game.sigils >= 4) {
    dom.objectiveText.textContent = 'RETURN TO THE SHRINE';
    dom.hintLine.textContent = 'SEAL THE HOLLOW';
    showToast('THE FOUR ARE ONE', 'Return to the shrine. It is coming.', 4300);
    game.pendingSpawn = -1;
    if (!entity.active) {
      game.pendingSpawn = 0.5;
    }
  } else {
    const lines = {
      1: ['SIGIL CLAIMED', 'Something old turns over beneath the roots.'],
      2: ['SIGIL CLAIMED', 'The trees are bending toward you.'],
      3: ['SIGIL CLAIMED', 'One remains. It is almost here.'],
    };
    showToast(lines[game.sigils][0], lines[game.sigils][1], 3600);
    if (game.sigils === 1) game.pendingSpawn = 0.9;
  }
}

function sealTheHollow() {
  if (game.sigils < 4 || game.state !== 'playing') return;
  game.state = 'winning';
  game.winTimer = 0;
  game.flash = 1;
  game.glitch = 1;
  game.shake = 0.5;
  game.exposure = 1.08;
  world.startWin();
  audio.win();
  entity.active = false;
  entity.group.visible = false;
  dom.interactWrap.classList.remove('show');
  dom.useBtn.classList.remove('ready');
  dom.objectiveText.textContent = 'THE HOLLOW IS SEALED';
  dom.hintLine.textContent = 'DAWN NEVER CAME';
  dom.presence.classList.remove('danger');
  dom.presenceText.textContent = 'THE FOUR ARE ONE';
  showToast('THE RITUAL IS COMPLETE', 'The woods exhale. Something lets go.', 4000);
  if (document.pointerLockElement) document.exitPointerLock();
}

function die() {
  if (game.state !== 'playing') return;
  game.state = 'dying';
  game.deathTimer = 0;
  game.deathShown = false;
  game.fear = 1;
  game.glitch = 1;
  game.flash = 1;
  game.shake = 0.9;
  entity.active = false;
  entity.group.visible = true;
  entity.group.scale.set(1, 1, 1);
  const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(player.pitch * 0.2, player.yaw, 0, 'YXZ'));
  const p = player.pos.clone().addScaledVector(dir, 1.7);
  entity.group.position.set(p.x, groundHeight(p.x, p.z), p.z);
  entity.pos.copy(entity.group.position);
  entity.group.lookAt(new THREE.Vector3(camera.position.x, entity.group.position.y, camera.position.z));
  audio.stinger();
  audio.roar();
  flashScreen(1);
  dom.interactWrap.classList.remove('show');
  dom.useBtn.classList.remove('ready');
  if (document.pointerLockElement) document.exitPointerLock();
}

function finishDeath() {
  game.state = 'dead';
  game.deathShown = true;
  dom.death.classList.add('show');
  dom.hud.classList.remove('visible');
}

function finishWin() {
  game.state = 'won';
  dom.win.classList.add('show');
  dom.hud.classList.remove('visible');
  dom.winTime.textContent = formatTime(game.time);
}

function formatTime(seconds) {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function interact() {
  if (game.state !== 'playing') return;
  const active = game.activeInteraction;
  if (!active) {
    audio.deny();
    return;
  }
  if (active.type === 'sigil') claimSigil(active.index);
  else if (active.type === 'shrine') sealTheHollow();
}

// ——— interaction detection ———
const camForward = new THREE.Vector3();
function updateInteraction() {
  camera.getWorldDirection(camForward);
  let best = null;

  if (game.sigils < 4) {
    for (let i = 0; i < world.sigils.length; i++) {
      const sigil = world.sigils[i];
      if (sigil.collected) continue;
      const dx = sigil.basePosition.x - player.pos.x;
      const dz = sigil.basePosition.z - player.pos.z;
      const horizontal = Math.hypot(dx, dz);
      if (horizontal > 3.5) continue;
      const target = new THREE.Vector3(sigil.basePosition.x, player.pos.y + 1.2, sigil.basePosition.z);
      const toTarget = target.sub(camera.position).normalize();
      const dot = toTarget.dot(camForward);
      if (dot < 0.25) continue;
      if (!best || horizontal < best.distance) {
        best = { type: 'sigil', index: i, distance: horizontal, text: 'CLAIM BLOOD SIGIL' };
      }
    }
  }

  if (game.sigils >= 4) {
    const dx = -player.pos.x;
    const dz = -player.pos.z;
    const horizontal = Math.hypot(dx, dz);
    if (horizontal < 5.6) {
      const target = new THREE.Vector3(0, 2.4, 0);
      const toTarget = target.sub(camera.position).normalize();
      if (toTarget.dot(camForward) > 0.05) {
        best = { type: 'shrine', distance: horizontal, text: 'SEAL THE HOLLOW' };
      }
    }
  }

  game.activeInteraction = best;
  if (best) {
    dom.interactWrap.classList.add('show');
    dom.interactText.textContent = best.text;
    dom.interactKey.textContent = isTouch ? 'USE' : 'E';
    dom.reticle.classList.add('hot');
    dom.useBtn.classList.add('ready');
  } else {
    dom.interactWrap.classList.remove('show');
    dom.reticle.classList.remove('hot');
    dom.useBtn.classList.remove('ready');
  }
}

// ——— movement / entity update ———
function updatePlayer(dt) {
  const keyForward = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const keyRight = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

  let forward = keyForward - touchInput.y;
  let right = keyRight + touchInput.x;
  const len = Math.hypot(forward, right);
  if (len > 1) {
    forward /= len;
    right /= len;
  }
  const moveAmount = Math.hypot(forward, right);
  player.moving = moveAmount > 0.08;

  const wantsSprint = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touchInput.sprint) && player.moving;
  player.sprinting = wantsSprint && player.stamina > 0.015;

  if (player.sprinting) {
    player.stamina = Math.max(0, player.stamina - dt * 0.205);
  } else {
    player.stamina = Math.min(1, player.stamina + dt * 0.145);
  }

  const baseSpeed = player.sprinting ? 5.35 : 3.05;
  const targetSpeed = player.moving ? baseSpeed : 0;
  const dirX = -Math.sin(player.yaw) * forward + Math.cos(player.yaw) * right;
  const dirZ = -Math.cos(player.yaw) * forward - Math.sin(player.yaw) * right;
  const targetVX = dirX * targetSpeed;
  const targetVZ = dirZ * targetSpeed;
  const accel = 1 - Math.exp(-10.5 * dt);
  player.velocity.x = lerp(player.velocity.x, targetVX, accel);
  player.velocity.z = lerp(player.velocity.z, targetVZ, accel);

  player.pos.x += player.velocity.x * dt;
  player.pos.z += player.velocity.z * dt;
  world.resolveCollision(player.pos);
  player.pos.y = groundHeight(player.pos.x, player.pos.z);

  player.speed = Math.hypot(player.velocity.x, player.velocity.z);
  const speedRatio = clamp(player.speed / 5.35, 0, 1);
  if (player.moving && player.speed > 0.3) {
    player.bobPhase += dt * (6.5 + speedRatio * 5.5);
    player.bob = Math.sin(player.bobPhase) * (0.025 + speedRatio * 0.045);
    player.stepTimer -= dt;
    if (player.stepTimer <= 0) {
      audio.footstep(player.sprinting);
      player.stepTimer = player.sprinting ? 0.33 : 0.52;
    }
  } else {
    player.bob *= 1 - Math.min(1, dt * 8);
    player.stepTimer = 0;
  }

  const sway = Math.sin(player.bobPhase * 0.5) * 0.012 * speedRatio;
  const strafeRoll = -right * 0.012;
  const shakeX = game.shake > 0 ? Math.sin(elapsed * 53) * game.shake * 0.035 : 0;
  const shakeY = game.shake > 0 ? Math.cos(elapsed * 47) * game.shake * 0.03 : 0;

  camera.position.set(
    player.pos.x + Math.cos(player.yaw) * sway,
    player.pos.y + player.eye + player.bob,
    player.pos.z - Math.sin(player.yaw) * sway
  );
  camera.rotation.set(
    player.pitch + shakeX,
    player.yaw + shakeY,
    strafeRoll + Math.sin(player.bobPhase * 0.5) * 0.004
  );

  const targetFov = player.sprinting ? 73.5 : 68;
  camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-4 * dt));
  camera.updateProjectionMatrix();

  // Flashlight gets unstable when the Hollow is close.
  const flicker = game.fear > 0.34
    ? 0.72 + 0.28 * Math.abs(Math.sin(elapsed * 17.3) * Math.sin(elapsed * 5.1 + 1.3))
    : 1;
  const baseIntensity = game.flashlightOn ? 132 : 0;
  flashlight.intensity = baseIntensity * flicker;
  flashAmbient.intensity = game.flashlightOn ? 2.8 * flicker : 0;
}

function updateEntity(dt) {
  if (!entity.active) {
    entity.group.visible = false;
    return;
  }
  entity.group.visible = true;
  const dx = player.pos.x - entity.pos.x;
  const dz = player.pos.z - entity.pos.z;
  const distance = Math.hypot(dx, dz);
  const shrineDist = Math.hypot(player.pos.x, player.pos.z);
  const safe = game.sigils < 4 && shrineDist < 5.4;

  let targetX = player.pos.x;
  let targetZ = player.pos.z;
  let speed = 1.35;

  if (safe) {
    const angle = Math.atan2(entity.pos.z, entity.pos.x) + dt * 0.18;
    targetX = Math.cos(angle) * 9;
    targetZ = Math.sin(angle) * 9;
    speed = 1.1;
    entity.mode = 'stalk';
    entity.lostTimer = 0;
  } else {
    const lit = game.flashlightOn;
    const heard = player.sprinting || player.speed > 4.0;
    const detect = (lit ? 26 : 8.5) + (heard ? 11 : 0);
    const canSense = distance < detect || distance < 5.5;

    if (canSense) {
      entity.mode = 'chase';
      entity.lostTimer = 0;
      entity.lastSeen.copy(player.pos);
    } else if (entity.mode === 'chase') {
      entity.lostTimer += dt;
      if (entity.lostTimer > 5.2) {
        entity.mode = 'stalk';
        entity.lostTimer = 0;
        entity.wanderTimer = 0;
      }
    }

    if (entity.mode === 'chase') {
      targetX = player.pos.x;
      targetZ = player.pos.z;
      speed = 3.35 + game.sigils * 0.12;
    } else {
      // Search the place it last sensed you, then circle the memory.
      entity.wanderTimer += dt;
      const lsx = entity.lastSeen.x;
      const lsz = entity.lastSeen.z;
      const memoryDist = Math.hypot(entity.pos.x - lsx, entity.pos.z - lsz);
      if (memoryDist < 2.2 || entity.wanderTimer > 7.5) {
        if (entity.wanderTimer > 7.5) {
          entity.wanderAngle += 1.7;
          entity.wanderTimer = 0;
        }
        targetX = lsx + Math.cos(entity.wanderAngle) * 7;
        targetZ = lsz + Math.sin(entity.wanderAngle) * 7;
      } else {
        targetX = lsx;
        targetZ = lsz;
      }
      speed = 1.05;
    }

    if (distance > 36) {
      spawnRepositionTimer += dt;
      if (spawnRepositionTimer > 4.5) {
        spawnRepositionTimer = 0;
        const a = Math.random() * TAU;
        entity.pos.set(player.pos.x + Math.cos(a) * 25, 0, player.pos.z + Math.sin(a) * 25);
        const r = Math.hypot(entity.pos.x, entity.pos.z);
        if (r > 43) {
          entity.pos.x *= 43 / r;
          entity.pos.z *= 43 / r;
        }
        entity.pos.y = groundHeight(entity.pos.x, entity.pos.z);
        entity.lastSeen.copy(player.pos);
      }
    } else {
      spawnRepositionTimer = 0;
    }
  }

  const tdx = targetX - entity.pos.x;
  const tdz = targetZ - entity.pos.z;
  const tlen = Math.hypot(tdx, tdz) || 1;
  entity.pos.x += (tdx / tlen) * speed * dt;
  entity.pos.z += (tdz / tlen) * speed * dt;
  entity.pos.y = groundHeight(entity.pos.x, entity.pos.z);

  const bob = Math.sin(elapsed * (entity.mode === 'chase' ? 7.4 : 2.4) + entity.phase) * (entity.mode === 'chase' ? 0.11 : 0.055);
  entity.group.position.set(entity.pos.x, entity.pos.y + bob, entity.pos.z);
  entity.group.lookAt(new THREE.Vector3(player.pos.x, entity.group.position.y, player.pos.z));
  entity.group.rotation.z += Math.sin(elapsed * 1.7 + entity.phase) * 0.025;

  const stride = Math.sin(elapsed * (entity.mode === 'chase' ? 7.4 : 2.4) + entity.phase);
  entity.arms[0].rotation.x = stride * 0.3;
  entity.arms[1].rotation.x = -stride * 0.3;
  entity.arms[0].rotation.z = 0.19 + Math.sin(elapsed * 1.8) * 0.03;
  entity.arms[1].rotation.z = -0.19 - Math.sin(elapsed * 1.8) * 0.03;
  entity.antlers.rotation.z = Math.sin(elapsed * 0.9) * 0.03;
  entity.uniforms.uTime.value = elapsed;
  entity.eyeGlow = 0.7 + Math.sin(elapsed * 5.2) * 0.18 + Math.sin(elapsed * 17.1) * 0.1;
  entity.eyeMat.color.setRGB(1, 0.08 + entity.eyeGlow * 0.06, 0.15);
  entity.light.intensity = 3.0 + entity.eyeGlow * 1.2;
  entity.aura.material.opacity = 0.1 + (1 - clamp(distance / 24, 0, 1)) * 0.16;

  if (!safe && distance < 1.95 && game.state === 'playing') {
    die();
    return;
  }

  const targetFear = safe ? 0.22 : clamp(1 - (distance - 1.6) / 25, 0, 1);
  game.fear = lerp(game.fear, targetFear, 1 - Math.exp(-2.4 * dt));
  audio.setTension(game.fear);

  if (safe) {
    dom.presence.classList.remove('danger');
    dom.presenceText.textContent = 'THE SHRINE HOLDS IT BACK';
    dom.hintLine.classList.remove('danger');
    dom.hintLine.textContent = 'STAY WITHIN THE CIRCLE';
  } else if (distance < 17) {
    dom.presence.classList.add('danger');
    dom.presenceText.textContent = distance < 9 ? 'IT SEES YOU' : 'SOMETHING IS CLOSE';
    dom.hintLine.classList.add('danger');
    dom.hintLine.textContent = distance < 9 ? 'RUN. DO NOT LOOK BACK.' : (entity.mode === 'chase' ? 'KILL THE LIGHT TO BREAK ITS GAZE' : 'THE LIGHT DRAWS IT CLOSER');
  } else if (distance < 30) {
    dom.presence.classList.add('danger');
    dom.presenceText.textContent = 'THE HOLLOW IS AWAKE';
    dom.hintLine.classList.add('danger');
    dom.hintLine.textContent = 'KEEP MOVING';
  } else {
    dom.presence.classList.remove('danger');
    dom.presenceText.textContent = 'THE HOLLOW IS AWAKE';
    dom.hintLine.classList.remove('danger');
    dom.hintLine.textContent = game.flashlightOn ? 'THE LIGHT DRAWS IT CLOSER' : 'THE DARK IS NOT SAFE';
  }
}

function updateHUD(dt) {
  dom.staminaFill.style.transform = `scaleX(${clamp(player.stamina, 0, 1)})`;
  dom.staminaFill.classList.toggle('low', player.stamina < 0.22);
  dom.batteryLabel.textContent = game.flashlightOn ? 'LIGHT ON' : 'LIGHT OFF';
  dom.fearVignette.style.opacity = String(clamp(game.fear * 0.8, 0, 0.8));
  dom.reticle.classList.toggle('hot', Boolean(game.activeInteraction));
}

// ——— waypoint ———
function updateWaypoint() {
  let target = null;
  let label = 'SIGIL';
  let dist = 0;
  if (game.sigils >= 4) {
    target = new THREE.Vector3(0, 2.6, 0);
    label = 'SHRINE';
    dist = Math.hypot(player.pos.x, player.pos.z);
  } else {
    let best = null;
    let bestDist = Infinity;
    for (const sigil of world.sigils) {
      if (sigil.collected) continue;
      const d = Math.hypot(sigil.basePosition.x - player.pos.x, sigil.basePosition.z - player.pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = sigil;
      }
    }
    if (best) {
      target = best.position.clone();
      dist = bestDist;
    }
  }
  if (!target || game.state !== 'playing' || dist < (game.sigils >= 4 ? 6.5 : 4.2)) {
    dom.waypoint.classList.remove('show');
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const camSpace = target.clone().applyMatrix4(camera.matrixWorldInverse);
  let x;
  let y;
  if (camSpace.z < -0.1) {
    const ndc = target.clone().project(camera);
    x = (ndc.x * 0.5 + 0.5) * w;
    y = (-ndc.y * 0.5 + 0.5) * h;
  } else {
    x = w / 2 + (camSpace.x >= 0 ? 1 : -1) * w * 0.38;
    y = h * 0.66;
  }
  const padX = Math.min(70, w * 0.14);
  const topPad = 100;
  const bottomPad = isTouch ? 180 : 100;
  x = clamp(x, padX, w - padX);
  y = clamp(y, topPad, h - bottomPad);
  dom.waypoint.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  dom.waypointName.textContent = label;
  dom.waypointDist.textContent = `${Math.round(dist)}m`;
  dom.waypoint.classList.add('show');
}

// ——— main loop ———
function updateIntro(dt) {
  game.introT += dt;
  const t = game.introT;
  player.pos.set(0, groundHeight(0, 12.5), 12.5);
  player.yaw = Math.sin(t * 0.11) * 0.075 + 0.025;
  player.pitch = 0.025 + Math.sin(t * 0.17) * 0.008;
  const sway = Math.sin(t * 0.2) * 0.16;
  camera.position.set(sway, player.pos.y + player.eye + Math.sin(t * 0.5) * 0.012, 12.5);
  camera.rotation.set(player.pitch, player.yaw, Math.sin(t * 0.14) * 0.006);
  camera.fov = lerp(camera.fov, 66, 1 - Math.exp(-2 * dt));
  camera.updateProjectionMatrix();
  game.fear = lerp(game.fear, 0, 1 - Math.exp(-2 * dt));
  audio.setTension(0);
}

function updatePlaying(dt) {
  game.time += dt;
  updatePlayer(dt);
  updateInteraction();
  updateEntity(dt);
  if (game.pendingSpawn > 0) {
    game.pendingSpawn -= dt;
    if (game.pendingSpawn <= 0) {
      game.pendingSpawn = -1;
      spawnEntity();
    }
  }
  updateHUD(dt);
  updateWaypoint();
}

function updateDying(dt) {
  game.deathTimer += dt;
  const t = game.deathTimer;
  game.fear = 1;
  game.glitch = 1;
  game.flash = Math.max(0, 1 - t * 1.1);
  const shake = Math.max(0, 0.8 - t * 0.3);
  camera.position.set(
    player.pos.x + Math.sin(t * 64) * shake * 0.07,
    player.pos.y + player.eye + Math.cos(t * 57) * shake * 0.05,
    player.pos.z
  );
  const head = entity.group.position.clone().add(new THREE.Vector3(0, 3.1, 0));
  camera.lookAt(head);
  camera.rotation.z += Math.sin(t * 33) * 0.04;
  camera.fov = lerp(camera.fov, 81, 1 - Math.exp(-7 * dt));
  camera.updateProjectionMatrix();
  entity.group.scale.setScalar(1 + Math.min(0.24, t * 0.32));
  entity.group.position.y += Math.sin(t * 28) * 0.01;
  if (t > 1.65 && !game.deathShown) finishDeath();
}

function updateWinning(dt) {
  game.winTimer += dt;
  const t = game.winTimer;
  game.glitch = Math.max(0, 1 - t * 0.55);
  game.flash = Math.max(0, 0.75 - t * 0.9);
  game.fear = Math.max(0, 0.7 - t * 0.45);
  game.exposure = 1 + Math.min(0.24, t * 0.1);
  camera.position.set(
    player.pos.x + Math.sin(t * 31) * 0.01,
    player.pos.y + player.eye + Math.sin(t * 1.7) * 0.01,
    player.pos.z
  );
  const shrineLook = new THREE.Vector3(0, 3.2 + Math.min(3, t * 0.5), 0);
  camera.lookAt(shrineLook);
  camera.rotation.z += Math.sin(t * 0.6) * 0.008;
  camera.fov = lerp(camera.fov, 61, 1 - Math.exp(-2.2 * dt));
  camera.updateProjectionMatrix();
  if (t > 4.1 && game.state === 'winning') finishWin();
}

function update(dt) {
  if (game.state === 'intro') {
    updateIntro(dt);
    world.update(dt, elapsed, camera);
    audio.update(dt);
    return;
  }

  if (game.state === 'playing') {
    updatePlaying(dt);
    world.update(dt, elapsed, camera);
    audio.update(dt);
  } else if (game.state === 'paused') {
    // Hold the world still; the grain keeps crawling.
    audio.setTension(0.05);
    audio.update(dt);
    return;
  } else if (game.state === 'dying') {
    updateDying(dt);
    world.update(dt, elapsed, camera);
    audio.update(dt);
  } else if (game.state === 'winning') {
    updateWinning(dt);
    world.update(dt, elapsed, camera);
    audio.update(dt);
  } else {
    // dead / won — keep the forest breathing under the modal
    world.update(dt, elapsed, camera);
    game.fear = lerp(game.fear, 0.2, 1 - Math.exp(-0.8 * dt));
    game.glitch = Math.max(0, game.glitch - dt * 0.4);
    audio.update(dt);
  }

  game.flash = Math.max(0, game.flash - dt * 1.55);
  game.glitch = Math.max(0, game.glitch - dt * 0.7);
  game.shake = Math.max(0, game.shake - dt * 1.8);
}

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  elapsed += dt;

  update(dt);
  updateQuality(dt);

  const baselineGlitch = game.state === 'playing' ? game.fear * 0.45 : 0;
  post.update(dt, {
    fear: game.fear,
    flash: game.flash,
    glitch: Math.max(game.glitch, baselineGlitch),
    exposure: game.exposure,
    grain: 1,
    bloom: game.state === 'intro' ? 0.55 : 0.48,
  });
  post.render();
}

function setRenderScale(scale) {
  renderScale = scale;
  renderer.setPixelRatio(renderScale);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  post.setSize(window.innerWidth, window.innerHeight);
}

function updateQuality(dt) {
  if (game.state !== 'playing') return;
  qualityTime += dt;
  qualityFrames++;
  if (qualityTime < 2.4) return;
  const fps = qualityFrames / qualityTime;
  qualityTime = 0;
  qualityFrames = 0;
  const ceiling = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
  const floor = isTouch ? 0.65 : 0.8;
  if (fps < 31 && renderScale > floor + 0.001) {
    const drop = fps < 24 ? 0.2 : 0.12;
    setRenderScale(Math.max(floor, renderScale - drop));
  } else if (fps > 54 && renderScale < ceiling - 0.04) {
    setRenderScale(Math.min(ceiling, renderScale + 0.1));
  }
}

function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(renderScale);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  post.setSize(w, h);
}

window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 200));

// ——— boot ———
resetPlayer();
camera.position.set(0, player.pos.y + player.eye, 12.5);
camera.rotation.set(player.pitch, player.yaw, 0);
updateHUD(0);
requestAnimationFrame(animate);

setTimeout(() => {
  dom.boot.classList.add('hidden');
}, 450);

// Exposed only for automated visual/gameplay checks.
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__VIOLET__ = {
    game,
    player,
    world,
    entity,
    camera,
    post,
    renderer,
    claimSigil,
    spawnEntity,
    sealTheHollow,
    die,
    interact,
    teleport(x, z, yaw = player.yaw, pitch = player.pitch) {
      player.pos.set(x, groundHeight(x, z), z);
      player.velocity.set(0, 0, 0);
      player.yaw = yaw;
      player.pitch = pitch;
    },
    lookAt(x, y, z) {
      const dx = x - player.pos.x;
      const dy = y - (player.pos.y + player.eye);
      const dz = z - player.pos.z;
      player.yaw = Math.atan2(-dx, -dz);
      player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    },
  };
}
