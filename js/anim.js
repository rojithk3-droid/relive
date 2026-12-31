// The body everyone wears and how it moves. Two mannequins (a man and a woman) share one skeleton and
// one library of 86 motion-captured clips (Quaternius' Universal Animation Library, CC0, kept in
// assets/body/): idle, walk, jog, sprint, crouch, jump start/loop/land, roll, swim, sit down / sit /
// stand up, lie down and get up, talk, drive, dance, spell casting, punches, throws, sword swings, hit
// reactions and more.
//
// The Animator below plays them in layers, the way third-person games do:
//   base   - locomotion: idle / walk / jog / sprint (or crouch, or swim) blended by speed and kept in
//            step with one shared phase, so blending between gaits never makes the feet slide or stutter
//   pose   - a held full-body state (sitting, lying, driving, airborne, dancing)
//   shot   - one-off full-body moves with fade in and out (take-off, landing, roll, hit, sit down)
//   upper  - upper-body moves played over whatever the legs are doing (talking, casting, punching,
//            throwing while running)
// Every clip runs on a time we set by hand (timeScale 0), so nothing drifts and every blend is ours.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = new URL('../assets/body/', import.meta.url).href;

// Mixamo-style names (what the rest of the code asks for) -> this skeleton's names
export const BONE_ALIAS = {
  Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03', Neck: 'neck_01', Head: 'Head',
  LeftShoulder: 'clavicle_l', LeftArm: 'upperarm_l', LeftForeArm: 'lowerarm_l', LeftHand: 'hand_l',
  RightShoulder: 'clavicle_r', RightArm: 'upperarm_r', RightForeArm: 'lowerarm_r', RightHand: 'hand_r',
  LeftUpLeg: 'thigh_l', LeftLeg: 'calf_l', LeftFoot: 'foot_l', LeftToeBase: 'ball_l',
  RightUpLeg: 'thigh_r', RightLeg: 'calf_r', RightFoot: 'foot_r', RightToeBase: 'ball_r',
};

// what each move is called in the library
export const CLIP = {
  idle: 'Idle_Loop', walk: 'Walk_Loop', jog: 'Jog_Fwd_Loop', sprint: 'Sprint_Loop',
  crouchIdle: 'Crouch_Idle_Loop', crouch: 'Crouch_Fwd_Loop', swimIdle: 'Swim_Idle_Loop', swim: 'Swim_Fwd_Loop',
  jumpStart: 'Jump_Start', air: 'Jump_Loop', land: 'Jump_Land', roll: 'Roll',
  heroStart: 'NinjaJump_Start', heroAir: 'NinjaJump_Idle_Loop', heroLand: 'NinjaJump_Land',
  sitDown: 'Sitting_Enter', sit: 'Sitting_Idle_Loop', sitTalk: 'Sitting_Talking_Loop', standUp: 'Sitting_Exit',
  lie: 'LayToIdle', getUp: 'LayToIdle', talk: 'Idle_Talking_Loop', phone: 'Idle_TalkingPhone_Loop',
  fold: 'Idle_FoldArms_Loop', yes: 'Yes', no: 'Idle_No_Loop', dance: 'Dance_Loop', drive: 'Driving_Loop',
  castIn: 'Spell_Simple_Enter', castHold: 'Spell_Simple_Idle_Loop', cast: 'Spell_Simple_Shoot', castOut: 'Spell_Simple_Exit',
  jab: 'Punch_Jab', cross: 'Punch_Cross', hook: 'Melee_Hook', throw: 'OverhandThrow', sword: 'Sword_Attack',
  swordHeavy: 'Sword_Heavy_Combo', swordDash: 'Sword_Dash', shieldDash: 'Shield_Dash', shieldBash: 'Shield_OneShot',
  shieldIdle: 'Idle_Shield_Loop', block: 'Sword_Block', aim: 'Pistol_Aim_Neutral', aimUp: 'Pistol_Aim_Up', shoot: 'Pistol_Shoot',
  hit: 'Hit_Chest', hitHead: 'Hit_Head', knockdown: 'Hit_Knockback', die: 'Death01', kneel: 'Fixing_Kneeling',
  interact: 'Interact', pickup: 'PickUp_Table', climb: 'ClimbUp_1m', slideIn: 'Slide_Start', slide: 'Slide_Loop', slideOut: 'Slide_Exit',
  push: 'Push_Loop', carry: 'Walk_Carry_Loop', eat: 'Consume', harvest: 'Farm_Harvest', plant: 'Farm_PlantSeed', water: 'Farm_Watering',
  chop: 'TreeChopping_Loop', zombie: 'Zombie_Walk_Fwd_Loop', zombieIdle: 'Zombie_Idle_Loop', torch: 'Idle_Torch_Loop', lantern: 'Idle_Lantern_Loop',
  formal: 'Walk_Formal_Loop', open: 'Chest_Open', rail: 'Idle_Rail_Loop', call: 'Idle_Rail_Call',
};

