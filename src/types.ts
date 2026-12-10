export type LngLat = readonly [lng: number, lat: number];

export type DemDataset =
  | "dem5a_png"
  | "dem5b_png"
  | "dem5c_png"
  | "dem_png"
  | "demgm_png";

export type DemSource = {
  readonly dataset: DemDataset;
  readonly zoom: number;
};

export type TilePixels = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
};

export type PngDecoder = (buffer: ArrayBuffer) => TilePixels | Promise<TilePixels>;

export type TilePixelCoord = {
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly px: number;
  readonly py: number;
};

export type ElevationResult = {
  readonly elevation: number | null;
  readonly source: DemSource | null;
  readonly lngLat: LngLat;
};

export type ElevationProfilePoint = {
  readonly lngLat: LngLat;
  readonly distance: number;
  readonly elevation: number | null;
  readonly source: DemSource | null;
};

export type ElevationProfileStats = {
  readonly min: number | null;
  readonly max: number | null;
  readonly ascent: number;
  readonly descent: number;
};

export type ElevationProfileResult = {
  readonly points: readonly ElevationProfilePoint[];
  readonly totalDistance: number;
  readonly stats: ElevationProfileStats;
};

export type FetchResponseLike = {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly body?: { cancel?: () => unknown } | null;
};

export type FetchLike = (
  input: string,
  init?: { readonly signal?: AbortSignal },
) => Promise<FetchResponseLike>;

export type GsiDemClientOptions = {
  readonly sources?: readonly DemSource[];
  readonly baseUrl?: string;
  readonly fetch?: FetchLike;
  readonly decodePng?: PngDecoder;
  readonly maxCacheEntries?: number;
  readonly maxConcurrency?: number;
  readonly timeoutMs?: number;
};

export type GetElevationOptions = {
  readonly signal?: AbortSignal;
};

export type GetElevationProfileOptions = {
  readonly samples?: number;
  readonly signal?: AbortSignal;
};

export type GsiDemClient = {
  getElevation(lngLat: LngLat, options?: GetElevationOptions): Promise<ElevationResult>;
  getElevationProfile(
    start: LngLat,
    end: LngLat,
    options?: GetElevationProfileOptions,
  ): Promise<ElevationProfileResult>;
  clearCache(): void;
};
