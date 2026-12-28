"use client";

import { useState } from "react";
import Scanner from "@/components/Scanner";
import Results from "@/components/Results";
import type { Analysis } from "@/lib/schema";

type Stage = "landing" | "scan" | "analyzing" | "results" | "error";

export default function Home() {
  const [stage, setStage] = useState<Stage>("landing");
  const [images, setImages] = useState<[string, string] | null>(null);
  const [data, setData] = useState<Analysis | null>(null);
  const [error, setError] = useState("");

  const start = async () => {
    // iOS only exposes motion sensors after a permission prompt triggered by a tap.
    try {
      const D = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (typeof D.requestPermission === "function") await D.requestPermission();
    } catch {}
    setStage("scan");
  };

  const analyze = async (front: string, rear: string) => {
    setImages([front, rear]);
    setStage("analyzing");
    try {
      const res = await fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ images: [front, rear] }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Analysis failed.");
      setData(json);
      setStage("results");
    } catch (e) {
      setError((e as Error).message || "Analysis failed.");
      setStage("error");
    }
  };

  const reset = () => { setImages(null); setData(null); setStage("landing"); };

  return (
    <main className="min-h-dvh px-5 py-8 sm:py-14">
      <header className="mx-auto mb-8 flex max-w-3xl items-center justify-between">
        <span className="text-xl font-semibold tracking-tight">ObjectIQ</span>
      </header>

      {stage === "landing" && (
        <section className="mx-auto max-w-3xl pt-10">
          <h1 className="max-w-xl text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">Walk around it. We’ll tell you what it is worth.</h1>
          <p className="mt-5 max-w-md text-lg text-mute">Point your camera at a piece of furniture. ObjectIQ takes the front and back photos on its own, then estimates materials, condition and price in rupees.</p>
          <button onClick={start} className="mt-8 rounded-full bg-cobalt px-8 py-4 text-lg font-medium text-white transition-transform active:scale-95">Start scanning</button>
        </section>
      )}

      {stage === "scan" && <Scanner onComplete={analyze} onCancel={reset} />}

      {stage === "analyzing" && images && (
        <section className="mx-auto max-w-md text-center">
          <div className="relative mx-auto grid grid-cols-2 gap-3 overflow-hidden rounded-3xl">
            {images.map((src, i) => <img key={i} src={src} alt={i ? "Rear view" : "Front view"} className="aspect-[4/3] w-full rounded-2xl object-cover" />)}
            <div className="sweep pointer-events-none absolute inset-x-0 top-0 h-1 bg-cobalt" />
          </div>
          <p className="mt-6 text-xl font-semibold">Analyzing both photos…</p>
          <p className="mt-1 text-mute">This usually takes a few seconds.</p>
        </section>
      )}

      {stage === "results" && data && images && <Results data={data} front={images[0]} rear={images[1]} onReset={reset} />}

      {stage === "error" && (
        <section className="mx-auto max-w-md rounded-3xl bg-white p-8 text-center">
          <p className="text-lg font-semibold">The analysis didn’t finish</p>
          <p className="mt-2 text-mute">{error}</p>
          <div className="mt-6 flex justify-center gap-3">
            {images && <button onClick={() => analyze(images[0], images[1])} className="rounded-full bg-cobalt px-6 py-3 font-medium text-white">Try again</button>}
            <button onClick={reset} className="rounded-full border border-ink px-6 py-3 font-medium">Start over</button>
          </div>
        </section>
      )}
    </main>
  );
}
