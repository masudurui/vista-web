"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { shots, teaser } from "@/lib/media";

const SLIDE = 112;
const DURATION = 700;

/**
 * The tour: the teaser clip opens it, then the ten screenshots. Both kinds live
 * in one list so the tab strip, the arrow keys and the wrap-around arithmetic
 * behave the same for a clip as for a still.
 */
type Slide =
  | {
      kind: "video";
      id: string;
      name: string;
      text: string;
      alt: string;
      thumb: string;
    }
  | {
      kind: "shot";
      id: string;
      name: string;
      text: string;
      alt: string;
      thumb: string;
      src: string;
      width: number;
      height: number;
    };

const slides: Slide[] = [
  {
    kind: "video",
    id: teaser.id,
    name: teaser.name,
    text: teaser.text,
    alt: teaser.alt,
    thumb: teaser.thumb,
  },
  ...shots.map((shot) => ({ kind: "shot" as const, ...shot })),
];

/**
 * The hero product tour, matching the live page's DOM and slide behaviour:
 * the incoming frame starts on the side you are travelling from (right for
 * next, left for previous), the outgoing frame leaves the other way, and the
 * swap commits once the incoming screenshot has loaded.
 *
 * The teaser does not slide: while it is up it fills the whole banner, the
 * arrows give way to play and sound chips, and the clip plays itself — muted,
 * and only while the panel is on screen.
 */
