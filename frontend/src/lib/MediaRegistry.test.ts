import { describe, it, expect, beforeEach } from "vitest";
import {
  getActiveCameraStream,
  registerStream,
  stopAllStreams,
  unRegisterStream,
} from "./MediaRegistry";

function makeFakeStream(readyState: "live" | "ended" = "live") {
  let stopped = false;
  const track = {
    get readyState() {
      return stopped ? "ended" : readyState;
    },
    stop: () => {
      stopped = true;
    },
  };
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
}

describe("MediaRegistry shared camera stream", () => {
  beforeEach(() => {
    stopAllStreams();
  });

  it("returns active course-page-stream when live", () => {
    const stream = makeFakeStream("live");
    registerStream("course-page-stream", stream);
    expect(getActiveCameraStream()).toBe(stream);
  });

  it("ignores ended streams and falls back to retrystream", () => {
    registerStream("course-page-stream", makeFakeStream("ended"));
    const retry = makeFakeStream("live");
    registerStream("course-page-retrystream", retry);
    expect(getActiveCameraStream()).toBe(retry);
  });

  it("stops tracks and clears active camera on unRegisterStream", () => {
    const stream = makeFakeStream("live");
    registerStream("course-page-stream", stream);
    unRegisterStream("course-page-stream");
    expect(getActiveCameraStream()).toBeUndefined();
  });
});
