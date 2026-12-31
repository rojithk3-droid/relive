// Costumes and clothes: turn the mannequin into anyone. Four parts:
//  1. Body parts come from the skin weights (head, neck, torso, hips, upper arm, forearm, hand, thigh,
//     shin, foot, plus how far down the limb), so a look colours them: skin, mask, shirt, sleeves,
//     gloves, trousers, boots, belt, trunks. Patterns (web, armour panels, muscle lines, magma cracks,
//     crystal facets, a suit and tie, chainmail, scales, fur...) are drawn procedurally.
//  2. A painter: each look can paint its costume's detail (a front view, a back view, a face, glowing
//     bits) on canvases projected onto the body, and every unmasked head gets a face.
//  3. Builds: the mannequin is reshaped per character.
//  4. Gear: procedural meshes mounted on the bones so they move with every animation: capes, cowls,
//     helmets, hair and beards, crowns, shields, hammers, swords, claws, a gauntlet, wings, cloaks...
// Everything is described by a plain "look" object in heroes.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PATTERNS = { none: 0, web: 1, panels: 2, abs: 3, crack: 4, crystal: 5, suit: 6, plate: 7, chain: 8, scales: 9, fur: 10, stripes: 11, stars: 12, robe: 13, bandage: 14, rock: 15 };
const col = (c, d) => new THREE.Color(c ?? d);

// ------------------------------------------------------------------ emblems (chest symbols)
const emblemCache = new Map();
export function emblemTexture() { return null; }

// hand toward +x, arms out in a T. Landmarks are where gear is fitted (heads, hands, shoulders).
export const LANDMARKS = {
  man: { head: { cy: 1.69, cz: 0.005, rx: 0.093, ry: 0.142, rz: 0.118 }, hand: 0.8, wrist: 0.74, shoulder: 0.19, chestZ: 0.13, hipY: 0.93, faceZ: 0.12 },
  woman: { head: { cy: 1.685, cz: 0.02, rx: 0.083, ry: 0.128, rz: 0.11 }, hand: 0.71, wrist: 0.65, shoulder: 0.152, chestZ: 0.15, hipY: 0.93, faceZ: 0.13 },
};
// the head the gear below was drawn around (a sphere of 0.128 squashed 0.95 x 1.12 x 1.05 at y 1.68)
const OLD_HEAD = { cy: 1.68, rx: 0.1216, ry: 0.1434, rz: 0.1344 };
const BODY_KIND = (b) => (b === 'woman' || b === 'xbot' ? 'woman' : 'man');

// Body parts by skin weights: 0 torso, 1 hips, 2 head, 3 neck, 4 upper arm, 5 forearm, 6 hand, 7 thigh,
// 8 shin, 9 foot. aPart = (part, t) where t runs 0 -> 1 down a limb (shoulder -> wrist, hip -> ankle).
const PART_OF = (n) => /^spine|^clavicle/.test(n) ? 0 : /^pelvis|^root/.test(n) ? 1 : n === 'Head' ? 2 : /^neck/.test(n) ? 3 : /^upperarm/.test(n) ? 4 : /^lowerarm/.test(n) ? 5 : /^hand|^index|^middle|^ring|^pinky|^thumb/.test(n) ? 6 : /^thigh/.test(n) ? 7 : /^calf/.test(n) ? 8 : /^foot|^ball/.test(n) ? 9 : 0;
function bindJoints(sm) {
  const J = {};
  sm.skeleton.bones.forEach((b, i) => { J[b.name] = new THREE.Vector3().setFromMatrixPosition(sm.skeleton.boneInverses[i].clone().invert()); });
  return J;
}
export function prepareParts(sm) {
  const geo = sm.geometry;
  if (geo.attributes.aPart && geo.attributes.aZone) return;
  const J = bindJoints(sm);
  const names = sm.skeleton.bones.map((b) => b.name);
  const P = geo.attributes.position, SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight;
  const out = new Float32Array(P.count * 2);
  // aZone: one-hot (head, neck, arm, leg), blended smoothly across triangles so colour edges run
  // through the middle of them instead of zig-zagging along their sides
  const zone = new Float32Array(P.count * 4);
  const sh = J.upperarm_l ? J.upperarm_l.x : 0.19, wr = J.hand_l ? J.hand_l.x : 0.74, hip = J.thigh_l ? J.thigh_l.y : 0.93, ank = J.foot_l ? J.foot_l.y : 0.1;
  for (let i = 0; i < P.count; i++) {
    let best = 0, bw = -1;
    for (let c = 0; c < 4; c++) { const w = SW.getComponent(i, c); if (w > bw) { bw = w; best = SI.getComponent(i, c); } }
    const part = PART_OF(names[best]);
    const x = P.getX(i), y = P.getY(i);
    let t = 0;
    if (part >= 4 && part <= 6) t = (Math.abs(x) - sh) / (wr - sh);
    else if (part >= 7) t = (hip - y) / (hip - ank);
    out[i * 2] = part; out[i * 2 + 1] = t;
    zone[i * 4] = part === 2 ? 1 : 0; zone[i * 4 + 1] = part === 3 ? 1 : 0; zone[i * 4 + 2] = part >= 4 && part <= 6 ? 1 : 0; zone[i * 4 + 3] = part >= 7 ? 1 : 0;
  }
  geo.setAttribute('aPart', new THREE.BufferAttribute(out, 2));
  geo.setAttribute('aZone', new THREE.BufferAttribute(zone, 4));
}

