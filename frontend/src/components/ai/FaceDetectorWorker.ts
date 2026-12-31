/* eslint-disable no-restricted-globals */

import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgl";
import "@tensorflow/tfjs";
import * as faceDetection from "@tensorflow-models/face-detection";

let detector: faceDetection.FaceDetector | null = null;
let reusableCanvas: OffscreenCanvas | null = null;
let reusableCtx: OffscreenCanvasRenderingContext2D | null = null;
const isTesting = import.meta.env.VITE_E2E_TESTING === 'true';

// Global error handler
self.onerror = (err) => {
  console.error("❌ Worker error:", err);
};

async function initializeModel() {
  try {
    await tf.ready();

    let backendSet = false;

    // If testing, directly use CPU
    if (isTesting) {
      await tf.setBackend("cpu");
      backendSet = true;
    } else {
      // Try WebGL first
      try {
        const ok = await tf.setBackend("webgl");
        if (ok) {
          backendSet = true;
        }
      } catch (err) {
        console.warn("⚠️ WebGL failed, falling back to CPU:", err);
      }

      // Fallback to CPU if WebGL not available
      if (!backendSet) {
        const ok = await tf.setBackend("cpu");
        if (!ok) {
          throw new Error("Neither WebGL nor CPU backend is supported");
        }
      }
    }

    await tf.ready();

    const activeBackend = tf.getBackend();

    // Create detector
    detector = await faceDetection.createDetector(
      faceDetection.SupportedModels.MediaPipeFaceDetector,
      {
        runtime: "tfjs",
        maxFaces: 10,
        modelType: "full",
      }
    );

    self.postMessage({ type: "MODEL_READY", backend: activeBackend });
  } catch (err) {
    console.error("❌ Model init failed:", err);
    self.postMessage({
      type: "ERROR",
      message: `Model initialization failed: ${String(err)}`,
    });
  }
}

async function detectFaces(imageBitmap: ImageBitmap) {
  try {
    if (!detector) {
      self.postMessage({ type: "ERROR", message: "Model not initialized" });
      return;
    }

    if (
      !reusableCanvas ||
      reusableCanvas.width !== imageBitmap.width ||
      reusableCanvas.height !== imageBitmap.height
    ) {
      reusableCanvas = new OffscreenCanvas(
        imageBitmap.width,
        imageBitmap.height
      );
      reusableCtx = reusableCanvas.getContext("2d");
    }

    if (!reusableCtx) {
      self.postMessage({ type: "ERROR", message: "Canvas context unavailable" });
      return;
    }

    reusableCtx.drawImage(imageBitmap, 0, 0);

    const faces = await detector.estimateFaces(
      reusableCanvas as unknown as HTMLCanvasElement
    );

    self.postMessage({
      type: "DETECTION_RESULT",
      faces,
    });
  } catch (err) {
    console.error("❌ Face detection failed:", err);
    self.postMessage({
      type: "ERROR",
      message: `Detection failed: ${String(err)}`,
    });
  } finally {
    // Always release GPU/RAM backing store for the transferred ImageBitmap
    imageBitmap.close();
  }
}

self.onmessage = async (event) => {
  const { type, image } = event.data;

  if (type === "INIT") {
    await initializeModel();
  }

  if (type === "DETECT_FACES" && image) {
    await detectFaces(image);
  }
};
