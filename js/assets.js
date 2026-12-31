// Asset loading: CC0 photo-scanned PBR textures and 3D models from Poly Haven, rigged avatars from the
// three.js repo. Everything loads lazily and is cached; materials exist immediately with a flat colour
// and gain their maps when the downloads land, so the world never waits on the network.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadRig } from './anim.js';

const PH_TEX = (id, res, kind) => `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/${res}/${id}/${id}_${kind}_${res}.jpg`;
const PH_MODEL = (id) => `https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/${id}/${id}_1k.gltf`;
const THREE_MODEL = (name) => `https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/models/gltf/${name}`;

let texRes = '1k';
let maxAniso = 8;
export function setTextureQuality(res, aniso) { texRes = res; maxAniso = aniso; }

const texCache = new Map();
const texLoader = new THREE.TextureLoader();
texLoader.setCrossOrigin('anonymous');

export function loadTexture(url, srgb) {
  if (texCache.has(url)) return texCache.get(url);
  const p = new Promise((res) => {
    texLoader.load(url, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      res(t);
    }, undefined, () => res(null));
  });
  texCache.set(url, p);
  return p;
}
// a few Poly Haven sets name their colour map "diffuse" instead of "diff": known ones go straight there,
// anything else falls back after a miss
const DIFFUSE_NAMED = new Set(['forest_leaves_02']);
export const phTexture = (id, kind, srgb, res = texRes) => {
  const k = kind === 'diff' && DIFFUSE_NAMED.has(id) ? 'diffuse' : kind;
  return loadTexture(PH_TEX(id, res, k), srgb).then((t) => (t || k !== 'diff' ? t : loadTexture(PH_TEX(id, res, 'diffuse'), srgb)));
};

