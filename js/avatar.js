// A person in the world: a motion-captured body (see anim.js) driven by what its owner is doing, a
// floating name tag with speech bubbles, and gestures. Movement reads like a third-person game:
// gaits blend by speed on one shared step phase, the body leans into turns and tips with acceleration,
// jumps crouch and spring, landings absorb the fall (a roll when running, a three-point superhero landing
// for the big jumpers), people sit down and stand up, lie down and get up, gesture while they talk and
// turn their heads to look around. Hero flight and web-swinging are posed on top (see flyPose).
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { loadRig, Animator, bone } from './anim.js';
import { HEROES, heroBody } from './heroes.js';
import { suitFor, mountGear, civilianLook, shapeBody } from './costume.js';

const UP = new THREE.Vector3(0, 1, 0);
// the body tips (swimming, flying) about a pivot at hip height
const HIP = 0.95;
const tq = new THREE.Quaternion(), tq2 = new THREE.Quaternion(), tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tv3 = new THREE.Vector3();
const clamp = THREE.MathUtils.clamp;

// joints by name (Mixamo-style names work: they are translated to this skeleton's); end markers count
export function findBone(root, name) {
  if (name === 'HeadTopEnd') { let h = null; root.traverse((o) => { if (!h && o.name === 'HeadTop') h = o; }); if (h) return h; }
  return bone(root, name);
}

// rotate `b` so the direction toward `child` points along `dir` (world space), blended by w
export function aim(b, child, dir, w) {
  if (!b || !child || w <= 0) return;
  b.updateWorldMatrix(true, true);
  const a = b.getWorldPosition(tv), c = child.getWorldPosition(tv2);
  const cur = c.sub(a).normalize();
  tq.setFromUnitVectors(cur, tv3.copy(dir).normalize());
  b.getWorldQuaternion(tq2);
  const target = tq.multiply(tq2);
  const parentQ = b.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  b.quaternion.slerp(parentQ.multiply(target), w);
  b.updateWorldMatrix(false, true);
}

// turn a bone about a world axis by angle (blended), keeping everything below it attached
function twist(b, axis, angle) {
  if (!b || !angle) return;
  b.updateWorldMatrix(true, false);
  const pq = b.parent.getWorldQuaternion(tq2);
  const local = tv.copy(axis).applyQuaternion(pq.clone().invert()).normalize();
  b.quaternion.premultiply(tq.setFromAxisAngle(local, angle));
}

// ------------------------------------------------------------------ accessories
export const HATS = { none: 'No hat', cap: 'Cap', beanie: 'Beanie', tophat: 'Top hat', cowboy: 'Cowboy hat', sunhat: 'Sun hat', crown: 'Crown', flowers: 'Flower crown' };

function makeHat(kind, color) {
  if (!kind || kind === 'none' || !HATS[kind]) return null;
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
  const g = new THREE.Group();
  const add = (geo, mat = m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  const dome = (r, sy = 1) => { const d = new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2); d.scale(1, sy, 1.08); return d; };
  switch (kind) {
    case 'cap': add(dome(0.118, 0.8)); { const b = add(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 16, 1, false, -Math.PI / 2 - 0.9, 1.8), m, 0, 0.005, -0.09); b.scale.set(1.1, 1, 1.1); } break;
    case 'beanie': add(dome(0.122, 1.1)); add(new THREE.TorusGeometry(0.118, 0.022, 8, 24).rotateX(Math.PI / 2), m, 0, 0.012, 0); break;
    case 'tophat': add(new THREE.CylinderGeometry(0.1, 0.105, 0.22, 20), m, 0, 0.12, 0); add(new THREE.CylinderGeometry(0.175, 0.175, 0.014, 24), m, 0, 0.01, 0); add(new THREE.CylinderGeometry(0.106, 0.106, 0.035, 20), new THREE.MeshStandardMaterial({ color: '#7a1f1f' }), 0, 0.035, 0); break;
    case 'cowboy': add(dome(0.12, 0.95)); { const b = add(new THREE.CylinderGeometry(0.24, 0.24, 0.016, 24), m, 0, 0.012, 0); b.scale.set(1, 1, 1.1); } break;
    case 'sunhat': { const straw = new THREE.MeshStandardMaterial({ color: '#d8c08a', roughness: 0.9 }); add(dome(0.12, 0.7), straw); add(new THREE.CylinderGeometry(0.28, 0.28, 0.01, 28), straw, 0, 0.01, 0); add(new THREE.TorusGeometry(0.12, 0.012, 6, 24).rotateX(Math.PI / 2), m, 0, 0.03, 0); } break;
    case 'crown': {
      const gold = new THREE.MeshStandardMaterial({ color: '#e7b93a', metalness: 1, roughness: 0.25 });
      add(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 20, 1, true), gold, 0, 0.04, 0).material.side = THREE.DoubleSide;
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; add(new THREE.ConeGeometry(0.022, 0.07, 6), gold, Math.cos(a) * 0.105, 0.105, Math.sin(a) * 0.105); add(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshStandardMaterial({ color: ['#d12e2e', '#2e6bd1', '#2ed16b'][i % 3], roughness: 0.2 }), Math.cos(a) * 0.112, 0.045, Math.sin(a) * 0.112); }
      break;
    }
    case 'flowers': {
      add(new THREE.TorusGeometry(0.115, 0.012, 6, 24).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#4f7f2e' }), 0, 0.02, 0);
      const cols = ['#e8679a', '#f2c21b', '#ffffff', '#9a6ad6', color];
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; add(new THREE.SphereGeometry(0.026, 8, 6), new THREE.MeshStandardMaterial({ color: cols[i % cols.length], roughness: 0.6 }), Math.cos(a) * 0.118, 0.03, Math.sin(a) * 0.118); }
      break;
    }
  }
  return g;
}

