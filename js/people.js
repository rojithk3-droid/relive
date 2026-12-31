// The characters who live in a region: lords in their halls, guards on the walls, heroes and villains
// on the streets. Each is an avatar (in costume when def.hero names one from heroes.js) that stands,
// patrols a path or sits, turns to face you when you walk up and press E, and says one of its lines.
// Like the island's townspeople, everyone's position comes from the shared clock, so all players see
// them in the same place without any network traffic.
import * as THREE from 'three';
import { Avatar } from './avatar.js';

export class People {
  constructor(game) {
    this.g = game;
    this.list = [];
    this.interactables = [];
  }

  // def: { name, role, hero, body, color, scale, at: [x, z], y, face, path: [[x, z]...], pingpong, speed,
  //        lines: [...], acts: [[key, label, fn]], emote, sit, reach, quiet }
  add(def) {
    const prof = { name: def.name, body: def.body || 'xbot', color: def.color || '#ffffff', hero: def.hero, scale: def.scale, height: def.height };
    const av = new Avatar(this.g.scene, prof, { noShadow: !def.shadow });
    av.tag.classList.add('npc');
    av.tag.querySelector('.nm').textContent = def.role ? `${def.name} · ${def.role}` : def.name;
    // def.fly: they patrol the sky in their own flying pose
    const p = { def, av, owner: this, pos: new THREE.Vector3(), heading: def.face || 0, speed: 0, mode: def.sit ? 'sit' : def.fly ? 'fly' : 'walk' };
    if (def.fly) av.flyStyle = def.flyStyle || 'super';
    if (def.at) p.pos.set(def.at[0], def.y ?? 0, def.at[1]);
    if (def.y !== undefined) p.fixedY = true;
    if (def.emote) av.setEmote(def.emote);
    if (def.path) {
      const pts = def.path.map(([x, z]) => new THREE.Vector2(x, z));
      if (def.pingpong) for (let i = pts.length - 2; i > 0; i--) pts.push(pts[i].clone());
      const segs = [];
      let total = 0;
      for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; const l = a.distanceTo(b); segs.push({ a, b, l }); total += l; }
      p.walk = { segs, total };
    }
    this.list.push(p);
    if (!def.quiet) { p.ia = { kind: 'npc', person: p, pos: p.pos, label: `Talk to ${def.name}`, reach: def.reach || 2.6 * Math.max(1, (def.scale || 1) * 0.8) }; this.interactables.push(p.ia); }
    return p;
  }

  update(dt) {
    const g = this.g, t = g.now() / 1000, me = g.player.pos, cam = g.camera.position;
    const reach = (g.q?.people || 110) * 1.2;
    const night = g.env.daylight < 0.35;
    for (const p of this.list) {
      // some only walk at night (White Walkers, ghosts), some only by day
      const off = (p.def.night && !night) || (p.def.day && night);
      const far = off || p.pos.distanceToSquared(cam) > (reach * Math.max(1, (p.def.scale || 1) * 0.6)) ** 2;
      if (p.ia) p.ia.enabled = !off;
      // out of sight, out of the scene: a hidden avatar still costs the renderer a walk through its
      // whole skeleton every frame (and its name tag a style write)
      if (far) { if (p.av.group.parent) { g.scene.remove(p.av.group); p.av.label.element.style.display = 'none'; } continue; }
      if (!p.av.group.parent) g.scene.add(p.av.group);
      p.av.group.visible = true;
      if (p.walk) {
        let d = (t * (p.def.speed || 1.2) + p.def.name.length * 7) % p.walk.total;
        for (const s of p.walk.segs) {
          if (d <= s.l) {
            const f = d / s.l;
            p.pos.set(s.a.x + (s.b.x - s.a.x) * f, p.pos.y, s.a.y + (s.b.y - s.a.y) * f);
            p.heading = Math.atan2(-(s.b.x - s.a.x), -(s.b.y - s.a.y));
            break;
          }
          d -= s.l;
        }
        p.speed = p.def.speed || 1.2;
        if (p.def.fly) p.speed = Math.max(p.speed, 14);
      }
      if (!p.fixedY) p.pos.y = g.player.groundAt(p.pos.x, p.pos.z, g.terrain.heightAt(p.pos.x, p.pos.z) + 0.5, 0);
      // knocked flying, lifted, laughing or turned to dust by someone's superpower
      if (p.react) {
        const keep = p.pos.clone();
        if (!g.powers.applyReact(p)) p.av.update(dt, p.pos, p.heading, p.speed, p.mode);
        p.pos.copy(keep);
        continue;
      }
      if (p.talkUntil && p.talkUntil > performance.now()) { p.speed = 0; p.heading = Math.atan2(-(me.x - p.pos.x), -(me.z - p.pos.z)); }
      p.av.update(dt, p.pos, p.heading, p.speed, p.mode);
    }
  }

  talk(p) {
    const lines = p.def.lines || ['…'];
    const line = typeof lines === 'function' ? lines(this.g, p) : lines[Math.floor(Math.random() * lines.length)];
    p.av.say(line);
    p.talkUntil = performance.now() + 6000;
    if (p.def.onTalk) p.def.onTalk(this.g, p);
    return line;
  }
}