// ------------------------------------------------------------------ building materials
// tile = metres covered by one texture repeat; col = colour shown until the photo texture arrives
export const MATERIALS = {
  plaster:    { ph: 'painted_plaster_wall',  tile: 3.5, col: '#d9d4c8', label: 'White plaster' },
  plaster2:   { ph: 'beige_wall_001',        tile: 3,   col: '#cdbfa6', label: 'Beige render' },
  greyrender: { ph: 'grey_plaster',          tile: 3.5, col: '#9b9a96', label: 'Grey render' },
  brick:      { ph: 'red_brick_03',          tile: 2.2, col: '#8a4a38', label: 'Red brick' },
  plasterbrick:{ ph: 'rough_plasterbrick_05', tile: 3,  col: '#b9ad9c', label: 'Old brick' },
  sandstone:  { ph: 'white_sandstone_bricks', tile: 3,  col: '#cfc2a8', label: 'Sandstone' },
  stone:      { ph: 'castle_wall_slates',    tile: 3,   col: '#7b766c', label: 'Slate stone' },
  stonewall:  { ph: 'stone_wall',            tile: 3,   col: '#857d70', label: 'Field stone' },
  wood:       { ph: 'wood_planks',           tile: 2.5, col: '#8b6a48', label: 'Wood planks' },
  wooddark:   { ph: 'dark_wooden_planks',    tile: 2.5, col: '#4d3a2a', label: 'Dark planks' },
  weathered:  { ph: 'weathered_planks',      tile: 2.5, col: '#8e8578', label: 'Weathered wood' },
  bluewood:   { ph: 'blue_painted_planks',   tile: 2.5, col: '#5d7a92', label: 'Painted planks' },
  floorwood:  { ph: 'wood_floor',            tile: 2.5, col: '#9a7350', label: 'Wood floor' },
  parquet:    { ph: 'herringbone_parquet',   tile: 2,   col: '#a07a52', label: 'Parquet' },
  laminate:   { ph: 'laminate_floor_02',     tile: 2.5, col: '#b49470', label: 'Laminate' },
  concrete:   { ph: 'concrete_wall_008',     tile: 4,   col: '#a3a19c', label: 'Concrete' },
  concfloor:  { ph: 'concrete_floor_02',     tile: 4,   col: '#8f8d88', label: 'Polished concrete' },
  marble:     { ph: 'marble_01',             tile: 3,   col: '#e4e1dc', label: 'Marble' },
  marbletile: { ph: 'marble_tiles',          tile: 2,   col: '#dcd8d0', label: 'Marble tiles' },
  tiles:      { ph: 'floor_tiles_06',        tile: 2,   col: '#b8b2a8', label: 'Floor tiles' },
  terrazzo:   { ph: 'terrazzo_tiles',        tile: 2,   col: '#c9c2b6', label: 'Terrazzo' },
  granite:    { ph: 'granite_tile',          tile: 2,   col: '#6e6a66', label: 'Granite' },
  roofclay:   { ph: 'clay_roof_tiles_02',    tile: 2.5, col: '#9a4c34', label: 'Clay roof' },
  roofslate:  { ph: 'roof_slates_02',        tile: 2.5, col: '#4b4f55', label: 'Slate roof' },
  roofred:    { ph: 'red_slate_roof_tiles_01', tile: 2.5, col: '#7e3b2e', label: 'Red slate roof' },
  roofgrey:   { ph: 'grey_roof_tiles',       tile: 2.5, col: '#5d6064', label: 'Grey roof tiles' },
  corrugated: { ph: 'corrugated_iron_02',    tile: 2.5, col: '#8b8f92', label: 'Corrugated iron' },
  metal:      { ph: 'metal_plate',           tile: 2,   col: '#8d9094', label: 'Steel plate', metal: true },
  rust:       { ph: 'rusty_metal_02',        tile: 2.5, col: '#7a5340', label: 'Rusty metal', metal: true },
  asphalt:    { ph: 'asphalt_02',            tile: 7,   col: '#3d3d3f', label: 'Asphalt' },
  pavers:     { ph: 'interlocking_concrete_pavers', tile: 2.5, col: '#8c8780', label: 'Pavers' },
  cobble:     { ph: 'cobblestone_floor_08',  tile: 3,   col: '#6f6a63', label: 'Cobblestone' },
  patterned:  { ph: 'patterned_cobblestone', tile: 3,   col: '#7d776d', label: 'Patterned cobble' },
  stonetiles: { ph: 'stone_tiles_02',        tile: 3,   col: '#8a8479', label: 'Stone tiles' },
  gravel:     { ph: 'gravel_road',           tile: 4,   col: '#8b8478', label: 'Gravel' },
  soil:       { ph: 'brown_mud_leaves_01',   tile: 2,   col: '#4a3a2a', label: 'Soil' },
  glass:      { glass: true,                 col: '#a9c6d6', label: 'Glass' },
  water:      { water: true,                 col: '#2f8fa0', label: 'Water' },
  paint:      { flat: true, rough: 0.6,      col: '#ffffff', label: 'Painted (colour)' },
  // garden colours (crops are built from simple shapes in these)
  leaf:       { flat: true, rough: 0.75, col: '#3d7428', label: 'Leaf' },
  leaf2:      { flat: true, rough: 0.75, col: '#6c9e34', label: 'Light leaf' },
  stem:       { flat: true, rough: 0.8,  col: '#557a2c', label: 'Stem' },
  tomato:     { flat: true, rough: 0.3,  col: '#c9261b', label: 'Tomato' },
  petal:      { flat: true, rough: 0.6,  col: '#f2c21b', label: 'Petal' },
  seeds:      { flat: true, rough: 0.9,  col: '#3e2610', label: 'Seeds' },
  pumpkin:    { flat: true, rough: 0.55, col: '#dc7418', label: 'Pumpkin' },
  corn:       { flat: true, rough: 0.6,  col: '#e6c446', label: 'Corn' },
  pink:       { flat: true, rough: 0.6,  col: '#e8679a', label: 'Pink petals' },
  lilac:      { flat: true, rough: 0.6,  col: '#9a6ad6', label: 'Lilac petals' },
  snowwhite:  { flat: true, rough: 0.6,  col: '#f4f2ea', label: 'White petals' },
  signwood:   { flat: true, rough: 0.8,  col: '#6b4a2e', label: 'Sign wood' },
  emissive:   { flat: true, emissive: true,  col: '#fff2d0', label: 'Light panel' },
  // ---- the regions' castles, cities and landmarks (players can use them too)
  castle:     { ph: 'castle_brick_01',       tile: 3,   col: '#7d7a73', label: 'Castle stone' },
  castlered:  { ph: 'castle_brick_02_red',   tile: 3,   col: '#8a4436', label: 'Red castle stone' },
  medieval:   { ph: 'medieval_blocks_02',    tile: 3,   col: '#857f74', label: 'Medieval blocks' },
  medieval2:  { ph: 'medieval_blocks_05',    tile: 3,   col: '#8d8578', label: 'Old blocks' },
  stonebrick: { ph: 'stone_brick_wall_001',  tile: 3,   col: '#77746d', label: 'Stone brick' },
  castlewall: { ph: 'castle_wall_varriation', tile: 3.5, col: '#7f796e', label: 'Castle wall' },
  medwall:    { ph: 'medieval_wall_01',      tile: 3.5, col: '#8a8173', label: 'Rubble wall' },
  mossy:      { ph: 'mossy_stone_wall',      tile: 3,   col: '#5f6553', label: 'Mossy stone' },
  defense:    { ph: 'defense_wall',          tile: 4,   col: '#8b8678', label: 'Fortress wall' },
  roughblock: { ph: 'rough_block_wall',      tile: 3,   col: '#8c8577', label: 'Rough blocks' },
  stacked:    { ph: 'stacked_stone_wall',    tile: 2.5, col: '#77736b', label: 'Dry-stone wall' },
  sandblocks: { ph: 'large_sandstone_blocks', tile: 4,  col: '#c8a876', label: 'Sandstone blocks' },
  sandstone8: { ph: 'sandstone_blocks_08',   tile: 3,   col: '#c4a77c', label: 'Desert stone' },
  redsand:    { ph: 'red_sandstone_wall',    tile: 3,   col: '#a4553a', label: 'Red sandstone' },
  pinkstone:  { ph: 'sandstone_blocks_08',   tile: 3,   col: '#d98c7a', tint: '#f2a08c', label: 'Pink sandstone' },
  whitestone: { ph: 'white_sandstone_bricks', tile: 3,  col: '#e8e2d6', tint: '#ffffff', label: 'White stone' },
  marblewhite:{ ph: 'marble_01',             tile: 4,   col: '#f1eee8', label: 'White marble' },
  rockwall:   { ph: 'rock_wall_10',          tile: 6,   col: '#6d6862', label: 'Rock face' },
  cliff:      { ph: 'cliff_side',            tile: 10,  col: '#6f6a63', label: 'Cliff' },
  plasterstone:{ ph: 'plastered_stone_wall', tile: 3,   col: '#b8ad9a', label: 'Limewashed stone' },
  roughwood:  { ph: 'rough_wood',            tile: 2.5, col: '#6a5440', label: 'Rough timber' },
  oldwood:    { ph: 'old_wood_floor',        tile: 2.5, col: '#6f5a44', label: 'Old timber' },
  concrete2:  { ph: 'concrete_layers_02',    tile: 5,   col: '#9d9a94', label: 'Poured concrete' },
  painted:    { ph: 'painted_concrete',      tile: 4,   col: '#c9c4ba', label: 'Painted concrete' },
  worn:       { ph: 'worn_asphalt',          tile: 7,   col: '#47474a', label: 'Worn asphalt' },
  ice:        { ph: 'snow_02', tile: 14, col: '#b8dcf2', tint: '#a9d2ee', rough: 0.18, glowCol: '#123650', label: 'Ice' },
  snowpack:   { ph: 'snow_02',               tile: 6,   col: '#eef3f7', label: 'Packed snow' },
  gold:       { flat: true, rough: 0.28, metal: 1, col: '#d4a63a', label: 'Gold' },
  bronze:     { flat: true, rough: 0.45, metal: 1, col: '#5f8a76', label: 'Bronze (verdigris)' },
  brass:      { flat: true, rough: 0.35, metal: 1, col: '#b58a3e', label: 'Brass' },
  steel:      { flat: true, rough: 0.3,  metal: 1, col: '#b7bcc2', label: 'Polished steel' },
  iron:       { flat: true, rough: 0.55, metal: 1, col: '#4b4b4f', label: 'Dark iron' },
  obsidian:   { flat: true, rough: 0.12, col: '#141218', label: 'Obsidian' },
  vibranium:  { flat: true, rough: 0.25, metal: 1, col: '#3b3550', glowCol: '#6a4cff', label: 'Vibranium' },
  redcloth:   { flat: true, rough: 0.9,  col: '#8f1d1d', label: 'Red cloth' },
  blackpaint: { flat: true, rough: 0.5,  col: '#1b1b1e', label: 'Black paint' },
  whitepaint: { flat: true, rough: 0.5,  col: '#f2f0ea', label: 'White paint' },
  hedge:      { flat: true, rough: 0.95, col: '#2f5a24', label: 'Hedge' },
  glasstower: { windows: 'glass',  col: '#3b5368', label: 'Glass tower' },
  office:     { windows: 'office', col: '#8a8780', label: 'Office windows' },
  apartment:  { windows: 'flats',  col: '#a89b88', label: 'Apartment windows' },
  deco:       { windows: 'deco',   col: '#b9a888', label: 'Art deco windows' },
  gothic:     { windows: 'gothic', col: '#4f4c4a', label: 'Gothic windows' },
  // night lights: glow only after dark (the frame loop turns them up with the darkness)
  neonpink:   { flat: true, emissive: true, glow: true, col: '#ff3fa4', label: 'Pink neon' },
  neonblue:   { flat: true, emissive: true, glow: true, col: '#3f8cff', label: 'Blue neon' },
  neoncyan:   { flat: true, emissive: true, glow: true, col: '#3ff2ff', label: 'Cyan neon' },
  neonred:    { flat: true, emissive: true, glow: true, col: '#ff3b2f', label: 'Red neon' },
  neongreen:  { flat: true, emissive: true, glow: true, col: '#58ff6a', label: 'Green neon' },
  neongold:   { flat: true, emissive: true, glow: true, col: '#ffc23f', label: 'Gold lights' },
  neonviolet: { flat: true, emissive: true, glow: true, col: '#a35bff', label: 'Violet neon' },
  warmwin:    { flat: true, emissive: true, glow: true, day: '#22262b', col: '#ffb35c', label: 'Lit window' },
  fire:       { flat: true, emissive: true, col: '#ff8a2a', label: 'Fire glow' },
  wildfire:   { flat: true, emissive: true, col: '#5dff4a', label: 'Wildfire' },
  rainbow:    { rainbow: true, col: '#ffffff', label: 'Bifrost' },
};

