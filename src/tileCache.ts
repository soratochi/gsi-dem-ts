import type { TilePixels } from "./types.js";

export type TileCacheOptions = {
  readonly maxEntries?: number;
  readonly maxConcurrency?: number;
};

export const DEFAULT_MAX_CACHE_ENTRIES = 128;
export const DEFAULT_MAX_CONCURRENCY = 4;

class ConcurrencySemaphore {
  private activeCount = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeCount < this.maxConcurrency) {
      this.activeCount += 1;
    } else {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }

    try {
      return await task();
    } finally {
      const next = this.waitQueue.shift();
      if (next) {
        next();
      } else {
        this.activeCount -= 1;
      }
    }
  }
}

/**
 * LRU memory cache for decoded DEM tiles (including null for 404 tiles),
 * with in-flight request deduplication, concurrency limiting, and generation-safe clear().
 */
export class TileCache {
  private readonly maxEntries: number;
  private readonly cache = new Map<string, TilePixels | null>();
  private readonly inFlight = new Map<string, Promise<TilePixels | null>>();
  private readonly semaphore: ConcurrencySemaphore;
  private generation = 0;

  constructor(options: TileCacheOptions = {}) {
    const maxEntries = options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
    const maxConcurrency = options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;

    if (!Number.isInteger(maxEntries) || maxEntries < 0) {
      throw new RangeError("maxEntries must be an integer >= 0");
    }
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new RangeError("maxConcurrency must be an integer >= 1");
    }

    this.maxEntries = maxEntries;
    this.semaphore = new ConcurrencySemaphore(maxConcurrency);
  }

  getOrLoad(
    key: string,
    loader: () => Promise<TilePixels | null>,
  ): Promise<TilePixels | null> {
    if (this.cache.has(key)) {
      const cached = this.cache.get(key) ?? null;
      // Refresh LRU position
      this.cache.delete(key);
      this.cache.set(key, cached);
      return Promise.resolve(cached);
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const taskGeneration = this.generation;
    const promise = this.semaphore
      .run(loader)
      .then((result) => {
        if (this.generation === taskGeneration) {
          this.setCached(key, result);
        }
        return result;
      })
      .finally(() => {
        if (this.generation === taskGeneration) {
          this.inFlight.delete(key);
        }
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  clear(): void {
    this.generation += 1;
    this.cache.clear();
    this.inFlight.clear();
  }

  private setCached(key: string, value: TilePixels | null): void {
    if (this.maxEntries === 0) {
      return;
    }

    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }

    this.cache.set(key, value);
  }
}
