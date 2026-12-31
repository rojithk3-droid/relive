// The original island. It uses the built-in defaults everywhere (terrain.js height and paint, trees.js
// forests, the town, the wildlife); this module only adds the named areas and a travel gate.
export default {
  zoneAt(x, z) {
    if (Math.hypot(x, z - 40) < 60) return { id: 'town', name: 'Town Square', sub: 'ReLive Island' };
    if (z < -150) return { id: 'mountains', name: 'The Northern Peaks', sub: 'ReLive Island', climate: { cold: 0.2 } };
    if (Math.hypot((x + 210) / 95, (z - 170) / 70) < 1.4) return { id: 'lake', name: 'Mirror Lake', sub: 'ReLive Island' };
    if (x > 120) return { id: 'hills', name: 'The Eastern Hills', sub: 'ReLive Island' };
    return { id: 'island', name: 'ReLive Island', sub: 'Home' };
  },
  // the travel gate stands on the meadow west of town, by the road out of the square
  gate: { x: -58, z: 40, ry: Math.PI / 2 },
};
