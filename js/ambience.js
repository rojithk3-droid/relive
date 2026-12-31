// The feel of where you are. Regions name their areas (kingdoms, districts, valleys) through
// RM.zoneAt(x, z); walking into a new one shows its title card, and its climate drives the weather odds, the light and fog, drifting particles (snow
// flurries, desert dust, fireflies, ash, blossom) and the sound bed (howling wind, city traffic, a market
// crowd, gulls, jungle). Everything here is local: nothing is sent over the network.
import * as THREE from 'three';
import { RM } from './region.js';
import { REGION } from './config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MOTES = { flurry: 1, dust: 2, fireflies: 3, ash: 4, petals: 5, embers: 6, spray: 7 };

export class Ambience {
  constructor(game) {
    this.g = game;
    this.zone = null;
    this.place = null;
    this.climate = {};
    this.timer = 0;
    this.mood = { cold: 0, warm: 0, fog: 0, tint: null, tintAmt: 0 };
    this.card = document.createElement('div');
    this.card.id = 'title-card';
    document.getElementById('app').appendChild(this.card);
    this.buildMotes();
  }

  // floating particles in a box that follows the camera; the kind decides colour, size and motion
  buildMotes() {
    const n = 1400, pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = Math.random(); pos[i * 3 + 1] = Math.random(); pos[i * 3 + 2] = Math.random(); seed[i] = Math.random(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.moteU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uKind: { value: 0 }, uAmount: { value: 0 }, uDay: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.moteU, transparent: true, depthWrite: false, blending: THREE.NormalBlending,
      vertexShader: `attribute float seed; uniform float uTime, uKind, uAmount; uniform vec3 uCam; varying float vA; varying float vS;
        void main() {
          vec3 box = vec3(40.0, 22.0, 40.0);
          vec3 p = position * box;
          float t = uTime;
          if (uKind == 1.0) { p.y -= t * (0.9 + seed * 0.8); p.x += sin(t * 0.7 + seed * 40.0) * 1.2 + t * 0.8; }           // flurry
          else if (uKind == 2.0) { p.x += t * (1.5 + seed); p.y += sin(t * 0.5 + seed * 30.0) * 0.8; }                        // dust
          else if (uKind == 3.0) { p += vec3(sin(t * 0.6 + seed * 50.0), sin(t * 0.9 + seed * 20.0) * 0.6, cos(t * 0.5 + seed * 70.0)) * 1.4; } // fireflies
          else if (uKind == 4.0) { p.y -= t * (0.25 + seed * 0.3); p.x += sin(t * 0.4 + seed * 9.0) * 0.8; }                // ash
          else if (uKind == 5.0) { p.y -= t * (0.6 + seed * 0.4); p.x += sin(t * 1.3 + seed * 12.0) * 1.6 + t * 0.6; }     // petals
          else if (uKind == 6.0) { p.y += t * (1.2 + seed * 1.5); p.x += sin(t * 2.0 + seed * 15.0) * 0.6; }                // embers
          else { p.y += sin(t * 0.8 + seed * 30.0) * 1.5; p.x += t * (2.0 + seed); }                                         // sea spray
          p = mod(p - uCam + box * 0.5, box) - box * 0.5 + uCam;
          vA = step(seed, uAmount) * (1.0 - smoothstep(12.0, 20.0, length(p.xz - uCam.xz)));
          vS = seed;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float sz = uKind == 3.0 ? 3.5 : uKind == 1.0 ? 2.6 : uKind == 5.0 ? 3.4 : uKind == 6.0 ? 2.2 : 1.6;
          gl_PointSize = clamp(sz * 28.0 / -mv.z, 1.0, 7.0);
        }`,
      fragmentShader: `uniform float uKind, uDay, uTime; varying float vA; varying float vS;
        void main() {
          vec2 d = gl_PointCoord - 0.5; float r = dot(d, d); if (r > 0.25 || vA < 0.01) discard;
          vec3 c = vec3(1.0); float a = 0.8;
          if (uKind == 1.0) { c = vec3(0.95, 0.97, 1.0) * mix(0.25, 1.0, uDay); }
          else if (uKind == 2.0) { c = vec3(0.86, 0.72, 0.52) * mix(0.2, 1.0, uDay); a = 0.35; }
          else if (uKind == 3.0) { c = vec3(0.85, 1.0, 0.35) * (1.6 + sin(uTime * 3.0 + vS * 40.0)); a = (1.0 - uDay) * 0.9; }
          else if (uKind == 4.0) { c = vec3(0.55) * mix(0.3, 1.0, uDay); a = 0.6; }
          else if (uKind == 5.0) { c = vec3(1.0, 0.72, 0.82) * mix(0.3, 1.0, uDay); }
          else if (uKind == 6.0) { c = vec3(1.0, 0.55, 0.15) * 2.2; a = 0.9; }
          else { c = vec3(0.9, 0.95, 1.0) * mix(0.3, 1.0, uDay); a = 0.3; }
          gl_FragColor = vec4(c, a * vA * (1.0 - r * 3.0));
        }`,
    });
    this.motes = new THREE.Points(geo, mat);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 4;
    this.motes.visible = false;
    this.g.scene.add(this.motes);
  }

  // big centred lettering when you cross into a new area, fading after a few seconds
  showCard(z) {
    const sigil = z.sigil ? `<img class="tc-sigil" src="${z.sigil}" alt="">` : '';
    this.card.innerHTML = `${sigil}<h1>${esc(z.name)}</h1>${z.sub ? `<h2>${esc(z.sub)}</h2>` : ''}${z.words ? `<p>“${esc(z.words)}”</p>` : ''}`;
    this.card.classList.remove('show'); void this.card.offsetWidth; this.card.classList.add('show');
    clearTimeout(this.cardT);
    this.cardT = setTimeout(() => this.card.classList.remove('show'), 5200);
  }

  update(dt) {
    const g = this.g, p = g.player.pos;
    this.timer -= dt;
    if (this.timer <= 0 && RM.zoneAt) {
      this.timer = 0.5;
      const z = RM.zoneAt(p.x, p.z, p.y) || null;
      if (z && (!this.zone || z.id !== this.zone.id)) {
        // the first card of a visit names the region too
        if (g.ready) this.showCard(this.zone ? z : { ...z, sub: z.sub || REGION.name });
      }
      this.zone = z;
      this.climate = (z && z.climate) || {};
      const place = z && z.place;
      if (place && place !== this.place && g.ready) g.ui.toast(place);
      this.place = place;
    }
    // ease the mood toward the zone's climate so borders blend
    const c = this.climate, m = this.mood, k = 1 - Math.exp(-dt * 0.6);
    m.cold += ((c.cold || 0) - m.cold) * k;
    m.warm += ((c.warm || 0) - m.warm) * k;
    m.fog += ((c.fog || 0) * 0.004 - m.fog) * k;
    m.tint = c.tint || null;
    m.tintAmt += ((c.tint ? c.tintAmt ?? 0.4 : 0) - m.tintAmt) * k;
    g.env.ambient = m;

    // particles: the zone's own kind, or snow/ember flurries implied by the climate
    const kind = (this.zone && this.zone.motes) || (c.cold > 0.5 ? 'flurry' : null);
    const u = this.moteU;
    u.uTime.value += dt;
    u.uCam.value.copy(g.camera.position);
    u.uDay.value = g.env.daylight;
    const want = kind ? (this.zone?.moteAmount ?? 0.5) : 0;
    u.uAmount.value += (want - u.uAmount.value) * Math.min(1, dt);
    if (kind) u.uKind.value = MOTES[kind] || 1;
    this.motes.visible = u.uAmount.value > 0.02;

    // sound beds
    const s = g.sound;
    if (s && s.ctx) {
      const snd = (this.zone && this.zone.sound) || {};
      s.beds(snd, dt);
    }
  }
}
