"use client";

import { useEffect, useRef } from "react";

// The opening shot's ruled surface, in the film's 1600 x 900 coordinate system.
function drawFoil(ctx: CanvasRenderingContext2D, time: number, paper: boolean, fold: number) {
  for (let i = 0; i < 85; i++) {
    const q = i / 42 - 1;
    ctx.beginPath();
    for (let j = 0; j < 172; j++) {
      const u = (j / 171 - 0.5) * 3.2;
      const phase = 3.6 * u - 1.65 * time + q * 0.75;
      const depth = 1 / (1 + 0.2 * q * Math.sin(phase));
      const x = u * 800 + 52 * q * Math.sin(phase);
      const y = 192 * Math.sin(3.5 * u - time * 1.9) + q * 228 * Math.cos(phase) + 60 * Math.sin(6 * u + time * 0.8);
      // Resolve the whole surface into a single capped payoff line.
      const payoff = Math.max(-145, Math.min(145, -u * 560));
      ctx.lineTo(x * depth * (1 - fold) + u * 800 * fold, y * depth * (1 - fold) + payoff * fold);
    }
    ctx.lineWidth = i % 8 ? 1.28 : 2.3;
    ctx.globalAlpha = 0.34 + 0.25 * Math.sin(i * 0.16 + time) ** 2;
    ctx.strokeStyle = paper ? (i < 62 ? "#ad5b10" : "#ca8b28") : (i < 62 ? "#ffb748" : "#ffdb94");
    ctx.stroke();
  }
}

const layouts = {
  hero: "relative -z-10 -mx-4 aspect-video sm:-mx-8 lg:absolute lg:inset-0 lg:mx-0 lg:aspect-auto lg:[mask-image:linear-gradient(to_right,transparent_50%,black_63%)]",
  empty: "absolute inset-0 -z-10 opacity-40 [mask-image:linear-gradient(to_right,black,transparent_30%_70%,black)]",
  sidebar: "relative -mx-3 -mb-3 h-24 overflow-hidden rounded-b-xl opacity-80 [mask-image:linear-gradient(transparent,black_35%)]",
  pricing: "relative w-full max-w-2xl aspect-[3/1] [mask-image:linear-gradient(to_right,transparent,black_18%_82%,transparent)]",
};

export function GoldRibbon({ variant = "hero" }: { variant?: keyof typeof layouts }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const desktop = matchMedia("(min-width: 64rem)");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const pricing = variant === "pricing";
    const started = performance.now();
    let frame = 0;
    let visible = false;
    let last = 0;

    function paint(now: number) {
      if (!canvas || !ctx) return;
      const animate = visible && (pricing || variant === "hero") && !reduced.matches;
      if (animate) frame = requestAnimationFrame(paint);
      if (now && now - last < 1000 / 24) return;
      last = now;
      const { width, height } = canvas;
      ctx.resetTransform();
      ctx.clearRect(0, 0, width, height);
      if (!width || !height) return;
      const cover = desktop.matches && variant === "hero";
      ctx.translate(width * (cover ? 0.755 : 0.5), height * (cover ? 0.46 : 0.5));
      const scale = cover ? Math.min(height / 1280, width / 2500) : width / 1600;
      ctx.scale(scale, pricing ? height / 940 : scale);
      ctx.rotate(((cover ? -5 : pricing ? 0 : -1.15) * Math.PI) / 180);
      const clock = now || performance.now();
      const time = animate ? 1.65 + 0.25 * Math.sin(pricing ? (clock - started) / 820 : clock / 4100) : 1.65;
      // Hold briefly at each end. Never hold the actual result for the animation.
      const phase = (clock - started) / 3900;
      const progress = pricing && animate ? Math.max(0, Math.min(1, 0.5 - 0.62 * Math.cos(phase * 2 * Math.PI))) : 0;
      drawFoil(ctx, time, document.documentElement.classList.contains("light"), progress);
    }

    function refresh() {
      if (!canvas) return;
      cancelAnimationFrame(frame);
      const ratio = Math.min(devicePixelRatio, 2);
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      paint(0);
    }

    const size = new ResizeObserver(refresh);
    const theme = new MutationObserver(refresh);
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      refresh();
    });
    size.observe(canvas);
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    view.observe(canvas);
    reduced.addEventListener("change", refresh);
    desktop.addEventListener("change", refresh);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      theme.disconnect();
      view.disconnect();
      reduced.removeEventListener("change", refresh);
      desktop.removeEventListener("change", refresh);
    };
  }, [variant]);

  return (
    <div aria-hidden="true" className={`pointer-events-none ${layouts[variant]}`}>
      <canvas ref={ref} className="absolute inset-0 size-full" />
    </div>
  );
}