// ------------------------------------------------------------------ body shaping
// A character's build reshapes the mannequin before it is skinned: the torso widens and deepens, the chest
// pushes forward, arms, legs and neck thicken around their own bones, the waist narrows. Each vertex moves
// by the blend of what its bones ask for, so joints stay smooth. Shoulders get broader by moving the
// arm joints out. build: { torso, chest, waist, arms, forearms, legs, calves, neck, head, shoulders }
function buildOf(L) {
  const b = { ...(L.build || {}) };
  const k = L.bulk || 1;
  if (k !== 1) { b.torso ??= k; b.arms ??= k * 1.08; b.forearms ??= k; b.legs ??= 0.5 + k * 0.5; b.calves ??= 0.5 + k * 0.5; b.neck ??= k * 1.1; b.chest ??= 1 + (k - 1) * 0.8; b.shoulders ??= (k - 1) * 0.12; }
  return b;
}
const shapedCache = new Map();
function shapedGeometry(sm, b, key) {
  const ck = key + '|' + sm.geometry.uuid;
  if (shapedCache.has(ck)) return shapedCache.get(ck);
  prepareParts(sm);
  const geo = sm.geometry.clone();
  const J = bindJoints(sm);
  const names = sm.skeleton.bones.map((bn) => bn.name);
  const P = geo.attributes.position, SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight;
  const v = new THREE.Vector3(), d = new THREE.Vector3(), acc = new THREE.Vector3();
  const armY = J.upperarm_l ? J.upperarm_l.y : 1.44, armZ = J.upperarm_l ? J.upperarm_l.z : -0.065, legX = J.thigh_l ? J.thigh_l.x : 0.09;
  const neckY = J.neck_01 ? J.neck_01.y : 1.49;
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i);
    acc.set(0, 0, 0);
    for (let c = 0; c < 4; c++) {
      const w = SW.getComponent(i, c);
      if (w <= 0) continue;
      const part = PART_OF(names[SI.getComponent(i, c)]);
      d.set(0, 0, 0);
      if (part === 0 || part === 1) {
        // torso: wider and deeper, the chest forward, a narrower waist, broad at the top (a V)
        const top = THREE.MathUtils.smoothstep(v.y, 1.05, 1.45);
        const sx = (part === 1 ? 1 + ((b.torso ?? 1) - 1) * 0.6 : (b.torso ?? 1) + top * (b.shoulders ?? 0) * 2.2) * (part === 0 && v.y < 1.18 ? (b.waist ?? 1) : 1);
        const sz = part === 1 ? 1 + ((b.torso ?? 1) - 1) * 0.5 : (b.torso ?? 1);
        d.x = v.x * (sx - 1);
        d.z = (v.z + 0.01) * (sz - 1);
        if (v.z > 0 && v.y > 1.15 && v.y < 1.42 && part === 0) d.z += ((b.chest ?? 1) - 1) * 0.12 * Math.sin(Math.PI * (v.y - 1.15) / 0.27) * Math.max(0, 1 - Math.abs(v.x) / 0.2);
      } else if (part === 4 || part === 5 || part === 6) {
        const r = part === 4 ? b.arms ?? 1 : part === 5 ? b.forearms ?? b.arms ?? 1 : b.hands ?? 1;
        d.y = (v.y - armY) * (r - 1); d.z = (v.z - armZ) * (r - 1);
      } else if (part === 7 || part === 8) {
        const r = part === 7 ? b.legs ?? 1 : b.calves ?? b.legs ?? 1;
        const cx = Math.sign(v.x) * legX;
        d.x = (v.x - cx) * (r - 1); d.z = v.z * (r - 1);
      } else if (part === 3) {
        const r = b.neck ?? 1;
        d.x = v.x * (r - 1); d.z = v.z * (r - 1);
      } else if (part === 2 && b.head) {
        d.set(v.x, v.y - neckY - 0.18, v.z).multiplyScalar(b.head - 1);
      }
      acc.addScaledVector(d, w);
    }
    P.setXYZ(i, v.x + acc.x, v.y + acc.y, v.z + acc.z);
  }
  geo.computeVertexNormals();
  shapedCache.set(ck, geo);
  return geo;
}

// reshape one avatar's body for its look (called once per model, in its rest pose)
export function shapeBody(model, L, body) {
  const b = buildOf(L);
  const meshes = [];
  model.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  for (const sm of meshes) prepareParts(sm);
  if (!Object.keys(b).length) return;
  const key = JSON.stringify(b) + body;
  for (const sm of meshes) sm.geometry = shapedGeometry(sm, b, key);
  // broader shoulders and a wider stance: move the arm and leg joints out
  if (b.shoulders) for (const [n, s] of [['upperarm_l', 1], ['upperarm_r', -1]]) nudge(model, n, s * b.shoulders, 0);
  if ((b.legs ?? 1) > 1.15) for (const [n, s] of [['thigh_l', 1], ['thigh_r', -1]]) nudge(model, n, s * ((b.legs - 1) * 0.06), 0);
}
function nudge(model, name, dx, dy) {
  let bn = null;
  model.traverse((o) => { if (!bn && o.isBone && o.name === name) bn = o; });
  if (!bn) return;
  model.updateMatrixWorld(true);
  const q = bn.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  const ws = bn.parent.getWorldScale(new THREE.Vector3());
  const m = model.getWorldQuaternion(new THREE.Quaternion());
  const delta = new THREE.Vector3(dx, dy, 0).applyQuaternion(m).applyQuaternion(q).divide(ws);
  bn.position.add(delta);
}

// ------------------------------------------------------------------ painted detail
// Each look can paint its costume like a figure painter would: a front view and a back view of the body
// (512 px across two metres, so lines a centimetre wide), a close-up of the face, and a glow layer for
// anything that shines (arc reactors, lenses, magma cracks). paint(P) draws with the helpers below, in
// metres of the T-posed body: x across (the character's left is +x), y up from the soles.
const PW = 512;
export class Painter {
  constructor(L) {
    this.L = L;
    this.body = null; this.glowC = null; this.faceC = null; this.faceGlowC = null;
  }
  ctx(kind) {
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    if (kind === 'body' && !this.body) this.body = mk(PW * 2, PW);
    if (kind === 'glow' && !this.glowC) this.glowC = mk(PW * 2, PW);
    if (kind === 'face' && !this.faceC) this.faceC = mk(256, 384);
    if (kind === 'faceGlow' && !this.faceGlowC) this.faceGlowC = mk(256, 384);
    return { body: this.body, glow: this.glowC, face: this.faceC, faceGlow: this.faceGlowC }[kind].getContext('2d');
  }
  // draw(g) in body metres, as seen from the front (or from behind for back())
  view(side, draw, glow = false) {
    const g = this.ctx(glow ? 'glow' : 'body');
    g.save();
    // front: x -1..1 -> 0..512 (the character's left on the right, as you look at them); back: mirrored
    const s = PW / 2;
    if (side === 'front') g.setTransform(s, 0, 0, -s, s, PW);
    else g.setTransform(-s, 0, 0, -s, PW + s, PW);
    g.lineJoin = 'round'; g.lineCap = 'round';
    draw(g, this);
    g.restore();
    return this;
  }
  front(draw) { return this.view('front', draw); }
  back(draw) { return this.view('back', draw); }
  both(draw) { this.view('front', draw); return this.view('back', draw); }
  frontGlow(draw) { return this.view('front', draw, true); }
  backGlow(draw) { return this.view('back', draw, true); }
  // the face: x -0.12..0.12, y 1.53..1.89 m
  face(draw, glow = false) {
    const g = this.ctx(glow ? 'faceGlow' : 'face');
    g.save();
    const s = 256 / 0.24;
    g.setTransform(s, 0, 0, -s, 128, 1.89 * s);
    g.lineJoin = 'round'; g.lineCap = 'round';
    draw(g, this);
    g.restore();
    return this;
  }
  faceGlow(draw) { return this.face(draw, true); }
}
// path helpers for painters (metres)
export const pen = {
  poly(g, pts, fill, stroke, w) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = w || 0.01; g.stroke(); } },
  line(g, pts, color, w = 0.01) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.strokeStyle = color; g.lineWidth = w; g.stroke(); },
  curve(g, a, c, b, color, w = 0.01) { g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo(c[0], c[1], b[0], b[1]); g.strokeStyle = color; g.lineWidth = w; g.stroke(); },
  ell(g, x, y, rx, ry, fill, stroke, w, rot = 0) { g.beginPath(); g.ellipse(x, y, Math.abs(rx), Math.abs(ry), rot, 0, Math.PI * 2); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = w || 0.005; g.stroke(); } },
  rect(g, x, y, w, h, fill) { g.fillStyle = fill; g.fillRect(x, y, w, h); },
  // text the right way up (the canvas is flipped to y-up)
  text(g, s, x, y, size, fill, font = 'bold %px Georgia, serif') { g.save(); g.translate(x, y); g.scale(1, -1); g.font = font.replace('%', size); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fill; g.fillText(s, 0, 0); g.restore(); },
  star(g, x, y, r, fill, rot = 0) { const pts = []; for (let i = 0; i < 10; i++) { const a = rot + (i / 10) * Math.PI * 2 + Math.PI / 2; const rr = i % 2 ? r * 0.42 : r; pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]); } pen.poly(g, pts, fill); },
  // a mirrored pair: draw(sign) for the left (+1) and right (-1) of the body
  sym(draw) { draw(1); draw(-1); },
};

