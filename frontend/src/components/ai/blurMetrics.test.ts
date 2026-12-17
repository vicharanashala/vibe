import { describe, it, expect } from "vitest";
import { BlurMetricsWorkspace } from "./blurMetrics";

// Reference implementation matching original BlurDetectorWorker.ts
function referenceBlurCheck(data: Uint8ClampedArray, fullWidth: number, fullHeight: number) {
  const gray = new Uint8ClampedArray(fullWidth * fullHeight);
  for (let i = 0; i < gray.length; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const width = Math.floor(fullWidth * 0.5);
  const height = Math.floor(fullHeight * 0.5);
  const laplacian = new Float32Array(gray.length);
  const kernel = [
    [0, 1, 0],
    [1, -4, 1],
    [0, 1, 0],
  ];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let sum = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          sum += gray[(y + ky) * width + (x + kx)] * kernel[ky + 1][kx + 1];
        }
      }
      laplacian[y * width + x] = sum;
    }
  }

  let mean = 0;
  for (let i = 0; i < laplacian.length; i++) mean += laplacian[i];
  mean /= laplacian.length;

  let variance = 0;
  for (let i = 0; i < laplacian.length; i++) {
    variance += Math.pow(laplacian[i] - mean, 2);
  }
  variance /= laplacian.length;
  return { isBlurry: variance < 250, variance };
}

function makePattern(width: number, height: number, sharp: boolean): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const val = sharp ? ((x + y) % 2 === 0 ? 240 : 15) : Math.floor((x / width) * 100);
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

describe("BlurMetricsWorkspace equivalence", () => {
  it("matches original BlurDetectorWorker variance and decision on sharp and blurry frames", () => {
    const workspace = new BlurMetricsWorkspace();
    for (const [w, h] of [
      [320, 240],
      [640, 480],
      [1280, 720],
    ]) {
      for (const sharp of [true, false]) {
        const frame = makePattern(w, h, sharp);
        const expected = referenceBlurCheck(frame, w, h);
        const actual = workspace.compute(frame, w, h);
        expect(actual.isBlurry).toBe(expected.isBlurry);
        expect(Math.abs(actual.variance - expected.variance)).toBeLessThan(1e-3);
      }
    }
  });
});
