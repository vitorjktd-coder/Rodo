import * as THREE from 'three';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function groundHeight(x, z) {
  const r = Math.hypot(x, z);
  const flat = THREE.MathUtils.smoothstep(r, 5.5, 13);
  let h =
    Math.sin(x * 0.125) * 0.58 +
    Math.cos(z * 0.147) * 0.46 +
    Math.sin((x + z) * 0.251) * 0.28 +
    Math.cos(x * 0.51 + z * 0.33) * 0.12;
  h += Math.sin(x * 0.041 + 1.3) * Math.cos(z * 0.052 - 0.7) * 0.95;
  return h * flat;
}

function canvasTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  draw(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

let glowTexture = null;
let moonTexture = null;

function getGlowTexture() {
  if (glowTexture) return glowTexture;
  glowTexture = canvasTexture(128, (ctx, size) => {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,225,238,0.85)');
    g.addColorStop(0.46, 'rgba(255,120,165,0.26)');
    g.addColorStop(1, 'rgba(255,40,100,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  });
  return glowTexture;
}

function getMoonTexture() {
  if (moonTexture) return moonTexture;
  moonTexture = canvasTexture(256, (ctx, size) => {
    const c = size / 2;
    const halo = ctx.createRadialGradient(c, c, size * 0.09, c, c, size * 0.5);
    halo.addColorStop(0, 'rgba(255,154,180,0.58)');
    halo.addColorStop(0.3, 'rgba(255,44,94,0.22)');
    halo.addColorStop(1, 'rgba(255,0,60,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);
    const disc = ctx.createRadialGradient(c - 8, c - 10, 2, c, c, size * 0.13);
    disc.addColorStop(0, '#ffd8df');
    disc.addColorStop(0.5, '#ff5f82');
    disc.addColorStop(0.82, '#a50b37');
    disc.addColorStop(1, 'rgba(90,0,26,0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.13, 0, TAU);
    ctx.fill();
  });
  return moonTexture;
}

function makeGrassGeometry() {
  const positions = [];
  const colors = [];
  const rng = mulberry32(44);
  for (let b = 0; b < 5; b++) {
    const angle = rng() * TAU;
    const spread = 0.07 + rng() * 0.11;
    const height = 0.32 + rng() * 0.42;
    const bx = Math.cos(angle) * 0.04;
    const bz = Math.sin(angle) * 0.04;
    const tx = Math.cos(angle) * spread + (rng() - 0.5) * 0.12;
    const tz = Math.sin(angle) * spread + (rng() - 0.5) * 0.12;
    positions.push(bx - 0.028, 0, bz, bx + 0.028, 0, bz, bx + tx, height, bz + tz);
    const dark = new THREE.Color(0x130614);
    const tip = new THREE.Color(0x5a154c);
    colors.push(dark.r, dark.g, dark.b, dark.r, dark.g, dark.b, tip.r, tip.g, tip.b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export class World {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.rng = mulberry32(19870613);
    this.time = 0;
    this.colliders = [];
    this.sigils = [];
    this.fogSprites = [];
    this.motes = [];
    this.moonSprites = [];
    this.beamProgress = 0;
    this.winActive = false;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.sigilPositions = [
      new THREE.Vector3(-19, 0, -14),
      new THREE.Vector3(22, 0, -17),
      new THREE.Vector3(25, 0, 18),
      new THREE.Vector3(-24, 0, 22),
    ];
    for (const p of this.sigilPositions) p.y = groundHeight(p.x, p.z);

    this.shrinePosition = new THREE.Vector3(0, 0, 0);
    this._buildSky();
    this._buildMoon();
    this._buildLighting();
    this._buildTerrain();
    this._buildTrees();
    this._buildGrass();
    this._buildRocks();
    this._buildShrine();
    this._buildSigils();
    this._buildFog();
    this._buildMotes();
    this._buildDeadfall();
  }

  _buildSky() {
    const geo = new THREE.SphereGeometry(82, 32, 18);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {},
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;
          vec3 zenith = vec3(0.003, 0.0005, 0.008);
          vec3 mid = vec3(0.032, 0.003, 0.055);
          vec3 horizon = vec3(0.115, 0.004, 0.038);
          vec3 col = mix(horizon, mid, smoothstep(-0.08, 0.34, y));
          col = mix(col, zenith, smoothstep(0.28, 0.94, y));

          vec3 moonDir = normalize(vec3(-0.52, 0.26, -0.82));
          float m = max(dot(d, moonDir), 0.0);
          col += vec3(0.82, 0.022, 0.10) * pow(m, 42.0) * 0.62;
          col += vec3(0.22, 0.006, 0.14) * pow(m, 7.0) * 0.14;

          vec3 sp = floor(d * 340.0);
          float s = hash(sp);
          float star = smoothstep(0.9965, 1.0, s) * smoothstep(0.04, 0.5, y);
          col += vec3(0.82, 0.48, 0.68) * star * (0.45 + 0.55 * hash(sp + 4.2));

          float grain = hash(vec3(gl_FragCoord.xy, 2.0));
          col += (grain - 0.5) * 0.012;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
  }

  _buildMoon() {
    const texture = getMoonTexture();
    const moon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0xff6f90,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        depthTest: true,
        fog: false,
        blending: THREE.AdditiveBlending,
      })
    );
    moon.position.set(-38, 27, -58);
    moon.scale.setScalar(18);
    this.scene.add(moon);
    this.moonSprites.push(moon);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0x8d1450,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
      })
    );
    halo.position.copy(moon.position);
    halo.scale.setScalar(48);
    this.scene.add(halo);
    this.moonSprites.push(halo);
  }

  _buildLighting() {
    this.scene.add(new THREE.HemisphereLight(0x3b1656, 0x090207, 0.38));
    const moonLight = new THREE.DirectionalLight(0x9d234d, 0.64);
    moonLight.position.set(-28, 34, -36);
    this.scene.add(moonLight);

    const fill = new THREE.DirectionalLight(0x5a1a8c, 0.13);
    fill.position.set(24, 12, 28);
    this.scene.add(fill);

    const redRim = new THREE.DirectionalLight(0xd21d4a, 0.28);
    redRim.position.set(26, 8, -14);
    this.scene.add(redRim);

    const shrineGlow = new THREE.PointLight(0xff1f52, 5.0, 18, 1.6);
    shrineGlow.position.set(0, 2.6, 0);
    this.scene.add(shrineGlow);
    this.shrineLight = shrineGlow;

    const shrinePurple = new THREE.PointLight(0x7c24ff, 5.5, 24, 1.7);
    shrinePurple.position.set(0, 5.5, -2.5);
    this.scene.add(shrinePurple);
    this.shrinePurple = shrinePurple;
  }

  _buildTerrain() {
    const size = 150;
    const segments = 100;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = [];
    const c = new THREE.Color();
    const rng = mulberry32(921);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = groundHeight(x, z);
      pos.setY(i, h);
      const r = Math.hypot(x, z);
      const noise = (rng() - 0.5) * 0.025;
      const clearing = THREE.MathUtils.smoothstep(r, 3, 11);
      c.setRGB(
        0.034 + h * 0.012 + noise + (1 - clearing) * 0.014,
        0.008 + noise * 0.18,
        0.030 + noise + (1 - clearing) * 0.005
      );
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.04,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    this.group.add(ground);
    this.ground = ground;

    // A black-red ritual circle at the shrine.
    const circleGeo = new THREE.CircleGeometry(8.2, 72);
    const circleMat = new THREE.MeshBasicMaterial({
      color: 0x1a0613,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const circle = new THREE.Mesh(circleGeo, circleMat);
    circle.rotation.x = -Math.PI / 2;
    circle.position.y = 0.025;
    this.group.add(circle);

    const ringGeo = new THREE.RingGeometry(4.5, 4.62, 96);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff1e4c,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ritualRing = new THREE.Mesh(ringGeo, ringMat);
    this.ritualRing.rotation.x = -Math.PI / 2;
    this.ritualRing.position.y = 0.04;
    this.group.add(this.ritualRing);

    const ring2 = new THREE.RingGeometry(2.1, 2.17, 80);
    const ring2Mat = new THREE.MeshBasicMaterial({
      color: 0x8f3dff,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const r2 = new THREE.Mesh(ring2, ring2Mat);
    r2.rotation.x = -Math.PI / 2;
    r2.position.y = 0.045;
    this.group.add(r2);

    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU;
      const mark = new THREE.Mesh(
        new THREE.PlaneGeometry(0.08, 0.5),
        new THREE.MeshBasicMaterial({
          color: 0xff335f,
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      mark.rotation.x = -Math.PI / 2;
      mark.rotation.z = -a;
      mark.position.set(Math.cos(a) * 5.5, 0.05, Math.sin(a) * 5.5);
      this.group.add(mark);
    }
  }

  _buildTrees() {
    const rng = this.rng;
    const count = 190;
    const trees = [];
    let attempts = 0;
    while (trees.length < count && attempts < 1500) {
      attempts++;
      const a = rng() * TAU;
      const radius = 9 + Math.pow(rng(), 0.72) * 40;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      if (Math.hypot(x, z) > 51) continue;
      let bad = false;
      for (const p of this.sigilPositions) {
        if (Math.hypot(x - p.x, z - p.z) < 4.4) { bad = true; break; }
      }
      if (bad) continue;
      const height = 4.8 + rng() * 7.2;
      const thick = 0.7 + rng() * 0.7;
      const isPine = rng() < 0.3;
      const tiltX = (rng() - 0.5) * 0.12;
      const tiltZ = (rng() - 0.5) * 0.12;
      trees.push({ x, z, y: groundHeight(x, z), height, thick, isPine, tiltX, tiltZ, phase: rng() * TAU });
      this.colliders.push({ x, z, r: 0.34 + thick * 0.25 });
    }

    const trunkGeo = new THREE.CylinderGeometry(0.1, 0.46, 1, 6, 1);
    trunkGeo.translate(0, 0.5, 0);
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x1a0c18, roughness: 0.95, metalness: 0.02 });
    const trunks = new THREE.InstancedMesh(trunkGeo, barkMat, trees.length);
    trunks.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const branchGeo = new THREE.CylinderGeometry(0.035, 0.13, 1, 5, 1);
    branchGeo.translate(0, 0.5, 0);
    const branchMat = new THREE.MeshStandardMaterial({ color: 0x180a17, roughness: 0.98 });
    const branchData = [];
    for (const t of trees) {
      const branches = 3 + Math.floor(rng() * 3);
      for (let b = 0; b < branches; b++) {
        const start = 0.42 + rng() * 0.5;
        const angle = rng() * TAU;
        const length = t.height * (0.18 + rng() * 0.3);
        const out = 0.35 + rng() * 0.9;
        const up = 0.25 + rng() * 0.7;
        branchData.push({
          tree: t,
          x: t.x,
          z: t.z,
          y: t.y + t.height * start,
          dir: new THREE.Vector3(Math.cos(angle) * out, up, Math.sin(angle) * out).normalize(),
          length,
          thick: 0.5 + rng() * 0.9,
        });
      }
    }
    const branches = new THREE.InstancedMesh(branchGeo, branchMat, branchData.length);
    branches.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const pineGeo = new THREE.ConeGeometry(1.35, 4.4, 7, 2);
    pineGeo.translate(0, 2.2, 0);
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x120717, roughness: 0.98, flatShading: true });
    const pines = trees.filter((t) => t.isPine);
    const pineMesh = new THREE.InstancedMesh(pineGeo, pineMat, pines.length * 2);
    pineMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    trees.forEach((t, i) => {
      q.setFromEuler(new THREE.Euler(t.tiltX, rng() * TAU, t.tiltZ));
      p.set(t.x, t.y - 0.15, t.z);
      s.set(t.thick, t.height, t.thick);
      m.compose(p, q, s);
      trunks.setMatrixAt(i, m);
    });

    branchData.forEach((b, i) => {
      q.setFromUnitVectors(up, b.dir);
      p.copy(b.tree).set(b.x, b.y, b.z);
      p.addScaledVector(b.dir, b.length * 0.5);
      s.set(b.thick, b.length, b.thick);
      m.compose(p, q, s);
      branches.setMatrixAt(i, m);
    });

    let pineIndex = 0;
    for (const t of pines) {
      for (let layer = 0; layer < 2; layer++) {
        const scale = 1 - layer * 0.34;
        p.set(t.x, t.y + t.height * (0.45 + layer * 0.24), t.z);
        q.setFromEuler(new THREE.Euler(t.tiltX, rng() * TAU, t.tiltZ));
        s.set(t.thick * scale * (1.15 + rng() * 0.4), t.height * 0.24 * (1.2 - layer * 0.2), t.thick * scale * (1.15 + rng() * 0.4));
        m.compose(p, q, s);
        pineMesh.setMatrixAt(pineIndex++, m);
      }
    }

    trunks.instanceMatrix.needsUpdate = true;
    branches.instanceMatrix.needsUpdate = true;
    pineMesh.instanceMatrix.needsUpdate = true;
    trunks.computeBoundingSphere();
    branches.computeBoundingSphere();
    pineMesh.computeBoundingSphere();
    this.group.add(trunks, branches, pineMesh);
    this.trees = trees;

    // Root flares.
    const rootGeo = new THREE.CylinderGeometry(0.03, 0.11, 1, 4);
    rootGeo.translate(0, 0.5, 0);
    const roots = new THREE.InstancedMesh(rootGeo, branchMat, trees.length * 3);
    let ri = 0;
    for (const t of trees) {
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * TAU + t.phase;
        const dir = new THREE.Vector3(Math.cos(a), 0.1, Math.sin(a)).normalize();
        q.setFromUnitVectors(up, dir);
        p.set(t.x, t.y - 0.1, t.z).addScaledVector(dir, 0.3);
        s.set(0.8, 0.8 + rng() * 0.8, 0.8);
        m.compose(p, q, s);
        roots.setMatrixAt(ri++, m);
      }
    }
    roots.instanceMatrix.needsUpdate = true;
    this.group.add(roots);
  }

  _buildGrass() {
    const rng = mulberry32(71);
    const geo = makeGrassGeometry();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.95,
      metalness: 0,
    });
    const count = 600;
    const grass = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const radius = 5 + Math.pow(rng(), 0.62) * 44;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      p.set(x, groundHeight(x, z) - 0.02, z);
      q.setFromEuler(new THREE.Euler(0, rng() * TAU, 0));
      const scale = 0.7 + rng() * 1.8;
      s.set(scale, scale, scale);
      m.compose(p, q, s);
      grass.setMatrixAt(i, m);
      color.setHSL(0.83 + rng() * 0.06, 0.42, 0.16 + rng() * 0.13);
      grass.setColorAt(i, color);
    }
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    grass.computeBoundingSphere();
    this.group.add(grass);
  }

  _buildRocks() {
    const rng = mulberry32(1024);
    const geo = new THREE.DodecahedronGeometry(0.6, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1a101e, roughness: 0.92, flatShading: true });
    const count = 70;
    const rocks = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const radius = 6 + rng() * 42;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      const sc = 0.35 + rng() * 1.4;
      p.set(x, groundHeight(x, z) + sc * 0.18, z);
      q.setFromEuler(new THREE.Euler(rng() * TAU, rng() * TAU, rng() * TAU));
      s.set(sc * (1 + rng()), sc * (0.5 + rng() * 0.4), sc * (1 + rng()));
      m.compose(p, q, s);
      rocks.setMatrixAt(i, m);
    }
    rocks.instanceMatrix.needsUpdate = true;
    this.group.add(rocks);
  }

  _buildShrine() {
    const shrine = new THREE.Group();
    shrine.position.set(0, 0, 0);
    const stone = new THREE.MeshStandardMaterial({ color: 0x21172a, roughness: 0.88, metalness: 0.08 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0e0914, roughness: 0.95 });
    const rune = new THREE.MeshBasicMaterial({
      color: 0xff2a55,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const tiers = [
      [3.1, 0.2, 0.1],
      [2.55, 0.22, 0.28],
      [1.95, 0.22, 0.48],
      [1.25, 0.3, 0.7],
    ];
    for (const [r, h, y] of tiers) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.035, h, 9), stone);
      mesh.position.y = y;
      shrine.add(mesh);
    }

    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 1.1, 6), dark);
    pedestal.position.y = 1.38;
    shrine.add(pedestal);

    const bowl = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.09, 5, 12), stone);
    bowl.rotation.x = Math.PI / 2;
    bowl.position.y = 1.96;
    shrine.add(bowl);

    // Twisted pillars around the altar.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const px = Math.cos(a) * 2.25;
      const pz = Math.sin(a) * 2.25;
      const pillar = new THREE.Group();
      for (let k = 0; k < 3; k++) {
        const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.16 - k * 0.025, 0.2 - k * 0.02, 0.72, 5), stone);
        seg.position.y = 0.36 + k * 0.62;
        seg.rotation.y = a + k * 0.32;
        seg.rotation.z = (k - 1) * 0.07;
        pillar.add(seg);
      }
      const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), rune);
      cap.position.y = 2.05;
      pillar.add(cap);
      pillar.position.set(px, 0.1, pz);
      pillar.rotation.y = a;
      shrine.add(pillar);
    }

    // Central floating shard.
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0x2c000a,
      emissive: 0xff0030,
      emissiveIntensity: 0.62,
      roughness: 0.14,
      metalness: 0.45,
      transparent: true,
      opacity: 0.96,
    });
    const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), shardMat);
    shard.scale.set(0.7, 1.65, 0.7);
    shard.position.y = 2.55;
    const shardEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(shard.geometry),
      new THREE.LineBasicMaterial({ color: 0xff416a, transparent: true, opacity: 0.55 })
    );
    shard.add(shardEdges);
    shrine.add(shard);
    this.shrineShard = shard;

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getGlowTexture(),
        color: 0xff2052,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    glow.scale.setScalar(3.6);
    glow.position.y = 2.55;
    shrine.add(glow);
    this.shrineGlowSprite = glow;

    // Four sockets.
    this.shrineSockets = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 1.55;
      const z = Math.sin(a) * 1.55;
      const socket = new THREE.Group();
      socket.position.set(x, 0.83, z);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.26, 0.3, 6), dark);
      socket.add(base);
      const crystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.16, 0),
        new THREE.MeshStandardMaterial({
          color: 0x2a0010,
          emissive: 0x4a0015,
          emissiveIntensity: 0.4,
          roughness: 0.4,
          transparent: true,
          opacity: 0.65,
        })
      );
      crystal.position.y = 0.29;
      socket.add(crystal);
      const light = new THREE.PointLight(0xff1d4b, 0, 5, 2);
      light.position.y = 0.4;
      socket.add(light);
      shrine.add(socket);
      this.shrineSockets.push({ crystal, light, lit: false });
    }

    // Beam for the ending.
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 1.4, 30, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xff2e5e,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    beam.position.y = 15;
    shrine.add(beam);
    this.beam = beam;

    this.group.add(shrine);
    this.shrine = shrine;
    this.colliders.push({ x: 0, z: 0, r: 2.7 });
  }

  _buildSigils() {
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x1c1222, roughness: 0.9 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0c0710, roughness: 0.95 });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x480012,
      emissive: 0xff0a38,
      emissiveIntensity: 0.9,
      roughness: 0.18,
      metalness: 0.3,
      transparent: true,
      opacity: 0.94,
    });

    this.sigilPositions.forEach((position, i) => {
      const group = new THREE.Group();
      group.position.copy(position);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.72, 0.34, 6), stoneMat);
      base.position.y = 0.17;
      group.add(base);

      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * TAU + i;
        const finger = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.75, 0.16), darkMat);
        finger.position.set(Math.cos(a) * 0.34, 0.58, Math.sin(a) * 0.34);
        finger.rotation.z = Math.cos(a) * -0.22;
        finger.rotation.x = Math.sin(a) * 0.22;
        finger.rotation.y = -a;
        group.add(finger);
      }

      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.27, 0), crystalMat.clone());
      crystal.scale.set(0.75, 1.45, 0.75);
      crystal.position.y = 1.24;
      group.add(crystal);

      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getGlowTexture(),
          color: 0xff2855,
          transparent: true,
          opacity: 0.4,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      glow.scale.setScalar(2.3);
      glow.position.y = 1.24;
      group.add(glow);

      const light = new THREE.PointLight(0xff1647, 2.7, 8.5, 1.8);
      light.position.y = 1.4;
      group.add(light);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.75, 0.82, 40),
        new THREE.MeshBasicMaterial({
          color: 0xff2855,
          transparent: true,
          opacity: 0.5,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      group.add(ring);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.5, 0.012, 3, 32),
        new THREE.MeshBasicMaterial({
          color: 0xff557d,
          transparent: true,
          opacity: 0.38,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 1.24;
      group.add(halo);

      this.group.add(group);
      this.sigils.push({
        group,
        crystal,
        glow,
        light,
        ring,
        halo,
        position: position.clone().add(new THREE.Vector3(0, 1.3, 0)),
        basePosition: position.clone(),
        collected: false,
        collectT: 0,
        phase: i * 1.37,
      });
    });
  }

  _buildFog() {
    const rng = mulberry32(3301);
    for (let i = 0; i < 18; i++) {
      const a = rng() * TAU;
      const radius = 6 + rng() * 36;
      const color = rng() < 0.35 ? 0x8e123d : 0x4d146b;
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getGlowTexture(),
          color,
          transparent: true,
          opacity: 0.05 + rng() * 0.09,
          blending: THREE.NormalBlending,
          depthWrite: false,
          fog: true,
        })
      );
      sprite.position.set(Math.cos(a) * radius, 0.9 + rng() * 2.4, Math.sin(a) * radius);
      const scale = 8 + rng() * 16;
      sprite.scale.set(scale, scale * (0.45 + rng() * 0.3), 1);
      sprite.userData = {
        baseX: sprite.position.x,
        baseZ: sprite.position.z,
        baseY: sprite.position.y,
        speed: 0.08 + rng() * 0.22,
        phase: rng() * TAU,
        drift: 0.8 + rng() * 2.2,
      };
      this.group.add(sprite);
      this.fogSprites.push(sprite);
    }
  }

  _buildMotes() {
    const rng = mulberry32(5019);
    const count = 320;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const radius = 2 + Math.pow(rng(), 0.5) * 43;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      const y = groundHeight(x, z) + 0.2 + rng() * 7;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      color.setHSL(rng() < 0.72 ? 0.91 : 0.77, 0.85, 0.55 + rng() * 0.25);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      speeds[i] = 0.1 + rng() * 0.5;
      phases[i] = rng() * TAU;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.075,
      map: getGlowTexture(),
      transparent: true,
      opacity: 0.8,
      vertexColors: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      fog: true,
    });
    const points = new THREE.Points(geo, mat);
    this.group.add(points);
    this.motes.push({ points, base: positions.slice(), speeds, phases, count });
  }

  _buildDeadfall() {
    const rng = mulberry32(888);
    const mat = new THREE.MeshStandardMaterial({ color: 0x160a15, roughness: 0.98 });
    for (let i = 0; i < 24; i++) {
      const a = rng() * TAU;
      const radius = 8 + rng() * 34;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.18, 1.8 + rng() * 2.8, 5), mat);
      log.rotation.set(Math.PI / 2 + (rng() - 0.5) * 0.2, 0, rng() * TAU);
      log.position.set(x, groundHeight(x, z) + 0.1, z);
      this.group.add(log);
    }
  }

  collectSigil(index) {
    const sigil = this.sigils[index];
    if (!sigil || sigil.collected) return;
    sigil.collected = true;
    sigil.collectT = 0.001;
    sigil.light.intensity = 0;
    sigil.ring.material.opacity = 0;
    const socket = this.shrineSockets[index];
    if (socket) {
      socket.lit = true;
      socket.crystal.material.emissive.setHex(0xff123f);
      socket.crystal.material.emissiveIntensity = 3.5;
      socket.crystal.material.opacity = 1;
      socket.light.intensity = 2;
    }
    this.shrineShard.material.emissiveIntensity = 4 + this.sigils.filter((s) => s.collected).length * 0.7;
    this.shrineLight.intensity = 10 + this.sigils.filter((s) => s.collected).length * 2.2;
  }

  startWin() {
    this.winActive = true;
    this.beamProgress = 0;
    for (const s of this.shrineSockets) {
      s.crystal.material.emissiveIntensity = 6;
      s.light.intensity = 9;
    }
  }

  update(dt, time, camera) {
    this.time += dt;
    this.sky.position.copy(camera.position);
    for (const m of this.moonSprites) {
      const pulse = 1 + Math.sin(time * 0.25) * 0.012;
      m.scale.setScalar((m === this.moonSprites[0] ? 18 : 48) * pulse);
    }

    if (this.shrineShard) {
      this.shrineShard.rotation.y += dt * 0.4;
      this.shrineShard.position.y = 2.55 + Math.sin(time * 1.2) * 0.09;
      this.shrineGlowSprite.position.y = this.shrineShard.position.y;
      const glowScale = 3.6 + Math.sin(time * 1.6) * 0.18;
      this.shrineGlowSprite.scale.setScalar(glowScale);
    }
    this.ritualRing.rotation.z += dt * 0.03;
    this.ritualRing.material.opacity = 0.2 + Math.sin(time * 0.7) * 0.05;

    for (const sigil of this.sigils) {
      if (!sigil.collected) {
        sigil.crystal.rotation.y += dt * 0.9;
        sigil.crystal.rotation.z = Math.sin(time * 0.8 + sigil.phase) * 0.12;
        sigil.crystal.position.y = 1.24 + Math.sin(time * 1.4 + sigil.phase) * 0.1;
        sigil.glow.position.y = sigil.crystal.position.y;
        sigil.halo.rotation.z += dt * 0.6;
        sigil.halo.position.y = sigil.crystal.position.y;
        sigil.glow.material.opacity = 0.55 + Math.sin(time * 2 + sigil.phase) * 0.15;
        sigil.ring.material.opacity = 0.32 + Math.sin(time * 1.5 + sigil.phase) * 0.15;
      } else if (sigil.collectT > 0 && sigil.collectT < 1) {
        sigil.collectT = Math.min(1, sigil.collectT + dt * 1.4);
        const t = sigil.collectT;
        const ease = 1 - Math.pow(1 - t, 3);
        sigil.crystal.scale.setScalar((1 - ease) * 1.0);
        sigil.glow.scale.setScalar(3.4 + ease * 9);
        sigil.glow.material.opacity = (1 - t) * 0.9;
        sigil.crystal.position.y = 1.24 + ease * 2.4;
        sigil.glow.position.y = sigil.crystal.position.y;
        if (t >= 1) {
          sigil.group.visible = false;
        }
      }
    }

    for (const s of this.fogSprites) {
      const d = s.userData;
      s.position.x = d.baseX + Math.sin(time * d.speed + d.phase) * d.drift;
      s.position.z = d.baseZ + Math.cos(time * d.speed * 0.8 + d.phase) * d.drift;
      s.position.y = d.baseY + Math.sin(time * 0.16 + d.phase) * 0.25;
    }

    for (const m of this.motes) {
      const arr = m.points.geometry.attributes.position.array;
      for (let i = 0; i < m.count; i++) {
        const i3 = i * 3;
        arr[i3 + 1] = m.base[i3 + 1] + Math.sin(time * m.speeds[i] + m.phases[i]) * 0.45;
        arr[i3] = m.base[i3] + Math.cos(time * m.speeds[i] * 0.4 + m.phases[i]) * 0.22;
      }
      m.points.geometry.attributes.position.needsUpdate = true;
    }

    if (this.winActive) {
      this.beamProgress = Math.min(1, this.beamProgress + dt * 0.55);
      const t = this.beamProgress;
      this.beam.material.opacity = Math.min(1, t * 1.6) * (0.7 + Math.sin(time * 8) * 0.08);
      this.beam.scale.set(1 + t * 1.6, 1, 1 + t * 1.6);
      this.beam.rotation.y += dt * 0.25;
      this.shrineLight.intensity = 9 + t * 24;
      this.shrinePurple.intensity = 10 + t * 20;
      this.shrineGlowSprite.scale.setScalar(3.6 + t * 12);
      this.shrineGlowSprite.material.opacity = 0.42 + t * 0.58;
    }
  }

  reset() {
    this.winActive = false;
    this.beamProgress = 0;
    this.beam.material.opacity = 0;
    this.beam.scale.set(1, 1, 1);
    this.shrineLight.intensity = 5.0;
    this.shrinePurple.intensity = 5.5;
    this.shrineGlowSprite.scale.setScalar(3.6);
    this.shrineGlowSprite.material.opacity = 0.42;
    this.shrineShard.material.emissiveIntensity = 4;
    this.sigils.forEach((sigil) => {
      sigil.collected = false;
      sigil.collectT = 0;
      sigil.group.visible = true;
      sigil.crystal.scale.set(0.75, 1.45, 0.75);
      sigil.crystal.position.y = 1.24;
      sigil.glow.scale.setScalar(2.3);
      sigil.glow.position.y = 1.24;
      sigil.glow.material.opacity = 0.4;
      sigil.light.intensity = 2.7;
      sigil.ring.material.opacity = 0.5;
    });
    this.shrineSockets.forEach((socket) => {
      socket.lit = false;
      socket.crystal.material.emissive.setHex(0x4a0015);
      socket.crystal.material.emissiveIntensity = 0.4;
      socket.crystal.material.opacity = 0.65;
      socket.light.intensity = 0;
    });
  }

  getNearestSigil(playerPos) {
    let best = null;
    let bestDist = Infinity;
    this.sigils.forEach((s, i) => {
      if (s.collected) return;
      const d = playerPos.distanceTo(s.position);
      if (d < bestDist) {
        bestDist = d;
        best = { index: i, sigil: s, distance: d };
      }
    });
    return best;
  }

  resolveCollision(pos) {
    for (const c of this.colliders) {
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const min = c.r + 0.38;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 0.00001) {
        const d = Math.sqrt(d2);
        const push = (min - d) / d;
        pos.x += dx * push;
        pos.z += dz * push;
      }
    }
    const radius = Math.hypot(pos.x, pos.z);
    if (radius > 47) {
      pos.x *= 47 / radius;
      pos.z *= 47 / radius;
    }
  }
}