// Facade textures for tall buildings: one repeat = 4 window bays x 4 storeys of 3.5 m. The emissive map
// holds the windows that are lit at night (a random scatter, more of them in the "flats").
const facadeCache = new Map();
export function facadeTextures(style) {
  if (facadeCache.has(style)) return facadeCache.get(style);
  const S = 512, c = document.createElement('canvas'), e = document.createElement('canvas');
  c.width = e.width = S; c.height = e.height = S;
  const g = c.getContext('2d'), ge = e.getContext('2d');
  let seed = style.length * 7919 + 17;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const P = {
    glass:  { wall: '#34495a', win: ['#5f7f99', '#2c4558', '#86a7c0'], frame: '#202a33', bay: 1, mull: 3, sill: 6, lit: 0.35, warm: '#ffe2a8' },
    office: { wall: '#8d8a83', win: ['#2e3c48', '#3d4e5c', '#4a6070'], frame: '#5e5c58', bay: 0.72, mull: 4, sill: 14, lit: 0.4, warm: '#fff0c8' },
    flats:  { wall: '#b3a48f', win: ['#2f3a42', '#45525c', '#3a4650'], frame: '#e8e1d4', bay: 0.5, mull: 3, sill: 22, lit: 0.55, warm: '#ffc874' },
    deco:   { wall: '#c2b190', win: ['#26323a', '#33424c'], frame: '#8e7a56', bay: 0.38, mull: 3, sill: 18, lit: 0.45, warm: '#ffd590' },
    gothic: { wall: '#4d4a47', win: ['#1d2328', '#2a3036'], frame: '#2e2b29', bay: 0.32, mull: 3, sill: 26, lit: 0.3, warm: '#ffb85c', arch: true },
  }[style] || {};
  g.fillStyle = P.wall; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.05})`; g.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 6, 1 + rnd() * 3); }
  ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);
  const bw = S / 4, fh = S / 4;
  for (let fy = 0; fy < 4; fy++) for (let bx = 0; bx < 4; bx++) {
    const ww = bw * P.bay, x = bx * bw + (bw - ww) / 2, y = fy * fh + P.sill, wh = fh - P.sill * 1.6;
    const grad = g.createLinearGradient(x, y, x + ww, y + wh);
    grad.addColorStop(0, P.win[0]); grad.addColorStop(0.6, P.win[1]); grad.addColorStop(1, P.win[2] || P.win[0]);
    g.fillStyle = grad;
    if (P.arch) { g.beginPath(); g.moveTo(x, y + wh); g.lineTo(x, y + ww / 2); g.arc(x + ww / 2, y + ww / 2, ww / 2, Math.PI, 0); g.lineTo(x + ww, y + wh); g.fill(); }
    else g.fillRect(x, y, ww, wh);
    g.strokeStyle = P.frame; g.lineWidth = P.mull; g.strokeRect(x, y, ww, wh);
    if (style === 'glass' || style === 'office') { g.beginPath(); g.moveTo(x + ww / 2, y); g.lineTo(x + ww / 2, y + wh); g.stroke(); }
    if (rnd() < P.lit) {
      const k = 0.55 + rnd() * 0.45;
      ge.fillStyle = P.warm; ge.globalAlpha = k;
      ge.fillRect(x + 2, y + 2, ww - 4, wh - 4);
      ge.globalAlpha = 1;
    }
  }
  if (style === 'glass') { g.fillStyle = '#1c252d'; for (let fy = 0; fy < 4; fy++) g.fillRect(0, fy * fh, S, 5); }
  const mk = (cv, srgb) => { const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const out = { map: mk(c, true), emissive: mk(e, true) };
  facadeCache.set(style, out);
  return out;
}

// materials that only shine at night; the frame loop sets their glow from the darkness
export const nightGlow = new Set();

// Box mapping in the object's own (scaled) space: textures keep real-world size whatever the part's
// dimensions, and travel with the object when it moves. All the stock map chunks are re-pointed at the
// computed UV; three.js derives the normal-map tangent frame from screen-space derivatives.
function boxMapped(mat, tile) {
  mat.userData.tile = tile;
  mat.customProgramCacheKey = () => 'boxmap';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTile = { value: tile };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBoxPos;\nvarying vec3 vBoxNrm;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 bxs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #else
          vec3 bxs = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        #endif
        vBoxPos = position * bxs; vBoxNrm = normal;`);
    const re = (chunk) => THREE.ShaderChunk[chunk].replace(/v(Map|NormalMap|RoughnessMap|MetalnessMap|AoMap|EmissiveMap)Uv/g, 'boxUv');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBoxPos;\nvarying vec3 vBoxNrm;\nuniform float uTile;')
      .replace('void main() {', `void main() {
        vec3 bxn = abs(vBoxNrm);
        vec2 boxUv = (bxn.y > max(bxn.x, bxn.z) ? vBoxPos.xz : (bxn.x > bxn.z ? vBoxPos.zy : vBoxPos.xy)) / uTile;`)
      .replace('#include <map_fragment>', re('map_fragment'))
      .replace('#include <normal_fragment_maps>', re('normal_fragment_maps'))
      .replace('#include <roughnessmap_fragment>', re('roughnessmap_fragment'))
      .replace('#include <metalnessmap_fragment>', re('metalnessmap_fragment'))
      .replace('#include <aomap_fragment>', re('aomap_fragment'))
      .replace('#include <emissivemap_fragment>', re('emissivemap_fragment'));
  };
}