function makeGlasses() {
  const m = new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.3, metalness: 0.4 });
  const lens = new THREE.MeshPhysicalMaterial({ color: '#223', roughness: 0.05, transparent: true, opacity: 0.55 });
  const g = new THREE.Group();
  for (const x of [-0.034, 0.034]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.004, 6, 18), m); rim.position.x = x; g.add(rim);
    const l = new THREE.Mesh(new THREE.CircleGeometry(0.025, 18), lens); l.position.set(x, 0, -0.001); l.rotation.y = Math.PI; g.add(l);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.004, 0.004), m); g.add(bridge);
  return g;
}

// gestures that are clips in the library (the rest are posed by hand in pose())
const CLIP_EMOTES = { dance: 'dance', talk: 'talk', yes: 'yes', no: 'no', fold: 'fold', phone: 'phone', kneel: 'kneel', torch: 'torch', lantern: 'lantern', rail: 'rail', shield: 'shieldIdle', zombie: 'zombieIdle' };
const GROUND = new Set(['idle', 'walk', 'run', 'sprint', 'crouch']);

export class Avatar {
  // opts.noShadow: background characters (townspeople) skip the shadow pass, which halves their cost
  constructor(scene, profile, opts = {}) {
    this.scene = scene;
    this.noShadow = !!opts.noShadow;
    this.group = new THREE.Group();
    this.group.rotation.order = 'YXZ';
    this.pivot = new THREE.Group();
    this.pivot.position.y = HIP;
    this.group.add(this.pivot);
    scene.add(this.group);
    this.emote = null;
    this.emoteT = 0;
    this.emoteW = 0;
    this.heading = 0;
    this.prevMode = 'idle';
    this.airVy = 0;
    this.talkT = 0;
    this.lean = 0;
    this.pitch = 0;
    this.lastSpeed = 0;
    this.flyT = 0;
    this.tag = document.createElement('div');
    this.tag.className = 'nametag';
    this.tag.innerHTML = '<div class="bubbles"></div><div class="nm"></div>';
    this.label = new CSS2DObject(this.tag);
    this.label.position.set(0, 2.05, 0);
    this.group.add(this.label);
    this.setProfile(profile);
  }

