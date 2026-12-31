// Travelling between regions. Every region has a gateway (a stone ring with a swirling portal) near
// its front door; walking through it, pressing J or the globe button opens the atlas, where you pick a
// destination. Going somewhere reloads the page into that region's own world (?region=id), keeping the
// rest of the address (?as=, ?server=) so friends and test identities carry over.
import * as THREE from 'three';
import { REGIONS, REGION_ID, REGION, SPAWN } from './config.js';
import { RM } from './region.js';
import { buildMaterial } from './assets.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GROUPS = ['Home', 'Fantasy', 'Real world', 'Fictional'];

// the portal surface: a slow spiral of light in the region's colour, brighter toward the rim
function portalMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uCol: { value: new THREE.Color(color) } },
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uTime; uniform vec3 uCol; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p); if (r > 1.0) discard;
        float a = atan(p.y, p.x);
        float sw = n(vec2(a * 2.0 + r * 6.0 - uTime * 1.6, r * 4.0 - uTime * 0.7)) * 0.6 + n(vec2(a * 5.0 - uTime, r * 9.0)) * 0.4;
        float rim = smoothstep(0.6, 1.0, r);
        vec3 c = mix(uCol * 0.35, uCol * 1.8 + 0.25, sw * 0.7 + rim * 0.6);
        c += vec3(1.0) * pow(1.0 - r, 6.0) * 0.6;
        gl_FragColor = vec4(c, 0.55 + sw * 0.35 + rim * 0.1);
      }`,
  });
}

export class Travel {
  constructor(game) {
    this.g = game;
    this.gates = [];
    this.inside = false;
    this.buildAtlas();
    addEventListener('keydown', (e) => {
      if (e.code !== 'KeyJ' || e.ctrlKey || game.ui.isTyping() || !game.ready) return;
      this.toggle();
    });
  }

  // ---------------------------------------------------------------- the atlas
  buildAtlas() {
    const btn = document.createElement('button');
    btn.id = 'btn-travel';
    btn.title = 'Travel to another region (J)';
    btn.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17M12 3c-2.8 3-2.8 15 0 18M12 3c2.8 3 2.8 15 0 18"/></svg>';
    document.getElementById('btn-map').before(btn);
    btn.onclick = () => this.toggle();
    const m = document.createElement('section');
    m.id = 'atlas';
    m.className = 'modal';
    m.innerHTML = `<div class="dialog atlas-dialog"><div class="float-head"><h2>Where to?</h2><span class="muted">Each region is its own world with its own people and builds. Chat reaches everyone.</span><button data-close>&times;</button></div><div class="atlas-body"></div></div>`;
    document.getElementById('app').appendChild(m);
    m.querySelector('[data-close]').onclick = () => m.classList.remove('show');
    m.querySelector('.atlas-body').onclick = (e) => { const c = e.target.closest('[data-region]'); if (c) this.go(c.dataset.region); };
    this.modal = m;
  }

  toggle() { this.modal.classList.contains('show') ? this.modal.classList.remove('show') : this.open(); }

  open() {
    const body = this.modal.querySelector('.atlas-body');
    body.innerHTML = GROUPS.map((grp) => {
      const list = Object.entries(REGIONS).filter(([, r]) => r.group === grp);
      if (!list.length) return '';
      return `<h4>${esc(grp)}</h4><div class="atlas-grid">${list.map(([id, r]) => `
        <button class="atlas-card ${id === REGION_ID ? 'here' : ''}" data-region="${id}" style="--accent:${esc(r.accent || '#888')}">
          <span class="atlas-swatch"></span>
          <b>${esc(r.name)}</b>${id === REGION_ID ? '<i>You are here</i>' : ''}
          <span class="muted">${esc(r.blurb)}</span>
        </button>`).join('')}</div>`;
    }).join('');
    this.modal.classList.add('show');
  }

  // reload into another region (its own world): the gateway flash covers the jump
  go(id, opts = {}) {
    if (!REGIONS[id]) return;
    if (id === REGION_ID && !opts.force) { this.modal.classList.remove('show'); this.g.ui.toast(`You are already in ${REGION.name}`); return; }
    this.g.store.set('region', id);
    const q = new URLSearchParams(location.search);
    q.set('region', id);
    q.set('arrive', '1');
    document.body.classList.add('travelling');
    this.g.ui.toast(`Travelling to ${REGIONS[id].name}…`);
    this.g.sound && this.g.sound.ctx && this.g.sound.tone(220, 1.2, 0.06, 'sine', 0, 880);
    setTimeout(() => { location.search = q.toString(); }, opts.instant ? 0 : 650);
  }

  // ---------------------------------------------------------------- gateways in the world
  build() {
    const at = RM.gate || { x: SPAWN.x + 16, z: SPAWN.z + 4, ry: 0 };
    this.addGate(at.x, at.z, at.ry || 0, REGION.accent || '#46c2b4', 'Gateway: travel to another region', at.y);
  }

  // a 6 m stone ring on a stepped base, the swirl inside it; walking through opens the atlas.
  // fixedY puts it on something built (Sokovia's floating streets) instead of the ground
  addGate(x, z, ry, color, label, fixedY = null) {
    const g = this.g, t = g.terrain;
    const y = fixedY ?? t.heightAt(x, z);
    if (fixedY === null) t.applyOp({ k: 'level', x, z, r: 9, s: 1, y });
    const grp = new THREE.Group();
    const stone = buildMaterial('medieval2');
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.42, 14, 48), stone);
    ring.position.y = 3.75;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5, 0.35, 32), stone);
    base.position.y = 0.17;
    const step = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.7, 1.4), stone);
    step.position.y = 0.35;
    const runes = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.42, 0.9), new THREE.MeshStandardMaterial({ color: '#111', emissive: color, emissiveIntensity: 2.4 }));
      r.position.set(Math.cos(a) * 3.2, 3.75 + Math.sin(a) * 3.2, 0);
      r.rotation.z = a;
      runes.add(r);
    }
    const mat = portalMaterial(color);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.95, 48), mat);
    disc.position.y = 3.75;
    // (no light of its own: every extra light costs every surface a lighting pass)
    grp.add(ring, base, step, runes, disc);
    grp.traverse((o) => { if (o.isMesh && o !== disc) { o.castShadow = true; o.receiveShadow = true; } });
    grp.position.set(x, y, z);
    grp.rotation.y = ry;
    g.scene.add(grp);
    const gate = { grp, mat, x, y, z, ry, label, normal: new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry) };
    this.gates.push(gate);
    return gate;
  }

  update(dt) {
    const p = this.g.player.pos;
    let inside = false;
    for (const gt of this.gates) {
      gt.mat.uniforms.uTime.value += dt;
      // inside the disc: within its radius and within half a metre of its plane
      const dx = p.x - gt.x, dz = p.z - gt.z;
      const across = dx * gt.normal.x + dz * gt.normal.z;
      const along = Math.hypot(dx - gt.normal.x * across, dz - gt.normal.z * across);
      if (Math.abs(across) < 0.6 && along < 2.6 && p.y < gt.y + 6) inside = true;
    }
    if (inside && !this.inside && !this.g.vehicles.driving) { this.open(); this.g.sound && this.g.sound.ctx && this.g.sound.tone(330, 0.6, 0.05, 'sine', 0, 660); }
    this.inside = inside;
  }
}
