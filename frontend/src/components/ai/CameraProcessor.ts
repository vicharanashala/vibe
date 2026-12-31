import { MLProcessor } from "@/types/ai.types";
import { getActiveCameraStream, registerStream, unRegisterStream } from "@/lib/MediaRegistry";
import { runProctoringChecks } from "@/utils/proctoring/proctoringGuard";

class CameraProcessor {
  private videoElement: HTMLVideoElement | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private frameRate: number;
  private mlProcessors: MLProcessor[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private isCapturingFrame = false;
  private ownsStream = false;

  constructor(frameRate = 1) {
    this.frameRate = frameRate;
  }

  async initialize(videoElement: HTMLVideoElement) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Webcam not supported");
    }

    this.videoElement = videoElement;

    // Reuse an already-validated live camera stream from the course page when available
    // so the browser only maintains a single hardware webcam capture.
    const existingStream = getActiveCameraStream();
    let stream: MediaStream;
    if (existingStream) {
      stream = new MediaStream(existingStream.getVideoTracks());
      this.ownsStream = false;
    } else {
      const freshStream = await navigator.mediaDevices.getUserMedia({
        video: { frameRate: { max: 30 } },
      });
      // Safety check: prevent ML pipeline from processing virtual camera stream
      const violations = await runProctoringChecks(freshStream);

      if (violations.length > 0) {
        freshStream.getTracks().forEach((t) => t.stop());
        throw new Error(violations[0].reason);
      }

      unRegisterStream("CameraProcessor-stream");
      registerStream("CameraProcessor-stream", freshStream);
      stream = freshStream;
      this.ownsStream = true;
    }

    this.videoElement.srcObject = stream;

    if (this.videoElement.readyState >= 1) {
      return;
    }

    await new Promise<void>((resolve) => {
      const el = this.videoElement;
      if (!el) {
        resolve();
        return;
      }
      const onLoaded = () => {
        el.removeEventListener("loadedmetadata", onLoaded);
        resolve();
      };
      el.addEventListener("loadedmetadata", onLoaded);
    });
  }

  startCapturing() {
    if (!this.videoElement) {
      throw new Error("Video element not initialized");
    }

    if (this.intervalId) {
      clearInterval(this.intervalId);
    }

    this.intervalId = setInterval(async () => {
      if (this.isCapturingFrame || this.mlProcessors.length === 0) {
        return;
      }
      this.isCapturingFrame = true;
      try {
        const frame = await this.captureFrame();
        if (frame) {
          this.mlProcessors.forEach((processor) => processor(frame));
        }
      } finally {
        this.isCapturingFrame = false;
      }
    }, 1000 / this.frameRate);
  }

  stopCapturing() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isCapturingFrame = false;
  }

  dispose() {
    this.stopCapturing();
    if (this.videoElement) {
      this.videoElement.srcObject = null;
      this.videoElement = null;
    }
    if (this.ownsStream) {
      unRegisterStream("CameraProcessor-stream");
      this.ownsStream = false;
    }
    this.canvas = null;
    this.ctx = null;
    this.mlProcessors = [];
  }

  async captureFrame(): Promise<ImageBitmap | null> {
    if (!this.videoElement || this.videoElement.readyState < 2) return null;

    const width = this.videoElement.videoWidth || 640;
    const height = this.videoElement.videoHeight || 480;
    if (width === 0 || height === 0) return null;

    if (!this.canvas) {
      this.canvas = document.createElement("canvas");
      this.ctx = this.canvas.getContext("2d", { willReadFrequently: false });
    }
    if (!this.ctx) return null;

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    this.ctx.drawImage(this.videoElement, 0, 0, width, height);

    return createImageBitmap(this.canvas);
  }

  addMLProcessor(processor: MLProcessor) {
    this.mlProcessors.push(processor);
  }
}

export default CameraProcessor;