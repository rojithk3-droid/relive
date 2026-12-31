// Painting a real (or legendary) geography: regions draw their coastline, mountain ranges, rivers,
// lakes, forests and deserts as shapes in world metres onto grey-scale canvas layers, blurred so the
// edges are soft, and the height function samples them. Much easier to get "the Neck is narrow and
// swampy, the Vale is ringed by mountains" right this way than with pure noise.
export class MapPaint {
  // half: the region's half-size in metres; res: pixels per layer side
  constructor(half, res = 512) {
    this.half = half;
    this.res = res;
    this.k = res / (half * 2);          // pixels per metre
    this.layers = new Map();
  }

  ctx(name) {
    let L = this.layers.get(name);
    if (!L) {
      const c = document.createElement('canvas');
      c.width = c.height = this.res;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#000'; g.fillRect(0, 0, this.res, this.res);
      g.globalCompositeOperation = 'lighten';
      L = { c, g, data: null };
      this.layers.set(name, L);
    }
    return L.g;
  }
  px(x) { return (x + this.half) * this.k; }

  // style: value 0..1 (grey level), blur in metres
  prep(name, v, blur) {
    const g = this.ctx(name);
    const s = Math.round(Math.max(0, Math.min(1, v)) * 255);
    // while cutting, the shape's opacity says how much to erase
    g.fillStyle = g.strokeStyle = this.cutting ? `rgba(255,255,255,${Math.max(0, Math.min(1, v))})` : `rgb(${s},${s},${s})`;
    g.filter = blur ? `blur(${Math.max(0.5, blur * this.k)}px)` : 'none';
    return g;
  }
  // a closed polygon of [x, z] points (smoothed through midpoints so coasts aren't jagged)
  poly(name, pts, v = 1, blur = 0) {
    const g = this.prep(name, v, blur);
    g.beginPath();
    const P = pts.map(([x, z]) => [this.px(x), this.px(z)]);
    const n = P.length;
    g.moveTo((P[n - 1][0] + P[0][0]) / 2, (P[n - 1][1] + P[0][1]) / 2);
    for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; g.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
    g.closePath(); g.fill();
    g.filter = 'none';
  }
  // an open line (rivers, ridges, roads): width in metres
  line(name, pts, width, v = 1, blur = 0) {
    const g = this.prep(name, v, blur);
    g.lineWidth = Math.max(1, width * this.k); g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    const P = pts.map(([x, z]) => [this.px(x), this.px(z)]);
    g.moveTo(P[0][0], P[0][1]);
    for (let i = 1; i < P.length - 1; i++) g.quadraticCurveTo(P[i][0], P[i][1], (P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2);
    g.lineTo(P[P.length - 1][0], P[P.length - 1][1]);
    g.stroke();
    g.filter = 'none';
  }
  disc(name, x, z, r, v = 1, blur = 0) {
    const g = this.prep(name, v, blur);
    g.beginPath(); g.ellipse(this.px(x), this.px(z), r * this.k, r * this.k, 0, 0, Math.PI * 2); g.fill();
    g.filter = 'none';
  }
  ellipse(name, x, z, rx, rz, rot, v = 1, blur = 0) {
    const g = this.prep(name, v, blur);
    g.beginPath(); g.ellipse(this.px(x), this.px(z), rx * this.k, rz * this.k, rot, 0, Math.PI * 2); g.fill();
    g.filter = 'none';
  }
  // erase — bays, channels and lakes cut out of a filled coast: draw them inside fn() on this layer
  cut(name, fn) {
    const g = this.ctx(name);
    g.globalCompositeOperation = 'destination-out';
    this.cutting = true;
    fn();
    this.cutting = false;
    g.globalCompositeOperation = 'lighten';
  }

  // read the layers back as floats (call once, after drawing)
  bake() {
    for (const L of this.layers.values()) {
      const d = L.g.getImageData(0, 0, this.res, this.res).data;
      const f = new Float32Array(this.res * this.res);
      // erased pixels keep their colour but lose opacity: weigh by alpha
      for (let i = 0; i < f.length; i++) f[i] = (d[i * 4] * d[i * 4 + 3]) / 65025;
      L.data = f;
    }
  }
  // bilinear sample of a layer at world (x, z); 0 where nothing was painted
  get(name, x, z) {
    const L = this.layers.get(name);
    if (!L || !L.data) return 0;
    const R = this.res;
    const fx = Math.min(R - 1.001, Math.max(0, this.px(x) - 0.5)), fz = Math.min(R - 1.001, Math.max(0, this.px(z) - 0.5));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const d = L.data;
    const a = d[j * R + i], b = d[j * R + i + 1], c = d[(j + 1) * R + i], e = d[(j + 1) * R + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + e * tx) * tz;
  }
}

// smooth 0..1 ramp helpers the regions share
export const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
