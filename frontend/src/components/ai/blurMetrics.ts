export interface BlurMetricsResult {
  isBlurry: boolean;
  variance: number;
}

const BLUR_VARIANCE_THRESHOLD = 250;

/**
 * Reusable workspace so repeated blur checks allocate zero typed arrays per frame.
 */
export class BlurMetricsWorkspace {
  private gray = new Uint8ClampedArray(0);

  compute(
    rgba: Uint8ClampedArray,
    fullWidth: number,
    fullHeight: number,
  ): BlurMetricsResult {
    const totalPixels = fullWidth * fullHeight;
    if (totalPixels === 0) {
      return { isBlurry: true, variance: 0 };
    }

    const width = Math.floor(fullWidth * 0.5);
    const height = Math.floor(fullHeight * 0.5);
    const activePixels = width * height;

    if (activePixels === 0 || width < 3 || height < 3) {
      return { isBlurry: true, variance: 0 };
    }

    if (this.gray.length < activePixels) {
      this.gray = new Uint8ClampedArray(activePixels);
    }
    const gray = this.gray;

    // Only convert the activePixels actually sampled by the Laplacian kernel
    for (let i = 0, p = 0; i < activePixels; i++, p += 4) {
      gray[i] =
        0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }

    // Unrolled 5-point Laplacian kernel: [0,1,0; 1,-4,1; 0,1,0]
    // Accumulate sum and sum-of-squares without allocating a Float32Array.
    let sum = 0;
    let sumSq = 0;
    for (let y = 1; y < height - 1; y++) {
      const rowOffset = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = rowOffset + x;
        const lap =
          gray[idx - width] +
          gray[idx + width] +
          gray[idx - 1] +
          gray[idx + 1] -
          4 * gray[idx];
        sum += lap;
        sumSq += lap * lap;
      }
    }

    const mean = sum / totalPixels;
    const variance = sumSq / totalPixels - mean * mean;
    const clampedVariance = variance < 0 ? 0 : variance;

    return {
      isBlurry: clampedVariance < BLUR_VARIANCE_THRESHOLD,
      variance: clampedVariance,
    };
  }
}
