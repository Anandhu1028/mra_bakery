"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useSmoothScroll } from "@/context/SmoothScrollContext";

// ─── Frame Manifest ───────────────────────────────────────────────────────────
const SEQUENCES = ["hero1", "hero2", "hero3"];
const FRAMES_PER_SEQUENCE = 190;
const FRAME_EXTENSIONS = {
  hero1: "webp",
  hero2: "webp",
  hero3: "webp",
};
const FRAME_URLS = SEQUENCES.flatMap((sequence) =>
  Array.from(
    { length: FRAMES_PER_SEQUENCE },
    (_, index) =>
      `/heroframe/${sequence}/frame_${String(index + 1).padStart(6, "0")}.${FRAME_EXTENSIONS[sequence]}`
  )
);
const TOTAL_FRAMES = FRAME_URLS.length;
const sequenceFrameIndex = (sequence, frameNumber) =>
  SEQUENCES.indexOf(sequence) * FRAMES_PER_SEQUENCE + frameNumber - 1;
const TEXT_OVERLAYS = [
  {
    startFrame: sequenceFrameIndex("hero1", 18),
    endFrame: sequenceFrameIndex("hero1", 190),
    text: "Happiness in Every Bite",
    lead: "Happiness in",
    highlight: "Every Bite",
    color: "white",
    highlightColor: "red",
    highlightUnderline: true,
    heroStyle: true,
    description: "Making every moment a little sweeter.",
  },
  {
    startFrame: sequenceFrameIndex("hero2", 100),
    endFrame: sequenceFrameIndex("hero2", 190),
    text: "Freshly Made, Every Day",
    lead: "Freshly Made,",
    singleLineLead: true,
    highlight: "Every Day",
    highlightShiftRight: true,
    color: "white",
    highlightColor: "white",
    heroStyle: true,
    singleLineDescription: true,
    description: "Freshly made daily with care.",
  },
  {
    startFrame: sequenceFrameIndex("hero3", 58),
    endFrame: sequenceFrameIndex("hero3", 190),
    text: "Baked With Love",
    lead: "Baked With",
    highlight: "Love",
    color: "chocolate",
    headingColor: "red",
    highlightUnderline: true,
    heroStyle: true,
    descriptionColor: "red",
    singleLineDescription: true,
    description: "Freshly baked daily with care.",
  },
];

// ─── Rendering & Loading Config ────────────────────────────────────────────────
const SCROLL_HEIGHT_VH      = 2100;
const BACKGROUND_COLOR      = "#000000";

// Frame preloading buffer — wider on each side for fast scrollers
const FRAME_AHEAD           = 24;   // frames to preload in scroll direction
const FRAME_BEHIND          = 6;    // frames to keep behind playhead
const FRAME_EVICT_PADDING   = 6;    // extra hysteresis beyond keep window
const MAX_CONCURRENT_LOADS  = 6;    // parallel fetches (HTTP/2 supports many)
const INITIAL_PRELOAD_COUNT = 24;   // first batch loaded immediately on mount
const INITIAL_READY_WINDOW  = 12;
const INITIAL_READY_MIN     = 8;
const NEXT_SEQUENCE_LOOKAHEAD = 36;
const NEXT_SEQUENCE_PRELOAD = 8;
const MAX_LOAD_ATTEMPTS     = 2;

// ─── Utilities ────────────────────────────────────────────────────────────────
function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function frameIndexForProgress(progress, firstFrameReady) {
  if (!firstFrameReady) return 0;
  const frameProgress = clamp(progress);
  return Math.min(TOTAL_FRAMES - 1, Math.round(frameProgress * (TOTAL_FRAMES - 1)));
}