// the speed (m/s) each gait covers at its natural playback rate (measured from the planted foot)
export const GAIT = { walk: 0.98, jog: 3.3, sprint: 5.6, crouch: 0.72, swim: 1.1 };

// bones the upper-body layer owns (spine up, arms, hands and fingers)
const UPPER = /^(spine_02|spine_03|neck_01|Head|clavicle_|upperarm_|lowerarm_|hand_|index_|middle_|ring_|pinky_|thumb_)/;

let rigPromise = null;
export function loadRig() {
  if (rigPromise) return rigPromise;
  const loader = new GLTFLoader();
  const get = (f) => new Promise((res) => loader.load(BASE + f, res, undefined, () => res(null)));
  rigPromise = Promise.all([get('UAL1.glb'), get('UAL2.glb'), get('Mannequin_F.glb')]).then(([a, b, f]) => {
    if (!a) return null;
    const clips = {}, upper = {};
    for (const c of [...a.animations, ...(b ? b.animations : [])]) {
      // rotations only (plus the hips' height): the clips then fit both bodies and any hero's proportions
      const tracks = c.tracks.filter((t) => t.name.endsWith('.quaternion') || t.name === 'pelvis.position');
      clips[c.name] = new THREE.AnimationClip(c.name, c.duration, tracks);
      upper[c.name] = new THREE.AnimationClip(c.name + '#upper', c.duration, tracks.filter((t) => UPPER.test(t.name.split('.')[0])));
    }
    const prep = (g) => {
      if (!g) return null;
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      return g.scene;
    };
    return { man: prep(a), woman: prep(f) || prep(a), clips, upper };
  });
  return rigPromise;
}

// joints by name; Mixamo-style names are translated
export function bone(root, name) {
  const want = BONE_ALIAS[name] || name;
  let hit = null;
  root.traverse((o) => { if (!hit && o.isBone && o.name === want) hit = o; });
  return hit;
}

const ease = (x) => x * x * (3 - 2 * x);

export class Animator {
  constructor(model, rig) {
    this.rig = rig;
    this.mixer = new THREE.AnimationMixer(model);
    this.acts = new Map();      // key -> { a: AnimationAction, idle: seconds unused }
    this.want = new Map();      // key -> { w, t } for this frame
    this.shots = [];            // one-off moves in flight
    this.phase = 0;             // the shared gait phase, 0..1
    this.pose = { key: null, w: 0, t: 0, prev: null, pw: 0, pt: 0 };
  }

  key(name, upper) { return (upper ? '^' : '') + name; }
  action(name, upper = false) {
    const k = this.key(name, upper);
    let e = this.acts.get(k);
    if (!e) {
      const clip = (upper ? this.rig.upper : this.rig.clips)[CLIP[name] || name];
      if (!clip) return null;
      const a = this.mixer.clipAction(clip);
      a.timeScale = 0; a.weight = 0; a.play();
      e = { a, idle: 0, dur: clip.duration };
      this.acts.set(k, e);
    } else if (!e.a.isRunning()) { e.a.play(); e.a.timeScale = 0; }
    return e;
  }
  dur(name) { const c = this.rig.clips[CLIP[name] || name]; return c ? c.duration : 1; }
  has(name) { return !!this.rig.clips[CLIP[name] || name]; }