// The Bifrost: a shimmering band of rainbow light running along the object
function rainbowMaterial() {
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: rainbowTime },
    vertexShader: `varying vec3 vP; void main(){ vec4 p = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      vec4 w = modelMatrix * p; vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uTime; varying vec3 vP;
      vec3 hsv(float h){ vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); return k; }
      void main(){ float h = fract((vP.x + vP.z) * 0.012 + vP.y * 0.02 - uTime * 0.08);
        float sh = 0.75 + 0.25 * sin((vP.x - vP.z) * 0.9 + uTime * 6.0);
        gl_FragColor = vec4(hsv(h) * 1.6 * sh, 1.0); }`,
  });
  return m;
}
export const rainbowTime = { value: 0 };

const matCache = new Map();
// One shared material per key: every instanced part with that finish uses it.
export function buildMaterial(key) {
  if (matCache.has(key)) return matCache.get(key);
  const def = MATERIALS[key] || MATERIALS.plaster;
  let m;
  if (def.glass) {
    m = new THREE.MeshPhysicalMaterial({ color: def.col, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.28, envMapIntensity: 1.6, specularIntensity: 1, depthWrite: false, side: THREE.DoubleSide });
  } else if (def.water) {
    m = new THREE.MeshPhysicalMaterial({ color: def.col, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.72, envMapIntensity: 1.4, depthWrite: false });
  } else if (def.rainbow) {
    m = rainbowMaterial();
  } else if (def.windows) {
    // a tower facade: windows box-mapped at real size, lit ones glowing after dark
    const f = facadeTextures(def.windows);
    m = new THREE.MeshStandardMaterial({ map: f.map, color: '#ffffff', roughness: def.windows === 'glass' ? 0.18 : 0.6, metalness: def.windows === 'glass' ? 0.5 : 0, emissive: '#ffffff', emissiveMap: f.emissive, emissiveIntensity: 0 });
    boxMapped(m, 14);
    nightGlow.add(m);
  } else if (def.flat) {
    m = new THREE.MeshStandardMaterial({ color: def.emissive ? '#ffffff' : def.col, roughness: def.rough ?? 0.6, metalness: def.metal ?? 0 });
    if (def.emissive) { m.emissive = new THREE.Color(def.col); m.emissiveIntensity = 2.2; if (def.glow) { m.color.set(def.day || def.col); if (!def.day) m.color.multiplyScalar(0.35); nightGlow.add(m); } }
    if (def.glowCol) { m.emissive = new THREE.Color(def.glowCol); m.emissiveIntensity = 0.6; }
  } else {
    m = new THREE.MeshStandardMaterial({ color: def.col, roughness: 0.9, metalness: def.metal ? 0.6 : 0 });
    boxMapped(m, def.tile);
    if (def.glowCol) { m.emissive = new THREE.Color(def.glowCol); m.emissiveIntensity = 1; }
    phTexture(def.ph, 'diff', true).then((t) => { if (t) { m.map = t; m.color.set(def.tint || '#ffffff'); m.needsUpdate = true; } });
    phTexture(def.ph, 'nor_gl', false).then((t) => { if (t) { m.normalMap = t; m.needsUpdate = true; } });
    phTexture(def.ph, 'arm', false).then((t) => {
      if (t) { m.roughnessMap = t; m.aoMap = t; m.aoMapIntensity = 0.7; m.roughness = def.rough ?? 1; if (def.metal) { m.metalnessMap = t; m.metalness = 1; } m.needsUpdate = true; }
    });
  }
  m.name = key;
  matCache.set(key, m);
  return m;
}

