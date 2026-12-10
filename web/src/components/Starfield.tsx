import { useEffect, useRef } from "react";

type Star = { x: number; y: number; r: number; base: number; speed: number; phase: number };

/** Trường sao: sao nhấp nháy chậm và vài chòm sao nối dần. Đứng yên khi người dùng bật giảm chuyển động. */
export function Starfield({ className, seed = 7, constellations = 3 }: { className?: string; seed?: number; constellations?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let s = seed;
    const rand = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    let stars: Star[] = [];
    let lines: [Star, Star][] = [];
    let w = 0, h = 0, raf = 0;
    const t0 = performance.now();

    const build = () => {
      const dpr = window.devicePixelRatio || 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      s = seed;
      const n = Math.round((w * h) / 2600);
      stars = Array.from({ length: n }, () => ({
        x: rand() * w, y: rand() * h, r: rand() < 0.92 ? 0.4 + rand() * 0.7 : 1.2 + rand() * 0.9,
        base: 0.25 + rand() * 0.6, speed: 0.3 + rand() * 1.2, phase: rand() * Math.PI * 2,
      }));
      lines = [];
      const bright = stars.filter((x) => x.r > 1.1);
      for (let c = 0; c < constellations && bright.length > 4; c++) {
        let cur = bright[Math.floor(rand() * bright.length)];
        for (let k = 0; k < 4; k++) {
          const next = bright
            .filter((b) => b !== cur && !lines.some(([a, z]) => (a === b || z === b)))
            .sort((a, b) => Math.hypot(a.x - cur.x, a.y - cur.y) - Math.hypot(b.x - cur.x, b.y - cur.y))[0];
          if (!next || Math.hypot(next.x - cur.x, next.y - cur.y) > w / 4) break;
          lines.push([cur, next]);
          cur = next;
        }
      }
    };

    const draw = (now: number) => {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, w, h);
      lines.forEach(([a, b], i) => {
        const p = still ? 1 : Math.min(1, Math.max(0, (t - 0.6 - i * 0.35) / 0.9));
        if (p <= 0) return;
        ctx.strokeStyle = `rgba(245,196,81,${0.28 * p})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p);
        ctx.stroke();
      });
      for (const st of stars) {
        const tw = still ? st.base : st.base * (0.65 + 0.35 * Math.sin(t * st.speed + st.phase));
        const inLine = lines.some(([a, b]) => a === st || b === st);
        ctx.fillStyle = inLine ? `rgba(245,196,81,${Math.min(1, tw + 0.35)})` : `rgba(220,228,255,${tw})`;
        ctx.beginPath();
        ctx.arc(st.x, st.y, inLine ? st.r + 0.4 : st.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!still) raf = requestAnimationFrame(draw);
    };

    build();
    raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(() => {
      build();
      if (still) draw(performance.now());
    });
    ro.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [seed, constellations]);

  return <canvas ref={ref} aria-hidden className={className} />;
}
