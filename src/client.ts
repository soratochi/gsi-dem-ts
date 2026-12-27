import { decodePngInBrowser } from "./browserDecoder.js";
import {
  assertValidLngLat,
  assertValidZoom,
  calculateProfileStats,
  haversineDistance,
  lngLatToTilePixel,
  readElevationFromTilePixels,
  sampleLinePoints,
} from "./decode.js";
import { TileCache } from "./tileCache.js";
import type {
  DemSource,
  ElevationProfilePoint,
  ElevationProfileResult,
  ElevationResult,
  FetchLike,
  FetchResponseLike,
  GetElevationOptions,
  GetElevationProfileOptions,
  GsiDemClient,
  GsiDemClientOptions,
  LngLat,
  TilePixels,
} from "./types.js";

export const DEFAULT_GSI_BASE_URL = "https://cyberjapandata.gsi.go.jp/xyz";
export const DEFAULT_TIMEOUT_MS = 15_000;

export const DEFAULT_DEM_SOURCES: readonly DemSource[] = [
  { dataset: "dem5a_png", zoom: 15 },
  { dataset: "dem5b_png", zoom: 15 },
  { dataset: "dem5c_png", zoom: 15 },
  { dataset: "dem_png", zoom: 14 },
];

const EXPECTED_TILE_SIZE = 256;
const EXPECTED_TILE_BYTE_LENGTH = EXPECTED_TILE_SIZE * EXPECTED_TILE_SIZE * 4;

function getAbortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw getAbortReason(signal);
  }
}

async function raceWithSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    throw getAbortReason(signal);
  }

  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(getAbortReason(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

  // Prevent unhandled rejection if the shared promise rejects after caller aborts
  promise.catch(() => {});

  try {
    return await Promise.race([promise, abortPromise]);
  } finally {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

async function cancelBodySafely(response: FetchResponseLike): Promise<void> {
  try {
    await response.body?.cancel?.();
  } catch {
    // Ignore body cancellation errors
  }
}

function assertValidTilePixels(pixels: TilePixels, url: string): void {
  if (
    !pixels ||
    pixels.width !== EXPECTED_TILE_SIZE ||
    pixels.height !== EXPECTED_TILE_SIZE ||
    !(pixels.data instanceof Uint8ClampedArray || pixels.data instanceof Uint8Array) ||
    pixels.data.length !== EXPECTED_TILE_BYTE_LENGTH
  ) {
    throw new Error(
      `Invalid decoded tile pixels for ${url}: expected 256x256 RGBA (${EXPECTED_TILE_BYTE_LENGTH} bytes), got ${pixels?.width}x${pixels?.height} (${pixels?.data?.length ?? "unknown"} bytes).`,
    );
  }
}

async function withTimeout<T>(
  timeoutMs: number,
  url: string,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(
        `Timed out fetching GSI DEM tile after ${timeoutMs}ms: ${url}`,
      );
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  const taskPromise = task(controller.signal);
  taskPromise.catch(() => {});

  try {
    return await Promise.race([taskPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function createGsiDemClient(options: GsiDemClientOptions = {}): GsiDemClient {
  const sources = options.sources ?? DEFAULT_DEM_SOURCES;
  const baseUrl = trimTrailingSlashes(options.baseUrl ?? DEFAULT_GSI_BASE_URL);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive finite number.");
  }

  const fetchImpl: FetchLike =
    options.fetch ??
    ((input, init) => {
      if (typeof globalThis.fetch !== "function") {
        throw new Error(
          "Global fetch is not available. Pass a custom fetch option to createGsiDemClient().",
        );
      }
      return globalThis.fetch(input, init);
    });
  const decodePng = options.decodePng ?? decodePngInBrowser;
  const tileCache = new TileCache({
    maxEntries: options.maxCacheEntries,
    maxConcurrency: options.maxConcurrency,
  });

  function validateSources(): void {
    for (const source of sources) {
      assertValidZoom(source.zoom);
    }
  }

  async function loadTile(
    source: DemSource,
    z: number,
    x: number,
    y: number,
    signal?: AbortSignal,
  ): Promise<TilePixels | null> {
    throwIfAborted(signal);
    const key = `${source.dataset}/${z}/${x}/${y}`;
    const sharedLoad = tileCache.getOrLoad(key, async () => {
      const url = `${baseUrl}/${source.dataset}/${z}/${x}/${y}.png`;
      return withTimeout(timeoutMs, url, async (fetchSignal) => {
        const response = await fetchImpl(url, { signal: fetchSignal });

        if (fetchSignal.aborted) {
          await cancelBodySafely(response);
          throw getAbortReason(fetchSignal);
        }

        if (response.status === 404) {
          await cancelBodySafely(response);
          return null;
        }

        if (!response.ok) {
          await cancelBodySafely(response);
          throw new Error(
            `Failed to fetch GSI DEM tile (${response.status} ${response.statusText}): ${url}`,
          );
        }

        let buffer: ArrayBuffer;
        try {
          buffer = await response.arrayBuffer();
        } catch (error) {
          await cancelBodySafely(response);
          throw error;
        }
        const pixels = await decodePng(buffer);
        assertValidTilePixels(pixels, url);
        return pixels;
      });
    });

    return raceWithSignal(sharedLoad, signal);
  }

  async function getElevation(
    lngLat: LngLat,
    getOptions: GetElevationOptions = {},
  ): Promise<ElevationResult> {
    const [lng, lat] = lngLat;
    assertValidLngLat(lng, lat);
    validateSources();

    const { signal } = getOptions;
    throwIfAborted(signal);

    for (const source of sources) {
      throwIfAborted(signal);
      const { z, x, y, px, py } = lngLatToTilePixel(lng, lat, source.zoom);
      const pixels = await loadTile(source, z, x, y, signal);
      throwIfAborted(signal);

      if (pixels === null) {
        continue;
      }

      const elevation = readElevationFromTilePixels(pixels, px, py);
      if (elevation !== null) {
        return { elevation, source, lngLat };
      }
    }

    return { elevation: null, source: null, lngLat };
  }

  async function getElevationProfile(
    start: LngLat,
    end: LngLat,
    profileOptions: GetElevationProfileOptions = {},
  ): Promise<ElevationProfileResult> {
    assertValidLngLat(start[0], start[1]);
    assertValidLngLat(end[0], end[1]);
    validateSources();

    const samples = profileOptions.samples ?? 32;
    const { signal } = profileOptions;
    throwIfAborted(signal);

    const sampledCoords = sampleLinePoints(start, end, samples);
    const elevationResults = await Promise.all(
      sampledCoords.map((coord) => getElevation(coord, { signal })),
    );

    const points: ElevationProfilePoint[] = [];
    let cumulativeDistance = 0;

    for (let i = 0; i < elevationResults.length; i++) {
      const result = elevationResults[i]!;
      if (i > 0) {
        const prev = elevationResults[i - 1]!;
        cumulativeDistance += haversineDistance(prev.lngLat, result.lngLat);
      }
      points.push({
        lngLat: result.lngLat,
        distance: cumulativeDistance,
        elevation: result.elevation,
        source: result.source,
      });
    }

    return {
      points,
      totalDistance: cumulativeDistance,
      stats: calculateProfileStats(points),
    };
  }

  function clearCache(): void {
    tileCache.clear();
  }

  return {
    getElevation,
    getElevationProfile,
    clearCache,
  };
}
