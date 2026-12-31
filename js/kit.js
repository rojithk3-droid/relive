// The landmark kit: what the regions build their castles, cities and monuments with. Almost everything
// is an ordinary world record (owner 'region') drawn through the instanced pools, so it costs a few draw
// calls, casts shadows, and can be walked on, climbed and bumped into like anything a player builds.
// On top of that: banners with house sigils that wave in the wind (one instanced mesh per sigil),
// flickering flames on torches and braziers (one point cloud), place labels, things to use with E, and
// statues posed from the avatar skeleton.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildMaterial, loadBody, textTexture } from './assets.js';
import { sigilTexture } from './sigils.js';
import { wind } from './trees.js';
import { findBone, aim } from './avatar.js';

const UP = new THREE.Vector3(0, 1, 0);

export class Kit {
  constructor(game, prefix = 'rg') {
    this.g = game;
    this.t = game.terrain;
    this.prefix = prefix;
    this.seq = 0;
    this.recs = [];
    this.banners = new Map();     // sigil key -> [matrix]
    this.flames = [];             // [x, y, z, size]
    this.labels = [];
    this.interactables = [];
    this.updaters = [];
    this.meshes = [];
  }

  id() { return `${this.prefix}:${this.seq++}`; }
  ground(x, z) { return this.t.heightAt(x, z); }

  // flatten a pad (every client does the same, so it needs no network)
  level(x, z, r, y = null) {
    const h = y ?? this.ground(x, z);
    this.t.applyOp({ k: 'level', x, z, r, s: 1, y: h });
    return h;
  }
  // flatten a rectangle (several overlapping pads)
  levelRect(x0, z0, x1, z1, y) {
    const r = 12;
    for (let z = z0; z <= z1 + 0.1; z += r * 1.2) for (let x = x0; x <= x1 + 0.1; x += r * 1.2) this.t.applyOp({ k: 'level', x, z, r, s: 1, y });
    return y;
  }
  // the lowest ground under a footprint: buildings sink to it so no corner floats
  minGround(x, z, rx, rz = rx) {
    let m = Infinity;
    for (const [dx, dz] of [[0, 0], [-rx, -rz], [rx, -rz], [-rx, rz], [rx, rz], [-rx, 0], [rx, 0], [0, -rz], [0, rz]]) m = Math.min(m, this.ground(x + dx, z + dz));
    return m;
  }

  // ---------------------------------------------------------------- raw records
  rec(t, x, y, z, o = {}) {
    const r = { id: o.id || this.id(), owner: 'region', t, x, y, z, ry: o.ry || 0 };
    if (o.s) r.s = o.s;
    if (o.m) r.m = o.m;
    if (o.c) r.c = o.c;
    if (o.sd !== undefined) r.sd = o.sd;
    this.recs.push(r);
    return r;
  }
  box(x, y, z, w, h, d, m = 'castle', ry = 0) { return this.rec('blk', x, y, z, { s: [w, h, d], m, ry }); }
  cyl(x, y, z, r, h, m = 'castle') { return this.rec('blk_cyl', x, y, z, { s: [r * 2, h, r * 2], m }); }
  taper(x, y, z, r, h, m = 'castle') { return this.rec('blk_taper', x, y, z, { s: [r * 2, h, r * 2], m }); }
  cone(x, y, z, r, h, m = 'roofslate') { return this.rec('blk_cone', x, y, z, { s: [r * 2, h, r * 2], m }); }
  spire(x, y, z, r, h, m = 'roofslate') { return this.rec('blk_spire', x, y, z, { s: [r * 2, h, r * 2], m }); }
  dome(x, y, z, r, m = 'marblewhite', hs = 1) { return this.rec('blk_dome', x, y, z, { s: [r * 2, r * 2 * hs, r * 2], m }); }
  onion(x, y, z, r, m = 'marblewhite') { return this.rec('blk_onion', x, y, z, { s: [r * 2, r * 2, r * 2], m }); }
  pyr(x, y, z, w, h, m = 'sandblocks', ry = 0, d = w) { return this.rec('blk_pyr', x, y, z, { s: [w, h, d], m, ry }); }
  gable(x, y, z, w, h, d, m = 'roofslate', ry = 0) { return this.rec('blk_gable', x, y, z, { s: [w, h, d], m, ry }); }
  ramp(x, y, z, w, h, d, m = 'castle', ry = 0) { return this.rec('blk_ramp', x, y, z, { s: [w, h, d], m, ry }); }
  arch(x, y, z, w, h, d, m = 'castle', ry = 0) { return this.rec('blk_arch', x, y, z, { s: [w, h, d], m, ry }); }
  tree(species, x, z, s = 1, y = null) { return this.rec('tree:' + species, x, y ?? this.ground(x, z) - 0.05, z, { s: [s, s, s], sd: (this.seq * 7) % 3, ry: (this.seq * 2.39) % 6.28 }); }
  model(id, x, y, z, ry = 0, s = 1) { return this.rec('m:' + id, x, y ?? this.ground(x, z), z, { ry, s: [s, s, s] }); }

