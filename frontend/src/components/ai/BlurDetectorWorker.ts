import { BlurMetricsWorkspace } from "./blurMetrics";

const workspace = new BlurMetricsWorkspace();

interface TransferredFrameMessage {
  buffer: ArrayBuffer;
  width: number;
  height: number;
}

self.onmessage = (event: MessageEvent<ImageData | TransferredFrameMessage>) => {
  const payload = event.data;
  if (!payload) return;

  let rgba: Uint8ClampedArray;
  let width: number;
  let height: number;

  if ("buffer" in payload && payload.buffer instanceof ArrayBuffer) {
    rgba = new Uint8ClampedArray(payload.buffer);
    width = payload.width;
    height = payload.height;
  } else if ("data" in payload && payload.data) {
    rgba = payload.data;
    width = payload.width;
    height = payload.height;
  } else {
    return;
  }

  const result = workspace.compute(rgba, width, height);
  self.postMessage(result);
};