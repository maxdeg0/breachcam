// Soft additive "light shaft" cone, shared by the local weapon light and remote operators' lights.
// The apex sits at the origin and the cone opens toward -Z.
import * as THREE from 'three';

const VERT = /* glsl */ `
uniform float uLength;
varying float vAlong;
varying vec3 vN;
varying vec3 vV;
void main() {
  vAlong = clamp(-position.z / uLength, 0.0, 1.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlong;
varying vec3 vN;
varying vec3 vV;
void main() {
  // grazing faces (the silhouette of the shaft) fade out, so the cone has no hard edges
  float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.4);
  float along = pow(1.0 - vAlong, 1.7) * smoothstep(0.0, 0.05, vAlong);
  gl_FragColor = vec4(uColor * (edge * along * uOpacity), 1.0);
}`;

export function beamGeometry(length: number, angle: number, radial = 28): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(Math.tan(angle) * length, length, radial, 6, true);
  g.translate(0, -length / 2, 0);
  g.rotateX(Math.PI / 2);
  return g;
}

/** Additive, depth-tested but non-writing. Drive `uniforms.uOpacity.value` to fade the shaft. */
export function beamMaterial(length: number, color = 0xbcd0ff, opacity = 0.05): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uLength: { value: length }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}