  // ask for a clip at a weight and a time (seconds) this frame
  add(name, w, t, upper = false) {
    if (w <= 0.001) return;
    const k = this.key(name, upper), cur = this.want.get(k);
    if (cur) { cur.w += w; return; }
    this.want.set(k, { name, upper, w, t });
  }

  // one-off move. o: { from, to (clip seconds), rate, fadeIn, fadeOut, upper, weight, hold (keep the
  // last frame until released) }. Returns the shot so the caller can cut it short.
  play(name, o = {}) {
    if (!this.has(name)) return null;
    const d = this.dur(name);
    const s = { name, t: 0, from: o.from ?? 0, to: Math.min(d, o.to ?? d), rate: o.rate ?? 1, fadeIn: o.fadeIn ?? 0.12, fadeOut: o.fadeOut ?? 0.2, upper: !!o.upper, weight: o.weight ?? 1, hold: !!o.hold, loop: !!o.loop, tag: o.tag };
    s.len = (s.to - s.from) / s.rate;
    // the same move on the same layer restarts instead of stacking
    this.shots = this.shots.filter((x) => !(x.upper === s.upper && (x.tag ? x.tag === s.tag : x.name === name)));
    this.shots.push(s);
    return s;
  }
  stop(tagOrName, fade = 0.2) { for (const s of this.shots) if (s.tag === tagOrName || s.name === tagOrName) { s.release = true; s.fadeOut = Math.min(s.fadeOut, fade); s.len = Math.min(s.len, s.t + fade); s.hold = false; } }
  playing(tagOrName) { return this.shots.some((s) => (s.tag === tagOrName || s.name === tagOrName) && !s.release); }

  // full-body weight the shots take (the base and pose fill the rest), and the upper-body cover
  shotWeights(dt) {
    let full = 0, up = 0;
    for (const s of this.shots) {
      s.t += dt;
      const end = s.hold ? Infinity : s.len;
      const fi = s.fadeIn > 0 ? Math.min(1, s.t / s.fadeIn) : 1;
      const fo = s.hold ? 1 : s.fadeOut > 0 ? Math.min(1, Math.max(0, (end - s.t) / s.fadeOut)) : 1;
      s.w = ease(Math.min(fi, fo)) * s.weight;
      s.clipT = s.loop ? s.from + ((s.t * s.rate) % Math.max(0.01, s.to - s.from)) : Math.min(s.to - 1e-3, s.from + (s.hold ? s.t : Math.min(s.t, s.len)) * s.rate);
      if (s.upper) up = Math.max(up, s.w); else full = Math.max(full, s.w);
    }
    this.shots = this.shots.filter((s) => s.hold || s.t < s.len);
    return { full: Math.min(1, full), up: Math.min(1, up) };
  }