// ------------------------------------------------------------------ Poly Haven models
// Poly Haven's .gltf files point at "textures/x.jpg" beside them, but the CDN keeps model textures under
// Models/jpg/<res>/<id>/ instead, so rewrite those requests on the way out.
const phManager = new THREE.LoadingManager();
phManager.setURLModifier((url) => url.replace(/\/Models\/gltf\/(\w+)\/([^/]+)\/textures\//, '/Models/jpg/$1/$2/'));
const gltfLoader = new GLTFLoader(phManager);
gltfLoader.setCrossOrigin('anonymous');
const modelCache = new Map();

// Resolves to { parts: [{geometry, material}], size: Vector3 } with geometry baked into the model's
// own frame, centred on x/z and resting on y=0, ready to be drawn as InstancedMesh parts.
export function loadModel(id) {
  if (modelCache.has(id)) return modelCache.get(id);
  const p = new Promise((resolve) => {
    gltfLoader.load(PH_MODEL(id), (g) => {
      const root = g.scene;
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const centre = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
      const shift = new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z);
      const parts = [];
      root.traverse((o) => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone();
        geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(shift, o.matrixWorld));
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mt of mats) {
          if (mt.map) mt.map.anisotropy = maxAniso;
          if (mt.transparent && mt.alphaTest === 0 && mt.map) { mt.alphaTest = 0.4; mt.transparent = false; }
        }
        parts.push({ geometry: geo, material: Array.isArray(o.material) ? o.material[0] : o.material });
      });
      resolve({ parts, size: box.getSize(new THREE.Vector3()) });
    }, undefined, (e) => { console.warn('model failed', id, e); resolve(null); });
  });
  modelCache.set(id, p);
  return p;
}

