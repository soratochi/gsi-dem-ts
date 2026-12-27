import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePngInBrowser } from "../src/browserDecoder.js";
import { createGsiDemClient } from "../src/client.js";
import { MAX_PROFILE_SAMPLES } from "../src/decode.js";
import type {
  DemSource,
  FetchLike,
  FetchResponseLike,
  PngDecoder,
  TilePixels,
} from "../src/types.js";

function createUniformTile(r: number, g: number, b: number, a = 255): TilePixels {
  const data = new Uint8ClampedArray(256 * 256 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width: 256, height: 256, data };
}

function createUniformUint8Tile(r: number, g: number, b: number, a = 255): TilePixels {
  const data = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width: 256, height: 256, data };
}

function encodeFakeBuffer(tag: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(tag);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function makeOkResponse(tag: string): FetchResponseLike {
  const buf = encodeFakeBuffer(tag);
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    arrayBuffer: async () => buf,
    body: { cancel: vi.fn() },
  };
}

function makeStatusResponse(
  status: number,
  statusText: string,
  cancelMock = vi.fn(),
): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    arrayBuffer: async () => new ArrayBuffer(0),
    body: { cancel: cancelMock },
  };
}

describe("createGsiDemClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("falls back to next source on 404, cancels 404 body, and caches 404 results", async () => {
    const cancel404 = vi.fn();
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      if (url.includes("/dem5a_png/")) {
        return makeStatusResponse(404, "Not Found", cancel404);
      }
      if (url.includes("/dem5b_png/")) {
        return makeOkResponse("elev-12.34");
      }
      return makeStatusResponse(404, "Not Found");
    });

    const decodePng: PngDecoder = async (buffer) => {
      const tag = new TextDecoder().decode(buffer);
      if (tag === "elev-12.34") {
        // 12.34m => x = 1234 = 0x0004D2 => (0, 4, 210)
        return createUniformTile(0, 4, 210);
      }
      return createUniformTile(128, 0, 0);
    };

    const client = createGsiDemClient({ fetch: fetchMock, decodePng });
    const first = await client.getElevation([139.767125, 35.681236]);
    expect(first.elevation).toBe(12.34);
    expect(first.source).toEqual({ dataset: "dem5b_png", zoom: 15 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cancel404).toHaveBeenCalledTimes(1);

    // Second call hits both 404 cache (dem5a_png) and tile cache (dem5b_png)
    const second = await client.getElevation([139.767125, 35.681236]);
    expect(second.elevation).toBe(12.34);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("tries dem5c_png (z15) before dem_png (z14) by default", async () => {
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      if (url.includes("/dem5c_png/15/")) return makeOkResponse("elev-7.25");
      if (url.includes("/dem_png/")) return makeOkResponse("elev-99.00");
      return makeStatusResponse(404, "Not Found");
    });

    const decodePng: PngDecoder = async (buffer) => {
      const tag = new TextDecoder().decode(buffer);
      // 7.25m => x = 725 = 0x0002D5 => (0, 2, 213)
      if (tag === "elev-7.25") return createUniformTile(0, 2, 213);
      // 99.00m => x = 9900 = 0x0026AC => (0, 38, 172)
      return createUniformTile(0, 38, 172);
    };

    const client = createGsiDemClient({ fetch: fetchMock, decodePng });
    const result = await client.getElevation([139.767125, 35.681236]);
    expect(result.elevation).toBe(7.25);
    expect(result.source).toEqual({ dataset: "dem5c_png", zoom: 15 });

    const requestedDatasets = fetchMock.mock.calls.map(([url]) => url.split("/").at(-4));
    expect(requestedDatasets).toEqual(["dem5a_png", "dem5b_png", "dem5c_png"]);
  });

  it("falls back when pixel is no-data (128,0,0) or transparent", async () => {
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      if (url.includes("/dem5a_png/")) return makeOkResponse("nodata");
      if (url.includes("/dem5b_png/")) return makeOkResponse("transparent");
      if (url.includes("/dem5c_png/")) return makeOkResponse("nodata");
      if (url.includes("/dem_png/")) return makeOkResponse("elev-5.00");
      return makeStatusResponse(404, "Not Found");
    });

    const decodePng: PngDecoder = async (buffer) => {
      const tag = new TextDecoder().decode(buffer);
      if (tag === "nodata") return createUniformTile(128, 0, 0, 255);
      if (tag === "transparent") return createUniformTile(0, 0, 100, 0);
      // 5.00m => x = 500 = 0x0001F4 => (0, 1, 244)
      return createUniformTile(0, 1, 244, 255);
    };

    const client = createGsiDemClient({ fetch: fetchMock, decodePng });
    const result = await client.getElevation([139.767125, 35.681236]);
    expect(result.elevation).toBe(5);
    expect(result.source).toEqual({ dataset: "dem_png", zoom: 14 });
  });

  it("returns null elevation and source when all sources fail with 404", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeStatusResponse(404, "Not Found"));
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 0);

    const client = createGsiDemClient({ fetch: fetchMock, decodePng });
    const result = await client.getElevation([139.767125, 35.681236]);
    expect(result).toEqual({
      elevation: null,
      source: null,
      lngLat: [139.767125, 35.681236],
    });
  });

  it("deduplicates concurrent in-flight requests for the same tile", async () => {
    let resolveFetch!: (res: FetchResponseLike) => void;
    const fetchMock = vi.fn<FetchLike>(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 100);
    const sources: DemSource[] = [{ dataset: "dem5a_png", zoom: 15 }];
    const client = createGsiDemClient({ sources, fetch: fetchMock, decodePng });

    const p1 = client.getElevation([139.767125, 35.681236]);
    const p2 = client.getElevation([139.76713, 35.68124]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch(makeOkResponse("ok"));

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.elevation).toBe(1);
    expect(r2.elevation).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("enforces maxConcurrency even when a new task barges in during handoff", async () => {
    let active = 0;
    let peakActive = 0;
    const resolvers: Array<() => void> = [];

    const fetchMock = vi.fn<FetchLike>(async () => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise<void>((resolve) => {
        resolvers.push(() => {
          active -= 1;
          resolve();
        });
      });
      return makeOkResponse("ok");
    });

    const decodePng: PngDecoder = () => createUniformTile(0, 0, 100);
    const sources: DemSource[] = [{ dataset: "dem_png", zoom: 14 }];
    const client = createGsiDemClient({
      sources,
      fetch: fetchMock,
      decodePng,
      maxConcurrency: 1,
    });

    const p1 = client.getElevation([139.0, 35.0]);
    const p2 = client.getElevation([139.5, 35.0]); // queued behind p1

    // Wait until p1 enters fetchMock
    while (resolvers.length === 0) {
      await Promise.resolve();
    }
    expect(active).toBe(1);

    // Schedule barge-in p3 right when p1 settles (during semaphore handoff to p2)
    let p3!: ReturnType<typeof client.getElevation>;
    const p1Then = p1.then(() => {
      p3 = client.getElevation([140.0, 35.0]);
    });

    // Release p1 and also synchronously barge in with p4
    resolvers.shift()!();
    const p4 = client.getElevation([140.5, 35.0]);

    // Drain p2, p3, p4 as they acquire the semaphore one by one
    let released = 1;
    while (released < 4) {
      if (resolvers.length > 0) {
        resolvers.shift()!();
        released += 1;
      } else {
        await new Promise((r) => setTimeout(r, 5));
      }
    }

    await p1Then;
    await Promise.all([p1, p2, p3, p4]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(peakActive).toBe(1);
  });

  it("rejects caller immediately on AbortSignal without breaking shared fetch", async () => {
    let resolveFetch!: (res: FetchResponseLike) => void;
    const fetchMock = vi.fn<FetchLike>(
      () =>
        new Promise<FetchResponseLike>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const decodePng: PngDecoder = () => createUniformTile(0, 0, 150);
    const sources: DemSource[] = [{ dataset: "dem5a_png", zoom: 15 }];
    const client = createGsiDemClient({ sources, fetch: fetchMock, decodePng });

    const abortController = new AbortController();
    const abortedCall = client.getElevation([139.767125, 35.681236], {
      signal: abortController.signal,
    });
    const survivingCall = client.getElevation([139.76713, 35.68124]);

    abortController.abort(new DOMException("Cancelled by caller", "AbortError"));
    await expect(abortedCall).rejects.toThrow(/Cancelled by caller/);

    // Shared fetch still completes for the surviving caller
    resolveFetch(makeOkResponse("ok"));
    const result = await survivingCall;
    expect(result.elevation).toBe(1.5);
  });

  it("aborts timed-out tile fetch and releases semaphore slot for waiting callers", async () => {
    let callIdx = 0;
    let firstAborted = false;

    const fetchMock = vi.fn<FetchLike>((_url, init) => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise<FetchResponseLike>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            firstAborted = true;
            reject(init.signal?.reason ?? new Error("aborted"));
          });
        });
      }
      return Promise.resolve(makeOkResponse("ok"));
    });

    const decodePng: PngDecoder = () => createUniformTile(0, 0, 200);
    const sources: DemSource[] = [{ dataset: "dem_png", zoom: 14 }];
    const client = createGsiDemClient({
      sources,
      fetch: fetchMock,
      decodePng,
      maxConcurrency: 1,
      timeoutMs: 30,
    });

    const slowPromise = client.getElevation([139.0, 35.0]);
    const queuedPromise = client.getElevation([139.5, 35.0]);

    await expect(slowPromise).rejects.toThrow(/Timed out/);
    expect(firstAborted).toBe(true);

    const queuedResult = await queuedPromise;
    expect(queuedResult.elevation).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("evicts least recently used entries when exceeding maxCacheEntries", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeOkResponse("ok"));
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 100);
    const sources: DemSource[] = [{ dataset: "dem_png", zoom: 14 }];

    const client = createGsiDemClient({
      sources,
      fetch: fetchMock,
      decodePng,
      maxCacheEntries: 2,
    });

    const a = [139.0, 35.0] as const;
    const b = [139.5, 35.0] as const;
    const c = [140.0, 35.0] as const;

    await client.getElevation(a); // cache: [a]
    await client.getElevation(b); // cache: [a, b]
    await client.getElevation(a); // refresh a => cache: [b, a]
    await client.getElevation(c); // evicts b => cache: [a, c]
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // a should still be cached
    await client.getElevation(a);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // b was evicted so it must be refetched
    await client.getElevation(b);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("prevents stale in-flight fetches from polluting cache after clearCache()", async () => {
    let resolveFirst!: (res: FetchResponseLike) => void;
    let callCount = 0;

    const fetchMock = vi.fn<FetchLike>(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<FetchResponseLike>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(makeOkResponse("new"));
    });

    const decodePng: PngDecoder = async (buffer) => {
      const tag = new TextDecoder().decode(buffer);
      return tag === "old" ? createUniformTile(0, 0, 100) : createUniformTile(0, 0, 200);
    };

    const sources: DemSource[] = [{ dataset: "dem5a_png", zoom: 15 }];
    const client = createGsiDemClient({ sources, fetch: fetchMock, decodePng });

    const coord = [139.767125, 35.681236] as const;
    const firstPromise = client.getElevation(coord);

    // Clear cache while first fetch is still in flight
    client.clearCache();

    // Resolve the stale first fetch
    resolveFirst(makeOkResponse("old"));
    const firstResult = await firstPromise;
    expect(firstResult.elevation).toBe(1);

    // Next call must NOT get the stale "old" tile from cache
    const secondResult = await client.getElevation(coord);
    expect(secondResult.elevation).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("supports synchronous PngDecoder returning Uint8Array and rejects invalid tile size", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeOkResponse("ok"));
    const sources: DemSource[] = [{ dataset: "dem5a_png", zoom: 15 }];

    const syncUint8Decoder: PngDecoder = () => createUniformUint8Tile(0, 0, 125);
    const validClient = createGsiDemClient({
      sources,
      fetch: fetchMock,
      decodePng: syncUint8Decoder,
    });
    const res = await validClient.getElevation([139.767125, 35.681236]);
    expect(res.elevation).toBe(1.25);

    const badSizeDecoder: PngDecoder = () => ({
      width: 128,
      height: 128,
      data: new Uint8Array(128 * 128 * 4),
    });
    const badClient = createGsiDemClient({
      sources,
      fetch: fetchMock,
      decodePng: badSizeDecoder,
    });
    await expect(badClient.getElevation([139.767125, 35.681236])).rejects.toThrow(
      /Invalid decoded tile pixels/,
    );
  });

  it("validates invalid coordinates, zoom, and sample count before calling fetch", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeOkResponse("ok"));
    const decodePng: PngDecoder = () => createUniformTile(0, 0, 100);

    const client = createGsiDemClient({ fetch: fetchMock, decodePng });
    await expect(client.getElevation([Number.NaN, 35.68])).rejects.toThrow(RangeError);
    await expect(
      client.getElevationProfile([139.76, 35.68], [Number.POSITIVE_INFINITY, 35.68]),
    ).rejects.toThrow(RangeError);
    await expect(
      client.getElevationProfile([139.76, 35.68], [139.77, 35.69], {
        samples: MAX_PROFILE_SAMPLES + 1,
      }),
    ).rejects.toThrow(RangeError);

    const negZoomClient = createGsiDemClient({
      sources: [{ dataset: "dem_png", zoom: -1 }],
      fetch: fetchMock,
      decodePng,
    });
    await expect(negZoomClient.getElevation([139.76, 35.68])).rejects.toThrow(
      RangeError,
    );

    const floatZoomClient = createGsiDemClient({
      sources: [{ dataset: "dem_png", zoom: 14.5 }],
      fetch: fetchMock,
      decodePng,
    });
    await expect(floatZoomClient.getElevation([139.76, 35.68])).rejects.toThrow(
      RangeError,
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("computes elevation profile with deduplicated tile fetches and 0 distance for identical points", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeOkResponse("ok"));
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 250); // 2.50m
    const sources: DemSource[] = [{ dataset: "dem5a_png", zoom: 15 }];

    const client = createGsiDemClient({ sources, fetch: fetchMock, decodePng });
    const profile = await client.getElevationProfile(
      [139.7671, 35.6812],
      [139.7675, 35.6814],
      { samples: 5 },
    );

    expect(profile.points).toHaveLength(5);
    expect(profile.totalDistance).toBeGreaterThan(0);
    expect(profile.stats).toEqual({
      min: 2.5,
      max: 2.5,
      ascent: 0,
      descent: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const zeroDistProfile = await client.getElevationProfile(
      [139.7671, 35.6812],
      [139.7671, 35.6812],
      { samples: 3 },
    );
    expect(zeroDistProfile.totalDistance).toBe(0);
  });

  it("cancels body and throws on non-404 HTTP errors (500)", async () => {
    const cancel500 = vi.fn();
    const fetchMock = vi.fn<FetchLike>(async () =>
      makeStatusResponse(500, "Internal Server Error", cancel500),
    );
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 0);
    const client = createGsiDemClient({ fetch: fetchMock, decodePng });

    await expect(client.getElevation([139.7671, 35.6812])).rejects.toThrow(/500/);
    expect(cancel500).toHaveBeenCalledTimes(1);
  });

  it("cancels body when response.arrayBuffer() rejects", async () => {
    const cancelBody = vi.fn();
    const fetchMock = vi.fn<FetchLike>(async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      arrayBuffer: async () => {
        throw new Error("stream read failed");
      },
      body: { cancel: cancelBody },
    }));
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 0);
    const client = createGsiDemClient({
      sources: [{ dataset: "dem_png", zoom: 14 }],
      fetch: fetchMock,
      decodePng,
    });

    await expect(client.getElevation([139.7671, 35.6812])).rejects.toThrow(
      /stream read failed/,
    );
    expect(cancelBody).toHaveBeenCalledTimes(1);
  });

  it("rejects immediately without calling fetch when AbortSignal is already aborted", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeOkResponse("ok"));
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 100);
    const client = createGsiDemClient({ fetch: fetchMock, decodePng });

    const controller = new AbortController();
    controller.abort(new DOMException("Already aborted", "AbortError"));

    await expect(
      client.getElevation([139.7671, 35.6812], { signal: controller.signal }),
    ).rejects.toThrow(/Already aborted/);
    await expect(
      client.getElevationProfile([139.7671, 35.6812], [139.768, 35.682], {
        signal: controller.signal,
      }),
    ).rejects.toThrow(/Already aborted/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects queued caller on AbortSignal and keeps semaphore slot healthy for subsequent calls", async () => {
    let releaseFirst!: () => void;
    let callCount = 0;

    const fetchMock = vi.fn<FetchLike>(async () => {
      callCount += 1;
      if (callCount === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return makeOkResponse("ok");
    });

    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 100);
    const client = createGsiDemClient({
      sources: [{ dataset: "dem_png", zoom: 14 }],
      fetch: fetchMock,
      decodePng,
      maxConcurrency: 1,
    });

    const first = client.getElevation([139.0, 35.0]);
    const queuedAbort = new AbortController();
    const second = client.getElevation([139.5, 35.0], {
      signal: queuedAbort.signal,
    });

    queuedAbort.abort(new DOMException("Aborted while queued", "AbortError"));
    await expect(second).rejects.toThrow(/Aborted while queued/);

    releaseFirst();
    await expect(first).resolves.toMatchObject({ elevation: 1 });

    const third = await client.getElevation([140.0, 35.0]);
    expect(third.elevation).toBe(1);
  });

  it("releases semaphore slot when a running fetch or decode throws", async () => {
    let callCount = 0;
    const fetchMock = vi.fn<FetchLike>(async () => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error("network boom");
      }
      return makeOkResponse("ok");
    });
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 100);
    const client = createGsiDemClient({
      sources: [{ dataset: "dem_png", zoom: 14 }],
      fetch: fetchMock,
      decodePng,
      maxConcurrency: 1,
    });

    const p1 = client.getElevation([139.0, 35.0]);
    const p2 = client.getElevation([139.5, 35.0]);

    await expect(p1).rejects.toThrow(/network boom/);
    await expect(p2).resolves.toMatchObject({ elevation: 1 });
  });

  it("falls back from OffscreenCanvas to HTMLCanvasElement when OffscreenCanvas.getContext returns null", async () => {
    const closeMock = vi.fn();
    const fakeData = new Uint8ClampedArray([0, 0, 100, 255]);
    const drawImageMock = vi.fn();

    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({
      width: 1,
      height: 1,
      close: closeMock,
    })));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return null;
        }
      },
    );
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: drawImageMock,
          getImageData: () => ({ width: 1, height: 1, data: fakeData }),
        }),
      }),
    });

    const pixels = await decodePngInBrowser(new ArrayBuffer(8));
    expect(pixels).toEqual({ width: 1, height: 1, data: fakeData });
    expect(drawImageMock).toHaveBeenCalledTimes(1);
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it("trims trailing slashes from baseUrl", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => makeOkResponse("ok"));
    const decodePng: PngDecoder = async () => createUniformTile(0, 0, 100);
    const client = createGsiDemClient({
      baseUrl: "https://example.com/tiles///",
      sources: [{ dataset: "dem_png", zoom: 14 }],
      fetch: fetchMock,
      decodePng,
    });

    await client.getElevation([139.767125, 35.681236]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = fetchMock.mock.calls[0]?.[0];
    expect(requestedUrl).toMatch(/^https:\/\/example\.com\/tiles\/dem_png\/14\/\d+\/\d+\.png$/);
  });
});