// A face on the smooth mannequin head: eyes, brows, nose, mouth, ears, stubble or a beard shadow.
// f: { skin, hair, eyes (iris), brows, lips, beard (colour), stubble, female, mood ('calm'|'stern'|'grin'|'smirk'|'snarl'),
//      lashes, makeup, scar, paint (extra drawing) }
export function drawFace(P, f) {
  P.face((g) => {
    const skin = new THREE.Color(f.skin || '#e0b090');
    const dark = '#' + skin.clone().multiplyScalar(0.72).getHexString(), shade = '#' + skin.clone().multiplyScalar(0.86).getHexString();
    const lips = f.lips || '#' + skin.clone().lerp(new THREE.Color('#a03a3a'), f.female ? 0.55 : 0.28).getHexString();
    const ey = 1.703, ex = 0.034;
    // a little shading: eye sockets, nose bridge, under the cheekbones, a chin
    pen.ell(g, -ex, ey - 0.002, 0.026, 0.016, shade); pen.ell(g, ex, ey - 0.002, 0.026, 0.016, shade);
    pen.poly(g, [[-0.008, 1.69], [0.008, 1.69], [0.012, 1.664], [0.0, 1.658], [-0.012, 1.664]], shade);
    pen.curve(g, [-0.011, 1.664], [0, 1.654], [0.011, 1.664], dark, 0.004);
    if (f.beard) { pen.poly(g, [[-0.085, 1.66], [-0.07, 1.6], [-0.03, 1.57], [0.03, 1.57], [0.07, 1.6], [0.085, 1.66], [0.05, 1.64], [0.02, 1.647], [0, 1.645], [-0.02, 1.647], [-0.05, 1.64]], f.beard); pen.ell(g, 0, 1.647, 0.03, 0.009, f.beard); }
    else if (f.stubble) { g.globalAlpha = 0.35; pen.poly(g, [[-0.085, 1.665], [-0.07, 1.6], [-0.03, 1.575], [0.03, 1.575], [0.07, 1.6], [0.085, 1.665], [0.03, 1.65], [-0.03, 1.65]], f.stubble); g.globalAlpha = 1; }
    if (f.goatee) pen.poly(g, [[-0.022, 1.645], [0.022, 1.645], [0.016, 1.6], [0, 1.592], [-0.016, 1.6]], f.goatee);
    if (f.moustache) pen.poly(g, [[-0.03, 1.646], [-0.012, 1.656], [0, 1.653], [0.012, 1.656], [0.03, 1.646], [0.02, 1.642], [0, 1.647], [-0.02, 1.642]], f.moustache);
    // mouth
    const mood = f.mood || 'calm';
    const my = 1.633;
    if (mood === 'grin') { pen.poly(g, [[-0.024, my + 0.004], [0.024, my + 0.004], [0.016, my - 0.009], [-0.016, my - 0.009]], '#fff', lips, 0.004); }
    else if (mood === 'snarl') { pen.poly(g, [[-0.026, my], [0.026, my], [0.02, my - 0.006], [-0.02, my - 0.006]], '#f2efe6', '#3a1a1a', 0.004); }
    else {
      const k = mood === 'smirk' ? 0.004 : mood === 'stern' ? -0.002 : 0.002;
      pen.ell(g, 0, my - 0.004, 0.016, 0.0045, lips);
      pen.curve(g, [-0.021, my + (mood === 'smirk' ? 0 : k)], [0, my - 0.001], [0.021, my + k * 2], '#' + new THREE.Color(lips).multiplyScalar(0.55).getHexString(), 0.0035);
    }
    // eyes
    for (const s of [-1, 1]) {
      const x = s * ex;
      pen.ell(g, x, ey, 0.015, f.female ? 0.0085 : 0.0075, '#f4f1ea');
      pen.ell(g, x + s * 0.001, ey, 0.0072, 0.0072, f.eyes || '#5a3a22');
      pen.ell(g, x + s * 0.001, ey, 0.0035, 0.0035, '#0d0d0d');
      pen.ell(g, x + s * 0.001 - 0.002, ey + 0.002, 0.0014, 0.0014, '#ffffff');
      pen.curve(g, [x - 0.016, ey + 0.002], [x, ey + (f.female ? 0.013 : 0.011)], [x + 0.016, ey + 0.002], f.lashes || '#2a1a12', f.female ? 0.0035 : 0.0025);
      // brows
      const bk = mood === 'stern' || mood === 'snarl' ? -0.007 : 0;
      pen.curve(g, [x - s * 0.018, ey + 0.017], [x - s * 0.004, ey + 0.026], [x + s * 0.018, ey + 0.021 + bk * s * -1], f.brows || f.hair || '#3a2a1a', f.female ? 0.004 : 0.0065);
    }
    if (f.makeup) { g.globalAlpha = 0.35; pen.ell(g, -ex, ey + 0.008, 0.017, 0.006, f.makeup); pen.ell(g, ex, ey + 0.008, 0.017, 0.006, f.makeup); g.globalAlpha = 1; }
    if (f.scar) pen.line(g, [[0.02, 1.73], [0.045, 1.68]], '#8a4a3a', 0.004);
    if (f.paint) f.paint(g);
  });
}

