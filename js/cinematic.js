// The "cinematic" layer: height haze (aerial perspective), an HDRI sky for reflections, ray-marched
// clouds and campfire smoke, a colour grade, and camera motion blur. Every preset gets the look (haze,
// blue sky, HDRI light, clouds, smoke, grade); Low and Medium use flat clouds and fewer smoke steps, and
// only High and Ultra pay for ray-marched clouds and motion blur.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

export const isCine = (name) => name === 'high' || name === 'ultra';

// ------------------------------------------------------------------ haze
// Replaces three's flat exponential fog, before any material compiles: air is thicker near sea level and
// thinner on the peaks, and far things shift a little toward blue, as scattered daylight does.
export function installHaze() {
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth; varying float vFogY;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vFogDepth = -mvPosition.z; vFogY = cameraPosition.y + dot(viewMatrix[1].xyz, mvPosition.xyz);\n#endif';
  C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth; varying float vFogY;');
  C.fog_fragment = `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogThin = mix(1.25, 0.45, smoothstep(0.0, 140.0, vFogY));
    float fogD = fogDensity * fogThin * vFogDepth;
    float fogFactor = 1.0 - exp(-fogD * fogD);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  vec3 haze = fogColor * mix(vec3(0.82, 0.92, 1.1), vec3(1.0), fogFactor);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, fogFactor);
#endif`;
}

// ------------------------------------------------------------------ colour grade
// Built into the tone mapping itself, so it costs next to nothing and works on every preset, including
// Low, which draws straight to the screen with no post-processing passes.
export function installGrade() {
  const C = THREE.ShaderChunk, src = C.tonemapping_pars_fragment;
  const out = src.replace(/color = ACESOutputMat \* color;[\s\S]*?return saturate\( color \);/, `color = pow(saturate(ACESOutputMat * color), vec3(0.4545));
    float gl = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = max(mix(vec3(gl), color, 1.16), 0.0);
    color = mix(color, color * color * (3.0 - 2.0 * color), 0.4);
    color *= mix(vec3(0.95, 0.99, 1.06), vec3(1.03, 1.0, 0.97), smoothstep(0.1, 0.8, gl));
    return pow(saturate(color), vec3(2.2));`);
  if (out === src) console.warn('colour grade not installed: tone mapping code changed');
  C.tonemapping_pars_fragment = out;
}

// ------------------------------------------------------------------ HDRI sky (photographed, CC0, Poly Haven)
const HDRI = { day: 'kloofendal_48d_partly_cloudy_puresky', gold: 'belfast_sunset_puresky' };
export class HdriSky {
  constructor(renderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.maps = {};
    this.asked = false;
  }
  load() {
    if (this.asked) return;
    this.asked = true;
    for (const [key, id] of Object.entries(HDRI)) {
      new RGBELoader().load(`https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/${id}_1k.hdr`, (t) => {
        t.mapping = THREE.EquirectangularReflectionMapping;
        this.maps[key] = this.pmrem.fromEquirectangular(t).texture;
        t.dispose();
      }, undefined, () => console.warn('HDRI unavailable, keeping the generated sky:', id));
    }
  }
  // the photo that suits this hour, or null (night, heavy weather, not downloaded)
  pick(elev, gloom) {
    if (elev < 0.02 || gloom > 0.35) return null;
    return (elev < 0.28 ? this.maps.gold : this.maps.day) || null;
  }
}

// ------------------------------------------------------------------ 3D noise shared by clouds and smoke
const NOISE3 = `
float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm3(vec3 p){ return 0.55*n3(p) + 0.28*n3(p*2.07+11.0) + 0.14*n3(p*4.13+23.0); }`;

// ------------------------------------------------------------------ volumetric clouds
// Same uniforms as the flat cloud deck, so weather and time of day drive it unchanged.
export function volumetricCloudMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `
      uniform float uTime, uCover, uDay; uniform vec3 uSun, uSunCol, uShade; varying vec3 vW;
      ${NOISE3}
      float density(vec3 p){
        float y = (p.y - 650.0) / 280.0;
        if (y < 0.0 || y > 1.0) return 0.0;
        vec3 q = p * 0.0032 + vec3(uTime * 0.02, 0.0, uTime * 0.008);
        float base = fbm3(q);
        float shape = smoothstep(0.0, 0.18, y) * smoothstep(1.0, 0.45, y);
        return clamp((base * (0.75 + 0.25 * shape) - (0.27 + uCover * 0.55)) * 5.0 * shape, 0.0, 1.0);
      }
      void main(){
        vec3 d = normalize(vW - cameraPosition);
        if (d.y < 0.02) discard;
        float t0 = max((650.0 - cameraPosition.y) / d.y, 0.0), t1 = min((930.0 - cameraPosition.y) / d.y, t0 + 1400.0);
        if (t1 <= t0) discard;
        float stepLen = (t1 - t0) / 20.0;
        float t = t0 + stepLen * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        float alpha = 0.0; vec3 col = vec3(0.0);
        for (int i = 0; i < 20; i++) {
          vec3 p = cameraPosition + d * t;
          float dens = density(p);
          if (dens > 0.01) {
            float toSun = density(p + uSun * 45.0) + density(p + uSun * 110.0);
            float lit = exp(-toSun * 1.4);
            vec3 c = mix(uShade, uSunCol, lit) + uSunCol * pow(max(dot(d, uSun), 0.0), 8.0) * 0.5 * lit;
            float a = 1.0 - exp(-dens * stepLen * 0.022);
            col += (1.0 - alpha) * a * c * mix(0.05, 1.0, uDay);
            alpha += (1.0 - alpha) * a;
            if (alpha > 0.96) break;
          }
          t += stepLen;
        }
        float fade = smoothstep(0.02, 0.16, d.y);
        if (alpha * fade < 0.004) discard;
        gl_FragColor = vec4(col / max(alpha, 0.001), alpha * fade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
      }`,
  });
}

