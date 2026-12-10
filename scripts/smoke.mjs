import { PNG } from "pngjs";
import { createGsiDemClient } from "../dist/index.js";

let requestCount = 0;

const countingFetch = async (input, init) => {
  requestCount += 1;
  return globalThis.fetch(input, init);
};

const decodePngWithPngjs = async (buffer) => {
  const png = PNG.sync.read(Buffer.from(buffer));
  return {
    width: png.width,
    height: png.height,
    data: new Uint8ClampedArray(png.data),
  };
};

async function main() {
  const client = createGsiDemClient({
    fetch: countingFetch,
    decodePng: decodePngWithPngjs,
  });

  // 1. Single point: Tokyo Station
  const tokyo = await client.getElevation([139.767125, 35.681236]);
  console.log("Tokyo Station:", tokyo);

  // 2. Single point: Mt. Fuji summit
  const fuji = await client.getElevation([138.727363, 35.360626]);
  console.log("Mt. Fuji Summit:", fuji);

  // 3. 5-point profile near Tokyo Station (mostly reusing cached/adjacent tile)
  const profile = await client.getElevationProfile(
    [139.767125, 35.681236],
    [139.7705, 35.6828],
    { samples: 5 },
  );
  console.log("Profile summary:", {
    samples: profile.points.length,
    totalDistanceM: Math.round(profile.totalDistance * 100) / 100,
    stats: profile.stats,
    elevations: profile.points.map((p) => p.elevation),
  });

  console.log("Total HTTP requests to GSI:", requestCount);

  if (tokyo.elevation === null || fuji.elevation === null) {
    throw new Error("Expected non-null elevations for Tokyo Station and Mt. Fuji.");
  }
  if (fuji.elevation < 3700 || fuji.elevation > 3800) {
    throw new Error(`Unexpected Mt. Fuji elevation: ${fuji.elevation}`);
  }
  if (profile.stats.min === null || profile.stats.max === null) {
    throw new Error("Expected valid elevation profile stats.");
  }

  console.log("Smoke test passed!");
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
