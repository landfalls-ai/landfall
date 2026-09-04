// world.ts — a simplified world for the geo widget: the Claude Design "War Room"
// mockup's own eleven land polygons (lon/lat), an equirectangular projection over
// the design's latitude band, and a land-dot rasterizer. Region-level placement
// only; deliberately not a navigational map (research.md R2).

export type LonLat = [number, number];

/** [lon, lat] rings. Order: N. America, C. America, Greenland, S. America, Europe,
 * British Isles, Africa, Asia, Japan, Indonesia, Australia. */
export const WORLD_POLYGONS: LonLat[][] = [
  [[-168, 66], [-152, 70], [-130, 70], [-118, 68], [-100, 72], [-85, 70], [-75, 62], [-58, 52], [-64, 46], [-70, 42], [-76, 35], [-81, 31], [-81, 25], [-90, 20], [-97, 16], [-105, 20], [-111, 24], [-117, 33], [-124, 40], [-127, 49], [-132, 57], [-152, 60]],
  [[-92, 15], [-83, 9], [-78, 7], [-84, 13], [-90, 17]],
  [[-52, 60], [-40, 60], [-20, 70], [-25, 78], [-55, 76], [-53, 68]],
  [[-79, 9], [-62, 10], [-52, 4], [-35, -6], [-39, -15], [-48, -26], [-57, -35], [-65, -42], [-71, -52], [-68, -38], [-73, -18], [-81, -4]],
  [[-9, 37], [-1, 36], [3, 41], [10, 38], [16, 38], [22, 37], [27, 41], [30, 46], [40, 44], [48, 47], [45, 56], [30, 60], [28, 70], [15, 69], [10, 63], [5, 58], [0, 50], [-5, 48], [-9, 43]],
  [[-5, 50], [1, 52], [-2, 56], [-6, 58], [-8, 54]],
  [[-17, 15], [-15, 22], [-6, 32], [0, 36], [10, 34], [20, 32], [32, 31], [35, 27], [43, 11], [51, 12], [44, -1], [40, -11], [35, -20], [30, -30], [20, -35], [15, -30], [12, -18], [9, -2], [-8, 4], [-16, 10]],
  [[30, 60], [45, 56], [48, 47], [52, 45], [60, 42], [58, 36], [66, 38], [72, 36], [68, 25], [72, 20], [78, 8], [80, 15], [88, 22], [92, 25], [98, 16], [100, 8], [104, 10], [108, 16], [110, 20], [117, 23], [122, 30], [120, 38], [127, 42], [135, 44], [142, 53], [152, 60], [162, 62], [170, 66], [178, 68], [178, 71], [110, 76], [75, 72], [55, 68], [40, 66], [32, 64]],
  [[129.5, 31.5], [136, 34], [140.5, 35], [142, 39], [143, 44], [140, 43], [138, 37], [133, 34.5]],
  [[96, 4], [103, 1], [110, -2], [118, -3], [128, -3], [138, -5], [140, -8], [128, -8], [114, -8], [104, -4], [97, 0]],
  [[114, -22], [122, -14], [131, -11], [137, -12], [142, -11], [147, -19], [153, -27], [151, -34], [145, -38], [138, -36], [130, -32], [124, -33], [115, -34], [113, -27]],
];

/** The latitude band the design's map spans (top 76°N, 136° tall → bottom 60°S). */
export const MAP_LAT_TOP = 76;
export const MAP_LAT_SPAN = 136;

/** Equirectangular projection into a w×h box. */
export function project(lon: number, lat: number, w: number, h: number): [number, number] {
  return [((lon + 180) / 360) * w, ((MAP_LAT_TOP - lat) / MAP_LAT_SPAN) * h];
}

export function pointInPolygon(lon: number, lat: number, poly: LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function isLand(lon: number, lat: number): boolean {
  return WORLD_POLYGONS.some((p) => pointInPolygon(lon, lat, p));
}

/** Dot positions (px) covering land in a w×h box at the given step. */
export function landDots(w: number, h: number, step: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let x = step / 2; x < w; x += step) {
    for (let y = step / 2; y < h; y += step) {
      const lon = (x / w) * 360 - 180;
      const lat = MAP_LAT_TOP - (y / h) * MAP_LAT_SPAN;
      if (isLand(lon, lat)) out.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    }
  }
  return out;
}
