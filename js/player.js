// The local player: movement the way third-person action games do it, a vertical-capsule body that walks
// up stairs/ramps/roofs and stands on anything built, swimming, flight, and an orbit camera (right-drag
// to look around, wheel to zoom) that pulls in rather than clipping through walls.
//
// On foot the character has weight: it speeds up and slows down over a moment instead of snapping, turns
// toward where you steer at a limited rate (tight at a walk, wide arcs at a sprint, slowing through
// sharp turns), jogs by default, sprints with Shift, walks with Alt or Caps Lock and crouches with C.
// Jumps are forgiving (pressed a moment early or a moment after running off a ledge still count), go
// higher the longer Space is held, and come down faster than they go up. Hard landings cost a beat.
//
// Flight steers by the camera: W flies where you look, Space climbs, C dives, Shift boosts. Speed builds
// up and bleeds off, the turning circle widens with speed, letting go glides you to a hover, and diving
// into the ground at speed ends in a superhero landing.
import * as THREE from 'three';
import { HALF, SEA, SPAWN } from './config.js';
import { ITEMS } from './catalog.js';

const RADIUS = 0.32, HEIGHT = 1.75, STEP = 0.55;
const GRAV_UP = 21, GRAV_DOWN = 31, TERMINAL = 58;
const WALK = 1.35, JOG = 3.6, SPRINT = 6.4, CROUCH = 1.1;
const clamp = THREE.MathUtils.clamp;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export class Player {
  constructor(camera, dom, terrain, objects, trees) {
    this.camera = camera;
    this.dom = dom;
    this.terrain = terrain;
    this.objects = objects;
    this.trees = trees;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.camYaw = 0;
    this.camPitch = -0.28;
    this.camDist = 7;
    this.camTarget = new THREE.Vector3();
    this.camSmooth = new THREE.Vector3();
    this.flying = false;
    this.onGround = false;
    this.mode = 'idle';
    this.speed = 0;
    this.keys = new Set();
    this.dragging = false;
    this.inputEnabled = true;
    this.sitting = false;
    this.crouching = false;
    this.walkToggle = false;
    this.jumpBuffer = 0;
    this.coyote = 0;
    this.jumpHeld = 0;
    this.landLag = 0;
    this.fov0 = camera.fov;
    // free camera: detached from the avatar, flies over the land for building (WASD pans the focus point)
    this.freeCam = false;
    this.focus = new THREE.Vector3();
    this.focusGoal = null;          // smooth glide target for the focus
    this.qeOrbit = false;           // Q/E orbit the free camera when no build tool wants them
    this.camDistSmooth = 7;
    this.settings = { sens: 1, invertY: false };
    this.bind();
  }

  bind() {
    addEventListener('keydown', (e) => {
      if (!this.inputEnabled || e.target.closest('input, textarea, select')) return;
      if (e.code === 'AltLeft' || e.code === 'AltRight') e.preventDefault();
      this.keys.add(e.code);
      if (e.code === 'KeyF' && !e.ctrlKey && !this.freeCam && !this.vehicle && !e.repeat) this.setFlying(!this.flying);
      if (e.code === 'KeyV' && !e.ctrlKey) this.setFreeCam(!this.freeCam);
      if (e.code === 'Space' && !e.repeat) this.jumpBuffer = 0.15;
      if (e.code === 'CapsLock') this.walkToggle = !this.walkToggle;
      if (e.code === 'KeyC' && !e.ctrlKey && !this.flying && !this.freeCam && !e.repeat && this.onGround) this.crouching = !this.crouching;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    let lx = 0, ly = 0;
    this.dom.addEventListener('pointerdown', (e) => {
      // right button, or left button with Alt, orbits the camera; plain left-drag orbits in explore mode;
      // the middle button pans (and switches to the free camera)
      if (e.button === 2 || e.button === 1 || (e.button === 0 && (e.altKey || this.leftDragOrbits))) {
        if (e.button === 1) { e.preventDefault(); if (!this.freeCam) this.setFreeCam(true); }
        this.dragging = true; this.panning = e.button === 1 || (e.button === 2 && e.shiftKey);
        this.dragMoved = 0; lx = e.clientX; ly = e.clientY;
        this.dom.setPointerCapture(e.pointerId);
      }
    });
    this.dom.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
      this.dragMoved += Math.abs(dx) + Math.abs(dy);
      this.lastLook = performance.now();
      if (this.panning && this.freeCam) {
        // drag the ground under the cursor: move the focus against the drag, scaled by how far out we are
        const k = this.camDist * 0.0022;
        const cy = Math.cos(this.camYaw), sy = Math.sin(this.camYaw);
        this.focus.x -= (dx * cy + dy * sy) * k;
        this.focus.z -= (-dx * sy + dy * cy) * k;
        this.focusGoal = null;
        return;
      }
      this.camYaw -= dx * 0.005 * this.settings.sens;
      this.camPitch -= dy * 0.004 * this.settings.sens * (this.settings.invertY ? -1 : 1);
      this.camPitch = clamp(this.camPitch, -1.5, 1.2);
    });
    const end = (e) => { if (this.dragging) { this.dragging = false; try { this.dom.releasePointerCapture(e.pointerId); } catch { } } };
    this.dom.addEventListener('pointerup', end);
    this.dom.addEventListener('pointercancel', end);
    this.dom.addEventListener('contextmenu', (e) => e.preventDefault());
    this.dom.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll on middle-drag
    this.dom.addEventListener('wheel', (e) => {
      if (this.wheelBlocked && this.wheelBlocked(e)) return;
      this.camDist = clamp(this.camDist * (e.deltaY > 0 ? 1.12 : 0.89), this.freeCam ? 3 : 0.6, this.freeCam ? 320 : 120);
    }, { passive: true });
  }

  // take off (a crouch-and-spring, a burst of speed upward) or stop flying and drop
  setFlying(on) {
    if (on === this.flying) return;
    this.flying = on;
    this.crouching = false;
    if (on) { this.vel.y = Math.max(this.vel.y, this.onGround ? 9 : 3); this.onGround = false; this.flyBoost = 0; this.onTakeoff && this.onTakeoff(); }
    this.onToggleFly && this.onToggleFly(on);
  }

  // opts: { at: Vector3 to glide to, dist, pitch }
  setFreeCam(on, opts = {}) {
    if (on && !this.freeCam) {
      this.focus.set(this.pos.x, this.pos.y + 1, this.pos.z);
      this.savedCam = { dist: this.camDist, pitch: this.camPitch };
    }
    if (!on && this.freeCam && this.savedCam) { this.camDist = this.savedCam.dist; this.camPitch = this.savedCam.pitch; }
    this.freeCam = on;
    if (on) {
      if (opts.dist) this.camDist = opts.dist; else if (this.camDist < 14) this.camDist = 22;
      if (opts.pitch !== undefined) this.camPitch = opts.pitch; else if (this.camPitch > -0.35) this.camPitch = -0.55;
      if (opts.at) this.focusGoal = opts.at.clone();
    }
    this.vel.x = this.vel.z = 0;
    this.onFreeCam && this.onFreeCam(on);
  }

  // WASD / arrows move the free camera's focus across the land, Q/E orbit, wheel zooms
  updateFreeCam(dt, inputActive) {
    if (inputActive && this.inputEnabled) {
      let ix = 0, iz = 0;
      if (this.key('KeyW', 'ArrowUp')) iz -= 1;
      if (this.key('KeyS', 'ArrowDown')) iz += 1;
      if (this.key('KeyA', 'ArrowLeft')) ix -= 1;
      if (this.key('KeyD', 'ArrowRight')) ix += 1;
      const len = Math.hypot(ix, iz);
      if (len) {
        const sp = (6 + this.camDist * 0.7) * (this.key('ShiftLeft', 'ShiftRight') ? 2.5 : 1) * dt / len;
        const cy = Math.cos(this.camYaw), sy = Math.sin(this.camYaw);
        this.focus.x += (ix * cy + iz * sy) * sp;
        this.focus.z += (-ix * sy + iz * cy) * sp;
        this.focusGoal = null;
      }
      if (this.qeOrbit) {
        if (this.key('KeyQ')) this.camYaw += dt * 1.5;
        if (this.key('KeyE')) this.camYaw -= dt * 1.5;
      }
    }
    if (this.focusGoal) {
      this.focus.lerp(this.focusGoal, Math.min(1, dt * 4));
      if (this.focus.distanceTo(this.focusGoal) < 0.05) this.focusGoal = null;
    }
    const lim = HALF + 300;
    this.focus.x = clamp(this.focus.x, -lim, lim);
    this.focus.z = clamp(this.focus.z, -lim, lim);
    // ride along the ground (or the water surface)
    const g = Math.max(this.terrain.heightAt(this.focus.x, this.focus.z), SEA) + 1;
    if (!this.focusGoal) this.focus.y += (g - this.focus.y) * Math.min(1, dt * 5);
  }

  setPosition(x, y, z) {
    this.seat = null;
    this.sitting = false;
    // land on the ground or a ground-floor slab, never on a roof
    this.pos.set(x, y ?? this.groundAt(x, z, this.terrain.heightAt(x, z) + 1.2, 0), z);
    this.vel.set(0, 0, 0);
  }

  key(...codes) { return codes.some((c) => this.keys.has(c)); }

  // highest walkable surface under (x,z) not more than `reach` above the feet
  groundAt(x, z, feetY, reach = STEP) {
    let g = this.terrain.heightAt(x, z);
    for (const { rec, col } of this.objects.colliders(x, z, 1)) {
      const top = this.surfaceTop(rec, col, x, z, RADIUS * 0.6);
      if (top !== null && top <= feetY + reach && top > g) g = top;
    }
    return g;
  }

  // in the record's yaw-rotated frame (metres, scale applied)
  toLocal(rec, x, z) {
    const dx = x - rec.x, dz = z - rec.z, c = Math.cos(rec.ry), s = Math.sin(rec.ry);
    return [dx * c - dz * s, dx * s + dz * c];
  }

  colBox(rec, col) {
    const v = col.b || col.r, s = rec.s;
    return { cx: v[0] * s[0], cy: v[1] * s[1] + rec.y, cz: v[2] * s[2], hx: v[3] * s[0], hy: v[4] * s[1], hz: v[5] * s[2] };
  }

  surfaceTop(rec, col, x, z, pad) {
    const b = this.colBox(rec, col);
    const [lx, lz] = this.toLocal(rec, x, z);
    if (Math.abs(lx - b.cx) > b.hx + pad || Math.abs(lz - b.cz) > b.hz + pad) return null;
    if (col.b) return b.cy + b.hy;
    // ramp: height rises along local z (dir +1) or falls (dir -1)
    const t = clamp((lz - (b.cz - b.hz)) / (2 * b.hz), 0, 1);
    return b.cy - b.hy + 2 * b.hy * (col.dir > 0 ? t : 1 - t);
  }

  // sit on a seat: the feet go where the hips need to be for the sitting pose, facing out of the seat
  sitAt(x, y, z, heading) {
    this.seat = { x, y, z, heading, from: this.pos.clone() };
    this.pos.set(x, y, z);
    this.heading = heading;
    this.vel.set(0, 0, 0);
    this.sitting = true;
    this.lying = false;
    this.mode = 'sit';
  }
  // lie down on a bed (or the ground): the body stretches out from (x,z) along the heading
  lieAt(x, y, z, heading) {
    this.sitAt(x, y, z, heading);
    this.lying = true;
    this.mode = 'sleep';
  }

  standUp() {
    const s = this.seat;
    this.seat = null;
    this.sitting = false;
    this.lying = false;
    // step off the seat toward where we came from (always somewhere we could stand)
    this.pos.copy(s.from);
  }

  // the camera's look direction on the ground (for steering) and in 3D (for flight)
  camForward(out = new THREE.Vector3()) {
    const cp = Math.cos(this.camPitch);
    return out.set(-Math.sin(this.camYaw) * cp, Math.sin(this.camPitch), -Math.cos(this.camYaw) * cp).normalize();
  }

  update(dt, inputActive = true) {
    dt = Math.min(dt, 0.05);
    // with the free camera on, the keys drive the camera and the avatar just stands where it is
    if (this.freeCam) { this.updateFreeCam(dt, inputActive); inputActive = false; }
    // in a vehicle: the vehicle system moves us (and reads the keys itself)
    if (this.vehicle) { this.vel.set(0, 0, 0); this.speed = 0; this.mode = this.vehicle.type === 'bike' ? 'ride' : 'drive'; this.onGround = true; this.flying = false; return; }
    const live = inputActive && this.inputEnabled;
    if (this.seat) {
      const moving = live && this.key('KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space');
      if (!moving) { this.pos.set(this.seat.x, this.seat.y, this.seat.z); this.heading = this.seat.heading; this.speed = 0; this.vel.set(0, 0, 0); this.mode = this.lying ? 'sleep' : 'sit'; return; }
      this.standUp();
      this.jumpBuffer = 0;
    }
    // ---- what the keys ask for, relative to the camera
    let ix = 0, iz = 0;
    if (live) {
      if (this.key('KeyW', 'ArrowUp')) iz -= 1;
      if (this.key('KeyS', 'ArrowDown')) iz += 1;
      if (this.key('KeyA', 'ArrowLeft')) ix -= 1;
      if (this.key('KeyD', 'ArrowRight')) ix += 1;
    }
    const len = Math.hypot(ix, iz);
    if (len) { ix /= len; iz /= len; this.sitting = false; }
    const cy = Math.cos(this.camYaw), sy = Math.sin(this.camYaw);
    const mx = ix * cy + iz * sy, mz = -ix * sy + iz * cy;
    const sprint = live && this.key('ShiftLeft', 'ShiftRight');
    const walk = live && (this.walkToggle || this.key('AltLeft', 'AltRight'));
    // a hero's movement (powers.js fills this in): faster runs and flights, huge jumps, gliding, climbing
    const M = this.mods || {};
    const sz = M.size || 1;
    const ground0 = this.terrain.heightAt(this.pos.x, this.pos.z);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.landLag = Math.max(0, this.landLag - dt);
    this.skimming = false;
    this.gliding = false;

    if (this.flying) { this.swimming = false; this.fly(dt, live, mx, mz, len, sprint, M); }
    else {
      // the Flash and XLR8 skim across water while running flat out
      const skimming = M.waterRun && sprint && len && ground0 < SEA - 0.5 && this.pos.y >= SEA - 0.6;
      const swimming = !skimming && this.pos.y < SEA - 1.15 * sz && ground0 < SEA - 1.2 * sz;
      this.swimming = swimming;
      if (swimming) this.crouching = false;
      if (swimming) this.swim(dt, live, mx, mz, len, sprint, M);
      else this.walkRun(dt, live, mx, mz, len, sprint, walk, M, sz, skimming);
    }

    // ---- integrate + collide
    const p = this.pos;
    p.x += this.vel.x * dt;
    p.z += this.vel.z * dt;
    const bx = p.x, bz = p.z;
    if (!M.phase) this.collideHorizontal();
    const blocked = Math.hypot(p.x - bx, p.z - bz) > 0.004;
    // pushed back by a wall at speed: lose the speed into it
    if (blocked && !this.flying) { const k = 0.6; this.vel.x *= k; this.vel.z *= k; }
    // climbers go up whatever they're pushed against
    this.climbing = !!(M.climb && len && blocked && !this.flying && !this.swimming);
    if (this.climbing) { this.vel.y = Math.max(this.vel.y, 4.5); this.coyote = 0.15; }
    p.y += this.vel.y * dt;
    if (this.skimming) p.y = Math.max(p.y, SEA - 0.05);

    const wasGround = this.onGround;
    const ground = this.groundAt(p.x, p.z, p.y, this.onGround ? STEP : 0.25);
    // ceilings: stop when the head meets the underside of something
    if (this.vel.y > 0) {
      for (const { rec, col } of this.objects.colliders(p.x, p.z, 1)) {
        if (!col.b) continue;
        const b = this.colBox(rec, col), [lx, lz] = this.toLocal(rec, p.x, p.z);
        if (Math.abs(lx - b.cx) > b.hx || Math.abs(lz - b.cz) > b.hz) continue;
        const bottom = b.cy - b.hy;
        if (p.y < bottom && p.y + HEIGHT > bottom) { p.y = bottom - HEIGHT; this.vel.y = 0; }
      }
    }
    const fallV = -this.vel.y;
    if (p.y <= ground + 0.001) {
      // smooth stair climbing instead of popping up
      if (ground - p.y > 0.05 && this.onGround) p.y += Math.min(ground - p.y, dt * 9);
      else p.y = ground;
      if (this.flying) {
        // flying into the ground: a hard dive lands you (superhero landing), a gentle one skims along
        if (this.vel.y < -14 || (this.vel.y < -4 && live && this.key('KeyC', 'ControlLeft'))) { this.landFromFlight(-this.vel.y); }
        else if (this.vel.y < 0) this.vel.y = 0;
      } else {
        if (this.vel.y < 0) this.vel.y = 0;
        this.onGround = true;
      }
    } else {
      // stick to slopes/stairs while walking down
      this.onGround = !this.flying && this.onGround && p.y - ground < 0.35 && this.vel.y <= 0;
      if (this.onGround) p.y = ground;
    }
    if (this.onGround && !wasGround && !this.swimming) this.landed(this.airFall || fallV);
    if (!this.onGround) this.airFall = Math.max(this.airFall || 0, -this.vel.y); else this.airFall = 0;
    if (wasGround && !this.onGround && this.vel.y <= 0.5) this.coyote = 0.12;
    this.coyote = Math.max(0, this.coyote - (this.onGround ? 0 : dt));
    const lim = HALF + 400;
    p.x = clamp(p.x, -lim, lim);
    p.z = clamp(p.z, -lim, lim);
    if (p.y < -60) this.setPosition(SPAWN.x, null, SPAWN.z);
    this.airborne = !this.onGround && !this.flying && !this.swimming;
    // in the air for real (a jump, or a drop longer than a stair): stays so until the feet touch down
    this.inAir = this.airborne && (this.inAir || this.vel.y > 1.5 || (this.airTime || 0) > 0.25);

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.mode = this.flying ? 'fly'
      : this.swimming ? 'swim'
      : this.sitting ? 'sit'
      : M.swinging ? 'swing'
      : this.climbing ? 'climb'
      : this.gliding ? 'glide'
      : this.inAir ? 'air'
      : this.crouching ? 'crouch'
      : this.speed < 0.15 ? 'idle' : this.speed > (SPRINT + JOG) / 2 ? 'sprint' : this.speed > (JOG + WALK) / 2 ? 'run' : 'walk';
    this.airTime = this.airborne ? (this.airTime || 0) + dt : 0;
  }

  // ---------------------------------------------------------------- on foot
  walkRun(dt, live, mx, mz, len, sprint, walk, M, sz, skimming) {
    this.skimming = skimming;
    const heroRun = M.run || 0;
    // the hero's own top speed is their sprint; their jog keeps a human feel unless they're a speedster
    const top = heroRun ? heroRun : SPRINT;
    const jog = heroRun > 20 ? Math.min(12, heroRun * 0.25) : JOG * (heroRun ? Math.min(1.25, heroRun / SPRINT) : 1);
    let target = !len ? 0 : this.crouching ? CROUCH * (sprint ? 1.8 : 1) : walk ? WALK : sprint ? top : jog;
    target *= Math.sqrt(sz) * (M.speedBoost || 1);
    if (this.landLag > 0) target *= 0.35;
    const grounded = this.onGround || skimming;
    // turn toward the steering direction at a limited rate: tight when slow, wide arcs when fast
    if (len) {
      const want = Math.atan2(-mx, -mz);
      const err = angDiff(want, this.heading);
      const rate = grounded ? clamp(13 - this.speed * 1.1, 4.2, 13) * (target > 15 ? 0.6 : 1) : 3.5;
      // a sharp reversal at speed plants a foot and pivots instead of arcing round
      if (grounded && Math.abs(err) > 2.4 && this.speed > 4) { this.heading = want; this.vel.multiplyScalar(0.25); this.onPivot && this.onPivot(); }
      else this.heading += clamp(err, -rate * dt, rate * dt);
      // slow down through a hard turn
      target *= clamp(Math.cos(err) * 0.6 + 0.55, 0.35, 1);
    }
    const fx = -Math.sin(this.heading), fz = -Math.cos(this.heading);
    if (grounded) {
      // speed along the facing builds and bleeds over a moment; sideways slip dies fast
      const along = this.vel.x * fx + this.vel.z * fz;
      const accel = target > along ? (target > 12 ? 14 + target * 0.6 : 11) : (len ? 16 : 13);
      const nAlong = along + clamp(target - along, -accel * dt, accel * dt);
      const sx = this.vel.x - along * fx, szz = this.vel.z - along * fz;
      const slip = Math.exp(-dt * 14);
      this.vel.x = fx * nAlong + sx * slip;
      this.vel.z = fz * nAlong + szz * slip;
    } else {
      // in the air: keep the momentum, nudge it a little toward the steering direction
      const air = 3.2 + (M.glide ? 3 : 0);
      if (len) { this.vel.x += mx * air * dt; this.vel.z += mz * air * dt; }
      const hs = Math.hypot(this.vel.x, this.vel.z), cap = Math.max(target, hs * 0.999, 2);
      if (hs > cap) { this.vel.x *= cap / hs; this.vel.z *= cap / hs; }
    }
    // ---- jumping: buffered, forgiving at ledges, higher while held, heavier coming down
    const canJump = (this.onGround || this.coyote > 0 || skimming) && this.landLag < 0.2;
    if (this.jumpBuffer > 0 && canJump && live) {
      const v = (M.jump || 6.4) * Math.sqrt(sz);
      this.vel.y = v;
      // a running jump carries you a little further
      const k = 1 + Math.min(0.12, this.speed * 0.012);
      this.vel.x *= k; this.vel.z *= k;
      this.onGround = false; this.coyote = 0; this.jumpBuffer = 0; this.jumpHeld = 0.28; this.crouching = false;
      this.onJump && this.onJump(v);
    }
    const holding = live && this.key('Space');
    if (this.jumpHeld > 0) { this.jumpHeld -= dt; if (!holding && this.vel.y > 0) { this.vel.y *= 0.55; this.jumpHeld = 0; } }
    if (!this.onGround && !skimming) {
      const g = M.swinging ? 0 : this.vel.y > 0 ? GRAV_UP : GRAV_DOWN;
      this.vel.y = Math.max(-TERMINAL, this.vel.y - g * dt);
    }
    // gliding: hold Space in the air and the cape (or wingsuit) catches you; diving trades height for speed
    this.gliding = !!(M.glide && !this.onGround && live && holding && this.vel.y < 0 && !M.swinging);
    if (this.gliding) {
      this.vel.y = Math.max(this.vel.y, -3.2);
      const hs = Math.hypot(this.vel.x, this.vel.z);
      const want = Math.min(18, hs + 6 * dt);
      this.vel.x = fx * want; this.vel.z = fz * want;
    }
    if (skimming) { this.vel.y = Math.max(this.vel.y, 0); this.pos.y = Math.max(this.pos.y, SEA - 0.05); }
  }

  // a landing from a fall: a hard one costs a moment (a roll when running keeps the pace)
  landed(fall) {
    const M = this.mods || {};
    const tough = (M.jump || 0) >= 12;
    if (fall > 11 && !tough && this.speed < 4.5) this.landLag = Math.min(0.45, (fall - 9) * 0.04);
    if (this.jumpBuffer > 0) this.landLag = 0;
    this.onLand && this.onLand(fall);
  }

  swim(dt, live, mx, mz, len, sprint, M) {
    const speed = len ? (sprint ? (M.swim || 3) : M.swim ? M.swim * 0.5 : 1.8) : 0;
    if (len) this.heading += clamp(angDiff(Math.atan2(-mx, -mz), this.heading), -4 * dt, 4 * dt);
    const fx = -Math.sin(this.heading), fz = -Math.cos(this.heading);
    const k = Math.min(1, dt * 2.5);
    this.vel.x += (fx * speed - this.vel.x) * k;
    this.vel.z += (fz * speed - this.vel.z) * k;
    const float = SEA - 1.32;
    this.vel.y += (float - this.pos.y) * dt * 8 - this.vel.y * dt * 3;
    if (live && this.jumpBuffer > 0 && this.pos.y > float - 0.2) { this.vel.y = 4.5; this.jumpBuffer = 0; }
  }

  // ---------------------------------------------------------------- flight
  fly(dt, live, mx, mz, len, sprint, M) {
    const cruise = M.fly ? Math.max(12, M.fly * 0.42) : 12;
    const boost = M.fly || 30;
    const top = sprint ? boost : cruise;
    // the usual over-the-shoulder camera looks a little down at you: that angle flies level
    const fp = clamp(this.camPitch + 0.28, -1.45, 1.45);
    const f = new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(fp), Math.sin(fp), -Math.cos(this.camYaw) * Math.cos(fp));
    // W flies where the camera looks; strafe and back stay level; Space climbs, C dives
    let dx = 0, dy = 0, dz = 0;
    if (len) {
      dx = mx; dz = mz;
      // pressing forward follows the camera's pitch up or down
      const h = Math.hypot(f.x, f.z) || 1;
      const ahead = (mx * f.x + mz * f.z) / h;
      if (ahead > 0.3) { dx = mx * h; dz = mz * h; dy = f.y * ahead; }
    }
    if (live && this.key('Space')) dy += 1;
    if (live && this.key('KeyC', 'ControlLeft')) dy -= 1;
    const dl = Math.hypot(dx, dy, dz);
    const want = new THREE.Vector3();
    if (dl > 0.01) want.set(dx / dl, dy / dl, dz / dl).multiplyScalar(top * Math.min(1, dl));
    // climbing and diving are capped (except when following the camera)
    const cur = this.vel.clone();
    const sp = cur.length();
    // the turning circle widens with speed: steer the velocity's direction at a limited rate
    if (sp > 6 && want.lengthSq() > 1) {
      const rate = clamp(5.5 - sp * 0.06, 1.2, 5.5) * dt;
      const a = cur.clone().normalize(), b = want.clone().normalize();
      const ang = a.angleTo(b);
      const dir = ang > 1e-4 ? a.clone().lerp(b, Math.min(1, rate / ang)).normalize() : b;
      // speed builds up (boosting is quick) and bleeds off more gently
      const accel = want.length() > sp ? (sprint ? 32 : 18) : 14;
      const ns = sp + clamp(want.length() - sp, -accel * dt, accel * dt);
      this.vel.copy(dir.multiplyScalar(ns));
    } else {
      const k = Math.min(1, dt * (want.lengthSq() > 1 ? 3.2 : 2.2));
      this.vel.lerp(want, k);
    }
    // a hover: settle and drift
    if (dl < 0.01) this.vel.multiplyScalar(Math.exp(-dt * 1.6));
    // face along the flight when moving fast; at a hover, face where the camera looks
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const face = hs > 3 ? Math.atan2(-this.vel.x, -this.vel.z) : len ? Math.atan2(-mx, -mz) : this.heading;
    this.heading += clamp(angDiff(face, this.heading), -6 * dt, 6 * dt);
    // the sound barrier: crossing 85% of top boost speed
    const fast = this.vel.length() / boost;
    if (fast > 0.85 && (this.flyBoost || 0) <= 0.85 && sprint) this.onSonicBoom && this.onSonicBoom();
    this.flyBoost = fast;
  }

  landFromFlight(v) {
    this.flying = false;
    this.onGround = true;
    this.vel.y = 0;
    this.vel.x *= 0.2; this.vel.z *= 0.2;
    this.onToggleFly && this.onToggleFly(false);
    this.onLand && this.onLand(Math.max(v, 20), true);
    this.airFall = 0;
  }

  collideHorizontal() {
    const p = this.pos;
    for (let iter = 0; iter < 2; iter++) {
      for (const { rec, col } of this.objects.colliders(p.x, p.z, 2)) {
        const b = this.colBox(rec, col);
        // stepping onto it, or passing underneath it, is not a collision
        const top = col.b ? b.cy + b.hy : null;
        if (col.r) continue; // ramps are walked on, never pushed against
        if (top <= p.y + STEP) continue;
        if (b.cy - b.hy >= p.y + HEIGHT) continue;
        const [lx, lz] = this.toLocal(rec, p.x, p.z);
        const qx = clamp(lx, b.cx - b.hx, b.cx + b.hx), qz = clamp(lz, b.cz - b.hz, b.cz + b.hz);
        let dx = lx - qx, dz = lz - qz, d = Math.hypot(dx, dz);
        if (d >= RADIUS) continue;
        let push;
        if (d < 1e-5) {
          // centre inside the box: leave along the shallowest axis
          const px = b.hx - Math.abs(lx - b.cx), pz = b.hz - Math.abs(lz - b.cz);
          if (px < pz) { dx = Math.sign(lx - b.cx) || 1; dz = 0; push = px + RADIUS; } else { dz = Math.sign(lz - b.cz) || 1; dx = 0; push = pz + RADIUS; }
        } else { dx /= d; dz /= d; push = RADIUS - d; }
        // back to world
        const c = Math.cos(rec.ry), s = Math.sin(rec.ry);
        p.x += (dx * c + dz * s) * push;
        p.z += (-dx * s + dz * c) * push;
      }
    }
    // tree trunks
    for (const t of this.trees.near(p.x, p.z, 3)) {
      const r = this.trees.trunkRadius(t);
      if (!r) continue;
      const dx = p.x - t.x, dz = p.z - t.z, d = Math.hypot(dx, dz), min = r + RADIUS;
      if (d < min && d > 1e-4 && p.y < t.y + 6) { p.x += (dx / d) * (min - d); p.z += (dz / d) * (min - d); }
    }
  }

  updateCamera(dt) {
    // giants see from higher up and the camera stands further back
    const sz = (this.mods && this.mods.size) || 1;
    const eye = (this.camDist < 1 ? 1.62 : 1.5) * sz;
    const veh = this.vehicle && !this.freeCam ? this.vehicle : null;
    let target;
    if (this.freeCam) target = this.camTarget.copy(this.focus);
    else if (veh) target = this.camTarget.set(veh.pose.x, veh.pose.y + veh.T.camH, veh.pose.z);
    else {
      // follow the body smoothly: a jump lifts the view a little behind the body, no jitter on stairs
      const want = new THREE.Vector3(this.pos.x, this.pos.y + eye, this.pos.z);
      if (this.camSmooth.distanceToSquared(want) > 25 || dt <= 0) this.camSmooth.copy(want);
      this.camSmooth.x = want.x; this.camSmooth.z = want.z;
      this.camSmooth.y += (want.y - this.camSmooth.y) * Math.min(1, dt * (this.flying ? 12 : 9));
      target = this.camTarget.copy(this.camSmooth);
    }
    const idleLook = performance.now() - (this.lastLook || 0) > 1500;
    // chase camera: swing in behind the vehicle unless the player is looking around with the mouse
    if (veh) {
      if (idleLook && Math.abs(veh.speed) > 0.5) {
        const behind = veh.pose.h + (veh.speed < -0.5 ? Math.PI : 0);
        const d = angDiff(behind, this.camYaw);
        this.camYaw += d * Math.min(1, dt * 2.5);
        this.camPitch += (-0.18 - this.camPitch) * Math.min(1, dt * 1.5);
      }
    } else if (!this.freeCam && idleLook && (this.flying ? this.speed > 18 : this.mode === 'sprint') ) {
      // fast travel: the camera drifts round behind you, gently
      const d = angDiff(this.heading, this.camYaw);
      this.camYaw += d * Math.min(1, dt * (this.flying ? 0.9 : 0.6));
    }
    // speed widens the view (and pulls the camera back a touch)
    const v = this.flying ? this.vel.length() : this.speed;
    const fov = this.fov0 + clamp((v - 7) * 0.45, 0, 22);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 3); this.camera.updateProjectionMatrix(); }
    const cp = Math.cos(this.camPitch);
    const dir = new THREE.Vector3(Math.sin(this.camYaw) * cp, -Math.sin(this.camPitch), Math.cos(this.camYaw) * cp);
    let dist = this.camDist * (this.freeCam ? 1 : Math.max(1, sz * 0.8)) * (1 + clamp((v - 10) * 0.012, 0, 0.35));
    if (dist > 1 && !this.freeCam) {
      // pull in if a wall is in the way (fast), ease back out once it's clear (slow) so rooms don't jitter
      const hit = this.objects.pick(new THREE.Ray(target.clone(), dir.clone()), dist + 0.5);
      if (hit && hit.dist < dist) dist = Math.max(0.6, hit.dist - 0.3);
    }
    const k = dist < this.camDistSmooth ? 1 - Math.exp(-dt * 25) : 1 - Math.exp(-dt * 4);
    this.camDistSmooth += (dist - this.camDistSmooth) * (dt > 0 ? k : 1);
    dist = this.camDistSmooth;
    const cam = this.camera;
    cam.position.copy(target).addScaledVector(dir, dist);
    const g = this.terrain.heightAt(cam.position.x, cam.position.z) + 0.4;
    if (cam.position.y < g) cam.position.y = g;
    cam.lookAt(target);
    // first person: hide nothing, the camera simply sits at the eyes and looks ahead
    if (this.camDist < 1 && !this.freeCam) {
      cam.position.copy(target);
      cam.lookAt(target.clone().addScaledVector(dir, -5));
    }
  }

  // network snapshot of this player
  snapshot() {
    const r = (v) => Math.round(v * 100) / 100;
    const s = { x: r(this.pos.x), y: r(this.pos.y), z: r(this.pos.z), h: r(this.heading), v: r(this.speed), m: this.mode };
    if (!this.onGround || this.flying) s.vy = r(this.vel.y);
    return s;
  }
}

export function itemLabel(t) { return ITEMS[t] ? ITEMS[t].label : t; }