export function HeroGallery() {
  /** What the caption and the tablist show — updates on click, like the live page. */
  const [selected, setSelected] = useState(0);
  const [paused, setPaused] = useState(true);
  const [soundOn, setSoundOn] = useState(false);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);

  const slide = slides[selected];
  const videoActive = slide.kind === "video";

  const indexRef = useRef(0); // the slide currently on screen
  const panelRef = useRef<HTMLDivElement | null>(null);
  const aFig = useRef<HTMLElement | null>(null);
  const bFig = useRef<HTMLElement | null>(null);
  const aImg = useRef<HTMLImageElement | null>(null);
  const bImg = useRef<HTMLImageElement | null>(null);
  const clipRef = useRef<HTMLVideoElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const token = useRef(0);
  const commit = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduce = useRef(false);
  /** Set once the visitor pauses the clip, so autoplay leaves it alone. */
  const userPaused = useRef(false);

  useEffect(() => {
    reduce.current = matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const updateFade = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const max = strip.scrollWidth - strip.clientWidth;
    strip.style.setProperty("--fade-start", strip.scrollLeft > 2 ? "24px" : "0px");
    strip.style.setProperty(
      "--fade-end",
      strip.scrollLeft < max - 2 ? "24px" : "0px",
    );
  }, []);

  useEffect(() => {
    updateFade();
    window.addEventListener("resize", updateFade);
    return () => window.removeEventListener("resize", updateFade);
  }, [updateFade]);

  /* Only decode footage that is on screen, like the live page does. */
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.25 },
    );
    io.observe(panel);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  /* Reduced motion holds the poster until the visitor presses play. */
  useEffect(() => {
    userPaused.current = slides[selected].kind === "video" ? reduce.current : false;
  }, [selected]);

  useEffect(() => {
    const el = clipRef.current;
    if (el) el.muted = !soundOn;
  }, [soundOn]);

  useEffect(() => {
    const el = clipRef.current;
    if (!el) return;
    if (!videoActive || userPaused.current || !inView || !pageVisible) {
      el.pause();
      return;
    }
    void el.play().catch(() => {});
  }, [videoActive, inView, pageVisible]);

  const toggleClip = useCallback(() => {
    const el = clipRef.current;
    if (!el) return;
    if (el.paused) {
      userPaused.current = false;
      void el.play().catch(() => {});
    } else {
      userPaused.current = true;
      el.pause();
    }
  }, []);

  const toggleSound = useCallback(() => setSoundOn((on) => !on), []);

  /** Park both frames with transitions off: A showing the current shot. */
  const resetFrames = useCallback(() => {
    const a = aFig.current;
    const b = bFig.current;
    if (!a || !b) return;
    a.style.transition = "none";
    b.style.transition = "none";
    a.style.setProperty("--slide", "0%");
    b.style.setProperty("--slide", `${SLIDE}%`);
    bImg.current?.removeAttribute("src");
    void a.offsetWidth;
    a.style.transition = "";
    b.style.transition = "";
  }, []);

  const finish = useCallback(
    (target: number) => {
      const next = slides[target];
      if (next.kind === "shot" && aImg.current) {
        aImg.current.src = next.src;
        aImg.current.alt = next.alt;
      }
      indexRef.current = target;
      commit.current = null;
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      resetFrames();
    },
    [resetFrames],
  );

  const show = useCallback(
    (target: number) => {
      const a = aFig.current;
      const b = bFig.current;
      const bI = bImg.current;
      if (!a || !b || !bI) return;
      if (target === indexRef.current) return;

      // Let any in-flight slide land first, so the direction is measured
      // against the frame that is actually on screen.
      if (commit.current) commit.current();

      const next = slides[target];

      /* The teaser fills the banner, so it takes over instead of sliding. */
      if (next.kind === "video") {
        if (timer.current) {
          clearTimeout(timer.current);
          timer.current = null;
        }
        commit.current = null;
        resetFrames();
        indexRef.current = target;
        return;
      }

      const dir = target > indexRef.current ? 1 : -1; // >=: next, <: previous
      const mine = ++token.current;

      /* Back from the teaser onto the shot the frames still hold: no slide. */
      if (aImg.current?.getAttribute("src") === next.src || reduce.current) {
        finish(target);
        return;
      }

      bI.src = next.src;
      bI.alt = "";

      const run = () => {
        if (mine !== token.current) return;
        const inFrom = dir >= 0 ? `${SLIDE}%` : `-${SLIDE}%`;
        const outTo = dir >= 0 ? `-${SLIDE}%` : `${SLIDE}%`;

        a.style.transition = "none";
        b.style.transition = "none";
        b.style.setProperty("--slide", inFrom);
        a.style.setProperty("--slide", "0%");
        void b.offsetWidth;
        a.style.transition = "";
        b.style.transition = "";
        b.style.setProperty("--slide", "0%");
        a.style.setProperty("--slide", outTo);

        const done = () => {
          if (commit.current !== done) return;
          finish(target);
        };
        commit.current = done;
        timer.current = setTimeout(done, DURATION + 40);
      };

      let started = false;
      const start = () => {
        if (started || mine !== token.current) return;
        started = true;
        run();
      };

      if (bI.complete && bI.naturalWidth > 0) start();
      else {
        bI.onload = start;
        bI.onerror = start;
        setTimeout(start, 140);
      }
    },
    [finish, resetFrames],
  );

  const select = useCallback(
    (next: number, focus = true) => {
      const target = ((next % slides.length) + slides.length) % slides.length;
      if (target === selected) {
        // Pressing the teaser card again resumes it after a pause.
        if (slides[target].kind === "video" && clipRef.current?.paused) {
          userPaused.current = false;
          void clipRef.current.play().catch(() => {});
        }
        if (focus) tabRefs.current[target]?.focus();
        return;
      }
      setSelected(target);
      show(target);
      if (focus) tabRefs.current[target]?.focus();
      tabRefs.current[target]?.scrollIntoView({
        block: "nearest",
        inline: "center",
      });
    },
    [selected, show],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      select(selected + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      select(selected - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      select(0);
    } else if (event.key === "End") {
      event.preventDefault();
      select(slides.length - 1);
    }
  };

  return (
    <div className="hero-showcase" data-hero-gallery>
      <div
        className={videoActive ? "hero-panel hero-panel--video" : "hero-panel"}
        id="hero-panel"
        role="tabpanel"
        aria-labelledby={slide.id}
        ref={panelRef}
      >
        <div className="hero-slides">
          <figure className="hero-frame" id="hero-frame-a" ref={aFig} hidden={videoActive}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              id="hero-shot"
              ref={aImg}
              src={shots[0].src}
              width={shots[0].width}
              height={shots[0].height}
              fetchPriority="high"
              decoding="async"
              alt={shots[0].alt}
            />
          </figure>
          <figure
            className="hero-frame"
            id="hero-frame-b"
            aria-hidden="true"
            ref={bFig}
            hidden={videoActive}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img id="hero-shot-next" ref={bImg} alt="" decoding="async" />
          </figure>
          <figure className="hero-frame" id="hero-frame-video" hidden={!videoActive}>
            <video
              id="hero-shot-video"
              ref={clipRef}
              src={teaser.src}
              poster={teaser.poster}
              muted={!soundOn}
              loop
              playsInline
              preload="none"
              aria-label={teaser.alt}
              onPlay={() => setPaused(false)}
              onPause={() => setPaused(true)}
            />
          </figure>
        </div>

        <button
          type="button"
          className="hero-nav hero-nav--prev"
          aria-label="Previous screenshot"
          onClick={() => select(selected - 1, false)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <button
          type="button"
          className="hero-nav hero-nav--next"
          aria-label="Next screenshot"
          onClick={() => select(selected + 1, false)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <div className="hero-video-controls" hidden={!videoActive}>
          <button
            type="button"
            className="hero-chip"
            onClick={toggleClip}
            aria-label={paused ? "Play the teaser" : "Pause the teaser"}
          >
            {paused ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 5l11 7-11 7z" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5v14M15 5v14" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="hero-chip"
            onClick={toggleSound}
            aria-pressed={soundOn}
            aria-label={soundOn ? "Mute the teaser" : "Unmute the teaser"}
          >
            {soundOn ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M11 5 6.5 9H3v6h3.5L11 19V5z" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                <path d="M18.5 6a9 9 0 0 1 0 12" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M11 5 6.5 9H3v6h3.5L11 19V5z" />
                <path d="M16 9l5 6M21 9l-5 6" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <p className="hero-caption" aria-live="polite">
        <b>{slide.name}</b> <span>{slide.text}</span>
      </p>

      <div className="hero-thumbs-wrap">
        <div
          className="hero-thumbs"
          role="tablist"
          aria-label="Vista tour"
          onKeyDown={onKeyDown}
          onScroll={updateFade}
          ref={stripRef}
        >
          {slides.map((item, i) => (
            <button
              key={item.id}
              ref={(node) => {
                tabRefs.current[i] = node;
              }}
              type="button"
              className={item.kind === "video" ? "hero-thumb hero-thumb--video" : "hero-thumb"}
              id={item.id}
              role="tab"
              aria-selected={i === selected}
              aria-controls="hero-panel"
              aria-label={item.kind === "video" ? `Teaser: ${item.name}` : item.name}
              tabIndex={i === selected ? 0 : -1}
              onClick={() => select(i, false)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.thumb} width={480} height={300} alt="" decoding="async" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