  // the gait blend: speed (m/s) -> idle / walk / jog / sprint weights, all on one phase
  gait(dt, speed, w, set = 'run', paceMul = 1) {
    if (w <= 0.001) return;
    let names, speeds;
    if (set === 'crouch') { names = ['crouchIdle', 'crouch']; speeds = [0, 0.9]; }
    else if (set === 'swim') { names = ['swimIdle', 'swim']; speeds = [0, 1.4]; }
    else if (set === 'zombie') { names = ['zombieIdle', 'zombie']; speeds = [0, 0.9]; }
    else { names = ['idle', 'walk', 'jog', 'sprint']; speeds = [0, 1.35, 3.6, 6.4]; }
    // weights from the two neighbouring speeds
    const ws = names.map(() => 0);
    if (speed <= speeds[0] + 0.05) ws[0] = 1;
    else if (speed >= speeds[speeds.length - 1]) ws[ws.length - 1] = 1;
    else for (let i = 0; i < speeds.length - 1; i++) if (speed >= speeds[i] && speed <= speeds[i + 1]) { const f = (speed - speeds[i]) / (speeds[i + 1] - speeds[i]); ws[i] = 1 - f; ws[i + 1] = f; break; }
    // cycles per second: each moving gait wants speed / natural speed of playback, blended
    const nat = { walk: GAIT.walk, jog: GAIT.jog, sprint: GAIT.sprint, crouch: GAIT.crouch, swim: GAIT.swim, zombie: 0.6 };
    let freq = 0, wm = 0;
    names.forEach((n, i) => { if (i && ws[i] > 0) { const rate = THREE.MathUtils.clamp((speed / nat[n]) * paceMul, 0.55, n === 'sprint' ? 2.2 : 1.9); freq += ws[i] * rate / this.dur(n); wm += ws[i]; } });
    if (wm > 0) this.phase = (this.phase + dt * freq / wm) % 1;
    names.forEach((n, i) => {
      if (ws[i] <= 0) return;
      const t = i === 0 ? (this.idleT = ((this.idleT || 0) + dt) % this.dur(n)) : this.phase * this.dur(n);
      this.add(n, ws[i] * w, t);
    });
  }

  // Which full-body state we're in ('base' = locomotion, or a held pose like 'sit'), cross-faded when
  // it changes. Returns [[state, weight], ...] summing to 1: the caller draws each state at its weight.
  blend(dt, key, fade = 0.25) {
    const P = this.pose;
    if (key !== P.key) {
      // the outgoing state keeps whatever share it had; anything older drops out
      if (P.key) { P.prev = P.key; P.pw = P.w; }
      P.key = key; P.w = 0;
      P.times = P.times || {};
      if (key !== P.prev) P.times[key] = 0;
    }
    P.w = Math.min(1, P.w + dt / fade);
    P.pw = Math.max(0, P.pw - dt / fade);
    const a = ease(P.w), b = P.prev && P.prev !== P.key ? ease(P.pw) : 0;
    const s = a + b || 1;
    const out = [[P.key, a / s]];
    if (b > 0.001) out.push([P.prev, b / s]);
    return out;
  }
  // seconds a held state has been running (for looping its clip)
  stateTime(key, dt, rate = 1) { const T = this.pose.times || (this.pose.times = {}); T[key] = (T[key] || 0) + dt * rate; return T[key]; }
  // a held clip at weight w: looped, or frozen at `at` seconds
  holdClip(name, w, t, at) { const d = this.dur(name); this.add(name, w, at !== undefined ? Math.min(d - 1e-3, at) : t % d); }

  // push everything to the mixer
  apply(dt) {
    // shots last: their weights scale against what's already asked for
    let full = 0;
    for (const v of this.want.values()) if (!v.upper) full += v.w;
    for (const s of this.shots) {
      if (s.w <= 0) continue;
      if (s.upper) {
        // the upper-body layer covers a fraction s.w of whatever the legs are doing: the mixer normalises
        // by total weight, so cover f needs weight f / (1 - f) x what is already on those bones
        const f = Math.min(0.96, s.w);
        this.add(s.name, (f / (1 - f)) * Math.max(0.2, full), s.clipT, true);
      } else this.add(s.name, s.w, s.clipT);
    }
    for (const [k, e] of this.acts) {
      const w = this.want.get(k);
      if (w) { e.a.weight = w.w; e.a.time = w.t; e.idle = 0; if (!e.a.isRunning()) e.a.play(); }
      else { e.a.weight = 0; e.idle += dt; if (e.idle > 1.5 && e.a.isRunning()) e.a.stop(); }
    }
    for (const v of this.want.values()) if (!this.acts.has(this.key(v.name, v.upper))) { const e = this.action(v.name, v.upper); if (e) { e.a.weight = v.w; e.a.time = v.t; } }
    this.want.clear();
    this.mixer.update(0);
  }
}