function textOpacityForFrame(frameIndex, startFrame, endFrame) {
  if (frameIndex < startFrame || frameIndex > endFrame) return 0;

  const fadeFrames = 5;
  return Math.min(
    1,
    (frameIndex - startFrame + 1) / fadeFrames,
    (endFrame - frameIndex + 1) / fadeFrames
  );
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function Hero2Sequence() {
  const { markImagesReady } = useSmoothScroll();
  const sectionRef      = useRef(null);
  const canvasRef       = useRef(null);
  const textOverlayRefs = useRef([]);
  const imagesRef       = useRef(new Array(TOTAL_FRAMES).fill(null));
  const targetFrameRef  = useRef(0);

  // ── Main animation engine ─────────────────────────────────────────────────
  useEffect(() => {
    const section = sectionRef.current;
    const canvas  = canvasRef.current;
    const sticky  = canvas?.parentElement;
    const images  = imagesRef.current;
    if (!section || !canvas || !sticky) return undefined;

    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return undefined;

    // ── State ────────────────────────────────────────────────────────────────
    const queuedFrames   = new Set();
    const pendingImages  = new Map();
    const failedFrames   = new Set();
    const frameAttempts  = new Map();
    const retryTimers    = new Set();
    const initialSettled = new Set();
    const initialLoaded  = new Set();
    let activeLoads      = 0;
    let lastDrawnFrame   = -1;
    let displayedFrame   = -1;
    let firstFrameReady  = false;
    let initialBatchStarted = false;
    let initialReadySent = false;
    let disposed         = false;
    let scrollDirection  = 1;

    const updateOverlays = (frameIndex) => {
      for (let i = 0; i < TEXT_OVERLAYS.length; i += 1) {
        const element = textOverlayRefs.current[i];
        if (!element) continue;

        const textOpacity = textOpacityForFrame(
          frameIndex,
          TEXT_OVERLAYS[i].startFrame,
          TEXT_OVERLAYS[i].endFrame
        );
        const opacityValue = String(textOpacity);
        const visibilityValue = textOpacity > 0 ? "visible" : "hidden";
        if (element.style.opacity !== opacityValue) element.style.opacity = opacityValue;
        if (element.style.visibility !== visibilityValue) {
          element.style.visibility = visibilityValue;
        }
        element.style.transform = `translate3d(0, ${(1 - textOpacity) * 14}px, 0)`;
      }
    };

    // Keep the last valid image on canvas until the exact requested frame decodes.
    const drawFrame = (requestedFrame, force = false) => {
      if (!canvas.width || !canvas.height) return;

      const frameIndex = images[requestedFrame] ? requestedFrame : displayedFrame;
      if (frameIndex < 0) return;
      if (!force && frameIndex === lastDrawnFrame) return;

      const image = images[frameIndex];
      if (!image || !image.naturalWidth || !image.naturalHeight) return;

      const scale     = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      const drawWidth  = image.naturalWidth  * scale;
      const drawHeight = image.naturalHeight * scale;
      const drawX = (canvas.width  - drawWidth)  / 2;
      const drawY = (canvas.height - drawHeight) / 2;

      context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
      lastDrawnFrame = frameIndex;
      displayedFrame = frameIndex;
      canvas.style.opacity = "1";
      updateOverlays(frameIndex);
    };

    const notifyInitialFrameSettled = (index, loaded) => {
      if (index >= INITIAL_READY_WINDOW || initialReadySent) return;
      initialSettled.add(index);
      if (loaded) initialLoaded.add(index);

      if (
        initialLoaded.size >= INITIAL_READY_MIN ||
        initialSettled.size === INITIAL_READY_WINDOW
      ) {
        initialReadySent = true;
        markImagesReady("hero");
        window.dispatchEvent(new Event("hero:ready"));
      }
    };

    // ── Frame loader ─────────────────────────────────────────────────────────
    const loadFrame = (index) => {
      const url = FRAME_URLS[index];
      if (!url) return Promise.reject(new Error(`Invalid frame index ${index}`));

      const image = new Image();
      image.decoding = "async";
      image.fetchPriority = index === targetFrameRef.current ? "high" : "auto";
      pendingImages.set(index, image);

      return new Promise((resolve, reject) => {
        let settled = false;
        let decodeStarted = false;

        const finish = () => {
          if (settled) return;
          settled = true;
          resolve(image);
        };

        const fail = (err) => {
          if (settled) return;
          settled = true;
          reject(new Error(`Unable to load ${url}: ${err}`));
        };

        // Use image.decode() for off-main-thread decode when available
        const tryDecode = () => {
          if (settled || decodeStarted) return;
          decodeStarted = true;
          if (typeof image.decode === "function") {
            image.decode()
              .then(finish)
              .catch(() => {
                if (image.naturalWidth > 0) finish();
                else fail("decode failed");
              });
          } else {
            finish();
          }
        };

        image.onload  = tryDecode;
        image.onerror = (e) => fail(e);
        image.src     = url;

        // Handle browser cache (image may already be complete)
        if (image.complete && image.naturalWidth > 0) tryDecode();
      });
    };

    // ── Queue management ──────────────────────────────────────────────────────
    const queueFrame = (index) => {
      if (
        index < 0 ||
        index >= TOTAL_FRAMES ||
        images[index] ||
        pendingImages.has(index) ||
        queuedFrames.has(index) ||
        failedFrames.has(index)
      ) return;
      queuedFrames.add(index);
    };

    const startInitialBatch = () => {
      if (initialBatchStarted) return;
      initialBatchStarted = true;
      for (let i = 1; i < Math.min(INITIAL_PRELOAD_COUNT, TOTAL_FRAMES); i += 1) {
        queueFrame(i);
      }
      pumpQueue();
    };

    const pumpQueue = () => {
      while (!disposed && activeLoads < MAX_CONCURRENT_LOADS && queuedFrames.size > 0) {
        // Priority: nearest to current playhead (direction-aware)
        let nextIndex = null;
        let nearestDistance = Infinity;
        const target = targetFrameRef.current;
        for (const index of queuedFrames) {
          const isInScrollDirection = (index - target) * scrollDirection >= 0;
          const fwdBias = isInScrollDirection ? 0 : 5;
          const distance = Math.abs(index - target) + fwdBias;
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nextIndex = index;
          }
        }

        queuedFrames.delete(nextIndex);
        activeLoads += 1;
        const attempt = (frameAttempts.get(nextIndex) || 0) + 1;
        frameAttempts.set(nextIndex, attempt);

        loadFrame(nextIndex)
          .then((image) => {
            if (disposed) {
              image.removeAttribute("src");
              return;
            }
            images[nextIndex] = image;
            frameAttempts.delete(nextIndex);
            notifyInitialFrameSettled(nextIndex, true);
            evictDistantFrames(targetFrameRef.current);

            if (nextIndex === 0) {
              firstFrameReady = true;
              drawFrame(targetFrameRef.current, true);
              startInitialBatch();
            } else if (!firstFrameReady) {
              firstFrameReady = true;
              drawFrame(nextIndex, true);
              startInitialBatch();
            }

            if (targetFrameRef.current === nextIndex) {
              drawFrame(nextIndex);
            }

            const rect = section.getBoundingClientRect();
            if (firstFrameReady && rect.top <= window.innerHeight && rect.bottom >= 0) {
              queueFramesAround(targetFrameRef.current);
            }
          })
          .catch((err) => {
            if (!disposed && attempt < MAX_LOAD_ATTEMPTS) {
              const retryTimer = window.setTimeout(() => {
                retryTimers.delete(retryTimer);
                if (!disposed) {
                  queueFrame(nextIndex);
                  pumpQueue();
                }
              }, 250 * attempt);
              retryTimers.add(retryTimer);
            } else if (!disposed) {
              failedFrames.add(nextIndex);
              notifyInitialFrameSettled(nextIndex, false);
              console.warn(`[Hero2] Frame ${nextIndex + 1} failed:`, err.message || err);
              if (nextIndex === 0) startInitialBatch();
            }
          })
          .finally(() => {
            pendingImages.delete(nextIndex);
            activeLoads -= 1;
            pumpQueue();
          });
      }
    };

    const queueFramesAround = (targetIndex) => {
      const behind = scrollDirection > 0 ? FRAME_BEHIND : FRAME_AHEAD;
      const ahead = scrollDirection > 0 ? FRAME_AHEAD : FRAME_BEHIND;
      const first = Math.max(0, targetIndex - behind);
      const last  = Math.min(TOTAL_FRAMES - 1, targetIndex + ahead);
      for (let i = first; i <= last; i += 1) queueFrame(i);

      const currentSequenceStart =
        Math.floor(targetIndex / FRAMES_PER_SEQUENCE) * FRAMES_PER_SEQUENCE;
      if (scrollDirection > 0) {
        const nextSequenceStart = currentSequenceStart + FRAMES_PER_SEQUENCE;
        if (
          nextSequenceStart < TOTAL_FRAMES &&
          targetIndex >= nextSequenceStart - NEXT_SEQUENCE_LOOKAHEAD
        ) {
          const preloadEnd = Math.min(
            TOTAL_FRAMES,
            nextSequenceStart + NEXT_SEQUENCE_PRELOAD
          );
          for (let i = nextSequenceStart; i < preloadEnd; i += 1) {
            queueFrame(i);
          }
        }
      } else if (
        currentSequenceStart > 0 &&
        targetIndex <= currentSequenceStart + NEXT_SEQUENCE_LOOKAHEAD
      ) {
        const preloadStart = Math.max(
          0,
          currentSequenceStart - NEXT_SEQUENCE_PRELOAD
        );
        for (let i = preloadStart; i < currentSequenceStart; i += 1) {
          queueFrame(i);
        }
      }
      pumpQueue();
    };

    const evictDistantFrames = (targetIndex) => {
      const displayedIndex =
        displayedFrame >= 0 ? displayedFrame : targetFrameRef.current;
      const behind = scrollDirection > 0 ? FRAME_BEHIND : FRAME_AHEAD;
      const ahead = scrollDirection > 0 ? FRAME_AHEAD : FRAME_BEHIND;
      let keepFrom =
        Math.min(targetIndex, displayedIndex) - behind - FRAME_EVICT_PADDING;
      let keepThrough =
        Math.max(targetIndex, displayedIndex) + ahead + FRAME_EVICT_PADDING;
      const currentSequenceStart =
        Math.floor(targetIndex / FRAMES_PER_SEQUENCE) * FRAMES_PER_SEQUENCE;

      if (scrollDirection > 0) {
        const nextSequenceStart = currentSequenceStart + FRAMES_PER_SEQUENCE;
        if (
          nextSequenceStart < TOTAL_FRAMES &&
          targetIndex >= nextSequenceStart - NEXT_SEQUENCE_LOOKAHEAD
        ) {
          keepThrough = Math.max(
            keepThrough,
            nextSequenceStart + NEXT_SEQUENCE_PRELOAD - 1
          );
        }
      } else if (
        currentSequenceStart > 0 &&
        targetIndex <= currentSequenceStart + NEXT_SEQUENCE_LOOKAHEAD
      ) {
        keepFrom = Math.min(
          keepFrom,
          currentSequenceStart - NEXT_SEQUENCE_PRELOAD
        );
      }

      for (let i = 1; i < images.length; i += 1) {
        if (
          images[i] &&
          i !== displayedFrame &&
          (i < keepFrom || i > keepThrough)
        ) {
          images[i].removeAttribute("src");
          images[i] = null;
        }
      }
      for (const i of queuedFrames) {
        if (i > 0 && (i < keepFrom || i > keepThrough)) {
          queuedFrames.delete(i);
        }
      }
    };

    // ── Canvas resize ─────────────────────────────────────────────────────────
    const resizeCanvas = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const displayWidth  = canvas.clientWidth  || window.innerWidth;
      const displayHeight = canvas.clientHeight || window.innerHeight;
      const targetWidth   = Math.max(1, Math.round(displayWidth  * dpr));
      const targetHeight  = Math.max(1, Math.round(displayHeight * dpr));

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width  = targetWidth;
        canvas.height = targetHeight;
      }
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      lastDrawnFrame = -1;
      if (displayedFrame >= 0) drawFrame(displayedFrame, true);
    };

    const updateScrollState = (progress) => {
      const targetIndex = frameIndexForProgress(progress, firstFrameReady);

      if (targetIndex !== targetFrameRef.current) {
        scrollDirection = targetIndex > targetFrameRef.current ? 1 : -1;
      }
      targetFrameRef.current    = targetIndex;

      if (firstFrameReady) {
        queueFramesAround(targetIndex);
        evictDistantFrames(targetIndex);
      }
      drawFrame(targetIndex);
    };

    // ── Init ──────────────────────────────────────────────────────────────────
    gsap.registerPlugin(ScrollTrigger);
    resizeCanvas();
    queueFrame(0);    // frame 0 is highest priority — always load first
    pumpQueue();

    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(sticky);
    const scrollTrigger = ScrollTrigger.create({
      trigger: section,
      start: "top top",
      end: "bottom bottom",
      invalidateOnRefresh: true,
      onUpdate: (self) => updateScrollState(self.progress),
      onRefresh: (self) => updateScrollState(self.progress),
    });
    updateScrollState(scrollTrigger.progress);

    return () => {
      disposed = true;
      scrollTrigger.kill();
      resizeObserver.disconnect();
      for (const timer of retryTimers) window.clearTimeout(timer);
      retryTimers.clear();
      queuedFrames.clear();
      for (const image of pendingImages.values()) image.removeAttribute("src");
      pendingImages.clear();
      for (const image of images) {
        if (image) image.removeAttribute("src");
      }
      images.fill(null);
    };
  }, [markImagesReady]);

  return (
    <section
      ref={sectionRef}
      id="hero"
      className="relative w-full"
      style={{
        height: `${SCROLL_HEIGHT_VH}vh`,
        backgroundColor: BACKGROUND_COLOR,
      }}
    >
      <div
        className="sticky top-0 h-screen h-[100dvh] w-full overflow-hidden"
        style={{ backgroundColor: BACKGROUND_COLOR }}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="absolute inset-0 h-full w-full block"
          style={{ opacity: 0, backgroundColor: BACKGROUND_COLOR }}
        />

        <div className="pointer-events-none absolute inset-0 z-10 grid items-center justify-items-start px-5 sm:px-8 md:px-12">
          {TEXT_OVERLAYS.map((overlay, index) => (
            <div
              key={overlay.text}
              ref={(element) => {
                textOverlayRefs.current[index] = element;
              }}
              className={`hero-scroll-overlay col-start-1 row-start-1 w-full text-left ${
                overlay.heroStyle
                  ? "ml-5 max-w-[460px]"
                  : "max-w-[90vw]"
              }`}
              style={{
                opacity: 0,
                visibility: "hidden",
                transform: overlay.heroStyle
                  ? "translate3d(0, -16px, 0)"
                  : "translate3d(0, 14px, 0)",
              }}
            >
              <h2
                className={`leading-[1.15] ${
                  overlay.heroStyle
                    ? "text-[60px] font-semibold sm:text-[68px] md:text-[88px]"
                    : "text-4xl font-bold sm:text-5xl md:text-6xl lg:text-7xl"
                }`}
                style={{ fontFamily: "'Dancing Script', cursive" }}
              >
                <span
                  className={`block ${
                    overlay.headingColor === "red"
                      ? "text-[#ef4444]"
                      : overlay.color === "chocolate"
                        ? "text-[#5b2c1a]"
                        : "text-[#f5ecd9]"
                  } ${overlay.heroStyle ? "ml-6" : ""} ${
                    overlay.singleLineLead ? "whitespace-nowrap" : ""
                  }`}
                >
                  {overlay.lead}
                </span>
                <span
                  className={`block ${
                    overlay.headingColor === "red"
                      ? "text-[#ef4444]"
                      : overlay.highlightColor === "red"
                        ? "text-[#ef4444]"
                        : overlay.highlightColor === "white"
                          ? "text-[#f5ecd9]"
                          : "hero-gold-text"
                  } ${overlay.highlightUnderline ? "hero-red-underline" : ""} ${
                    overlay.highlightShiftRight ? "ml-10" : ""
                  }`}
                >
                  {overlay.highlight}
                  {overlay.highlightUnderline && (
                    <svg
                      aria-hidden="true"
                      className="hero-red-swoosh"
                      viewBox="0 0 166 32"
                    >
                      <path d="M2 18 C7 22 12 27 20 26 C55 18 106 1 145 4 C153 5 160 7 164 9 C159 8 153 7 147 7 C108 5 57 21 22 29 C14 31 7 23 2 18Z" />
                    </svg>
                  )}
                </span>
              </h2>
              {overlay.description && (
                <p
                  className={`mt-3 max-w-sm leading-relaxed sm:mt-5 ${
                    overlay.heroStyle
                      ? overlay.descriptionColor === "red"
                        ? "text-[11px] font-medium uppercase tracking-[0.12em] text-[#ef4444] sm:text-xs md:text-sm"
                        : "text-[11px] font-medium uppercase tracking-[0.12em] text-white sm:text-xs md:text-sm"
                      : overlay.highlightColor === "red"
                        ? "text-xs font-medium italic text-white sm:text-sm md:text-base"
                        : overlay.color === "chocolate"
                          ? "text-xs italic text-[#5b2c1a] sm:text-sm md:text-base"
                          : "text-xs italic text-[#f5ecd9]/90 sm:text-sm md:text-base"
                  } ${overlay.heroStyle ? "mx-auto text-center" : ""} ${
                    overlay.singleLineDescription ? "whitespace-nowrap" : ""
                  }`}
                  style={{
                    fontFamily: overlay.heroStyle
                      ? "'Bebas Neue', sans-serif"
                      : "'Playfair Display', Georgia, serif",
                  }}
                >
                  {overlay.description}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

    </section>
  );
}