  async setProfile(p) {
    this.profile = p;
    this.tag.querySelector('.nm').textContent = p.name || 'Guest';
    // a hero costume (heroes.js) dresses the body; otherwise the avatar creator's choices make an outfit
    const hero = p.hero && HEROES[p.hero] ? HEROES[p.hero] : null;
    this.hero = hero;
    // region characters can be giants (or tiny): an explicit scale beats the avatar-creator height
    this.baseScale = p.scale || (hero && hero.look.scale) || Math.min(1.15, Math.max(0.85, p.height || 1));
    this.group.scale.setScalar(this.baseScale * (this.sizeMul || 1));
    this.buildAccessories();
    const kind = hero ? heroBody(hero) : p.body === 'xbot' || p.body === 'woman' ? 'woman' : 'man';
    const look = hero ? hero.look : civilianLook(p, kind);
    const key = kind + '|' + (hero ? hero.id : JSON.stringify([p.color, p.skin, p.hair, p.outfit]));
    if (this.key === key && this.model) return;
    this.key = key;
    this.kind = kind;
    const rig = await loadRig();
    if (!rig || this.disposed || this.key !== key) return;
    if (this.model) this.pivot.remove(this.model);
    this.model = SkeletonUtils.clone(rig[kind]);
    // the library faces +z; an avatar with heading 0 walks toward -z
    this.model.rotation.y = Math.PI;
    this.model.position.y = -HIP;
    const suit = suitFor(hero ? hero.id : 'civ:' + key, look, kind);
    this.model.traverse((o) => { if (o.isMesh) { o.material = suit; o.castShadow = !this.noShadow; } });
    // the head's crown, for hats and the name tag
    const head = bone(this.model, 'Head');
    if (head) { const top = new THREE.Object3D(); top.name = 'HeadTop'; top.position.set(0, 0.255, 0.02); head.add(top); }
    shapeBody(this.model, look, kind);
    this.gear = mountGear(this.model, look.gear, kind);
    this.pivot.add(this.model);
    this.anim = new Animator(this.model, rig);
    this.bones = {};
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTopEnd', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftUpLeg', 'LeftLeg', 'LeftFoot']) this.bones[n] = findBone(this.model, n);
    // the middle finger's base: bending the wrist toward it turns a palm out (repulsors, webs)
    this.bones.RightFinger = bone(this.model, 'middle_01_r');
    this.bones.LeftFinger = bone(this.model, 'middle_01_l');
  }

  applyTint() { /* outfits come from civilianLook now */ }

  // hats and glasses ride on the head: rebuilt when the profile changes, positioned every frame
  buildAccessories() {
    if (this.acc) { this.group.remove(this.acc.hat, this.acc.glasses); }
    const p = this.profile;
    // a costume brings its own headgear
    const hat = p.hero ? null : makeHat(p.hat, p.hatColor || '#3a5a8c');
    const glasses = p.glasses && !p.hero ? makeGlasses() : null;
    this.acc = { hat, glasses };
    if (hat) this.group.add(hat);
    if (glasses) this.group.add(glasses);
  }

  placeAccessories() {
    if (!this.acc || !this.bones || (!this.acc.hat && !this.acc.glasses)) return;
    const top = this.bones.HeadTopEnd, head = this.bones.Head;
    if (!top || !head) return;
    top.updateWorldMatrix(true, false);
    head.getWorldQuaternion(tq);
    this.group.getWorldQuaternion(tq2).invert();
    const q = tq2.multiply(tq).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)));
    const tp = this.group.worldToLocal(top.getWorldPosition(tv));
    if (this.acc.hat) { this.acc.hat.position.set(tp.x, tp.y - 0.06, tp.z); this.acc.hat.quaternion.copy(q); }
    if (this.acc.glasses) { const g = this.group.worldToLocal(head.localToWorld(tv2.set(0, 0.105, 0.115))); this.acc.glasses.position.copy(g); this.acc.glasses.quaternion.copy(q); }
  }

  setSpeaking(on) { if (this.speaking !== on) { this.speaking = on; this.tag.classList.toggle('speaking', on); } }

  say(text) {
    const box = this.tag.querySelector('.bubbles');
    const b = document.createElement('div');
    b.className = 'bubble';
    b.textContent = text.length > 140 ? text.slice(0, 137) + '…' : text;
    box.appendChild(b);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => { b.classList.add('fade'); setTimeout(() => b.remove(), 600); }, 7000);
    // talk with the hands for as long as it takes to say
    this.talkT = clamp(1.6 + text.length * 0.055, 2, 7);
  }

  setEmote(e) { this.emote = e || null; this.emoteT = 0; }

  // A one-off move: a power being cast, a punch, a throw, a hit. Played over the legs when moving.
  // name: a key of CLIP in anim.js; o: as Animator.play, plus full (play full-body even while moving)
  act(name, o = {}) {
    if (!this.anim) return null;
    const moving = this.lastSpeed > 0.8 || this.prevMode === 'fly' || this.prevMode === 'air';
    const upper = o.upper ?? (moving && !o.full);
    return this.anim.play(name, { ...o, upper });
  }
  // held casting stance (beams, channelled spells) until released
  holdCast(on, name = 'castHold') {
    if (!this.anim) return;
    if (on && !this.anim.playing('chan')) this.anim.play(name, { tag: 'chan', upper: true, hold: true, loop: true, fadeIn: 0.15 });
    if (!on) this.anim.stop('chan', 0.25);
  }
  // knocked over, hit, scared: for people on the receiving end of a power
  react(kind) {
    if (!this.anim) return;
    if (kind === 'knock') { this.anim.play('knockdown', { from: 0.05, rate: 1.1, fadeIn: 0.05, fadeOut: 0.3, to: 0.83, tag: 'react' }); this.downT = 1.6; }
    else if (kind === 'hit') this.anim.play('hit', { fadeIn: 0.04, fadeOut: 0.2, tag: 'react' });
    else if (kind === 'die') { this.anim.play('die', { fadeIn: 0.1, hold: true, tag: 'react' }); }
    else if (kind === 'up') { this.anim.stop('react', 0.1); this.anim.play('getUp', { from: 0.1, rate: 1.2, fadeIn: 0.1, fadeOut: 0.25, tag: 'react' }); }
  }

  // pos: feet; heading: yaw; speed: m/s across the ground; mode: idle|walk|run|sprint|crouch|air|swim|
  // fly|glide|swing|climb|sit|sleep|drive|ride. x: { vy, look (world dir for the head), local }
  update(dt, pos, heading, speed, mode, x = {}) {
    this.group.position.copy(pos);
    // shortest-arc turn toward the heading
    let d = heading - this.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const turn = Math.min(1, dt * 12);
    this.heading += d * turn;
    this.group.rotation.y = this.heading;
    const turnRate = dt > 0 ? (d * turn) / dt : 0;
    const accel = dt > 0 ? (speed - this.lastSpeed) / dt : 0;
    this.lastSpeed = speed;
    if (!this.anim) return;
    if (mode === 'run' || mode === 'walk') mode = speed < 0.15 ? 'idle' : mode;
    const A = this.anim, prev = this.prevMode;
    const vy = x.vy ?? 0;
    this.emoteT += dt;
    this.talkT = Math.max(0, this.talkT - dt);
    const ground = GROUND.has(mode);
    const big = this.hero && ((this.hero.move.jump || 0) >= 12 || this.hero.look.scale > 1.3);

    // ---- transitions: take-off, landing, sitting down / standing up, lying down / getting up
    if (mode === 'air' && GROUND.has(prev) && vy > 1.5) A.play(big ? 'heroStart' : 'jumpStart', { from: 0.04, to: 0.5, rate: 1.5, fadeIn: 0.04, fadeOut: 0.22 });
    if (mode === 'air') this.airVy = Math.min(this.airVy, vy); else if (prev !== 'air') this.airVy = 0;
    if (ground && (prev === 'air' || prev === 'glide' || prev === 'swing' || prev === 'fly')) {
      const fall = -this.airVy;
      if (fall > 17 && big) A.play('heroLand', { from: 0.06, to: 1.0, rate: 1.05, fadeIn: 0.03, fadeOut: 0.3 });
      else if (fall > 13 && speed > 4.5) A.play('roll', { from: 0.45, to: 1.42, rate: 1.35, fadeIn: 0.05, fadeOut: 0.25 });
      else if (fall > 11) A.play('land', { from: 0.06, to: 0.95, rate: 1.15, fadeIn: 0.03, fadeOut: 0.3 });
      else if (fall > 3.5) A.play('land', { from: 0.08, to: 0.5, rate: 1.6, fadeIn: 0.03, fadeOut: 0.22, weight: speed > 2 ? 0.45 : 0.8 });
      this.airVy = 0;
    }
    if (mode === 'sit' && prev !== 'sit' && prev !== 'drive' && prev !== 'ride') A.play('sitDown', { from: 0.25, rate: 1.3, fadeIn: 0.1, fadeOut: 0.3 });
    if (prev === 'sit' && mode !== 'sit' && ground) A.play('standUp', { from: 0.1, to: 0.8, rate: 1.6, fadeIn: 0.05, fadeOut: 0.2 });
    if (prev === 'sleep' && mode !== 'sleep') A.play('getUp', { from: 0.15, rate: 1.3, fadeIn: 0.05, fadeOut: 0.25 });
    this.prevMode = mode;
    if (this.downT) { this.downT -= dt; if (this.downT <= 0) { this.downT = 0; this.react('up'); } }

    // ---- layers
    const shots = A.shotWeights(dt);
    const rest = 1 - shots.full;
    const emoting = this.emote && speed < 0.4 && (ground || mode === 'sit');
    this.emoteW += ((emoting ? 1 : 0) - this.emoteW) * Math.min(1, dt * 6);
    const clipEmote = emoting && CLIP_EMOTES[this.emote];
    const talking = (this.talkT > 0 || this.speaking) && !x.busy;
    // the held state: one of these, or 'base' (locomotion); cross-faded as it changes
    let state = 'base', fade = 0.22;
    if (mode === 'sit' || (this.emote === 'sit' && emoting)) { state = talking ? 'sitTalk' : 'sit'; fade = 0.35; }
    else if (mode === 'sleep') { state = 'lie'; fade = 0.5; }
    else if (mode === 'drive' || mode === 'ride') state = 'drive';
    else if (mode === 'air' || mode === 'glide' || mode === 'swing') { state = big && mode === 'air' ? 'heroAir' : 'air'; fade = 0.18; }
    else if (mode === 'climb') { state = 'climb'; fade = 0.15; }
    else if (mode === 'swim') state = 'swim';
    else if (mode === 'fly') { state = 'fly'; fade = 0.3; }
    else if (clipEmote) { state = clipEmote; fade = 0.35; }
    for (const [s, w] of A.blend(dt, state, fade)) {
      const sw = w * rest;
      if (s === 'base') A.gait(dt, speed, sw, mode === 'crouch' ? 'crouch' : this.hero?.move.gait || 'run', this.hero?.move.pace || 1);
      else if (s === 'swim') A.gait(dt, speed, sw, 'swim');
      else if (s === 'fly') A.holdClip('idle', sw, A.stateTime(s, dt, 0.7));
      else if (s === 'lie') A.holdClip('lie', sw, 0, 0.02);
      else if (s === 'climb') A.holdClip('climb', sw, A.stateTime(s, dt, clamp(speed * 0.4 + 0.6, 0.6, 1.4)));
      else A.holdClip(s, sw, A.stateTime(s, dt));
    }
    // talking hands over the legs (the sitting talk is its own clip)
    if (talking && state === 'base' && speed < 3 && !A.playing('talk')) { const s = A.play('talk', { upper: true, tag: 'talk', loop: true, from: Math.random() * 1.5, rate: 1, fadeIn: 0.35, fadeOut: 0.5 }); if (s) s.len = Math.max(2, this.talkT); }
    A.apply(dt);

    // ---- the whole body: lean into turns, tip with acceleration, swim and fly flat
    this.flyT += dt;
    const P = this.pivot;
    const fs = this.flyStyle || 'plain';
    const flying = mode === 'fly';
    const fast = clamp(speed / 16, 0, 1);
    let leanT = 0, pitchT = 0;
    if (ground && speed > 1) {
      leanT = clamp(-turnRate * speed * 0.035, -0.32, 0.32);
      pitchT = clamp(accel * 0.012, -0.12, 0.14) + (speed > 5 ? 0.06 : 0);
    } else if (mode === 'swim') pitchT = speed > 0.4 ? 1.25 : 0.25;
    else if (flying) {
      const flyLean = { super: 1.45, jet: 1.15, float: 0.28, surf: 0.1, wings: 1.2, broom: 0.25, plain: 1.2, hammer: 1.3, cape: 1.4 }[fs] ?? 1.2;
      const climbTilt = clamp(-(x.vy || 0) / Math.max(6, speed + 2), -0.6, 0.6);
      pitchT = speed > 1 ? 0.12 + (flyLean - 0.12) * fast + climbTilt * fast : (fs === 'super' ? 0.08 : 0.03);
      leanT = speed > 1 ? clamp(-turnRate * 0.16 * (0.3 + fast), -0.95, 0.95) : 0;
    } else if (mode === 'glide') { pitchT = 1.25; leanT = clamp(-turnRate * 0.25, -0.6, 0.6); }
    this.lean += (leanT - this.lean) * Math.min(1, dt * (flying ? 3 : 6));
    this.pitch += (pitchT - this.pitch) * Math.min(1, dt * (flying || mode === 'swim' ? 3.5 : 7));
    P.rotation.x = -this.pitch;
    P.rotation.z = this.lean;
    P.position.y = HIP + (flying ? Math.sin(this.flyT * 2.1) * 0.06 * (1 - fast) : 0);
    // seated: the sitting clip puts the hips 0.3 m behind the feet, so the body shifts forward to land
    // them on the seat (the seat spot is where the hips go)
    this.sitW = (this.sitW || 0) + ((mode === 'sit' ? 1 : 0) - (this.sitW || 0)) * Math.min(1, dt * 5);
    P.position.z = -0.27 * this.sitW;

    if (flying) this.flyPose(fs, speed > 1, fast);
    else if (mode === 'glide') this.glidePose();
    else if (mode === 'swing') this.swingPose(x);
    if (this.emoteW > 0.01 && !clipEmote) this.pose(this.emoteW);
    if (mode === 'ride') this.pedalPose(dt);
    // a power being cast: arms and head posed toward the aim, the upper body twisted round to it
    const now = performance.now();
    if (this.cast && this.cast.until && now > this.cast.until) this.cast = null;
    if (this.cast) this.lastCast = this.cast;
    this.castW = (this.castW || 0) + ((this.cast ? 1 : 0) - (this.castW || 0)) * Math.min(1, dt * 14);
    if (this.castW > 0.01 && this.lastCast && mode !== 'sit' && mode !== 'sleep' && mode !== 'drive') this.castPose(this.lastCast, this.castW, speed, flying);
    // the head turns toward what its owner is looking at
    if (x.look && !flying && mode !== 'sleep' && mode !== 'swim') this.lookAt(x.look, mode === 'sit' || speed < 1 ? 0.75 : 0.4);
    // a surfboard or a broom only appears in flight
    if (this.gear && this.gear.flyOnly !== false) {
      let any = false;
      for (const p of this.gear.parts) if (p.tag === 'flyonly') { p.holder.visible = flying; any = true; }
      if (!any) this.gear.flyOnly = false;
    }
    if (this.gear && this.gear.capes.length) {
      const swing = Math.min(1, speed / 9) + (mode === 'air' || mode === 'swing' ? 0.45 : 0);
      const streaming = (flying && speed > 3) || mode === 'glide' ? 1 : 0;
      for (const c of this.gear.capes) {
        const u = c.userData.cape;
        u.uSwing.value += (Math.min(1.4, swing) - u.uSwing.value) * Math.min(1, dt * 4);
        u.uFly.value += (streaming - u.uFly.value) * Math.min(1, dt * 3);
      }
    }
    this.placeAccessories();
  }

  // the neck and head share a turn toward a world direction, within what a neck can do
  lookAt(dir, w) {
    const B = this.bones;
    if (!B.Head || !B.Neck) return;
    const fwd = tv.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    let yaw = Math.atan2(dir.x, dir.z) - Math.atan2(fwd.x, fwd.z);
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    if (Math.abs(yaw) > 2.2) return; // behind us: don't wrench round
    yaw = clamp(yaw, -1.1, 1.1) * w;
    const pitch = clamp(Math.asin(clamp(dir.y, -1, 1)), -0.5, 0.45) * w;
    this.lookYaw = (this.lookYaw || 0) + (yaw - (this.lookYaw || 0)) * 0.15;
    this.lookPitch = (this.lookPitch || 0) + (pitch - (this.lookPitch || 0)) * 0.15;
    const right = tv2.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
    twist(B.Neck, UP, this.lookYaw * 0.45); twist(B.Head, UP, this.lookYaw * 0.55);
    twist(B.Neck, right, this.lookPitch * 0.4); twist(B.Head, right, this.lookPitch * 0.6);
  }

  // Flying poses, worked out along the tipped body: `up` runs from the hips to the head, `down` to the
  // feet, `fwd` is where the chest faces. Legs stay together and long (nobody walks through the air);
  // the arms depend on how this character flies.
  flyPose(fs, moving, fast) {
    const B = this.bones;
    const q = this.pivot.getWorldQuaternion(tq2);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q), down = up.clone().negate();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const t = this.flyT, sway = Math.sin(t * 2.1) * 0.06;
    const hover = !moving;
    // legs: together and pointed when cruising; at a hover one knee bends a little, feet drift
    for (const s of ['Left', 'Right']) {
      const side = s === 'Left' ? -0.06 : 0.06;
      const bend = hover ? (s === 'Left' ? 0.35 : 0.1) + sway : 0.04 + fast * 0.02;
      aim(B[s + 'UpLeg'], B[s + 'Leg'], down.clone().addScaledVector(fwd, hover ? 0.12 + (s === 'Left' ? 0.18 : 0) : -0.08 - fast * 0.1).addScaledVector(right, side), 1);
      aim(B[s + 'Leg'], B[s + 'Foot'], down.clone().addScaledVector(fwd, -bend), 1);
    }
    const arm = (s, d, fore = d) => { aim(B[s + 'Arm'], B[s + 'ForeArm'], d, 1); aim(B[s + 'ForeArm'], B[s + 'Hand'], fore, 1); };
    switch (fs) {
      case 'super': case 'cape':
        // diving flight: one fist punched out ahead along the flight, the other arm along the side; at a
        // hover, hands on hips; at full speed both fists forward
        if (moving && fast > 0.75) { arm('Right', up.clone().addScaledVector(right, 0.12)); arm('Left', up.clone().addScaledVector(right, -0.12)); }
        else if (moving && fast > 0.2) { arm('Right', up.clone().addScaledVector(fwd, 0.1)); arm('Left', down.clone().addScaledVector(right, -0.2).addScaledVector(fwd, -0.15)); }
        else { arm('Right', down.clone().addScaledVector(right, 0.7).addScaledVector(fwd, -0.2), right.clone().negate().addScaledVector(fwd, 0.2)); arm('Left', down.clone().addScaledVector(right, -0.7).addScaledVector(fwd, -0.2), right.clone().addScaledVector(fwd, 0.2)); }
        break;
      case 'jet':
        // hovering, arms down and out, palms to the ground holding him up; cruising, arms back
        // along the body, palms behind him, like a missile
        if (moving && fast > 0.25) { arm('Right', down.clone().addScaledVector(fwd, -0.55).addScaledVector(right, 0.12)); arm('Left', down.clone().addScaledVector(fwd, -0.55).addScaledVector(right, -0.12)); }
        else { arm('Right', down.clone().addScaledVector(right, 0.42).addScaledVector(fwd, 0.05), down.clone().addScaledVector(right, 0.2)); arm('Left', down.clone().addScaledVector(right, -0.42).addScaledVector(fwd, 0.05), down.clone().addScaledVector(right, -0.2)); }
        break;
      case 'hammer':
        // dragged by the spinning hammer, the hammer arm straight out ahead
        if (moving) { arm('Right', up.clone().addScaledVector(fwd, 0.15)); arm('Left', down.clone().addScaledVector(right, -0.3).addScaledVector(fwd, -0.2)); }
        else { arm('Right', right.clone().addScaledVector(down, 0.3).addScaledVector(fwd, 0.3), right.clone().addScaledVector(up, Math.sin(t * 20))); arm('Left', down.clone().addScaledVector(right, -0.35)); }
        break;
      case 'wings':
        arm('Right', down.clone().addScaledVector(right, 0.5).addScaledVector(fwd, -0.4));
        arm('Left', down.clone().addScaledVector(right, -0.5).addScaledVector(fwd, -0.4));
        break;
      case 'surf':
        // standing on the board, knees soft, arms out for balance
        for (const s of ['Left', 'Right']) { const f = s === 'Left' ? 0.35 : -0.35; aim(B[s + 'UpLeg'], B[s + 'Leg'], down.clone().addScaledVector(fwd, f).addScaledVector(right, s === 'Left' ? -0.12 : 0.12), 1); aim(B[s + 'Leg'], B[s + 'Foot'], down.clone().addScaledVector(fwd, -f * 0.3), 1); }
        arm('Right', right.clone().addScaledVector(down, 0.25 + sway).addScaledVector(fwd, 0.1));
        arm('Left', right.clone().negate().addScaledVector(down, 0.25 - sway).addScaledVector(fwd, 0.1));
        break;
      case 'broom':
        // sitting astride, both hands forward on the handle
        for (const s of ['Left', 'Right']) { aim(B[s + 'UpLeg'], B[s + 'Leg'], fwd.clone().addScaledVector(down, 0.3).addScaledVector(right, s === 'Left' ? -0.2 : 0.2), 1); aim(B[s + 'Leg'], B[s + 'Foot'], down.clone().addScaledVector(fwd, -0.2), 1); }
        arm('Right', fwd.clone().addScaledVector(down, 0.5).addScaledVector(right, -0.15)); arm('Left', fwd.clone().addScaledVector(down, 0.5).addScaledVector(right, 0.15));
        break;
      default:
        // levitating sorcerers (Doctor Strange, levitating, Wanda): upright, arms a little out, palms down,
        // drifting with the air
        arm('Right', down.clone().addScaledVector(right, 0.55 + sway).addScaledVector(fwd, 0.15), right.clone().addScaledVector(down, 0.4).addScaledVector(fwd, 0.3));
        arm('Left', down.clone().addScaledVector(right, -0.55 - sway).addScaledVector(fwd, 0.15), right.clone().negate().addScaledVector(down, 0.4).addScaledVector(fwd, 0.3));
    }
  }

  // Poses for using powers. c.kind names the pose, c.dir() the world direction of the aim.
  castPose(c, w, speed, flying) {
    const B = this.bones;
    let dir = c.dir ? c.dir().clone() : new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    // aim offset: the chest turns toward the target while the legs keep going their way
    const fwdBody = new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    let yaw = Math.atan2(-dir.x, -dir.z) - this.heading;
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    if (!flying) { const tw = clamp(yaw, -1.3, 1.3) * w; twist(B.Spine, UP, tw * 0.3); twist(B.Spine1, UP, tw * 0.35); twist(B.Spine2, UP, tw * 0.35); }
    const f = dir.clone(), fh = dir.clone().setY(0).normalize();
    if (fh.lengthSq() < 0.5) fh.copy(fwdBody);
    const right = new THREE.Vector3().crossVectors(fh, UP).normalize(), down = UP.clone().negate();
    const arm = (s, a, fore = a, hand = null) => { aim(B[s + 'Arm'], B[s + 'ForeArm'], a, w); aim(B[s + 'ForeArm'], B[s + 'Hand'], fore, w); if (hand && B[s + 'Finger']) aim(B[s + 'Hand'], B[s + 'Finger'], hand, w); };
    const palmUp = (d) => UP.clone().addScaledVector(d, 0.25);
    const t = this.flyT;
    switch (c.kind) {
      case 'palm': arm('Right', f.clone().addScaledVector(right, 0.05), f, palmUp(f)); break;
      case 'palmL': arm('Left', f.clone().addScaledVector(right, -0.05), f, palmUp(f)); break;
      case 'palms': case 'push': case 'staff':
        arm('Right', f.clone().addScaledVector(right, 0.12), f.clone().addScaledVector(right, -0.06), palmUp(f));
        arm('Left', f.clone().addScaledVector(right, -0.12), f.clone().addScaledVector(right, 0.06), palmUp(f));
        break;
      case 'kame2':
        // both hands thrust out together, heels touching
        arm('Right', f.clone().addScaledVector(right, 0.1), f.clone().addScaledVector(right, -0.12), f.clone().addScaledVector(UP, 0.4));
        arm('Left', f.clone().addScaledVector(right, -0.1), f.clone().addScaledVector(right, 0.12), f.clone().addScaledVector(UP, -0.4));
        break;
      case 'kame':
        // the charge: cupped hands drawn back to the right hip, the body turned away
        twist(B.Spine1, UP, -0.35 * w); twist(B.Spine2, UP, -0.25 * w);
        arm('Right', down.clone().multiplyScalar(0.7).addScaledVector(fh, -0.55).addScaledVector(right, 0.35), fh.clone().multiplyScalar(0.25).addScaledVector(right, -0.4).addScaledVector(down, 0.1), down.clone().addScaledVector(right, -0.4));
        arm('Left', down.clone().multiplyScalar(0.5).addScaledVector(fh, -0.2).addScaledVector(right, 0.75), fh.clone().multiplyScalar(-0.1).addScaledVector(right, 0.6).addScaledVector(down, 0.2), UP.clone().addScaledVector(right, 0.3));
        break;
      case 'chest':
        // arms swept back and down, chest out (the unibeam)
        arm('Right', down.clone().multiplyScalar(0.6).addScaledVector(fh, -0.75).addScaledVector(right, 0.45));
        arm('Left', down.clone().multiplyScalar(0.6).addScaledVector(fh, -0.75).addScaledVector(right, -0.45));
        twist(B.Spine2, right, -0.2 * w);
        break;
      case 'raise': arm('Right', UP.clone().addScaledVector(fh, 0.12).addScaledVector(right, 0.12), UP.clone().addScaledVector(fh, 0.05)); break;
      case 'raiseL': arm('Left', UP.clone().addScaledVector(fh, 0.25).addScaledVector(right, -0.15), UP.clone().addScaledVector(fh, 0.2)); break;
      case 'raise2':
        arm('Right', UP.clone().addScaledVector(right, 0.55).addScaledVector(fh, 0.1), UP.clone().addScaledVector(right, 0.4));
        arm('Left', UP.clone().addScaledVector(right, -0.55).addScaledVector(fh, 0.1), UP.clone().addScaledVector(right, -0.4));
        break;
      case 'point': case 'gun': arm('Right', f, f); if (c.kind === 'gun') arm('Left', f.clone().addScaledVector(right, 0.35).addScaledVector(down, 0.15), f.clone().addScaledVector(right, 0.5)); break;
      case 'choke': arm('Right', f.clone().addScaledVector(UP, 0.15), f.clone().addScaledVector(UP, 0.2), f.clone().addScaledVector(down, 0.5)); break;
      case 'lift':
        arm('Right', f.clone().addScaledVector(UP, 0.45).addScaledVector(right, 0.35), f.clone().addScaledVector(UP, 0.7).addScaledVector(right, 0.2), UP);
        arm('Left', f.clone().addScaledVector(UP, 0.45).addScaledVector(right, -0.35), f.clone().addScaledVector(UP, 0.7).addScaledVector(right, -0.2), UP);
        break;
      case 'cross':
        // forearms crossed in front of the face (the bracelets, a kinetic charge)
        arm('Right', fh.clone().multiplyScalar(0.7).addScaledVector(right, 0.25).addScaledVector(down, 0.2), UP.clone().multiplyScalar(0.8).addScaledVector(right, -0.7).addScaledVector(fh, 0.2));
        arm('Left', fh.clone().multiplyScalar(0.7).addScaledVector(right, -0.25).addScaledVector(down, 0.2), UP.clone().multiplyScalar(0.8).addScaledVector(right, 0.7).addScaledVector(fh, 0.25));
        break;
      case 'clap':
        arm('Right', fh.clone().addScaledVector(right, 0.2).addScaledVector(down, 0.05), fh.clone().addScaledVector(right, -0.6));
        arm('Left', fh.clone().addScaledVector(right, -0.2).addScaledVector(down, 0.05), fh.clone().addScaledVector(right, 0.6));
        break;
      case 'circle': {
        // drawing a circle in the air (the sling ring)
        const a = t * 9;
        arm('Right', f.clone().addScaledVector(right, 0.2 + Math.cos(a) * 0.25).addScaledVector(UP, Math.sin(a) * 0.25), f.clone().addScaledVector(right, Math.cos(a) * 0.4).addScaledVector(UP, Math.sin(a) * 0.4));
        arm('Left', fh.clone().multiplyScalar(0.6).addScaledVector(right, -0.3).addScaledVector(down, 0.2), fh.clone().addScaledVector(UP, 0.4));
        break;
      }
      case 'forehead':
        // two fingers to the forehead (Instant Transmission)
        arm('Right', fh.clone().multiplyScalar(0.35).addScaledVector(right, 0.55).addScaledVector(UP, 0.05), UP.clone().multiplyScalar(0.55).addScaledVector(right, -0.75).addScaledVector(fh, 0.2), UP);
        break;
      case 'bow':
        // the bow arm out toward the target, the string hand drawn back to the cheek
        arm('Left', f.clone().addScaledVector(right, -0.05), f, UP);
        arm('Right', fh.clone().multiplyScalar(0.3).addScaledVector(right, 0.65).addScaledVector(UP, 0.08), right.clone().multiplyScalar(-0.85).addScaledVector(fh, -0.1).addScaledVector(UP, 0.12));
        break;
      case 'eyes': break;
    }
    // the head follows the aim
    if (c.kind !== 'forehead' && c.kind !== 'kame') this.lookAt(dir, w);
  }

  // Cape glide: arms out holding the cape wide, legs trailing
  glidePose() {
    const B = this.bones;
    const q = this.pivot.getWorldQuaternion(tq2);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q), down = up.clone().negate();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q), right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    for (const [s, sg] of [['Left', -1], ['Right', 1]]) {
      aim(B[s + 'Arm'], B[s + 'ForeArm'], right.clone().multiplyScalar(sg).addScaledVector(up, 0.1).addScaledVector(fwd, -0.15), 1);
      aim(B[s + 'ForeArm'], B[s + 'Hand'], right.clone().multiplyScalar(sg).addScaledVector(up, 0.05), 1);
      aim(B[s + 'UpLeg'], B[s + 'Leg'], down.clone().addScaledVector(right, sg * 0.1), 1);
      aim(B[s + 'Leg'], B[s + 'Foot'], down.clone().addScaledVector(fwd, -0.15), 1);
    }
  }

  // web-swinging: the line hand reaches up to the anchor, the body hangs from it, legs swing through
  swingPose(x) {
    const B = this.bones;
    if (!x.anchor) return;
    const hand = B.RightHand ? B.RightHand.getWorldPosition(new THREE.Vector3()) : this.group.position.clone();
    const toA = x.anchor.clone().sub(hand).normalize();
    aim(B.RightArm, B.RightForeArm, toA, 1); aim(B.RightForeArm, B.RightHand, toA, 1);
    const fwd = new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    const right = new THREE.Vector3().crossVectors(fwd, UP);
    const ph = Math.sin(this.flyT * 3.2);
    aim(B.LeftArm, B.LeftForeArm, fwd.clone().multiplyScalar(-0.3).addScaledVector(right, -0.8).addScaledVector(UP, -0.3), 1);
    for (const [s, k] of [['Left', 1], ['Right', -1]]) {
      aim(B[s + 'UpLeg'], B[s + 'Leg'], UP.clone().negate().addScaledVector(fwd, 0.35 + ph * 0.25 * k), 1);
      aim(B[s + 'Leg'], B[s + 'Foot'], UP.clone().negate().addScaledVector(fwd, -0.4 + ph * 0.2), 1);
    }
  }

  // bicycle: the driving clip's arms on the bars, legs turning the pedals half a turn apart
  pedalPose(dt) {
    const B = this.bones;
    this.pedal = (this.pedal || 0) + dt * Math.min(9, this.rideSpeed || 0) * 1.6;
    const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(UP, this.heading);
    const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
    for (const [s, ph] of [['Left', 0], ['Right', Math.PI]]) {
      const a = this.pedal + ph;
      aim(B[s + 'UpLeg'], B[s + 'Leg'], fwd.clone().multiplyScalar(0.75 + Math.sin(a) * 0.25).addScaledVector(UP, -0.75 + Math.cos(a) * 0.2).addScaledVector(right, s === 'Left' ? -0.06 : 0.06), 1);
      aim(B[s + 'Leg'], B[s + 'Foot'], UP.clone().negate().addScaledVector(fwd, 0.1 + Math.sin(a) * 0.25), 1);
    }
  }

  // gestures posed by hand: wave, cheer, point, clap
  pose(w) {
    const B = this.bones, t = this.emoteT;
    const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(UP, this.heading);
    const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
    const e = this.emote;
    if (e === 'wave') {
      aim(B.RightArm, B.RightForeArm, right.clone().multiplyScalar(0.6).add(UP).addScaledVector(fwd, 0.2), w);
      aim(B.RightForeArm, B.RightHand, UP.clone().addScaledVector(right, Math.sin(t * 9) * 0.45), w);
    } else if (e === 'cheer') {
      const k = 0.15 * Math.sin(t * 8);
      aim(B.RightArm, B.RightForeArm, UP.clone().addScaledVector(right, 0.35 + k), w);
      aim(B.LeftArm, B.LeftForeArm, UP.clone().addScaledVector(right, -0.35 - k), w);
      aim(B.RightForeArm, B.RightHand, UP, w); aim(B.LeftForeArm, B.LeftHand, UP, w);
      this.pivot.position.y += Math.abs(Math.sin(t * 8)) * 0.08 * w;
    } else if (e === 'point') {
      aim(B.RightArm, B.RightForeArm, fwd.clone().addScaledVector(UP, 0.15), w);
      aim(B.RightForeArm, B.RightHand, fwd.clone().addScaledVector(UP, 0.15), w);
    } else if (e === 'clap') {
      const open = 0.25 + Math.max(0, Math.sin(t * 11)) * 0.35;
      aim(B.RightArm, B.RightForeArm, fwd.clone().addScaledVector(UP, -0.6).addScaledVector(right, 0.35), w);
      aim(B.LeftArm, B.LeftForeArm, fwd.clone().addScaledVector(UP, -0.6).addScaledVector(right, -0.35), w);
      aim(B.RightForeArm, B.RightHand, fwd.clone().addScaledVector(UP, 0.5).addScaledVector(right, -0.55 + open), w);
      aim(B.LeftForeArm, B.LeftHand, fwd.clone().addScaledVector(UP, 0.5).addScaledVector(right, 0.55 - open), w);
    } else if (e === 'crossed') {
      // arms crossed over the chest, fists at the shoulders
      aim(B.RightArm, B.RightForeArm, fwd.clone().multiplyScalar(0.5).addScaledVector(UP, -0.55).addScaledVector(right, -0.25), w);
      aim(B.RightForeArm, B.RightHand, UP.clone().addScaledVector(right, -0.9).addScaledVector(fwd, 0.3), w);
      aim(B.LeftArm, B.LeftForeArm, fwd.clone().multiplyScalar(0.5).addScaledVector(UP, -0.55).addScaledVector(right, 0.25), w);
      aim(B.LeftForeArm, B.LeftHand, UP.clone().addScaledVector(right, 0.9).addScaledVector(fwd, 0.35), w);
    }
  }

  dispose() {
    this.disposed = true;
    this.group.remove(this.label);
    this.tag.remove();
    this.scene.remove(this.group);
  }
}
