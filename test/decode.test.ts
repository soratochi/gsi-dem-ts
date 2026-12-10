import { describe, expect, it } from "vitest";
import {
  calculateProfileStats,
  decodeGsiDemRgb,
  haversineDistance,
  lngLatToTilePixel,
  MAX_PROFILE_SAMPLES,
  readElevationFromTilePixels,
  sampleLinePoints,
} from "../src/decode.js";
import type { TilePixels } from "../src/types.js";

describe("decodeGsiDemRgb", () => {
  it("decodes zero and normalizes -0 to 0", () => {
    const result = decodeGsiDemRgb(0, 0, 0);
    expect(result).toBe(0);
    expect(Object.is(result, 0)).toBe(true);
  });

  it("decodes positive elevations accurately with 2-decimal rounding", () => {
    // 3776.24m => x = 377624 = 0x05C318 => (5, 195, 24)
    expect(decodeGsiDemRgb(5, 195, 24)).toBe(3776.24);
    // 0.29m (checks floating-point rounding)
    expect(decodeGsiDemRgb(0, 0, 29)).toBe(0.29);
    // Max positive: (2^23 - 1) * 0.01 = 83886.07
    expect(decodeGsiDemRgb(127, 255, 255)).toBe(83886.07);
  });

  it("returns null for no-data RGB (128, 0, 0)", () => {
    expect(decodeGsiDemRgb(128, 0, 0)).toBeNull();
  });

  it("decodes negative elevations", () => {
    // x = 2^24 - 1 => -0.01
    expect(decodeGsiDemRgb(255, 255, 255)).toBe(-0.01);
    // x = 2^24 - 100 => -1
    expect(decodeGsiDemRgb(255, 255, 156)).toBe(-1);
    // Min negative: (2^23 + 1 - 2^24) * 0.01 = -83886.07
    expect(decodeGsiDemRgb(128, 0, 1)).toBe(-83886.07);
  });
});

describe("readElevationFromTilePixels", () => {
  const makePixels = (width: number, height: number, rgba: number[]): TilePixels => ({
    width,
    height,
    data: new Uint8ClampedArray(rgba),
  });

  it("reads opaque valid pixel from Uint8ClampedArray and Uint8Array", () => {
    const clamped = makePixels(2, 1, [0, 0, 100, 255, 0, 1, 0, 255]);
    expect(readElevationFromTilePixels(clamped, 0, 0)).toBe(1);
    expect(readElevationFromTilePixels(clamped, 1, 0)).toBe(2.56);

    const uint8: TilePixels = {
      width: 1,
      height: 1,
      data: new Uint8Array([0, 0, 250, 255]),
    };
    expect(readElevationFromTilePixels(uint8, 0, 0)).toBe(2.5);
  });

  it("returns null for transparent or no-data pixels", () => {
    const pixels = makePixels(2, 1, [0, 0, 100, 0, 128, 0, 0, 255]);
    expect(readElevationFromTilePixels(pixels, 0, 0)).toBeNull();
    expect(readElevationFromTilePixels(pixels, 1, 0)).toBeNull();
  });

  it("returns null for out-of-bounds or non-integer coordinates", () => {
    const pixels = makePixels(1, 1, [0, 0, 50, 255]);
    expect(readElevationFromTilePixels(pixels, -1, 0)).toBeNull();
    expect(readElevationFromTilePixels(pixels, 1, 0)).toBeNull();
    expect(readElevationFromTilePixels(pixels, 0, 1)).toBeNull();
    expect(readElevationFromTilePixels(pixels, 0.5, 0)).toBeNull();
  });
});

