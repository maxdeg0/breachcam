// Bodycam post-processing over the linear HDR scene target.
// Pipeline: thresholded bloom (half + quarter resolution, separable Gaussian) -> one full-screen pass
// with wide-angle fisheye, lateral chromatic aberration, turn motion blur, optical vignette, ACES filmic
// tone mapping, desaturated cold-neutral grade, 8x8 macro-block compression in the shadows, sensor grain.
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// Bright-pass + 2x2 downsample. With uT0 > uT1 it degenerates into a plain copy.
const BRIGHT = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uT0, uT1;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(min(c, vec3(24.0)) * smoothstep(uT0, uT1, l), 1.0);
}`;

// 9-tap Gaussian using 5 bilinear fetches.
const BLUR = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
  c += (texture2D(tSrc, vUv + uDir * 1.3846153846).rgb + texture2D(tSrc, vUv - uDir * 1.3846153846).rgb) * 0.3162162162;
  c += (texture2D(tSrc, vUv + uDir * 3.2307692308).rgb + texture2D(tSrc, vUv - uDir * 3.2307692308).rgb) * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene, tBloom, tBloomWide;
uniform vec2 uRes, uTurnVel;
uniform float uTime, uBarrel, uCA, uVignette, uGrain, uExposure, uAds, uHurt, uStatic, uDead, uBloom, uCompress;
varying vec2 vUv;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Wide-angle fisheye: the centre is magnified and the edges compressed, renormalised so the
// corners still land inside the frame. Straight lines near the edges bow outward like a bodycam lens.
vec2 fisheye(vec2 uv, float k) {
  vec2 c = uv - 0.5;
  float r2 = dot(c, c);
  return 0.5 + c * (1.0 + k * r2 + 0.3 * k * r2 * r2) / (1.0 + 0.5 * k + 0.075 * k);
}

vec3 sceneAt(vec2 uv, vec2 ca) {
  return vec3(texture2D(tScene, uv + ca).r, texture2D(tScene, uv).g, texture2D(tScene, uv - ca).b);
}

void main() {
  vec2 uv = fisheye(vUv, uBarrel * (1.0 - 0.5 * uAds));
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);

  // lateral chromatic aberration: nil in the middle, growing toward the corners
  vec2 ca = d * uCA * (0.03 + 3.4 * r2);

  // shutter motion blur while the camera turns (uTurnVel is the screen-space smear for this frame)
  vec3 col;
  if (dot(uTurnVel, uTurnVel) > 4e-6) {
    col = vec3(0.0);
    for (int i = 0; i < 8; i++) col += sceneAt(uv + uTurnVel * ((float(i) + 0.5) / 8.0 - 0.5), ca);
    col /= 8.0;
  } else {
    col = sceneAt(uv, ca);
  }

  // optical halation: tight glow + wide veil from the bright-pass chain
  col += (texture2D(tBloom, uv).rgb * 0.45 + texture2D(tBloomWide, uv).rgb * 0.75) * uBloom;

  // CMOS compression: in the shadows each 8x8 block is pulled toward its centre value (macro-blocking)
  vec2 cell = floor(gl_FragCoord.xy / 8.0);
  float l = dot(col, LUMA);
  float shadow = 1.0 - smoothstep(0.01, 0.14, l);
  float lb = dot(texture2D(tScene, (cell + 0.5) * 8.0 / uRes).rgb, LUMA);
  col = mix(col, col * clamp(lb / max(l, 1e-4), 0.7, 1.4), 0.16 * shadow * uCompress);
  col *= 1.0 + (hash12(cell) - 0.5) * 0.035 * shadow * uCompress;

  // natural optical vignette (cos^4-like falloff), applied to the light before the sensor response
  float rr = length(d) * 1.4142;
  col *= mix(1.0, 1.0 / pow(1.0 + 1.1 * rr * rr, 2.0), uVignette);

  // ACES filmic tone mapping (three.js chunk; exposure lives in renderer.toneMappingExposure), then display gamma
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  col = pow(clamp(gl_FragColor.rgb, 0.0, 1.0), vec3(1.0 / 2.2));

  // bodycam grade: desaturated, cold-neutral, slightly lifted blacks, mild contrast
  float lum = dot(col, LUMA);
  col = mix(vec3(lum), col, 0.6);
  col *= vec3(0.94, 1.01, 0.97); // cool-neutral green-gray balance: no pink or sepia cast
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
  col = col * 0.965 + 0.018;

  // fine high-ISO sensor grain: per-pixel, re-seeded every frame, strongest in the shadows and mids
  vec2 gp = gl_FragCoord.xy + fract(uTime * 9.17) * vec2(1187.0, 643.0);
  float n = hash12(gp) - 0.5;
  vec3 nc = vec3(hash12(gp + 17.3), hash12(gp + 41.7), hash12(gp + 73.1)) - 0.5;
  col += (vec3(n) + nc * 0.4) * uGrain * mix(1.0, 0.3, smoothstep(0.0, 0.85, lum));

  // damage pulse: drain colour, darken the edges
  col = mix(col, vec3(lum), 0.5 * uHurt); // taking a hit drains colour and darkens the edges; it never tints the frame
  col *= 1.0 - 0.45 * uHurt * smoothstep(0.1, 0.5, r2);
  // down: flatline static
  float line = hash12(vec2(floor(vUv.y * uRes.y / 3.0), floor(uTime * 60.0)));
  col = mix(col, vec3(line) * 0.7, uDead * 0.4);
  col += (hash12(vec2(floor(vUv.y * uRes.y / 2.0), floor(uTime * 90.0))) - 0.5) * uStatic;

  gl_FragColor = vec4(col, 1.0);
}`;

