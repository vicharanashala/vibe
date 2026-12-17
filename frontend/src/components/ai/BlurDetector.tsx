import React, { useEffect, useRef } from "react";

import type { BlurDetectionProps } from "@/types/ai.types";

const BlurDetection: React.FC<BlurDetectionProps> = ({ videoRef, setIsBlur }) => {
  const workerRef = useRef<Worker | null>(null);
  const blurStartTimeRef = useRef<number | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL("./BlurDetectorWorker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    worker.onmessage = (event) => {
      inFlightRef.current = false;
      const { isBlurry } = event.data;

      if (isBlurry) {
        if (!blurStartTimeRef.current) {
          blurStartTimeRef.current = Date.now();
        } else {
          const elapsedTime = Date.now() - blurStartTimeRef.current;
          if (elapsedTime >= 5000 && elapsedTime < 5200) {
            blurStartTimeRef.current = null; // Reset
          }
        }
        setIsBlur("Yes");
      } else {
        blurStartTimeRef.current = null;
        setIsBlur("No");
      }
    };

    worker.onerror = () => {
      inFlightRef.current = false;
    };

    return () => {
      inFlightRef.current = false;
      worker.terminate();
      workerRef.current = null;
      canvasRef.current = null;
      ctxRef.current = null;
    };
  }, [setIsBlur]);

  useEffect(() => {
    if (!videoRef.current) return;

    const captureFrame = () => {
      if (inFlightRef.current || !workerRef.current) return;

      const video = videoRef.current;
      if (!video || video.readyState !== 4 || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      const width = video.videoWidth;
      const height = video.videoHeight;

      if (!canvasRef.current) {
        canvasRef.current = document.createElement("canvas");
        ctxRef.current = canvasRef.current.getContext("2d", {
          willReadFrequently: true,
        });
      }

      const canvas = canvasRef.current;
      const ctx = ctxRef.current;
      if (!ctx) return;

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      try {
        ctx.drawImage(video, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const buffer = imageData.data.buffer;
        inFlightRef.current = true;
        workerRef.current.postMessage({ buffer, width, height }, [buffer]);
      } catch (error) {
        inFlightRef.current = false;
        console.warn("Failed to capture frame:", error);
      }
    };

    const interval = setInterval(captureFrame, 500);
    return () => clearInterval(interval);
  }, [videoRef]);

  return null;
};

export default BlurDetection;