const mediaRegister = new Map<string, MediaStream>();

const SHARED_CAMERA_STREAM_IDS = ["course-page-stream", "course-page-retrystream"] as const;

export function registerStream(id: string, stream: MediaStream) {
  mediaRegister.set(id, stream);
}

export function getStream(id: string): MediaStream | undefined {
  return mediaRegister.get(id);
}

export function isStreamLive(stream: MediaStream | undefined | null): stream is MediaStream {
  if (!stream) return false;
  return stream.getVideoTracks().some((track) => track.readyState === "live");
}

/**
 * Returns an already-validated live camera stream registered by the course page,
 * allowing detectors to reuse the existing hardware capture instead of opening a
 * duplicate getUserMedia session.
 */
export function getActiveCameraStream(): MediaStream | undefined {
  for (const id of SHARED_CAMERA_STREAM_IDS) {
    const stream = mediaRegister.get(id);
    if (isStreamLive(stream)) {
      return stream;
    }
  }
  return undefined;
}

export function unRegisterStream(id: string) {
  mediaRegister.get(id)?.getTracks().forEach(t => t.stop());
  mediaRegister.delete(id);
}

export function stopAllStreams() {
  for(const id of mediaRegister.keys()) {
    mediaRegister.get(id)?.getTracks().forEach(t => t.stop());
    mediaRegister.delete(id);
  }
  mediaRegister.clear();
}
