// The region being played (see js/regions/): main.js loads its module before building the world and
// parks it here, so the terrain, trees, weather and the rest can ask it how this map looks.
//
// A region module's default export may provide any of these (everything is optional; the island
// module shows the defaults):
//   height(x, z, noise)               ground height in metres
//   splat(x, z, y, slope, noise)      [grass, soil, rock, sand] weights for the ground paint
//   forest(x, z)                      0..1 how wooded a spot is
//   layers                            the four photo-scanned ground textures, like terrain.js LAYERS
//   snow                              { height: [h0, h1], lat: [z0, z1, amount] } (north is -z)
//   trees(x, z, y, forest, r, r2)     which tree species grows at a spot (or null); treeStep spacing
//   build(game)                       landmarks, people and easter eggs; returns { update(dt), interactables }
//   wildlife(w)                       spawn flocks and herds through w.addFlock
//   zoneAt(x, z)                      the named area at a spot: { id, name, sub, climate, ... }
//   water                             { shallow: [r,g,b], deep: [r,g,b] }
export let RM = {};
export function setRegionModule(m) { RM = m || {}; }
