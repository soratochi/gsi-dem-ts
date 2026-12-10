# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-10

### Added

- Initial release of `gsi-dem-ts` with zero runtime dependencies.
- `createGsiDemClient()` with automatic DEM dataset fallback (`dem5a_png` z15 -> `dem5b_png` z15 -> `dem_png` z14).
- `getElevation()` for single-coordinate elevation lookup.
- `getElevationProfile()` for evenly sampled elevation profiles with `min`, `max`, `ascent`, `descent`, and `totalDistance` statistics (default `32` samples, `MAX_PROFILE_SAMPLES = 4096`).
- Pure coordinate and DEM decoding utilities: `decodeGsiDemRgb`, `readElevationFromTilePixels`, `lngLatToTilePixel`, `haversineDistance`, `sampleLinePoints`, `calculateProfileStats`.
- Browser PNG decoder (`decodePngInBrowser`) using `createImageBitmap` with `OffscreenCanvas` and `HTMLCanvasElement` fallback, plus custom `decodePng` / `fetch` injection support for Node.js and custom runtimes.
- Client-side LRU tile cache (including 404 results), in-flight request deduplication, concurrency limiting, per-tile timeout, `AbortSignal` support, and response body cancellation.