// ------------------------------------------------------------------ volumetric smoke
// A column of smoke ray-marched inside a box: it rises, billows, spreads and leans with the wind.
export class Smoke {
  constructor(scene, x, y, z, height = 16, radius = 3.2, steps = 24) {
    this.u = { uTime: { value: 0 }, uDay: { value: 1 }, uMin: { value: new THREE.Vector3(x - radius * 2, y, z - radius * 2) }, uMax: { value: new THREE.Vector3(x + radius * 2, y + height, z + radius * 2) }, uBase: { value: new THREE.Vector3(x, y, z) }, uH: { value: height }, uR: { value: radius } };
    const geo = new THREE.BoxGeometry(radius * 4, height, radius * 4);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.BackSide, defines: { STEPS: steps },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `
        uniform float uTime, uDay, uH, uR; uniform vec3 uMin, uMax, uBase; varying vec3 vW;
        ${NOISE3}
        void main(){
          vec3 d = normalize(vW - cameraPosition), inv = 1.0 / d;
          vec3 a = (uMin - cameraPosition) * inv, b = (uMax - cameraPosition) * inv;
          vec3 lo = min(a, b), hi = max(a, b);
          float t0 = max(max(max(lo.x, lo.y), lo.z), 0.0), t1 = min(min(hi.x, hi.y), hi.z);
          if (t1 <= t0) discard;
          float s = (t1 - t0) / float(STEPS), t = t0 + s * 0.5, alpha = 0.0, light = 0.0;
          for (int i = 0; i < STEPS; i++) {
            vec3 p = cameraPosition + d * t - uBase;
            float y = p.y / uH;
            p.x -= y * y * uR * 0.9;
            float r = length(p.xz) / (uR * (0.3 + y * 1.1));
            float dens = max(0.0, fbm3(p * 0.75 - vec3(0.0, uTime * 1.3, 0.0)) * 2.6 - 0.62 - r * r * 0.6) * (1.0 - y * y) * smoothstep(0.0, 0.05, y);
            float k = 1.0 - exp(-dens * s * 1.5);
            light += (1.0 - alpha) * k * mix(0.16, 0.5, y);
            alpha += (1.0 - alpha) * k;
            t += s;
          }
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(vec3(light / alpha) * mix(0.15, 1.0, uDay), alpha * 0.85);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.set(x, y + height / 2, z);
    this.mesh.renderOrder = 2;
    // the campfire it rises from: a ring of stones, crossed logs and glowing embers
    this.group = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: '#77726a', roughness: 0.95 }), log = new THREE.MeshStandardMaterial({ color: '#3b2a1e', roughness: 1 });
    const ember = new THREE.MeshStandardMaterial({ color: '#2a0d04', emissive: '#ff5a14', emissiveIntensity: 3 });
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.19 + (i % 3) * 0.03), stone); m.position.set(Math.cos(a) * 0.85, 0.08, Math.sin(a) * 0.85); m.rotation.set(i, i * 2, 0); m.castShadow = true; this.group.add(m); }
    for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.2, 8), log); m.position.y = 0.22; m.rotation.set(1.25, i * Math.PI / 4, 0, 'YXZ'); m.castShadow = true; this.group.add(m); }
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 6), ember); e.scale.y = 0.25; e.position.y = 0.06; this.group.add(e);
    this.group.position.set(x, y, z);
    scene.add(this.mesh, this.group);
  }
  setSteps(n) { const m = this.mesh.material; if (m.defines.STEPS !== n) { m.defines.STEPS = n; m.needsUpdate = true; } }
  update(dt, daylight) { this.u.uTime.value += dt; this.u.uDay.value = daylight; }
}

// ------------------------------------------------------------------ motion blur + vignette
// Works on the final picture. The blur follows the camera's turn since the last frame (how far the middle
// of the view moved on screen), so a still camera stays perfectly sharp.
export class FilmPass extends ShaderPass {
  constructor(camera) {
    super({
      uniforms: { tDiffuse: { value: null }, uBlur: { value: new THREE.Vector2() } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        uniform sampler2D tDiffuse; uniform vec2 uBlur; varying vec2 vUv;
        void main(){
          vec3 c = vec3(0.0);
          for (int i = 0; i < 8; i++) c += texture2D(tDiffuse, vUv + uBlur * (float(i) / 7.0 - 0.5)).rgb;
          c /= 8.0;
          vec2 q = vUv - 0.5;
          c *= 1.0 - dot(q, q) * 0.28;                                      // soft vignette
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.camera = camera;
    this.prev = new THREE.Quaternion().copy(camera.quaternion);
    this.v = new THREE.Vector3();
  }
  render(renderer, writeBuffer, readBuffer, dt, mask) {
    // where the point that was straight ahead last frame sits now
    this.v.set(0, 0, -1).applyQuaternion(this.prev).applyQuaternion(this.camera.quaternion.clone().invert());
    const b = this.uniforms.uBlur.value;
    if (this.v.z < -0.5) {
      const f = 0.5 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      // half the frame's movement, like a film camera's 180 degree shutter, and never a long smear
      b.set((this.v.x / -this.v.z) * f / this.camera.aspect * 0.5, (this.v.y / -this.v.z) * f * 0.5).clampLength(0, 0.035);
    } else b.set(0, 0);
    this.prev.copy(this.camera.quaternion);
    super.render(renderer, writeBuffer, readBuffer, dt, mask);
  }
}