describe("lngLatToTilePixel", () => {
  it("converts origin [0, 0] at z1", () => {
    expect(lngLatToTilePixel(0, 0, 1)).toEqual({
      z: 1,
      x: 1,
      y: 1,
      px: 0,
      py: 0,
    });
  });

  it("clamps latitude beyond Web Mercator bounds and pixel coords to 0..255", () => {
    const north = lngLatToTilePixel(139.7671, 90, 10);
    expect(north.y).toBe(0);
    expect(north.py).toBe(0);

    const south = lngLatToTilePixel(139.7671, -90, 10);
    expect(south.y).toBe(1023);
    expect(south.py).toBe(255);
  });

  it("produces valid tile and pixel coordinates for Tokyo Station at z15", () => {
    const coord = lngLatToTilePixel(139.767125, 35.681236, 15);
    expect(coord.z).toBe(15);
    expect(coord.x).toBe(29105);
    expect(coord.y).toBe(12903);
    expect(coord.px).toBeGreaterThanOrEqual(0);
    expect(coord.px).toBeLessThanOrEqual(255);
    expect(coord.py).toBeGreaterThanOrEqual(0);
    expect(coord.py).toBeLessThanOrEqual(255);
  });

  it("throws RangeError for non-finite coordinates or invalid zoom", () => {
    expect(() => lngLatToTilePixel(Number.NaN, 35, 14)).toThrow(RangeError);
    expect(() => lngLatToTilePixel(139, Number.POSITIVE_INFINITY, 14)).toThrow(
      RangeError,
    );
    expect(() => lngLatToTilePixel(139, 35, -1)).toThrow(RangeError);
    expect(() => lngLatToTilePixel(139, 35, 14.5)).toThrow(RangeError);
    expect(() => lngLatToTilePixel(139, 35, 25)).toThrow(RangeError);
  });
});

describe("haversineDistance", () => {
  it("returns 0 for identical points", () => {
    expect(haversineDistance([139.7671, 35.6812], [139.7671, 35.6812])).toBe(0);
  });

  it("approximates 1 degree of latitude as ~111.2 km", () => {
    const d = haversineDistance([139, 35], [139, 36]);
    expect(d).toBeGreaterThan(111000);
    expect(d).toBeLessThan(111400);
  });
});

describe("sampleLinePoints", () => {
  it("samples evenly including exact endpoints", () => {
    const pts = sampleLinePoints([139, 35], [140, 36], 3);
    expect(pts).toEqual([
      [139, 35],
      [139.5, 35.5],
      [140, 36],
    ]);
  });

  it("interpolates shortest path across the antimeridian (±180°) and preserves endpoints", () => {
    const pts = sampleLinePoints([179.9, 35], [-179.9, 35], 3);
    expect(pts[0]).toEqual([179.9, 35]);
    expect(pts[2]).toEqual([-179.9, 35]);
    expect(Math.abs(pts[1]![0])).toBeCloseTo(180, 6);
    expect(pts[1]![1]).toBe(35);

    const pts4 = sampleLinePoints([179.9, 35], [-179.8, 35], 4);
    expect(pts4[0]).toEqual([179.9, 35]);
    expect(pts4[3]).toEqual([-179.8, 35]);
    expect(Math.abs(pts4[1]![0])).toBeCloseTo(180, 6);
    expect(pts4[2]![0]).toBeCloseTo(-179.9, 6);
    for (const p of pts4) {
      expect(p[0]).toBeGreaterThanOrEqual(-180);
      expect(p[0]).toBeLessThanOrEqual(180);
    }
  });

  it("throws RangeError for invalid sample counts including > MAX_PROFILE_SAMPLES", () => {
    expect(MAX_PROFILE_SAMPLES).toBe(4096);
    expect(() => sampleLinePoints([0, 0], [1, 1], 1)).toThrow(RangeError);
    expect(() => sampleLinePoints([0, 0], [1, 1], 2.5)).toThrow(RangeError);
    expect(() =>
      sampleLinePoints([0, 0], [1, 1], MAX_PROFILE_SAMPLES + 1),
    ).toThrow(RangeError);
  });
});

describe("calculateProfileStats", () => {
  it("computes min, max, ascent, and descent skipping nulls", () => {
    const stats = calculateProfileStats([
      { elevation: null },
      { elevation: 10.1 },
      { elevation: 15.3 },
      { elevation: null },
      { elevation: 12.2 },
      { elevation: 20.5 },
    ]);
    expect(stats).toEqual({
      min: 10.1,
      max: 20.5,
      ascent: 13.5, // (15.3 - 10.1) + (20.5 - 12.2) = 5.2 + 8.3
      descent: 3.1, // 15.3 - 12.2
    });
  });

  it("returns null min/max and zero ascent/descent when all elevations are null", () => {
    expect(calculateProfileStats([{ elevation: null }, { elevation: null }])).toEqual({
      min: null,
      max: null,
      ascent: 0,
      descent: 0,
    });
  });
});
