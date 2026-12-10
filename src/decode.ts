import type {
  ElevationProfileStats,
  LngLat,
  TilePixelCoord,
  TilePixels,
} from "./types.js";

const TWO_POW_23 = 8388608; // 2^23
const TWO_POW_24 = 16777216; // 2^24
const MAX_MERCATOR_LAT = 85.05112877980659;
const TILE_SIZE = 256;
const EARTH_RADIUS_M = 6371008.8;
const MIN_TILE_ZOOM = 0;
const MAX_TILE_ZOOM = 24;

export const MAX_PROFILE_SAMPLES = 4096;

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function assertValidLngLat(lng: number, lat: number): void {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new RangeError(
      `Invalid coordinates: lng (${lng}) and lat (${lat}) must be finite numbers.`,
    );
  }
}

export function assertValidZoom(zoom: number): void {
  if (!Number.isInteger(zoom) || zoom < MIN_TILE_ZOOM || zoom > MAX_TILE_ZOOM) {
    throw new RangeError(
      `Invalid zoom (${zoom}): zoom must be an integer between ${MIN_TILE_ZOOM} and ${MAX_TILE_ZOOM}.`,
    );
  }
}

function wrapDeltaLng(delta: number): number {
  let wrapped = ((((delta + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180 && delta > 0) {
    wrapped = 180;
  }
  return wrapped;
}

function normalizeLng(lng: number): number {
  if (lng >= -180 && lng <= 180) {
    return lng === 0 ? 0 : lng;
  }
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Decode GSI DEM PNG RGB pixel values to elevation in meters.
 * Returns null for invalid/no-data value (RGB 128, 0, 0 => x === 2^23).
 */
export function decodeGsiDemRgb(r: number, g: number, b: number): number | null {
  const x = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
  if (x === TWO_POW_23) {
    return null;
  }
  const elevation = x < TWO_POW_23 ? x * 0.01 : (x - TWO_POW_24) * 0.01;
  return round2(elevation);
}

/**
 * Read elevation from decoded RGBA tile pixel buffer at pixel coordinate (px, py).
 * Returns null if out of bounds or transparent (alpha === 0) or no-data pixel.
 */
export function readElevationFromTilePixels(
  pixels: TilePixels,
  px: number,
  py: number,
): number | null {
  if (
    !Number.isInteger(px) ||
    !Number.isInteger(py) ||
    px < 0 ||
    py < 0 ||
    px >= pixels.width ||
    py >= pixels.height
  ) {
    return null;
  }

  const offset = (py * pixels.width + px) * 4;
  const r = pixels.data[offset];
  const g = pixels.data[offset + 1];
  const b = pixels.data[offset + 2];
  const a = pixels.data[offset + 3];

  if (
    r === undefined ||
    g === undefined ||
    b === undefined ||
    a === undefined ||
    a === 0
  ) {
    return null;
  }

  return decodeGsiDemRgb(r, g, b);
}

/**
 * Convert WGS84 longitude/latitude to XYZ tile coordinates and pixel coordinates (0..255).
 * Latitude is clamped to Web Mercator maximum latitude (±85.05112877980659).
 */
export function lngLatToTilePixel(
  lng: number,
  lat: number,
  zoom: number,
): TilePixelCoord {
  assertValidLngLat(lng, lat);
  assertValidZoom(zoom);

  const n = 2 ** zoom;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const latRad = (clampedLat * Math.PI) / 180;

  const rawTileX = ((lng + 180) / 360) * n;
  const rawTileY =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const wrappedTileX = ((rawTileX % n) + n) % n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(wrappedTileX)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(rawTileY)));

  const px = Math.min(
    TILE_SIZE - 1,
    Math.max(0, Math.floor((wrappedTileX - x) * TILE_SIZE)),
  );
  const py = Math.min(
    TILE_SIZE - 1,
    Math.max(0, Math.floor((rawTileY - y) * TILE_SIZE)),
  );

  return { z: zoom, x, y, px, py };
}

/**
 * Compute great-circle distance in meters between two WGS84 points using the Haversine formula.
 */
export function haversineDistance(a: LngLat, b: LngLat): number {
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;

  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const lat1Rad = (lat1 * Math.PI) / 180;
  const lat2Rad = (lat2 * Math.PI) / 180;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1Rad) * Math.cos(lat2Rad) * sinDLng * sinDLng;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Linearly sample points along the segment from start to end (inclusive),
 * taking the shortest longitude direction across the antimeridian (±180°).
 */
export function sampleLinePoints(
  start: LngLat,
  end: LngLat,
  samples: number,
): LngLat[] {
  const [startLng, startLat] = start;
  const [endLng, endLat] = end;

  assertValidLngLat(startLng, startLat);
  assertValidLngLat(endLng, endLat);

  if (!Number.isInteger(samples) || samples < 2 || samples > MAX_PROFILE_SAMPLES) {
    throw new RangeError(
      `samples must be an integer between 2 and ${MAX_PROFILE_SAMPLES}`,
    );
  }

  const deltaLng = wrapDeltaLng(endLng - startLng);
  const deltaLat = endLat - startLat;
  const points: LngLat[] = [];

  for (let i = 0; i < samples; i++) {
    if (i === 0) {
      points.push([startLng, startLat]);
    } else if (i === samples - 1) {
      points.push([endLng, endLat]);
    } else {
      const t = i / (samples - 1);
      points.push([
        normalizeLng(startLng + deltaLng * t),
        startLat + deltaLat * t,
      ]);
    }
  }

  return points;
}

/**
 * Calculate min, max, total ascent, and total descent from elevation profile points.
 * Null elevations are skipped; ascent/descent are accumulated from consecutive valid elevations.
 */
export function calculateProfileStats(
  points: readonly { readonly elevation: number | null }[],
): ElevationProfileStats {
  let min: number | null = null;
  let max: number | null = null;
  let ascent = 0;
  let descent = 0;
  let prevValid: number | null = null;

  for (const point of points) {
    const elev = point.elevation;
    if (elev === null) {
      continue;
    }

    if (min === null || elev < min) {
      min = elev;
    }
    if (max === null || elev > max) {
      max = elev;
    }

    if (prevValid !== null) {
      const diff = elev - prevValid;
      if (diff > 0) {
        ascent += diff;
      } else if (diff < 0) {
        descent += -diff;
      }
    }

    prevValid = elev;
  }

  return {
    min,
    max,
    ascent: round2(ascent),
    descent: round2(descent),
  };
}
