"use client";

import { useEffect, useRef, useState } from "react";
import { type Box, type Sig, distance, grabFrame, motion, sharpness, signature } from "@/lib/vision";

// Tunable thresholds ---------------------------------------------------------
const TICK_MS = 160;
const MIN_SCORE = 0.4; // detector confidence
const MIN_AREA = 0.12; // object must fill at least 12% of the frame
const EDGE = 0.02; // object must sit inside the frame with this margin
const MIN_SHARP = 18; // Laplacian variance
const MOTION_MAX = 7; // frame-to-frame change
const SHIFT_MAX = 0.04; // object centre shift per tick (fraction of width)
const STABLE_FRONT_MS = 700;
const STABLE_REAR_MS = 400;
const REAR_ANGLE = 110; // degrees walked around the object (needs motion sensors)
const REAR_DIST = 0.35; // appearance difference vs. the front view
const NO_DETECT_FALLBACK_MS = 8000; // fall back to centre-of-frame if the detector sees nothing
const FURNITURE = new Set(["chair", "couch", "bed", "dining table", "bench", "tv", "refrigerator", "potted plant"]);
const MODEL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

type Props = { onComplete: (front: string, rear: string) => void; onCancel: () => void };
type Phase = "loading" | "front" | "rear";

const angDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export default function Scanner({ onComplete, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const manualRef = useRef<() => void>(() => {});
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  const [phase, setPhase] = useState<Phase>("loading");
  const [hint, setHint] = useState("Starting camera…");
  const [progress, setProgress] = useState(0);
  const [box, setBox] = useState<{ l: number; t: number; w: number; h: number; label: string } | null>(null);
  const [good, setGood] = useState(false);
  const [front, setFront] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aspect, setAspect] = useState(4 / 3);

  useEffect(() => {
    const s = {
      done: false,
      phase: "front" as "front" | "rear",
      stream: null as MediaStream | null,
      timer: 0 as unknown as ReturnType<typeof setTimeout>,
      detector: null as import("@mediapipe/tasks-vision").ObjectDetector | null,
      prevThumb: null as Float32Array | null,
      lastCenter: null as [number, number] | null,
      stableSince: 0,
      noDetectSince: 0,
      front: null as string | null,
      frontSig: null as Sig | null,
      heading: null as number | null,
      heading0: null as number | null,
      hits: 0,
      bestPass: null as { img: string; score: number } | null,
      bestAny: null as { img: string; score: number } | null,
      lastBox: null as Box | null,
    };
    const video = videoRef.current!;

    const onOrient = (e: Event) => {
      const o = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
      s.heading = o.webkitCompassHeading ?? (o.alpha != null ? 360 - o.alpha : null);
    };
    window.addEventListener("deviceorientation", onOrient);

    const stop = () => {
      s.done = true;
      clearTimeout(s.timer);
      s.stream?.getTracks().forEach((t) => t.stop());
      if (video) video.srcObject = null;
    };

    const centerBox = (): Box => ({ x: video.videoWidth * 0.2, y: video.videoHeight * 0.2, w: video.videoWidth * 0.6, h: video.videoHeight * 0.6 });

    const enterRear = (b: Box) => {
      s.front = grabFrame(video);
      s.frontSig = signature(video, b);
      s.heading0 = s.heading;
      s.phase = "rear";
      s.hits = 0;
      s.stableSince = 0;
      setFront(s.front);
      setPhase("rear");
      setProgress(0);
      setHint(s.heading != null ? "Front captured. Walk slowly around the object." : "Front captured. Move around the object to its other side.");
    };

    const finish = (rear: string) => {
      const f = s.front!;
      stop();
      completeRef.current(f, rear);
    };

    manualRef.current = () => {
      if (s.done || video.readyState < 2) return;
      if (s.phase === "front") enterRear(s.lastBox ?? centerBox());
      else finish((s.bestPass ?? s.bestAny)?.img ?? grabFrame(video));
    };

    const tick = () => {
      if (s.done) return;
      s.timer = setTimeout(tick, TICK_MS);
      const det = s.detector;
      if (!det || video.readyState < 2 || !video.videoWidth) return;
      const vw = video.videoWidth, vh = video.videoHeight, now = performance.now();

      // 1. Find the primary object (furniture is preferred, anything else is allowed).
      let best: { box: Box; label: string } | null = null;
      let bestRank = 0;
      for (const d of det.detectForVideo(video, now).detections) {
        const c = d.categories[0], bb = d.boundingBox;
        if (!c || !bb || c.score < MIN_SCORE) continue;
        const rank = c.score * ((bb.width * bb.height) / (vw * vh)) * (FURNITURE.has(c.categoryName) ? 1.5 : 1);
        if (rank > bestRank) { bestRank = rank; best = { box: { x: bb.originX, y: bb.originY, w: bb.width, h: bb.height }, label: c.categoryName }; }
      }
      if (best) s.noDetectSince = 0;
      else {
        s.noDetectSince ||= now;
        if (now - s.noDetectSince > NO_DETECT_FALLBACK_MS) best = { box: centerBox(), label: "object" };
      }

      const { cur, m } = motion(video, s.prevThumb);
      s.prevThumb = cur;

      if (!best) {
        s.stableSince = 0; s.lastBox = null;
        setBox(null); setGood(false);
        setHint(s.phase === "front" ? "Point the camera at the object." : "Keep the object in view.");
        return;
      }

      const b = best.box;
      s.lastBox = b;
      setBox({ l: (b.x / vw) * 100, t: (b.y / vh) * 100, w: (b.w / vw) * 100, h: (b.h / vh) * 100, label: best.label });

      // 2. Quality gates: visible, sharp, stable.
      const visible = b.x > EDGE * vw && b.y > EDGE * vh && b.x + b.w < (1 - EDGE) * vw && b.y + b.h < (1 - EDGE) * vh;
      const big = (b.w * b.h) / (vw * vh) >= MIN_AREA;
      const center: [number, number] = [(b.x + b.w / 2) / vw, (b.y + b.h / 2) / vh];
      const shift = s.lastCenter ? Math.hypot(center[0] - s.lastCenter[0], center[1] - s.lastCenter[1]) : 1;
      s.lastCenter = center;
      const stableNow = m < MOTION_MAX && shift < SHIFT_MAX;
      if (!stableNow) s.stableSince = 0;
      else s.stableSince ||= now;
      const sharp = sharpness(video, b) >= MIN_SHARP;
      const needMs = s.phase === "front" ? STABLE_FRONT_MS : STABLE_REAR_MS;
      const ready = visible && big && sharp && !!s.stableSince && now - s.stableSince >= needMs;
      setGood(visible && big && sharp && stableNow);

      if (!visible || !big) { setHint(!big ? "Move closer to the object." : "Step back so the whole object fits."); if (s.phase === "front") return; }
      else if (!sharp) { if (s.phase === "front") { setHint("Hold steady. The image is soft."); return; } }
      else if (!stableNow && s.phase === "front") { setHint("Hold steady…"); return; }

      if (s.phase === "front") {
        if (ready) enterRear(b);
        else setHint("Hold steady…");
        return;
      }

      // 3. Rear view: needs a different viewpoint, confirmed by appearance AND (when available) walking angle.
      const angle = s.heading != null && s.heading0 != null ? angDiff(s.heading, s.heading0) : null;
      const d = s.frontSig ? distance(s.frontSig, signature(video, b)) : 0;
      setProgress(Math.min(1, angle != null ? angle / REAR_ANGLE : d / REAR_DIST));
      if (!ready) { s.hits = 0; setHint("Pause for a moment when the object is in view."); return; }

      const score = d + (angle ?? 0) / 180;
      if (!s.bestAny || score > s.bestAny.score) s.bestAny = { img: grabFrame(video), score };
      const pass = d >= REAR_DIST && (angle == null || angle >= REAR_ANGLE);
      if (!pass) { s.hits = 0; setHint("Keep walking until you can see the other side."); return; }

      s.hits++;
      if (!s.bestPass || score > s.bestPass.score) s.bestPass = { img: grabFrame(video), score };
      setHint("Other side found. Hold still…");
      if (s.hits >= (angle != null ? 3 : 5)) finish(s.bestPass.img);
    };

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("insecure"), { name: "InsecureContext" });
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (s.done) return stream.getTracks().forEach((t) => t.stop());
        s.stream = stream;
        video.srcObject = stream;
        await video.play();
        setAspect(video.videoWidth / video.videoHeight || 4 / 3);
        setHint("Loading object detector…");

        const { FilesetResolver, ObjectDetector } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(WASM);
        const make = (delegate: "GPU" | "CPU") =>
          ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: "VIDEO", scoreThreshold: 0.35, maxResults: 5 });
        const detector = await make("GPU").catch(() => make("CPU"));
        if (s.done) return detector.close();
        s.detector = detector;
        setPhase("front");
        setHint("Point the camera at the object.");
        tick();
      } catch (e) {
        const n = (e as Error).name;
        stop();
        setError(
          n === "NotAllowedError" || n === "SecurityError" ? "Camera permission was denied. Allow camera access in your browser settings and try again."
          : n === "NotFoundError" || n === "OverconstrainedError" ? "No camera was found on this device."
          : n === "NotReadableError" ? "The camera is in use by another app. Close it and try again."
          : n === "InsecureContext" ? "Camera access needs HTTPS (or localhost). Open the site over a secure connection."
          : "Could not start the scanner. Check your connection (the detector model loads from the web) and try again."
        );
      }
    })();

    return () => {
      stop();
      window.removeEventListener("deviceorientation", onOrient);
      s.detector?.close();
    };
  }, []);

  if (error)
    return (
      <div className="mx-auto max-w-md rounded-3xl bg-white p-8 text-center shadow-sm">
        <p className="text-lg font-semibold">Camera unavailable</p>
        <p className="mt-2 text-mute">{error}</p>
        <button onClick={onCancel} className="mt-6 rounded-full bg-ink px-6 py-3 font-medium text-white">Back</button>
      </div>
    );

  const slots = [
    { label: "Front", img: front, active: phase === "front" },
    { label: "Rear", img: null, active: phase === "rear" },
  ];

  return (
    <div className="mx-auto w-full" style={{ maxWidth: aspect >= 1 ? 720 : 440 }}>
      <div className="relative overflow-hidden rounded-3xl bg-ink" style={{ aspectRatio: aspect }}>
        <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-fill" />
        {box && (
          <div
            className={`absolute rounded-xl border-2 transition-[border-color] duration-200 ${good ? "border-ok" : "border-white/80"}`}
            style={{ left: `${box.l}%`, top: `${box.t}%`, width: `${box.w}%`, height: `${box.h}%` }}
          >
            <span className="absolute -top-6 left-0 rounded-md bg-ink/80 px-2 py-0.5 text-xs text-white">{box.label}</span>
          </div>
        )}
        {phase === "loading" && <div className="absolute inset-0 grid place-items-center bg-ink/70 text-white">{hint}</div>}
        {phase === "rear" && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
            <div className="h-full bg-cobalt transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </div>

      <p className="mt-4 min-h-6 text-center font-medium" aria-live="polite">{phase !== "loading" && hint}</p>

      <div className="mt-4 grid grid-cols-2 gap-3">
        {slots.map((sl) => (
          <div key={sl.label} className={`flex items-center gap-3 rounded-2xl border bg-white p-3 ${sl.active ? "border-cobalt" : "border-line"}`}>
            {sl.img ? <img src={sl.img} alt="Captured front view" className="h-12 w-12 rounded-lg object-cover" /> : <div className="grid h-12 w-12 place-items-center rounded-lg bg-paper text-mute">{sl.active ? <span className="h-2 w-2 animate-pulse rounded-full bg-cobalt" /> : "–"}</div>}
            <div>
              <p className="text-sm font-semibold">{sl.label}</p>
              <p className="text-xs text-mute">{sl.img ? "Captured" : sl.active ? "Looking…" : "Waiting"}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5 flex items-center justify-between">
        <button onClick={onCancel} className="rounded-full px-4 py-2 text-mute hover:text-ink">Cancel</button>
        <button onClick={() => manualRef.current()} disabled={phase === "loading"} className="rounded-full border border-ink px-5 py-2 font-medium hover:bg-ink hover:text-white disabled:opacity-40">
          {phase === "rear" ? "Finish scan" : "Capture front now"}
        </button>
      </div>
    </div>
  );
}