// ------------------------------------------------------------------ avatars
export const BODIES = {
  // both bodies share the motion-captured skeleton and clips in anim.js; the keys stay as they were saved
  soldier: { label: 'Man' },
  xbot:    { label: 'Woman' },
};
// a statue or anything else that wants a bare body: { scene, def: { yaw } } (the library faces +z)
export function loadBody(kind) {
  return loadRig().then((r) => (r ? { scene: kind === 'xbot' || kind === 'woman' ? r.woman : r.man, animations: [], def: { yaw: Math.PI } } : null));
}

// ------------------------------------------------------------------ the sports car (three.js example, Draco-compressed)
let carPromise = null;
export function loadCar() {
  if (carPromise) return carPromise;
  carPromise = Promise.all([import('three/addons/loaders/DRACOLoader.js')]).then(([{ DRACOLoader }]) => new Promise((resolve) => {
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    loader.load(THREE_MODEL('ferrari.glb'), (g) => {
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      resolve(g.scene);
    }, undefined, () => resolve(null));
  }));
  return carPromise;
}

// ------------------------------------------------------------------ animals (three.js example models, morph-target animated)
const animalCache = new Map();
export function loadAnimal(file) {
  if (animalCache.has(file)) return animalCache.get(file);
  const p = new Promise((resolve) => {
    gltfLoader.load(THREE_MODEL(file), (g) => {
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      resolve(g);
    }, undefined, () => resolve(null));
  });
  animalCache.set(file, p);
  return p;
}

