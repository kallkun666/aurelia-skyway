// Aurelia Skyway — the Ember Coast world: deterministic terrain, coast,
// river, town, runway and the ring course. Pure functions of (x, z) so the
// ground the pilot sees is the ground the physics checks, every run alike.

export const WORLD = {
  seaLevel: 0,
  runway: { x: 0, z: 0, heading: 0, length: 900, width: 46 }, // heading 0 = north (-z)
  town: { x: 1500, z: -2600 },
  lighthouse: { x: -2350, z: -1500 },
};

// Smooth value noise from a hash lattice — no tables, no assets.
function hash(ix, iz) {
  let n = (ix * 374761393 + iz * 668265263) | 0;
  n = (n ^ (n >> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}
function smooth(t) { return t * t * (3 - 2 * t); }
export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const a = hash(ix, iz), b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  const u = smooth(fx), v = smooth(fz);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, oct) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * noise2(x * f, z * f);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

// The island: a broad landmass east of a curving coast, a mountain spine in
// the north-east, a river valley running down to a bay in the south-west.
export function terrainHeight(x, z) {
  // Coast line: land where x is east of a wavy shore.
  const shore = -1400 + 900 * Math.sin(z / 2600) + 500 * Math.sin(z / 1100 + 1.7);
  const inland = (x - shore) / 2600;                    // 0 at shore, 1 deep inland
  let h = -26 + 130 * Math.max(0, Math.min(1.25, inland));
  // Rolling hills.
  h += 90 * fbm(x / 1500 + 7.3, z / 1500 - 2.1, 4) * Math.max(0, Math.min(1, inland + 0.25));
  // Mountain spine north-east.
  const mx = (x - 3400) / 2100, mz = (z + 4200) / 2400;
  const spine = Math.exp(-(mx * mx + mz * mz));
  h += 620 * spine * (0.55 + 0.45 * fbm(x / 700, z / 700, 3));
  // Second peak, far north-west headland.
  const px = (x + 600) / 1500, pz = (z + 5600) / 1700;
  h += 330 * Math.exp(-(px * px + pz * pz)) * (0.6 + 0.4 * fbm(x / 600 + 3, z / 600, 3));
  // River valley: carve along a curving path to the bay.
  const riverX = 500 + 1100 * Math.sin(z / 1900 + 0.6);
  const rd = Math.abs(x - riverX);
  if (z > -5200 && z < 2600) h -= 55 * Math.exp(-(rd * rd) / (260 * 260)) * Math.max(0, Math.min(1, inland + 0.4));
  // Rocky islet for the lighthouse, off the point.
  const lx = (x - WORLD.lighthouse.x) / 330, lz = (z - WORLD.lighthouse.z) / 330;
  h += 64 * Math.exp(-(lx * lx + lz * lz));
  // Flatten the airfield plateau around the runway and the town shelf.
  const ad = Math.hypot(x - WORLD.runway.x, z - WORLD.runway.z);
  const flat = smooth(Math.max(0, Math.min(1, (ad - 420) / 900)));
  h = 14 * (1 - flat) + h * flat;
  const td = Math.hypot(x - WORLD.town.x, z - WORLD.town.z);
  const tflat = smooth(Math.max(0, Math.min(1, (td - 380) / 800)));
  h = 26 * (1 - tflat) + h * tflat;
  return h;
}

// Biome colour for a ground point, given height and slope-ish variation.
export function groundColor(x, z, h) {
  const n = noise2(x / 240 + 11, z / 240 - 5);
  const m = noise2(x / 60 - 3, z / 60 + 8);
  let r, g, b;
  if (h < 1.5) { r = 196; g = 178; b = 128; }                       // wet sand
  else if (h < 7) { r = 219; g = 199; b = 144; }                   // dry beach
  else if (h < 60) { r = 86 + 40 * n; g = 138 + 34 * n; b = 66; }  // meadow
  else if (h < 150) { r = 58 + 30 * n; g = 112 + 28 * n; b = 58; } // forest green
  else if (h < 300) { r = 96 + 26 * n; g = 104 + 20 * n; b = 74; } // high scrub
  else if (h < 470) { r = 128 + 22 * n; g = 116 + 18 * n; b = 104; } // rock
  else { r = 232; g = 238; b = 246; }                              // snowcap
  // Patchwork fields near the town shelf.
  const td = Math.hypot(x - WORLD.town.x, z - WORLD.town.z);
  if (td < 1500 && h > 6 && h < 90) {
    const cell = hash(Math.floor(x / 300), Math.floor(z / 300));
    if (cell > 0.55) { r = 168 + 30 * m; g = 148 + 26 * m; b = 74; }      // wheat
    else if (cell > 0.3) { r = 104 + 24 * m; g = 152 + 22 * m; b = 78; }  // pasture
  }
  const shade = 0.92 + 0.16 * m;
  return [Math.min(255, r * shade), Math.min(255, g * shade), Math.min(255, b * shade)];
}

export function isWater(x, z) { return terrainHeight(x, z) < 0.4; }

// The ring course: twelve gates over coast, river, town and spine, then home
// to the runway. Each ring faces the pilot who flies the course in order.
export const RINGS = [
  { x: 0,     y: 150, z: -1500, r: 52 },
  { x: -900,  y: 190, z: -2700, r: 52 },
  { x: -2100, y: 240, z: -3600, r: 54 },
  { x: -1500, y: 330, z: -5000, r: 54 },
  { x: 200,   y: 430, z: -5800, r: 56 },
  { x: 1900,  y: 520, z: -5400, r: 56 },
  { x: 3200,  y: 710, z: -4300, r: 58 },
  { x: 3000,  y: 580, z: -2900, r: 54 },
  { x: 1500,  y: 300, z: -2100, r: 50 },
  { x: 700,   y: 210, z: -900,  r: 48 },
  { x: 250,   y: 150, z: 500,   r: 46 },
  { x: 0,     y: 110, z: 1500,  r: 44 },
];

// Town buildings: deterministic blocks on the shelf, warm windows at dusk.
export const BUILDINGS = (() => {
  const out = [];
  for (let i = 0; i < 90; i++) {
    const a = hash(i, 41) * Math.PI * 2;
    const d = 60 + hash(i, 42) * 620;
    const x = WORLD.town.x + Math.cos(a) * d;
    const z = WORLD.town.z + Math.sin(a) * d * 0.8;
    const h = terrainHeight(x, z);
    if (h < 4) continue;
    out.push({ x, z, base: h, w: 26 + hash(i, 43) * 34, d: 26 + hash(i, 44) * 34,
               h: 22 + hash(i, 45) * 74, tone: hash(i, 46) });
  }
  return out;
})();

// Clouds: soft billboards scattered over the coast, drifting slowly east.
export const CLOUDS = (() => {
  const out = [];
  for (let i = 0; i < 70; i++) {
    out.push({
      x: -5200 + hash(i, 71) * 11000,
      y: 620 + hash(i, 72) * 520,
      z: -7200 + hash(i, 73) * 11000,
      s: 260 + hash(i, 74) * 520,
      puffs: 4 + Math.floor(hash(i, 75) * 4),
      seed: i * 17 + 3,
    });
  }
  return out;
})();

// Trees: dark cones sprinkled on the green slopes (drawn near the camera).
export function treesNear(cx, cz, radius) {
  const out = [];
  const cell = 130;
  const x0 = Math.floor((cx - radius) / cell), x1 = Math.floor((cx + radius) / cell);
  const z0 = Math.floor((cz - radius) / cell), z1 = Math.floor((cz + radius) / cell);
  for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
    if (hash(ix, iz * 3 + 1) < 0.42) continue;
    const x = ix * cell + hash(ix, iz) * cell;
    const z = iz * cell + hash(iz, ix) * cell;
    const h = terrainHeight(x, z);
    if (h < 8 || h > 260) continue;
    out.push({ x, z, h, s: 13 + hash(ix * 7, iz) * 15 });
  }
  return out;
}