  // ---------------------------------------------------------------- architecture
  // A curtain wall from a to b that follows the ground in steps, with a parapet on its `side` (+1 = the
  // right of a->b) and a walkable top. opts: { h, t, m, side, crenel, y }
  wall(ax, az, bx, bz, o = {}) {
    const h = o.h ?? 8, th = o.t ?? 2.4, m = o.m || 'castle', side = o.side ?? 1;
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / (o.seg || 10)));
    const ry = Math.atan2(-(bz - az), bx - ax);           // local +x along the wall
    const nx = -(bz - az) / len * side, nz = (bx - ax) / len * side; // outward normal (right of a->b for side 1)
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, tm = (t0 + t1) / 2;
      const x = ax + (bx - ax) * tm, z = az + (bz - az) * tm;
      const seg = len / n;
      const base = o.y ?? Math.min(this.ground(ax + (bx - ax) * t0, az + (bz - az) * t0), this.ground(ax + (bx - ax) * t1, az + (bz - az) * t1), this.ground(x, z)) - 1.5;
      const top = o.y !== undefined ? o.y + h : Math.max(this.ground(x, z), base + 1.5) + h;
      this.box(x, base, z, seg + 0.05, top - base, th, m, ry);
      if (o.crenel !== false) {
        const k = Math.max(1, Math.round(seg / 4));
        for (let j = 0; j < k; j++) {
          const tt = t0 + (t1 - t0) * (j + 0.5) / k;
          this.rec('blk_parapet', ax + (bx - ax) * tt + nx * (th / 2 - 0.3), top, az + (bz - az) * tt + nz * (th / 2 - 0.3), { s: [seg / k / 4, 1, 1], m, ry });
        }
      }
    }
    return { ry, len };
  }

  // a round tower with a crenellated crown (or a cone / spire roof) and slit windows
  tower(x, z, o = {}) {
    const r = o.r ?? 4, h = o.h ?? 18, m = o.m || 'castle';
    const y = o.y ?? this.minGround(x, z, r) - 1;
    const top = y + h + 1;
    if (o.taper) this.taper(x, y, z, r, h + 1, m); else this.cyl(x, y, z, r, h + 1, m);
    const roof = o.roof || 'crown';
    if (roof === 'crown') { this.cyl(x, top - 0.01, z, r + 0.35, 0.5, m); this.rec('blk_crown', x, top + 0.49, z, { s: [r + 0.25, 1.4, r + 0.25], m }); }
    else if (roof === 'cone') { this.cyl(x, top - 0.01, z, r + 0.3, 0.4, m); this.cone(x, top + 0.39, z, r + 0.7, o.roofH ?? r * 2.2, o.roofM || 'roofslate'); }
    else if (roof === 'spire') { this.spire(x, top, z, r * 0.9, o.roofH ?? r * 4, o.roofM || 'roofslate'); }
    else if (roof === 'dome') { this.dome(x, top, z, r, o.roofM || 'gold'); }
    else if (roof === 'onion') { this.onion(x, top, z, r * 0.95, o.roofM || 'marblewhite'); }
    if (o.windows !== false) for (let k = 0; k < (o.wrows ?? Math.floor(h / 6)); k++) for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + k * 0.6 + (o.wphase || 0.4);
      this.rec(o.wkind === 'arch' ? 'window_arch' : 'window_slit', x + Math.cos(a) * (r - 0.05), y + 4 + k * 6, z + Math.sin(a) * (r - 0.05), { m, ry: Math.PI / 2 - a });
    }
    return { top: roof === 'crown' ? top + 0.5 : top, y };
  }

  // a square keep: a block with a parapet all round (walkable roof), windows on every face
  keep(x, z, o = {}) {
    const w = o.w ?? 16, d = o.d ?? 12, h = o.h ?? 20, m = o.m || 'castle', ry = o.ry || 0;
    const y = o.y ?? this.minGround(x, z, Math.max(w, d) / 2) - 1;
    this.box(x, y, z, w, h + 1, d, m, ry);
    const top = y + h + 1;
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    if ((o.roof || 'crenel') === 'crenel') {
      for (const sd of [-1, 1]) {
        for (let i = 0; i < Math.round(w / 4); i++) { const lx = -w / 2 + 2 + i * 4, [px, pz] = at(lx, sd * (d / 2 - 0.3)); this.rec('blk_parapet', px, top, pz, { m, ry }); }
        for (let i = 0; i < Math.round(d / 4); i++) { const lz = -d / 2 + 2 + i * 4, [px, pz] = at(sd * (w / 2 - 0.3), lz); this.rec('blk_parapet', px, top, pz, { m, ry: ry + Math.PI / 2 }); }
      }
    } else if (o.roof === 'gable') {
      const [px, pz] = at(0, 0);
      this.gable(px, top, pz, w + 1, o.roofH ?? d * 0.6, d + 1, o.roofM || 'roofslate', ry);
    } else if (o.roof === 'hip') {
      this.pyr(x, top, z, w + 1, o.roofH ?? Math.min(w, d) * 0.5, o.roofM || 'roofslate', ry, d + 1);
    }
    if (o.windows !== false) this.windowsOn(x, z, y + 3, w, h - 3, d, ry, { m, kind: o.wkind || 'slit', gap: o.wgap || 5 });
    return { top, y };
  }

  // window openings across all four faces of a w x d box (local frame turned by ry), from y upward
  windowsOn(x, z, y, w, h, d, ry, o = {}) {
    const kind = o.kind === 'arch' ? 'window_arch' : 'window_slit', gap = o.gap || 5, m = o.m || 'castle';
    const c = Math.cos(ry), s = Math.sin(ry);
    const rows = Math.max(1, Math.floor(h / (o.rowGap || 6)));
    for (const [len, off, face] of [[w, d / 2, 0], [w, -d / 2, Math.PI], [d, w / 2, Math.PI / 2], [d, -w / 2, -Math.PI / 2]]) {
      const n = Math.max(1, Math.floor((len - 2) / gap));
      for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) {
        const along = -((n - 1) * gap) / 2 + i * gap;
        let lx, lz;
        if (face === 0 || face === Math.PI) { lx = along; lz = off; } else { lx = off; lz = along; }
        const px = x + lx * c + lz * s, pz = z - lx * s + lz * c;
        this.rec(kind, px, y + r * (o.rowGap || 6), pz, { m, ry: ry + face });
      }
    }
  }

  // a timbered or stone house: walls, a gable roof, a door and a few lit windows
  house(x, z, o = {}) {
    const w = o.w ?? 8, d = o.d ?? 6, h = o.h ?? 4, ry = o.ry || 0;
    const y = o.y ?? this.minGround(x, z, Math.max(w, d) / 2) - 0.3;
    this.box(x, y, z, w, h + 0.3, d, o.m || 'plasterstone', ry);
    this.gable(x, y + h + 0.3, z, w + 0.6, o.roofH ?? d * 0.55, d + 0.8, o.roofM || 'roofslate', ry);
    const c = Math.cos(ry), s = Math.sin(ry);
    // the door on the front (+z) face, windows either side
    this.box(x + (d / 2 + 0.02) * s, y + 0.3, z + (d / 2 + 0.02) * c, 1.1, 2.1, 0.12, 'wooddark', ry);
    for (const lx of [-w / 4 - 0.5, w / 4 + 0.5]) this.rec('window_slit', x + lx * c + (d / 2) * s, y + 1.1, z - lx * s + (d / 2) * c, { m: o.m || 'plasterstone', ry, s: [1.4, 0.8, 1] });
    return { y, top: y + h };
  }

  // A hall you can walk into: a floor, four walls with a doorway in the front (local +z), a flat or gable
  // roof, windows down the sides and torches inside. Returns { y, top, at(lx, lz) -> [x, z] }.
  room(x, z, w, d, h, o = {}) {
    const ry = o.ry || 0, m = o.m || 'castle', t = o.t ?? 0.8, dw = o.door ?? 3.2, dh = Math.min(h - 1, o.doorH ?? 4.2);
    const y = o.y ?? this.minGround(x, z, Math.max(w, d) / 2);
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const B = (lx, ly, lz, bw, bh, bd, mm = m) => { const [px, pz] = at(lx, lz); return this.box(px, y + ly, pz, bw, bh, bd, mm, ry); };
    B(0, -1.5, 0, w, 1.8, d, o.floorM || 'stonebrick');
    B(0, 0, -d / 2 + t / 2, w, h, t);
    B(-w / 2 + t / 2, 0, 0, t, h, d);
    B(w / 2 - t / 2, 0, 0, t, h, d);
    const side = (w - dw) / 2;
    B(-w / 2 + side / 2, 0, d / 2 - t / 2, side, h, t);
    B(w / 2 - side / 2, 0, d / 2 - t / 2, side, h, t);
    B(0, dh, d / 2 - t / 2, dw + 0.02, h - dh, t);
    if (o.roof === 'gable') { const [px, pz] = at(0, 0); this.box(px, y + h, pz, w + 0.4, 0.4, d + 0.4, m, ry); this.gable(px, y + h + 0.4, pz, d + 0.8, o.roofH ?? w * 0.45, w + 0.8, o.roofM || 'roofslate', ry + Math.PI / 2); }
    else B(0, h, 0, w + 0.4, 0.6, d + 0.4, o.roofM || m);
    // torches down both long walls, arched windows outside them
    const n = Math.max(1, Math.floor(d / 9));
    for (let i = 0; i < n; i++) {
      const lz = -d / 2 + (i + 0.5) * (d / n);
      for (const sd of [-1, 1]) {
        const [px, pz] = at(sd * (w / 2 - t - 0.25), lz);
        if (o.torches !== false) this.torch(px, y + 2.2, pz);
        const [wx, wz] = at(sd * (w / 2 + 0.02), lz);
        if (o.windows !== false && h > 5) this.rec('window_arch', wx, y + 2.6, wz, { m, ry: ry + sd * Math.PI / 2 });
      }
    }
    return { y, top: y + h + (o.roof === 'gable' ? 0.4 : 0.6), at };
  }

  // a ring of walls with towers at the corners and a gatehouse facing `gate` (radians, 0 = +x)
  ring(cx, cz, R, o = {}) {
    const n = o.n || 8, h = o.h ?? 10, m = o.m || 'castle', gate = o.gate ?? Math.PI / 2;
    const pts = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + (o.rot || 0); pts.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R, a]); }
    let gateSeg = -1, best = 9;
    for (let i = 0; i < n; i++) {
      const a = (pts[i][2] + pts[(i + 1) % n][2] + (i === n - 1 ? Math.PI * 2 : 0)) / 2;
      const dd = Math.abs(Math.atan2(Math.sin(a - gate), Math.cos(a - gate)));
      if (dd < best) { best = dd; gateSeg = i; }
    }
    const out = { gate: null };
    for (let i = 0; i < n; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
      if (i === gateSeg && o.gate !== false) {
        // split this side around a gatehouse in the middle
        const mx = (ax + bx) / 2, mz = (az + bz) / 2, len = Math.hypot(bx - ax, bz - az), gw = o.gateW ?? 7;
        const ux = (bx - ax) / len, uz = (bz - az) / len;
        this.wall(ax, az, mx - ux * gw, mz - uz * gw, { h, m, t: o.t, side: -1 });
        this.wall(mx + ux * gw, mz + uz * gw, bx, bz, { h, m, t: o.t, side: -1 });
        out.gate = this.gatehouse(mx, mz, Math.atan2(-uz, ux), { h: h + 4, m, w: gw * 2 });
      } else this.wall(ax, az, bx, bz, { h, m, t: o.t, side: -1 });
      if (o.towers !== false) this.tower(ax, az, { r: o.towerR ?? 4.5, h: h + (o.towerExtra ?? 6), m, roof: o.towerRoof || 'crown', roofM: o.towerRoofM });
    }
    return out;
  }

  // a gatehouse: two square towers, an arch between them and a portcullis; ry: local +x along the wall
  gatehouse(x, z, ry, o = {}) {
    const h = o.h ?? 14, m = o.m || 'castle', w = o.w ?? 14, d = o.d ?? 8;
    const c = Math.cos(ry), s = Math.sin(ry);
    const y = this.minGround(x, z, w / 2) - 1;
    for (const sd of [-1, 1]) {
      const lx = sd * (w / 2 - 2.5);
      this.keep(x + lx * c, z - lx * s, { w: 5, d, h, m, ry, y, windows: false });
    }
    this.arch(x, y, z, w - 10 + 0.02, h * 0.75, d, m, ry);
    // the portcullis, half raised
    this.box(x, y + h * 0.45, z, w - 10, h * 0.2, 0.25, 'iron', ry);
    this.banner(x + (d / 2 + 0.2) * s, y + h * 0.72, z + (d / 2 + 0.2) * c, o.sigil, ry, 2.2, 3.4);
    this.torch(x + (w / 2 - 4.8) * c + (d / 2 + 0.3) * s, y + 3, z - (w / 2 - 4.8) * s + (d / 2 + 0.3) * c);
    this.torch(x - (w / 2 - 4.8) * c + (d / 2 + 0.3) * s, y + 3, z + (w / 2 - 4.8) * s + (d / 2 + 0.3) * c);
    return { x, z, y, ry };
  }

  // stone steps up to a wall walk (a ramp block rising along ry's +z)
  steps(x, z, y0, y1, ry, w = 2.5) { const h = y1 - y0; return this.ramp(x, y0, z, w, h, h * 1.6, 'castle', ry); }

  // ---------------------------------------------------------------- dressing
  // a banner hanging from (x, y, z) with its face toward ry (0 = facing +z); key = house sigil
  banner(x, y, z, key, ry = 0, w = 2.4, h = 3.6) {
    if (!key) return;
    if (!this.banners.has(key)) this.banners.set(key, []);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, ry), new THREE.Vector3(w, h, 1));
    this.banners.get(key).push(m);
  }
  // a tall pole with a banner from its crossbar
  flag(x, z, key, o = {}) {
    const y = o.y ?? this.ground(x, z), h = o.h ?? 9;
    this.cyl(x, y, z, 0.12, h, 'iron');
    this.box(x, y + h - 0.2, z, 0.1, 0.1, 2.8, 'iron', (o.ry || 0) + Math.PI / 2);
    this.banner(x, y + h - 0.25, z, key, (o.ry || 0), 2.4, 3.8);
  }
  torch(x, y, z) { this.rec('torch', x, y, z); this.flames.push([x, y + 1.0, z, 0.55]); }
  brazier(x, z, y = null) { const yy = y ?? this.ground(x, z); this.rec('brazier', x, yy, z); this.flames.push([x, yy + 1.6, z, 1.3]); }
  fire(x, y, z, size = 2) { this.flames.push([x, y, z, size]); }

  label(text, x, y, z, dist = 140, cls = 'place-label') {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    const o = new CSS2DObject(el);
    o.position.set(x, y, z);
    o.userData.dist = dist;
    this.g.scene.add(o);
    this.labels.push(o);
    return o;
  }
  // an engraved stone or wooden sign facing ry
  sign(x, z, lines, o = {}) {
    const y = o.y ?? this.ground(x, z);
    const tex = textTexture(lines, { w: 768, h: 288, size: o.size || 54, bg: o.bg || '#4a3b2b', fg: o.fg || '#f1e6cc' });
    const grp = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(o.w || 3.2, (o.w || 3.2) * 0.375), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
    face.position.set(0, 1.45, 0.11);
    const slab = new THREE.Mesh(new THREE.BoxGeometry((o.w || 3.2) + 0.2, (o.w || 3.2) * 0.375 + 0.2, 0.2), buildMaterial(o.m || 'medieval2'));
    slab.position.y = 1.45;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.0, 0.3), buildMaterial(o.m || 'medieval2'));
    post.position.y = 0.5;
    grp.add(face, slab, post);
    grp.position.set(x, y, z); grp.rotation.y = o.ry || 0;
    grp.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    this.g.scene.add(grp);
    this.meshes.push(grp);
    this.track(grp, 160);
    return grp;
  }

  // something to do with E: { pos: [x, y, z], label, use(game), reach }
  interact(o) { const ia = { kind: 'custom', reach: 2.6, ...o, pos: new THREE.Vector3(...o.pos) }; this.interactables.push(ia); return ia; }
  onUpdate(fn) { this.updaters.push(fn); }
  add(obj, shadows = true, range = 650) {
    obj.traverse((m) => { if (m.isMesh) { m.castShadow = shadows; m.receiveShadow = true; } });
    this.g.scene.add(obj);
    this.meshes.push(obj);
    this.track(obj, range);
    return obj;
  }
  // hide a one-off object (a ship, a creature, a statue) once the camera is further than `range` away:
  // past that the haze has nearly swallowed it anyway, and every visible part is a draw call
  track(obj, range = 650) { (this.tracked ||= []).push({ obj, r2: range * range }); return obj; }

  // A statue posed from the avatar skeleton, in stone, bronze or gold. pose: 'stand', 'sword' (blade raised
  // high), 'stride' (legs wide, for the Titan of Braavos), 'arms' (the open-armed T of a redeemer), 'king'
  // (sitting), 'point'. Loads asynchronously; nothing waits for it.
  statue(x, y, z, o = {}) {
    const scale = o.scale ?? 4;
    loadBody(o.body || 'soldier').then((src) => {
      if (!src) return;
      const model = SkeletonUtils.clone(src.scene);
      model.rotation.y = src.def.yaw;
      // the explorer body carries an army visor: a statue doesn't need it
      model.traverse((mm) => { if (mm.isMesh && /visor/i.test(mm.name)) mm.visible = false; });
      let mat = o.material || buildMaterial(o.m || 'medieval2');
      if (o.color) { mat = mat.clone(); mat.color.set(o.color); }
      model.traverse((mm) => { if (mm.isMesh) { mm.material = mat; mm.castShadow = true; mm.receiveShadow = true; mm.frustumCulled = false; } });
      const holder = new THREE.Group();
      holder.add(model);
      holder.position.set(x, y, z);
      holder.rotation.y = o.ry || 0;
      holder.scale.setScalar(scale);
      this.g.scene.add(holder);
      holder.updateMatrixWorld(true);
      const B = {};
      for (const n of ['Hips', 'Spine', 'Head', 'RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftUpLeg', 'LeftLeg', 'LeftFoot']) B[n] = findBone(model, n);
      const h = o.ry || 0;
      const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(UP, h), right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
      const down = new THREE.Vector3(0, -1, 0);
      const pose = o.pose || 'stand';
      if (pose !== 'arms') {
        aim(B.RightArm, B.RightForeArm, down.clone().addScaledVector(right, 0.15), 1); aim(B.LeftArm, B.LeftForeArm, down.clone().addScaledVector(right, -0.15), 1);
        aim(B.RightForeArm, B.RightHand, down.clone().addScaledVector(fwd, 0.1), 1); aim(B.LeftForeArm, B.LeftHand, down.clone().addScaledVector(fwd, 0.1), 1);
      }
      if (pose === 'sword' || pose === 'stride') {
        aim(B.RightArm, B.RightForeArm, UP.clone().addScaledVector(right, 0.35).addScaledVector(fwd, 0.25), 1);
        aim(B.RightForeArm, B.RightHand, UP.clone().addScaledVector(fwd, 0.15), 1);
      }
      if (pose === 'stride') {
        aim(B.RightUpLeg, B.RightLeg, down.clone().addScaledVector(right, 0.55), 1); aim(B.LeftUpLeg, B.LeftLeg, down.clone().addScaledVector(right, -0.55), 1);
        aim(B.RightLeg, B.RightFoot, down.clone().addScaledVector(right, 0.5), 1); aim(B.LeftLeg, B.LeftFoot, down.clone().addScaledVector(right, -0.5), 1);
        aim(B.LeftArm, B.LeftForeArm, down.clone().addScaledVector(right, -0.4).addScaledVector(fwd, 0.4), 1);
      }
      if (pose === 'point') { aim(B.RightArm, B.RightForeArm, fwd.clone().addScaledVector(UP, 0.3), 1); aim(B.RightForeArm, B.RightHand, fwd.clone().addScaledVector(UP, 0.3), 1); }
      if (pose === 'king') {
        for (const sd of ['Left', 'Right']) { aim(B[sd + 'UpLeg'], B[sd + 'Leg'], fwd.clone().addScaledVector(down, 0.1), 1); aim(B[sd + 'Leg'], B[sd + 'Foot'], down, 1); }
        model.position.y = -0.48;
      }
      // a sword in the raised hand
      if (o.sword) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.1, 0.012), mat);
        const hand = B.RightHand;
        hand.updateWorldMatrix(true, false);
        const wp = hand.getWorldPosition(new THREE.Vector3());
        blade.position.copy(holder.worldToLocal(wp)).add(new THREE.Vector3(0, 0.55, 0));
        holder.add(blade);
      }
      // the pose stays: nothing animates this skeleton again
      model.updateMatrixWorld(true);
      this.meshes.push(holder);
      this.track(holder, Math.max(300, scale * 45));
    });
  }

  // ---------------------------------------------------------------- done
  finish() {
    const g = this.g;
    for (const r of this.recs) g.objects.set(r);
    // banners: one instanced cloth mesh per sigil, swaying from its top edge
    for (const [key, list] of this.banners) {
      const geo = new THREE.PlaneGeometry(1, 1, 3, 8);
      geo.translate(0, -0.5, 0.02);
      const tex = sigilTexture(key);
      const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9, alphaTest: 0.5 });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uWindTime = wind.uWindTime; sh.uniforms.uWind = wind.uWind;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWindTime; uniform float uWind;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            float hang = -position.y;
            float ph = instanceMatrix[3].x * 0.3 + instanceMatrix[3].z * 0.17;
            transformed.z += sin(uWindTime * 2.2 + hang * 3.0 + ph) * 0.09 * hang * (0.5 + uWind * 0.4);
            transformed.x += sin(uWindTime * 1.3 + hang * 2.0 + ph) * 0.03 * hang;`);
      };
      mat.customProgramCacheKey = () => 'banner';
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.5 });
      g.scene.add(mesh);
      this.meshes.push(mesh);
    }
    if (this.flames.length) this.buildFlames();
    const labels = this.labels, ups = this.updaters;
    let lodT = 0;
    const wp = new THREE.Vector3();
    return {
      interactables: this.interactables,
      update: (dt) => {
        const cam = g.camera.position;
        for (const l of labels) l.visible = l.position.distanceToSquared(cam) < l.userData.dist * l.userData.dist;
        if ((lodT -= dt) <= 0) { lodT = 0.4; for (const t of this.tracked || []) { t.obj.getWorldPosition(wp); t.obj.visible = wp.distanceToSquared(cam) < t.r2; } }
        if (this.flameU) { this.flameU.uTime.value += dt; }
        for (const f of ups) f(dt);
      },
    };
  }

  // every flame in the region as one point cloud: each point is a flickering teardrop of fire
  buildFlames() {
    const n = this.flames.length, pos = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n);
    this.flames.forEach(([x, y, z, s], i) => { pos.set([x, y, z], i * 3); size[i] = s; seed[i] = Math.random(); });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.flameU = { uTime: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.flameU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float size; attribute float seed; uniform float uTime; varying float vSeed;
        void main(){ vSeed = seed; vec4 mv = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(size * (420.0 + sin(uTime * 13.0 + seed * 40.0) * 50.0) / -mv.z, 0.0, 160.0); }`,
      fragmentShader: `uniform float uTime; varying float vSeed;
        void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; p.y = -p.y;
          float sway = sin(uTime * 7.0 + vSeed * 30.0 + p.y * 3.0) * 0.12 * (p.y + 1.0);
          float w = (1.0 - (p.y + 1.0) * 0.5) * 0.75; float d = abs(p.x - sway) / max(w, 0.01);
          float body = (1.0 - smoothstep(0.55, 1.0, d)) * smoothstep(-1.0, -0.6, p.y) * (1.0 - smoothstep(0.4, 1.0, p.y));
          if (body < 0.02) discard;
          vec3 c = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.85, 0.45), (1.0 - d) * (1.0 - (p.y + 1.0) * 0.5));
          gl_FragColor = vec4(c * 1.8, body * 0.9); }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    this.g.scene.add(pts);
    this.meshes.push(pts);
  }
}
