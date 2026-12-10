export type {
  DemDataset,
  DemSource,
  ElevationProfilePoint,
  ElevationProfileResult,
  ElevationProfileStats,
  ElevationResult,
  FetchLike,
  FetchResponseLike,
  GetElevationOptions,
  GetElevationProfileOptions,
  GsiDemClient,
  GsiDemClientOptions,
  LngLat,
  PngDecoder,
  TilePixelCoord,
  TilePixels,
} from "./types.js";

export {
  calculateProfileStats,
  decodeGsiDemRgb,
  haversineDistance,
  lngLatToTilePixel,
  MAX_PROFILE_SAMPLES,
  readElevationFromTilePixels,
  sampleLinePoints,
} from "./decode.js";

export { decodePngInBrowser } from "./browserDecoder.js";

export {
  createGsiDemClient,
  DEFAULT_DEM_SOURCES,
  DEFAULT_GSI_BASE_URL,
  DEFAULT_TIMEOUT_MS,
} from "./client.js";