// ------------------------------------------------------------------ the suit shader
// One material per look: the body coloured by part (skin, shirt, sleeves, gloves, trousers, boots, belt,
// trunks, a mask...), a procedural pattern, a projected chest emblem, the painted detail and face, and
// glowing bits.
export function suitMaterial(L, body = 'man') {
  const LM = LANDMARKS[BODY_KIND(body)];
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: L.rough ?? 0.55, metalness: L.metal ?? 0.1 });
  const torso = col(L.torso, '#888');
  const P = new Painter(L);
  P.lm = LM; P.kind = BODY_KIND(body);
  // the face: painted for anyone whose face shows; masks paint their own
  if (!L.mask && !L.cleanHead && !L.noFace) drawFace(P, { skin: L.skin, hair: L.hairCol, female: BODY_KIND(body) === 'woman', ...(L.face || {}) });
  if (L.paint) L.paint(P, pen, L);
  const tex = (c) => { if (!c) return null; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  const glowTex = (c) => { if (!c) return null; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const gloveT = L.gloveT ?? (L.gloves !== undefined ? (L.gloves - 0.19) / 0.55 : 0.75);
  const bootT = L.bootT ?? (L.boots !== undefined ? (0.93 - L.boots) / 0.83 : 0.62);
  const U = {
    cHead: { value: col(L.mask ?? L.skin, '#c99a7a') }, cHair: { value: col(L.hairCol, '#2b2018') },
    cTorso: { value: torso }, cArms: { value: col(L.arms ?? L.torso, '#888') }, cHands: { value: col(L.hands ?? L.arms ?? L.torso, '#888') },
    cLegs: { value: col(L.legs ?? L.torso, '#888') }, cFeet: { value: col(L.feet ?? L.legs ?? L.torso, '#666') },
    cBelt: { value: col(L.belt ?? L.legs ?? L.torso, '#666') }, cTrunks: { value: col(L.trunks ?? L.legs ?? L.torso, '#666') },
    cSkin: { value: col(L.skin, '#c99a7a') }, cLine: { value: col(L.line, '#111') }, cGlow: { value: col(L.glow, '#000') },
    cEye: { value: col(L.eyes, '#000') }, cChest: { value: col(L.chest ?? L.torso, '#888') }, cNeck: { value: col(L.neck ?? (L.mask ? L.mask : L.skin), '#c99a7a') },
    cHips: { value: col(L.hips ?? L.legs ?? L.torso, '#666') },
    uPattern: { value: PATTERNS[L.pattern || 'none'] || 0 },
    uFlags: { value: new THREE.Vector4(L.trunks ? 1 : 0, L.belt ? 1 : 0, L.mask ? 1 : 0, L.bare ? 1 : 0) },        // trunks, belt, masked head, bare arms
    uFlags2: { value: new THREE.Vector4(bootT, gloveT, L.eyes ? 1 : 0, L.cleanHead ? 1 : 0) },                    // boot top (t down the leg), glove start (t down the arm), glowing eyes, no hair
    uFlags3: { value: new THREE.Vector4(L.sleeve ?? (L.bare ? 0 : 2), L.shorts ?? 2, L.beltY ?? 1.0, L.bareFeet ? 1 : 0) },   // sleeve end, trouser end (t), belt height, bare feet
    uEmblem: { value: L.emblem ? emblemTexture(L.emblem, L.emblemCol || '#ffd23f', L.emblemBg || null) : null },
    uEmblemOn: { value: L.emblem ? 1 : 0 }, uEmblemGlow: { value: L.emblemGlow ? 1 : 0 },
    uEmblemBox: { value: new THREE.Vector4(L.emblemX ?? 0, L.emblemY ?? 1.3, L.emblemSize ?? 0.26, 0) },
    uPaint: { value: tex(P.body) }, uGlowMap: { value: glowTex(P.glowC) }, uFace: { value: tex(P.faceC) }, uFaceGlow: { value: glowTex(P.faceGlowC) },
    uMaps: { value: new THREE.Vector4(P.body ? 1 : 0, P.glowC ? 1 : 0, P.faceC ? 1 : 0, P.faceGlowC ? 1 : 0) },
    uGlowK: { value: L.glowK ?? 2.2 },
    uTime: suitTime,
  };
  m.userData.suit = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aPart; attribute vec4 aZone; varying vec3 vBind; varying vec3 vBindN; varying vec4 vZone; varying float vLimbT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position; vBindN = normalize(normal); vZone = aZone; vLimbT = aPart.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBind; varying vec3 vBindN; varying vec4 vZone; varying float vLimbT;
        uniform vec3 cHead, cHair, cTorso, cArms, cHands, cLegs, cFeet, cBelt, cTrunks, cSkin, cLine, cGlow, cEye, cChest, cNeck, cHips;
        uniform float uPattern, uEmblemOn, uEmblemGlow, uTime, uGlowK; uniform vec4 uFlags, uFlags2, uFlags3, uEmblemBox, uMaps;
        uniform sampler2D uEmblem, uPaint, uGlowMap, uFace, uFaceGlow;
        float hs(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(hs(i), hs(i + vec3(1,0,0)), f.x), mix(hs(i + vec3(0,1,0)), hs(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(hs(i + vec3(0,0,1)), hs(i + vec3(1,0,1)), f.x), mix(hs(i + vec3(0,1,1)), hs(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float line(float v, float w){ return 1.0 - smoothstep(0.0, w, abs(v)); }
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 P = vBind; float ax = abs(P.x);
        float lt = vLimbT;
        // which part of the body: the strongest of the blended zones (smooth edges)
        float head = step(0.5, vZone.x), neck = step(0.5, vZone.y) * (1.0 - head), arm = step(0.5, vZone.z), leg = step(0.5, vZone.w);
        float trunk = (1.0 - head) * (1.0 - neck) * (1.0 - arm) * (1.0 - leg);
        float hand = arm * step(uFlags2.y, lt);
        float foot = leg * step(uFlags2.x, lt);
        float bareSkin = 0.0;
        vec3 c = cTorso;
        // shirt and trousers meet at a level hem, not along the mesh's triangles
        if (trunk > 0.5) c = P.y < uFlags3.z - 0.02 ? cHips : (P.z > 0.02 && P.y > 1.1 && P.y < 1.48 ? cChest : cTorso);
        if (leg > 0.5) c = foot > 0.5 ? cFeet : cLegs;
        // trousers that stop (shorts, a skirt line): bare skin below
        if (leg > 0.5 && foot < 0.5 && lt > uFlags3.y) { c = cSkin; bareSkin = 1.0; }
        if (leg > 0.5 && lt > 1.0 && uFlags3.w > 0.5) { c = cSkin; bareSkin = 1.0; }
        if (arm > 0.5) c = hand > 0.5 ? cHands : cArms;
        // bare arms, or sleeves that end part-way
        if (arm > 0.5 && hand < 0.5 && (uFlags.w > 0.5 || lt > uFlags3.x)) { c = cSkin; bareSkin = 1.0; }
        if (uFlags.x > 0.5 && ((trunk > 0.5 && P.y < uFlags3.z - 0.02) || (leg > 0.5 && lt < 0.12))) c = cTrunks;
        if (uFlags.y > 0.5 && abs(P.y - uFlags3.z) < 0.035 && arm < 0.5 && head < 0.5 && neck < 0.5) c = cBelt;
        if (neck > 0.5) { c = cNeck; bareSkin = step(distance(cNeck, cSkin), 0.01); }
        float rough = roughness, metal = metalness;
        vec3 glow = vec3(0.0);
        if (head > 0.5) {
          c = uFlags.z > 0.5 ? cHead : cSkin;
          bareSkin = 1.0 - uFlags.z;
          rough = uFlags.z > 0.5 ? rough : 0.62; metal = uFlags.z > 0.5 ? metal : 0.0;
          // hair on the top and back of an unmasked head
          if (uFlags.z < 0.5 && uFlags2.w < 0.5 && (P.y > 1.775 || (P.z < -0.035 && P.y > 1.62))) { c = cHair; rough = 0.85; }
          if (uFlags2.z > 0.5 && uMaps.w < 0.5) { float eye = line(ax - 0.034, 0.02) * line(P.y - 1.703, 0.009) * step(0.05, P.z); glow += cEye * eye * 3.0; }
        }
        if (neck > 0.5 || head > 0.5) { metal = uFlags.z > 0.5 ? metal : 0.0; }
        // ---- patterns
        if (bareSkin > 0.5) { } else if (uPattern == 1.0) {            // spider web: radial strands and rings from the chest and the face
          vec2 q = head > 0.5 ? vec2(P.x, P.y - 1.70) : vec2(P.x, P.y - 1.3);
          float a = atan(q.y, q.x), r = length(q);
          float web = max(line(sin(a * 8.0), 0.12), line(fract(r * 26.0) - 0.5, 0.06));
          float red = head + step(1.05, P.y) * step(P.y, 1.5) * step(arm, 0.5) + hand + foot + neck;
          c = mix(c, cLine, web * clamp(red, 0.0, 1.0) * 0.85);
        } else if (uPattern == 2.0) {     // armour panels: seams in a grid that follows the body
          float s = max(line(fract(P.y * 9.0) - 0.5, 0.04), line(fract(P.x * 8.0 + 0.5) - 0.5, 0.03) * step(P.y, 1.5));
          c *= 1.0 - s * 0.45; metal = max(metal, 0.8);
        } else if (uPattern == 3.0) {     // muscle shading: pecs and abs
          float pec = line(P.y - 1.27, 0.012) * step(ax, 0.17) + line(P.x, 0.008) * step(P.y, 1.35) * step(1.02, P.y);
          float abs6 = (line(fract(P.y * 18.0) - 0.5, 0.06) * step(P.y, 1.2) * step(1.02, P.y) * step(ax, 0.09));
          c *= 1.0 - (pec + abs6) * 0.32 * step(0.0, P.z) * trunk;
        } else if (uPattern == 4.0) {     // magma cracks glowing through dark rock (Heatblast, Ghost Rider)
          float n = vn(P * 22.0 + vec3(0.0, uTime * 0.3, 0.0));
          float crack = line(n - 0.5, 0.05);
          glow += cGlow * crack * (2.2 + sin(uTime * 4.0 + P.y * 10.0) * 0.6);
          c = mix(c, c * 0.6, crack);
        } else if (uPattern == 5.0) {     // crystal facets catching the light (Diamondhead)
          float f = floor(vn(P * 14.0) * 6.0) / 6.0;
          c *= 0.75 + f * 0.5; rough = 0.08; metal = 0.3; glow += cGlow * f * 0.4;
        } else if (uPattern == 6.0) {     // a business suit: shirt and tie V on the chest, cuffs, shoes
          float v = step(abs(P.x) * 1.6, P.y - 1.2) * step(P.y, 1.49) * step(0.02, P.z) * trunk;
          if (v > 0.5) { c = vec3(0.93, 0.93, 0.9); if (ax < 0.022 + (1.49 - P.y) * 0.05) c = cLine; }
          if (arm > 0.5 && hand < 0.5 && lt > uFlags2.y - 0.07) c = vec3(0.93);
          rough = 0.75;
        } else if (uPattern == 7.0) {     // plate armour: polished plates with dark seams and rivets
          float s = line(fract(P.y * 7.0) - 0.5, 0.05);
          c *= 1.0 - s * 0.5 * (1.0 - head); metal = head > 0.5 && uFlags.z < 0.5 ? 0.0 : 0.85; rough = 0.32;
        } else if (uPattern == 8.0) {     // chainmail: a fine ring weave
          float r = line(fract(P.y * 120.0) - 0.5, 0.25) * line(fract(P.x * 120.0 + step(0.5, fract(P.y * 60.0)) * 0.5) - 0.5, 0.35);
          if (head < 0.5) { c *= 0.7 + r * 0.5; metal = 0.7; rough = 0.5; }
        } else if (uPattern == 9.0) {     // scales
          vec2 s = vec2(P.x * 40.0 + floor(P.y * 40.0) * 0.5, P.y * 40.0);
          c *= 0.7 + line(length(fract(s) - 0.5) - 0.42, 0.12) * 0.5; rough = 0.35;
        } else if (uPattern == 10.0) {    // fur: streaky noise
          c *= 0.75 + vn(vec3(P.x * 60.0, P.y * 8.0, P.z * 60.0)) * 0.45; rough = 0.95;
        } else if (uPattern == 11.0) {    // racing stripes down the front and arms
          float st = line(ax - 0.06, 0.018) * step(0.0, P.z) * trunk + line(fract(P.y * 5.0) - 0.5, 0.02) * arm;
          c = mix(c, cLine, st);
        } else if (uPattern == 12.0) {    // the star-spangled torso: red and white stripes below the chest
          if (P.y < 1.17 && P.y > 1.0 && trunk > 0.5) c = step(0.5, fract(P.x * 9.0)) > 0.5 ? vec3(0.92) : cLine;
        } else if (uPattern == 13.0) {    // a robe: one cloth from neck to feet with folds
          if (head < 0.5 && arm < 0.5 && neck < 0.5) c = cTorso * (0.82 + sin(P.x * 70.0 + vn(P * 10.0) * 3.0) * 0.12); rough = 0.95;
        } else if (uPattern == 14.0) {    // wrapped bandages (mummies, wights)
          c *= 0.78 + line(fract(P.y * 22.0 + P.x * 3.0) - 0.5, 0.2) * 0.3; rough = 0.95;
        } else if (uPattern == 15.0) {    // rocky hide (the Thing, Wun Wun's hide, stone giants)
          float n = vn(P * 30.0); c *= 0.65 + n * 0.55; c *= 1.0 - line(n - 0.5, 0.03) * 0.5; rough = 0.95;
        }
        // chest emblem projected onto the front
        if (uEmblemOn > 0.5 && P.z > 0.0 && arm < 0.5 && head < 0.5) {
          vec2 euv = vec2((P.x - uEmblemBox.x) / uEmblemBox.z + 0.5, (P.y - uEmblemBox.y) / uEmblemBox.z + 0.5);
          if (euv.x > 0.0 && euv.x < 1.0 && euv.y > 0.0 && euv.y < 1.0) {
            vec4 e = texture2D(uEmblem, euv);
            c = mix(c, e.rgb, e.a);
            if (uEmblemGlow > 0.5) glow += e.rgb * e.a * 2.5;
          }
        }
        // painted detail: the front view on the front, the back view on the back, blended round the sides
        float wf = smoothstep(-0.3, 0.3, vBindN.z);
        vec2 fuv = vec2((P.x + 1.0) * 0.25, P.y * 0.5), buv = vec2(0.5 + (1.0 - P.x) * 0.25, P.y * 0.5);
        if (uMaps.x > 0.5 && head < 0.5) {
          vec4 pf = texture2D(uPaint, fuv), pb = texture2D(uPaint, buv);
          vec4 pp = mix(pb, pf, wf);
          c = mix(c, pp.rgb, pp.a);
        }
        if (uMaps.y > 0.5) { vec4 gf = texture2D(uGlowMap, fuv), gb = texture2D(uGlowMap, buv); vec4 gg = mix(gb, gf, wf); glow += gg.rgb * gg.a * uGlowK; }
        // the face, on the front of the head
        if (head > 0.5 && vBindN.z > -0.2) {
          vec2 huv = vec2((P.x + 0.12) / 0.24, (P.y - 1.53) / 0.36);
          float fw = smoothstep(-0.2, 0.35, vBindN.z);
          if (uMaps.z > 0.5) { vec4 fc = texture2D(uFace, huv); c = mix(c, fc.rgb, fc.a * fw); }
          if (uMaps.w > 0.5) { vec4 fg = texture2D(uFaceGlow, huv); glow += fg.rgb * fg.a * fw * uGlowK * 1.4; }
        }
        diffuseColor.rgb *= c;
        vec3 suitGlow = glow;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = metal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += suitGlow;');
  };
  m.customProgramCacheKey = () => 'suit2';
  return m;
}
// the body shares one material per costume and body
const suitCache = new Map();
export function suitFor(id, L, body) {
  const k = id + '|' + body;
  if (!suitCache.has(k)) suitCache.set(k, suitMaterial(L, body));
  return suitCache.get(k);
}
export const suitTime = { value: 0 };

// ------------------------------------------------------------------ everyday clothes
// Someone who isn't in costume: their chosen colour becomes a shirt (or a dress), with jeans or trousers,
// shoes, a face and hair. The profile may also name skin, hair colour, hair style and outfit.
export const SKINS = ['#f1c9a5', '#e0ac85', '#c68b62', '#a06b48', '#7a4e33', '#5a3a26'];
export const HAIRS = ['#1d1612', '#3a2618', '#6a4426', '#a8743a', '#d8b46a', '#8a3a1e'];
function hashStr(s) { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
export function civilianLook(p, kind) {
  const h = hashStr(p.name);
  const woman = kind === 'woman';
  const skin = p.skin || SKINS[h % SKINS.length];
  const hair = p.hair || HAIRS[(h >> 3) % HAIRS.length];
  const shirt = p.color || '#3a6ea8';
  const outfit = p.outfit || (woman ? ['casual', 'dress', 'casual'][(h >> 5) % 3] : ['casual', 'casual', 'smart'][(h >> 5) % 3]);
  const trousers = outfit === 'smart' ? '#2a2c33' : ['#2f3d55', '#3a3a3a', '#5a4a3a', '#2a3a4a'][(h >> 7) % 4];
  const L = {
    torso: shirt, arms: shirt, hands: skin, legs: outfit === 'dress' ? shirt : trousers, hips: outfit === 'dress' ? shirt : trousers, feet: outfit === 'dress' ? '#5a2a2a' : '#2a2420', skin, hairCol: hair,
    sleeve: outfit === 'smart' ? 0.93 : 0.36, rough: 0.82, metal: 0, bootT: 0.95,
    shorts: outfit === 'dress' ? 0.42 : 2,
    face: { female: woman, eyes: ['#5a3a22', '#3a5a7a', '#4a6a3a', '#2a1a10'][(h >> 9) % 4], stubble: !woman && (h >> 11) % 3 === 0 ? hair : null },
    gear: [{ type: 'hair', style: p.hairStyle || (woman ? ['long', 'ponytail', 'bun', 'long'][(h >> 13) % 4] : ['short', 'short', 'curly', 'spiky'][(h >> 13) % 4]), color: hair }],
  };
  if (outfit === 'smart') { L.pattern = 'suit'; L.line = shirt; L.torso = L.arms = '#2a2c33'; L.gloveT = 0.93; }
  return L;
}

// ------------------------------------------------------------------ gear
// Every piece is built in the bodies' shared frame (metres, facing +z) and then fitted: head gear is drawn
// around a reference head and mapped onto this body's head; hand-held things move out to this body's
// hands. attach() then rides each piece on its bone through every animation.

// gear materials are shared by colour and finish: fewer materials, fewer state changes per frame
const stdCache = new Map();
function std(c, o = {}) {
  const key = [c, o.rough, o.metal, o.glow, o.gi, o.side, o.opacity].join('|');
  if (!stdCache.has(key)) stdCache.set(key, new THREE.MeshStandardMaterial({ color: c, roughness: o.rough ?? 0.5, metalness: o.metal ?? 0, emissive: o.glow || '#000000', emissiveIntensity: o.glow ? (o.gi ?? 2) : 1, side: o.side || THREE.FrontSide, transparent: !!o.opacity, opacity: o.opacity ?? 1 }));
  return stdCache.get(key);
}
export { std as gearMaterial };

// collapse a built piece into one mesh per material (a crown of nine spikes becomes one draw)
function mergeByMaterial(obj) {
  obj.updateMatrixWorld(true);
  const by = new Map();
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!by.has(m.material)) by.set(m.material, []);
    by.get(m.material).push(g);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of by) { const mm = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos, false) : geos[0], mat); mm.castShadow = true; out.add(mm); }
  return out;
}
export function mesh(geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; }

// cloth that sways: a vertex shader bends the lower part back with speed and flutters it
export const capeState = new WeakMap();
// each cape gets its own material so its swing follows its own wearer
function ownCape(color) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, side: THREE.DoubleSide });
  // uSwing: how far running lifts the hem off the back; uFly: in flight the cape streams out along the
  // body instead, rippling hard in the wind
  m.userData.cape = { uSwing: { value: 0 }, uFly: { value: 0 }, uTime: suitTime };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, m.userData.cape);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uSwing, uFly, uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float hang = clamp((1.4 - position.y) / 1.2, 0.0, 1.0);
        float lift = mix(0.22 + uSwing * 0.95, 0.08, uFly);
        float ripple = sin(uTime * (7.0 + uFly * 10.0) + position.y * (6.0 + uFly * 5.0) + position.x * 4.0) * hang * (0.045 * (0.3 + uSwing) * (1.0 - uFly) + uFly * 0.07);
        transformed.z -= hang * hang * lift + ripple;
        transformed.y += hang * hang * uSwing * 0.4 * (1.0 - uFly) - hang * uFly * 0.3;
        transformed.x *= 1.0 + hang * (uSwing * 0.15 * (1.0 - uFly) + uFly * 0.35);`);
  };
  m.customProgramCacheKey = () => 'cape';
  return m;
}

export const BUILDERS = {
  // --- capes and cloaks
  cape(o) {
    const len = o.len ?? 1.15, w = o.w ?? 0.6;
    const g = new THREE.PlaneGeometry(w, len, 8, 14);
    // flare it wider toward the hem and give it a gentle curve around the back; scallops
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), x = p.getX(i), t = (len / 2 - y) / len;
      let yy = y + 1.43 - len / 2;
      if (o.scallop && t > 0.98) yy += Math.abs(Math.sin((x / w) * Math.PI * 5)) * 0.12;
      p.setX(i, x * (1 + t * (o.flare ?? 0.7))); p.setZ(i, -Math.abs(x) * 0.28 - 0.16 - (o.depth ?? 0)); p.setY(i, yy);
    }
    g.computeVertexNormals();
    const grp = new THREE.Group();
    const mat = ownCape(o.color || '#b3141b');
    grp.add(mesh(g, mat));
    if (o.inner) { const gi = g.clone(); gi.translate(0, 0, 0.004); grp.add(mesh(gi, ownCape(o.inner))); }
    if (o.collar) { const c = mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.22, 20, 1, true, 0.85, Math.PI * 2 - 1.7), std(o.collar, { rough: 0.85, side: THREE.DoubleSide }), 0, 1.58, -0.03); grp.add(c); }
    if (o.fur) { const f = mesh(new THREE.TorusGeometry(0.2, 0.07, 8, 20), std(o.fur, { rough: 1 }), 0, 1.47, -0.02); f.rotation.x = Math.PI / 2; f.scale.set(1.15, 1, 0.75); grp.add(f); }
    if (o.clasp) for (const s of [-1, 1]) grp.add(mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 14).rotateX(Math.PI / 2), std(o.clasp, { metal: 1, rough: 0.25 }), s * 0.13, 1.45, 0.1));
    return { bone: 'Spine2', obj: grp, capes: grp.children.filter((c) => c.material.userData.cape).map((c) => c.material) };
  },
  // --- heads (drawn around the reference head, then fitted)
  hair(o) {
    const c = std(o.color || '#2a1d14', { rough: 0.85 });
    const grp = new THREE.Group();
    const style = o.style || 'short';
    const cap = (sy = 1, r = 0.128, cut = 0.55) => { const d = new THREE.SphereGeometry(r, 20, 12, 0, Math.PI * 2, 0, Math.PI * cut); d.scale(0.97, sy, 1.06); return d; };
    if (style !== 'bald') grp.add(mesh(cap(style === 'spiky' ? 1.08 : style === 'afro' ? 1.25 : 0.92, style === 'afro' ? 0.15 : 0.13, style === 'long' || style === 'braid' ? 0.6 : 0.52), c, 0, 1.69, -0.012));
    if (style === 'long' || style === 'braid') { const b = mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.36, 16, 1, true, Math.PI * 0.62, Math.PI * 0.76), std(o.color || '#2a1d14', { rough: 0.85, side: THREE.DoubleSide }), 0, 1.58, -0.02); grp.add(b); }
    if (style === 'braid') grp.add(mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.5, 6), c, 0, 1.32, -0.13));
    if (style === 'bun') grp.add(mesh(new THREE.SphereGeometry(0.065, 10, 8), c, 0, 1.8, -0.1));
    if (style === 'ponytail') { const t = mesh(new THREE.CylinderGeometry(0.035, 0.015, 0.38, 6), c, 0, 1.6, -0.15); t.rotation.x = 0.25; grp.add(t); }
    if (style === 'spiky') for (let i = 0; i < 13; i++) { const a = (i / 13) * Math.PI * 1.4 - Math.PI * 0.7; const s = mesh(new THREE.ConeGeometry(0.045, o.tall ? 0.3 : 0.2, 5), c, Math.sin(a) * 0.09, 1.79 + Math.cos(a) * 0.02, -0.03 - Math.cos(a) * 0.06); s.rotation.set(-0.6 - Math.cos(a) * 0.4, 0, -Math.sin(a) * 1.0); grp.add(s); }
    if (style === 'curly' || style === 'afro') for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; grp.add(mesh(new THREE.SphereGeometry(style === 'afro' ? 0.055 : 0.042, 8, 6), c, Math.cos(a) * 0.1, 1.76 + Math.sin(i * 1.7) * 0.03, Math.sin(a) * 0.1 - 0.02)); }
    if (style === 'mohawk') grp.add(mesh(new THREE.BoxGeometry(0.03, 0.14, 0.24), c, 0, 1.84, -0.02));
    if (style === 'slick') grp.add(mesh(cap(0.85, 0.131, 0.5), c, 0, 1.7, -0.02));
    if (style === 'fringe') grp.add(mesh(new THREE.BoxGeometry(0.18, 0.05, 0.04), c, 0, 1.79, 0.1));
    if (o.beard) grp.add(mesh(new THREE.SphereGeometry(0.085, 14, 8, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55), std(o.beardColor || o.color || '#2a1d14', { rough: 0.9 }), 0, 1.66, 0.045));
    if (o.goatee) grp.add(mesh(new THREE.BoxGeometry(0.04, 0.05, 0.03), std(o.beardColor || o.color || '#2a1d14'), 0, 1.58, 0.11));
    if (o.moustache) grp.add(mesh(new THREE.BoxGeometry(0.07, 0.015, 0.02), std(o.beardColor || o.color || '#2a1d14'), 0, 1.625, 0.125));
    return { bone: 'Head', obj: grp, frame: 'head' };
  },
  glasses(o) {
    const m = std('#151517', { rough: 0.3, metal: 0.4 }), grp = new THREE.Group();
    for (const x of [-0.034, 0.034]) { const r = mesh(new THREE.TorusGeometry(0.024, 0.004, 6, 16), m, x, 1.69, 0.128); grp.add(r); }
    grp.add(mesh(new THREE.BoxGeometry(0.02, 0.004, 0.004), m, 0, 1.69, 0.13));
    return { bone: 'Head', obj: grp, frame: 'head' };
  },
  // --- hands
  backpack(o) { return { bone: 'Spine2', obj: mesh(new THREE.BoxGeometry(0.28, 0.32, 0.14), std(o.color || '#555', { metal: o.metal ?? 0.5 }), 0, 1.25, -0.19) }; },
  belt(o) {
    // a utility belt with pouches
    const grp = new THREE.Group();
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; grp.add(mesh(new THREE.BoxGeometry(0.05, 0.055, 0.035), std(o.color || '#f0c419', { metal: 0.3 }), Math.sin(a) * 0.155, 1.0, Math.cos(a) * 0.125)); }
    return { bone: 'Hips', obj: grp };
  },
  amulet(o) {
    const grp = new THREE.Group();
    grp.add(mesh(new THREE.TorusGeometry(0.045, 0.01, 8, 20), std('#c9a23a', { metal: 1, rough: 0.3 }), 0, o.y ?? 1.36, 0.14));
    grp.add(mesh(new THREE.SphereGeometry(0.028, 12, 8), std('#000', { glow: o.color || '#3bff6a', gi: 2.5 }), 0, o.y ?? 1.36, 0.145));
    return { bone: 'Spine2', obj: grp };
  },
  necklace(o) {
    const grp = new THREE.Group();
    const m = std(o.color || '#c8ccd0', { metal: 1, rough: 0.25 });
    for (let i = 0; i < 13; i++) { const a = -1.2 + (i / 12) * 2.4; const t = mesh(new THREE.ConeGeometry(0.009, 0.04, 4), m, Math.sin(a) * 0.13, 1.47 - Math.cos(a) * 0.04, 0.035 + Math.cos(a) * 0.09); t.rotation.x = Math.PI; grp.add(t); }
    return { bone: 'Spine2', obj: grp };
  },
  scarf(o) {
    const grp = new THREE.Group();
    const c = std(o.color || '#7a1220', { rough: 0.95 });
    grp.add(mesh(new THREE.TorusGeometry(0.085, 0.035, 8, 20), c, 0, 1.52, 0.01).rotateX(Math.PI / 2));
    for (let i = 0; i < 5; i++) grp.add(mesh(new THREE.BoxGeometry(0.07, 0.06, 0.02), i % 2 ? std(o.stripe || '#d9a63a', { rough: 0.95 }) : c, 0.06, 1.46 - i * 0.06, 0.1));
    return { bone: 'Spine2', obj: grp };
  },
  skirt(o) {
    // a short pleated skirt (Wonder Woman's armour skirt, a Roman tunic)
    const g = new THREE.CylinderGeometry(0.17, 0.22, 0.16, 24, 1, true);
    return { bone: 'Hips', obj: mesh(g, std(o.color || '#1f3f8f', { rough: 0.7, side: THREE.DoubleSide }), 0, 0.88, 0.005) };
  },
  coat(o) {
    // a long coat's tails from the waist (Star-Lord, Doctor Strange's tunic, Neo)
    const grp = new THREE.Group();
    const g = new THREE.CylinderGeometry(0.19, 0.26, o.len ?? 0.55, 20, 1, true, Math.PI * 0.3, Math.PI * 1.4);
    grp.add(mesh(g, std(o.color || '#6a2a1a', { rough: 0.8, side: THREE.DoubleSide }), 0, 0.95 - (o.len ?? 0.55) / 2, -0.01));
    return { bone: 'Hips', obj: grp };
  },
  // a surfboard (or broom) under the feet that only shows in flight
};

// a letter for a helmet's brow (Captain America's A)
function letterTex(ch) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.font = 'bold 56px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 32, 36);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// fit a piece drawn on the reference body onto this body
function fit(out, LM) {
  const o = out.obj;
  if (out.frame === 'head') {
    const H = LM.head, sx = H.rx / OLD_HEAD.rx, sy = H.ry / OLD_HEAD.ry, sz = H.rz / OLD_HEAD.rz;
    const wrap = new THREE.Group();
    // scale about the reference head's centre, then move onto this head
    o.position.y -= OLD_HEAD.cy;
    wrap.add(o); wrap.scale.set(sx, sy, sz); wrap.position.set(0, H.cy, H.cz);
    out.obj = wrap;
  } else if (out.frame === 'handR' || out.frame === 'handL') {
    o.position.x += (out.frame === 'handR' ? -1 : 1) * (LM.hand - 0.8);
  } else if (out.frame === 'forearmL') {
    o.position.x += LM.wrist - 0.74;
  } else if (out.frame === 'hands' || out.frame === 'forearms') {
    const d = out.frame === 'hands' ? LM.hand - 0.8 : LM.wrist - 0.74;
    for (const c of o.children) c.position.x += Math.sign(c.position.x) * d;
  }
  return out;
}

// Mount a list of gear specs on an avatar's skeleton (still in its rest pose); returns { parts, capes }.
export function mountGear(model, list, body = 'man') {
  const parts = [], capes = [];
  const LM = LANDMARKS[BODY_KIND(body)];
  // measure the bones with the model at its own origin, unturned
  const rot = model.rotation.clone(), sc = model.scale.clone(), pos = model.position.clone(), parent = model.parent;
  if (parent) parent.remove(model);
  model.rotation.set(0, 0, 0); model.scale.set(1, 1, 1); model.position.set(0, 0, 0);
  model.updateMatrixWorld(true);
  for (const spec of list || []) {
    const b = BUILDERS[spec.type];
    if (!b) continue;
    const out = fit(b(spec, LM), LM);
    // pieces built across both arms (claws, palms, bracers) are split per hand so each follows its arm
    if (out.both) {
      for (const [bone, sgn] of [['LeftHand', 1], ['RightHand', -1]]) {
        const half = new THREE.Group();
        for (const c of [...out.obj.children]) if (Math.sign(c.position.x) === sgn) half.add(c.clone());
        attach(model, spec.type === 'bracers' ? bone.replace('Hand', 'ForeArm') : bone, half, parts, out.tag);
      }
      continue;
    }
    attach(model, out.bone, out.obj, parts, out.tag);
    if (out.extra) { const ex = fit(out.extra, LM); attach(model, ex.bone, ex.obj, parts, out.tag); }
    if (out.capes) capes.push(...out.capes);
  }
  model.rotation.copy(rot); model.scale.copy(sc); model.position.copy(pos);
  if (parent) parent.add(model);
  return { parts, capes };
}

const ALIAS = { Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03', Neck: 'neck_01', Head: 'Head', LeftForeArm: 'lowerarm_l', RightForeArm: 'lowerarm_r', LeftHand: 'hand_l', RightHand: 'hand_r', LeftArm: 'upperarm_l', RightArm: 'upperarm_r', LeftUpLeg: 'thigh_l', RightUpLeg: 'thigh_r', LeftLeg: 'calf_l', RightLeg: 'calf_r', LeftFoot: 'foot_l', RightFoot: 'foot_r' };
const tm = new THREE.Matrix4();
function attach(model, boneName, obj, parts, tag) {
  const want = ALIAS[boneName] || boneName;
  let bone = null;
  model.traverse((o) => { if (!bone && o.isBone && o.name === want) bone = o; });
  if (!bone) return;
  // holder = (bone's rest transform in the model)^-1: the piece, drawn in body metres, lands where it was
  // drawn and from then on rides the bone
  const holder = new THREE.Group();
  tm.copy(bone.matrixWorld).invert();
  tm.decompose(holder.position, holder.quaternion, holder.scale);
  obj = mergeByMaterial(obj);
  holder.add(obj);
  bone.add(holder);
  obj.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
  parts.push({ holder, tag, bone });
}