export class BodycamPass {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly uniforms: {
    tScene: { value: THREE.Texture | null };
    tBloom: { value: THREE.Texture | null };
    tBloomWide: { value: THREE.Texture | null };
    uRes: { value: THREE.Vector2 };
    uTurnVel: { value: THREE.Vector2 };
    uTime: { value: number };
    uBarrel: { value: number };
    uCA: { value: number };
    uVignette: { value: number };
    uGrain: { value: number };
    uExposure: { value: number };
    uAds: { value: number };
    uHurt: { value: number };
    uStatic: { value: number };
    uDead: { value: number };
    uBloom: { value: number };
    uCompress: { value: number };
  };
  private readonly quad: THREE.Mesh;
  private readonly final: THREE.ShaderMaterial;
  private readonly bright: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  private readonly halfA: THREE.WebGLRenderTarget;
  private readonly halfB: THREE.WebGLRenderTarget;
  private readonly quarterA: THREE.WebGLRenderTarget;
  private readonly quarterB: THREE.WebGLRenderTarget;

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.uniforms = {
      tScene: { value: null },
      tBloom: { value: null },
      tBloomWide: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uTurnVel: { value: new THREE.Vector2() },
      uTime: { value: 0 },
      uBarrel: { value: 0.38 },
      uCA: { value: 0.0045 },
      uVignette: { value: 0.85 },
      uGrain: { value: 0.075 },
      uExposure: { value: 1 },
      uAds: { value: 0 },
      uHurt: { value: 0 },
      uStatic: { value: 0.012 },
      uDead: { value: 0 },
      uBloom: { value: 0.35 },
      uCompress: { value: 1 },
    };
    const opts = { depthTest: false, depthWrite: false } as const;
    this.final = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, ...opts });
    this.bright = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: BRIGHT,
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uT0: { value: 1.3 }, uT1: { value: 3.2 } },
      ...opts,
    });
    this.blur = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BLUR, uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } }, ...opts });
    const target = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.halfA = target();
    this.halfB = target();
    this.quarterA = target();
    this.quarterB = target();
    this.quad = new THREE.Mesh(geo, this.final);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private blurInto(renderer: THREE.WebGLRenderer, a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget): void {
    const u = this.blur.uniforms;
    this.quad.material = this.blur;
    u.tSrc!.value = a.texture;
    u.uDir!.value.set(1 / a.width, 0);
    renderer.setRenderTarget(b);
    renderer.render(this.scene, this.camera);
    u.tSrc!.value = b.texture;
    u.uDir!.value.set(0, 1 / a.height);
    renderer.setRenderTarget(a);
    renderer.render(this.scene, this.camera);
  }

  render(renderer: THREE.WebGLRenderer, source: THREE.Texture, w: number, h: number): void {
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    const qw = Math.max(1, w >> 2);
    const qh = Math.max(1, h >> 2);
    if (this.halfA.width !== hw || this.halfA.height !== hh) {
      this.halfA.setSize(hw, hh);
      this.halfB.setSize(hw, hh);
      this.quarterA.setSize(qw, qh);
      this.quarterB.setSize(qw, qh);
    }
    // bloom chain: threshold + downsample, blur at half res, then again at quarter res for the wide veil
    const b = this.bright.uniforms;
    this.quad.material = this.bright;
    b.tSrc!.value = source;
    b.uTexel!.value.set(0.5 / w, 0.5 / h);
    b.uT0!.value = 1.3; // only real highlights bloom: a lit wall must not glow
    b.uT1!.value = 3.2;
    renderer.setRenderTarget(this.halfA);
    renderer.render(this.scene, this.camera);
    this.blurInto(renderer, this.halfA, this.halfB);
    b.tSrc!.value = this.halfA.texture;
    b.uTexel!.value.set(0.5 / hw, 0.5 / hh);
    b.uT0!.value = -1; // edge0 < edge1 and both below zero: smoothstep is 1, i.e. a plain copy
    b.uT1!.value = -0.5;
    renderer.setRenderTarget(this.quarterA);
    renderer.render(this.scene, this.camera);
    this.blurInto(renderer, this.quarterA, this.quarterB);

    this.uniforms.tScene.value = source;
    this.uniforms.tBloom.value = this.halfA.texture;
    this.uniforms.tBloomWide.value = this.quarterA.texture;
    this.uniforms.uRes.value.set(w, h);
    renderer.toneMappingExposure = this.uniforms.uExposure.value * 0.85; // calibrated against the previous Narkowicz fit
    this.quad.material = this.final;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}
