# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.2] - 2026-12-10

### Changed

- No functional changes. Re-released so that the npm provenance points to the current repository history.

## [0.1.1] - 2026-12-10

### Fixed

- Default DEM fallback now includes `dem5c_png` (z15) between `dem5b_png` and `dem_png`. Points covered only by DEM5C (5m, photogrammetry, mainly forest areas) previously fell through to the coarser 10m `dem_png` tile; they now return the 5m value. Custom `sources` are unaffected.

## [0.1.0] - 2026-12-10

### Added

- Initial release of `gsi-dem-ts` with zero runtime dependencies.
- `createGsiDemClient()` with automatic DEM dataset fallback (`dem5a_png` z15 -> `dem5b_png` z15 -> `dem_png` z14).
- `getElevation()` for single-coordinate elevation lookup.
- `getElevationProfile()` for evenly sampled elevation profiles with `min`, `max`, `ascent`, `descent`, and `totalDistance` statistics (default `32` samples, `MAX_PROFILE_SAMPLES = 4096`).
- Pure coordinate and DEM decoding utilities: `decodeGsiDemRgb`, `readElevationFromTilePixels`, `lngLatToTilePixel`, `haversineDistance`, `sampleLinePoints`, `calculateProfileStats`.
- Browser PNG decoder (`decodePngInBrowser`) using `createImageBitmap` with `OffscreenCanvas` and `HTMLCanvasElement` fallback, plus custom `decodePng` / `fetch` injection support for Node.js and custom runtimes.
- Client-side LRU tile cache (including 404 results), in-flight request deduplication, concurrency limiting, per-tile timeout, `AbortSignal` support, and response body cancellation.

[0.1.2]: https://github.com/soratochi/gsi-dem-ts/releases/tag/v0.1.2
[0.1.1]: https://github.com/soratochi/gsi-dem-ts/releases/tag/v0.1.1
[0.1.0]: https://github.com/soratochi/gsi-dem-ts/releases/tag/v0.1.0
