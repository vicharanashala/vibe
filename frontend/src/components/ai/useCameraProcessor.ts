import { useEffect, useRef, useState } from "react";
import CameraProcessor from "./CameraProcessor";
import * as faceDetection from "@tensorflow-models/face-detection";

import type { MLProcessor } from "@/types/ai.types";
import { unRegisterStream } from "@/lib/MediaRegistry";

const useCameraProcessor = (frameRate = 3) => {
  useEffect(() => {
    return () => {
      unRegisterStream("CameraProcessor-stream");
    };
  }, []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [imageSrcs, setImageSrcs] = useState<string[]>([]);
  const [modelReady, setModelReady] = useState(false);
  const [faces, setFaces] = useState<faceDetection.Face[]>([]);
  const cameraProcessorRef = useRef<CameraProcessor | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const modelReadyRef = useRef(false);
  const detectionInFlightRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let startTimer: ReturnType<typeof setTimeout> | null = null;

    const initializeCamera = async () => {
      // Clean up previous processor
      if (cameraProcessorRef.current) {
        cameraProcessorRef.current.dispose();
      }

      const processor = new CameraProcessor(frameRate);
      cameraProcessorRef.current = processor;

      if (!videoRef.current) return;

      try {
        await processor.initialize(videoRef.current);
      } catch (err) {
        if (!cancelled) {
          console.error("[useCameraProcessor] Camera initialization failed:", err);
        }
        return;
      }

      if (cancelled) {
        processor.dispose();
        return;
      }

      // Small delay before starting capture to ensure everything is ready
      startTimer = setTimeout(() => {
        if (!cancelled) {
          cameraProcessorRef.current?.startCapturing();
        }
      }, 200);
    };

    void initializeCamera();

    return () => {
      cancelled = true;
      if (startTimer) {
        clearTimeout(startTimer);
      }
      cameraProcessorRef.current?.dispose();
    };
  }, [frameRate]);

  useEffect(() => {
    if (!cameraProcessorRef.current) return;

    // Clean up previous worker
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
      setModelReady(false);
      modelReadyRef.current = false;
      detectionInFlightRef.current = false;
      setFaces([]);
    }

    // Worker initialization
    workerRef.current = new Worker(new URL("./FaceDetectorWorker.ts", import.meta.url), { type: "module" });

    workerRef.current.onmessage = (event) => {
      if (event.data.type === "MODEL_READY") {
        setModelReady(true);
        modelReadyRef.current = true;
      } else if (event.data.type === "DETECTION_RESULT") {
        detectionInFlightRef.current = false;
        setFaces(event.data.faces);
      } else if (event.data.type === "ERROR") {
        detectionInFlightRef.current = false;
        console.error("Worker Error:", event.data.message);
      }
    };

    workerRef.current.onerror = (error) => {
      detectionInFlightRef.current = false;
      console.error("[useCameraProcessor] Worker error:", error);
    };

    workerRef.current.postMessage({ type: "INIT" });

    // ML Processor function: gate to 1 in-flight detection at a time so slow
    // devices never build a backlog of queued ImageBitmaps in RAM/VRAM.
    const processWithML: MLProcessor = (image) => {
      if (!workerRef.current || !modelReadyRef.current || detectionInFlightRef.current) {
        image.close();
        return;
      }

      detectionInFlightRef.current = true;
      try {
        workerRef.current.postMessage({ type: "DETECT_FACES", image }, [image]);
      } catch (error) {
        detectionInFlightRef.current = false;
        image.close();
        console.error("Error processing image:", error);
      }
    };

    cameraProcessorRef.current.addMLProcessor(processWithML);

    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      modelReadyRef.current = false;
      detectionInFlightRef.current = false;
    };
  }, []);

  return { videoRef, modelReady, faces, imageSrcs };
};

export default useCameraProcessor;
