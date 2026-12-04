import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const FinalGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    resolution: { value: new THREE.Vector2(1, 1) },
    fear: { value: 0 },
    flash: { value: 0 },
    glitch: { value: 0 },
    exposure: { value: 1.0 },
    grain: { value: 1.0 },
    warmth: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform float time;
    uniform vec2 resolution;
    uniform float fear;
    uniform float flash;
    uniform float glitch;
    uniform float exposure;
    uniform float grain;
    uniform float warmth;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    vec3 aces(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centerVec = uv - 0.5;
      float dist = length(centerVec);

      // Analogue gate weave + occasional tape tear.
      float tearBand = step(0.84, hash(vec2(floor(uv.y * 110.0), floor(time * 9.0))));
      float tear = (hash(vec2(floor(time * 14.0), floor(uv.y * 80.0))) - 0.5) * 0.055 * glitch * tearBand;
      uv.x += tear + sin(uv.y * 8.0 + time * 1.7) * 0.0005;

      // Chromatic aberration.
      float aberr = (0.0015 + fear * 0.005 + glitch * 0.007) * (0.35 + dist * 1.8);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + centerVec * aberr).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - centerVec * aberr).b;

      // Push the image hard toward ultraviolet shadows and blood-red light.
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 violet = vec3(lum * 0.44 + 0.005, lum * 0.045 + 0.001, lum * 0.94 + 0.012);
      vec3 blood = vec3(lum * 1.62 + 0.018, lum * 0.135 + 0.002, lum * 0.26 + 0.005);
      vec3 graded = mix(violet, blood, smoothstep(0.015, 0.52, lum));
      graded += vec3(0.055, 0.0, 0.11) * smoothstep(0.0, 0.09, lum) * (1.0 - smoothstep(0.09, 0.35, lum));
      col = mix(col, graded, 0.76);

      // A little cross-processed colour separation.
      col.r = pow(max(col.r, 0.0), 0.94);
      col.g = pow(max(col.g, 0.0), 1.12);
      col.b = pow(max(col.b, 0.0), 0.88);
      col = (col - 0.026) * 1.1 + 0.026;
      col *= exposure;

      // Deep shadow crush with a faint lifted violet.
      col = max(col, vec3(0.004, 0.001, 0.009));

      col = aces(col * 1.04);
      col = pow(col, vec3(1.0 / 2.2));

      // Fear closes the frame in red.
      vec3 fearTint = vec3(0.26, 0.005, 0.035);
      col = mix(col, col * 0.55 + fearTint * (0.3 + dist * 1.5), fear * smoothstep(0.16, 0.78, dist));

      // Heavy animated film grain.
      vec2 grainUV = floor(gl_FragCoord.xy * 0.82);
      float g1 = hash(grainUV + floor(time * 30.0) * 91.7);
      float g2 = hash(grainUV * 1.7 + floor(time * 24.0) * 43.1);
      float grainValue = (g1 - 0.5) * 0.75 + (g2 - 0.5) * 0.25;
      float grainAmount = (0.075 + fear * 0.045) * grain;
      col.r += grainValue * grainAmount * 1.1;
      col.g += grainValue * grainAmount * 0.42;
      col.b += grainValue * grainAmount * 1.2;

      // Faint horizontal phosphor lines.
      col *= 1.0 - 0.025 * (0.5 + 0.5 * sin(gl_FragCoord.y * 2.1));

      // Vignette.
      float vig = smoothstep(0.92, 0.24, dist * 1.22);
      col *= mix(0.33, 1.0, vig);
      col += vec3(0.055, 0.0, 0.075) * smoothstep(0.4, 1.0, dist) * 0.32;

      // Damage / pickup flash.
      col = mix(col, vec3(1.0, 0.72, 0.82), clamp(flash, 0.0, 0.8) * 0.66);
      col += vec3(0.24, 0.0, 0.08) * clamp(flash, 0.0, 1.0);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.time = 0;
    this.baseBloom = 0.48;

    const size = renderer.getSize(new THREE.Vector2());
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(size.x * pr));
    const h = Math.max(1, Math.floor(size.y * pr));

    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(size.x, size.y);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w * 0.5, h * 0.5), this.baseBloom, 0.62, 0.78);
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(FinalGradeShader);
    this.gradePass.uniforms.resolution.value.set(w, h);
    this.composer.addPass(this.gradePass);

    this.gradePass.renderToScreen = true;
  }

  setSize(width, height) {
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);
    this.gradePass.uniforms.resolution.value.set(
      Math.max(1, Math.floor(width * pr)),
      Math.max(1, Math.floor(height * pr))
    );
    this.bloomPass.setSize(width * pr * 0.5, height * pr * 0.5);
  }

  update(dt, state = {}) {
    this.time += dt;
    const u = this.gradePass.uniforms;
    u.time.value = this.time;
    u.fear.value = state.fear || 0;
    u.flash.value = state.flash || 0;
    u.glitch.value = state.glitch || 0;
    u.exposure.value = state.exposure ?? 1;
    u.grain.value = state.grain ?? 1;
    u.warmth.value = state.warmth || 0;
    this.bloomPass.strength = (state.bloom ?? this.baseBloom) + (state.fear || 0) * 0.18;
    this.bloomPass.radius = 0.62 + (state.fear || 0) * 0.16;
  }

  render() {
    this.composer.render();
  }
}
