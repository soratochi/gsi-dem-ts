import type { PngDecoder, TilePixels } from "./types.js";

/**
 * Decode a PNG ArrayBuffer in browser environments using createImageBitmap
 * with premultiplyAlpha: "none" and colorSpaceConversion: "none".
 * Prefers OffscreenCanvas and falls back to HTMLCanvasElement if OffscreenCanvas
 * is unavailable or fails to acquire a 2D context.
 */
export const decodePngInBrowser: PngDecoder = async (
  buffer: ArrayBuffer,
): Promise<TilePixels> => {
  if (typeof createImageBitmap !== "function" || typeof Blob === "undefined") {
    throw new Error(
      "decodePngInBrowser requires browser APIs (createImageBitmap, Blob). In Node.js, pass a custom decodePng option to createGsiDemClient().",
    );
  }

  const blob = new Blob([buffer], { type: "image/png" });
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });

  try {
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        return {
          width: imageData.width,
          height: imageData.height,
          data: imageData.data,
        };
      }
    }

    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        return {
          width: imageData.width,
          height: imageData.height,
          data: imageData.data,
        };
      }
    }

    throw new Error(
      "Failed to acquire a 2D context from OffscreenCanvas or HTMLCanvasElement.",
    );
  } finally {
    bitmap.close();
  }
};