// a text sign drawn on a canvas (town signs, notice board)
export function textTexture(lines, opts = {}) {
  const W = opts.w || 512, H = opts.h || 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = opts.bg || '#5a3b22'; g.fillRect(0, 0, W, H);
  if (opts.grain !== false) for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.08})`; g.fillRect(0, Math.random() * H, W, 1 + Math.random() * 2); }
  if (opts.border !== false) { g.strokeStyle = opts.borderColor || 'rgba(30,18,8,0.8)'; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10); }
  g.fillStyle = opts.fg || '#f4e8cf';
  g.textAlign = opts.align || 'center'; g.textBaseline = 'middle';
  const size = opts.size || 64;
  lines.forEach((l, i) => {
    const s = typeof l === 'string' ? { t: l } : l;
    g.font = `${s.bold === false ? 500 : 700} ${s.size || size}px Inter, Georgia, serif`;
    const y = H / 2 + (i - (lines.length - 1) / 2) * (opts.lh || size * 1.15);
    g.fillText(s.t, opts.align === 'left' ? 30 : W / 2, y);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------------ procedural textures
// alpha leaf clusters for the tree cards
const procCache = new Map();
export function leafTexture(kind) {
  if (procCache.has('leaf:' + kind)) return procCache.get('leaf:' + kind);
  const W = 256, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  let s = 1234 + kind.length * 977;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const pal = {
    oak:   [[95, 120], [40, 62], [14, 30]],
    birch: [[70, 95], [45, 70], [22, 40]],
    maple: [[8, 36], [70, 88], [30, 48]],
    bush:  [[85, 115], [35, 55], [12, 26]],
    weirwood:  [[-8, 8], [70, 88], [22, 40]],
    blossom:   [[330, 350], [55, 75], [70, 86]],
    jacaranda: [[262, 282], [45, 65], [48, 68]],
    acacia:    [[68, 92], [30, 48], [18, 32]],
    heather:   [[285, 310], [30, 50], [30, 48]],
  }[kind] || [[90, 120], [40, 60], [15, 30]];
  if (kind === 'pine' || kind === 'snowpine') {
    // needle sprays: a twig with many short dark needles
    for (let b = 0; b < 7; b++) {
      const x0 = W * (0.15 + rnd() * 0.7), y0 = H * (0.1 + rnd() * 0.8), ang = rnd() * Math.PI * 2, len = 70 + rnd() * 50;
      g.strokeStyle = 'rgba(70,50,35,1)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len); g.stroke();
      for (let i = 0; i < 90; i++) {
        const t = rnd(), px = x0 + Math.cos(ang) * len * t, py = y0 + Math.sin(ang) * len * t;
        const na = ang + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.7);
        g.strokeStyle = `hsl(${120 + rnd() * 25},${28 + rnd() * 20}%,${12 + rnd() * 14}%)`;
        g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(na) * 14, py + Math.sin(na) * 14); g.stroke();
      }
    }
    // snow lying on the sprays: soft white clumps along the upper edges
    if (kind === 'snowpine') for (let i = 0; i < 260; i++) {
      const x = W * (0.1 + rnd() * 0.8), y = H * (0.08 + rnd() * 0.84), r = 2 + rnd() * 5;
      if (g.getImageData(x | 0, y | 0, 1, 1).data[3] < 10) continue;
      g.fillStyle = `rgba(${235 + rnd() * 20},${240 + rnd() * 15},255,${0.75 + rnd() * 0.25})`;
      g.beginPath(); g.ellipse(x, y, r * 1.6, r, 0, 0, Math.PI * 2); g.fill();
    }
  } else if (kind === 'palm') {
    // a single frond: a curved rib with drooping leaflets
    g.strokeStyle = '#6b6a2c'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(W * 0.5, H); g.quadraticCurveTo(W * 0.52, H * 0.5, W * 0.5, 0); g.stroke();
    for (let i = 0; i < 52; i++) {
      const y = H - (i / 52) * H, len = 118 * Math.sin((i / 52) * Math.PI) + 8;
      for (const sd of [-1, 1]) {
        g.strokeStyle = `hsl(${74 + rnd() * 22},${42 + rnd() * 18}%,${20 + rnd() * 14}%)`;
        g.lineWidth = 3 + rnd() * 2;
        g.beginPath(); g.moveTo(W / 2, y); g.quadraticCurveTo(W / 2 + sd * len * 0.6, y - 6, W / 2 + sd * len, y + 26); g.stroke();
      }
    }
  } else {
    // broadleaf cluster: overlapping leaf ellipses, darker toward the centre for self-shadowing
    for (let k = 0; k < 22; k++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * W * 0.34;
      const cx = W / 2 + Math.cos(a) * r, cy = H / 2 + Math.sin(a) * r;
      const cr = 18 + rnd() * 22;
      for (let i = 0; i < 26; i++) {
        const la = rnd() * Math.PI * 2, lr = Math.sqrt(rnd()) * cr;
        const x = cx + Math.cos(la) * lr, y = cy + Math.sin(la) * lr;
        const edge = lr / cr;
        const hue = (pal[0][0] + rnd() * (pal[0][1] - pal[0][0]) + 360) % 360;
        const sat = pal[1][0] + rnd() * (pal[1][1] - pal[1][0]);
        const lit = pal[2][0] + edge * (pal[2][1] - pal[2][0]) + rnd() * 6;
        g.fillStyle = `hsl(${hue},${sat}%,${lit}%)`;
        g.save(); g.translate(x, y); g.rotate(rnd() * Math.PI);
        g.beginPath(); g.ellipse(0, 0, 5 + rnd() * 4, 2.6 + rnd() * 2, 0, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(-5, 0); g.lineTo(5, 0); g.stroke();
        g.restore();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  procCache.set('leaf:' + kind, t);
  return t;
}

export function waterNormals() {
  return loadTexture('https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/textures/waternormals.jpg', false);
}
