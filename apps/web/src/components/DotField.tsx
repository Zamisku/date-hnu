import { useEffect, useRef } from 'react';

const TAU = 6.283185307179586;
const PITCH = 16;
const SPEED = 1.9;
const CYCLES = 2;

/** 规则网格点阵波浪。移植自仓库根目录 index.html，参数保持一致。 */
export function DotField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = mq.matches;
    let dpr = 1;
    let viewW = 0;
    let viewH = 0;
    let cols = 1;
    let rows = 1;
    let originX = 0;
    let originY = 0;
    let field = new Float32Array(0);
    let sig = '';
    let phase = reduced ? 0.8 : 0;
    let lastNow = 0;
    let raf = 0;
    let running = false;
    let pointerX = -9999;
    let pointerY = -9999;
    let pointerOn = false;
    let glow = 0;

    function layout() {
      cols = Math.max(8, Math.ceil(viewW / PITCH));
      rows = Math.max(8, Math.ceil(viewH / PITCH));
      originX = Math.round((viewW - cols * PITCH) / 2);
      originY = Math.round((viewH - rows * PITCH) / 2);
      const n = cols * rows;
      if (field.length !== n) field = new Float32Array(n);
    }

    function resize() {
      const next = window.innerWidth + 'x' + window.innerHeight + '@' + (window.devicePixelRatio || 1);
      if (next === sig) return;
      sig = next;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      canvas!.width = Math.max(1, Math.round(viewW * dpr));
      canvas!.height = Math.max(1, Math.round(viewH * dpr));
      layout();
      render(performance.now(), false);
    }

    function compute() {
      const target = pointerOn ? 1 : 0;
      if (reduced) glow = target;
      else glow += (target - glow) * 0.18;
      if (glow < 0.01) glow = 0;
      const useGlow = glow > 0.01;
      const px = (pointerX - originX) / PITCH - 0.5;
      const py = (pointerY - originY) / PITCH - 0.5;
      const invCols = 1 / cols;
      let p = 0;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++, p++) {
          const s1 = Math.sin((i * 0.82 + j * 0.57) * invCols * TAU * CYCLES - phase);
          const s2 = Math.sin((i * 0.31 - j * 0.74) * invCols * TAU * CYCLES * 0.65 + phase * 0.62);
          const mixed = 0.72 * (0.5 + 0.5 * s1) + 0.28 * (0.5 + 0.5 * s2);
          let u = Math.pow(mixed, 1.35);
          if (useGlow) {
            const dx = i - px;
            const dy = j - py;
            u += glow * 0.72 * Math.exp(-(dx * dx + dy * dy) / 18);
            if (u > 1) u = 1;
          }
          field[p] = u;
        }
      }
    }

    function render(now: number, stepPhase: boolean) {
      if (stepPhase && !reduced) {
        const dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 0;
        phase += dt * SPEED;
        lastNow = now;
      }
      compute();
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.fillStyle = '#000';
      ctx!.fillRect(0, 0, viewW, viewH);
      ctx!.fillStyle = '#fff';
      const r0 = PITCH * 0.07;
      const r1 = PITCH * 0.26;
      for (let j = 0; j < rows; j++) {
        const y = originY + (j + 0.5) * PITCH;
        for (let i = 0; i < cols; i++) {
          const u = field[j * cols + i];
          ctx!.globalAlpha = 0.14 + 0.86 * u * u;
          ctx!.beginPath();
          ctx!.arc(originX + (i + 0.5) * PITCH, y, r0 + (r1 - r0) * u, 0, TAU);
          ctx!.fill();
        }
      }
      ctx!.globalAlpha = 1;
    }

    function frame(now: number) {
      render(now, true);
      if (!reduced || glow > 0.01) raf = requestAnimationFrame(frame);
      else running = false;
    }

    function start() {
      if (running) return;
      running = true;
      lastNow = 0;
      raf = requestAnimationFrame(frame);
    }

    function onMove(e: PointerEvent) {
      pointerX = e.clientX;
      pointerY = e.clientY;
      pointerOn = true;
      if (reduced) {
        render(e.timeStamp, false);
        if (glow > 0.01 && !running) start();
      }
    }

    function onLeave() {
      pointerOn = false;
      if (reduced) render(performance.now(), false);
    }

    function onMotion() {
      reduced = mq.matches;
      if (reduced) {
        phase = 0.8;
        cancelAnimationFrame(raf);
        running = false;
        render(performance.now(), false);
      } else {
        start();
      }
    }

    function onVisibility() {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        running = false;
      } else if (!reduced) {
        start();
      }
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerleave', onLeave);
    mq.addEventListener('change', onMotion);
    document.addEventListener('visibilitychange', onVisibility);
    const observer = new ResizeObserver(resize);
    observer.observe(document.documentElement);
    resize();
    if (!reduced) start();

    return () => {
      cancelAnimationFrame(raf);
      running = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
      mq.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', onVisibility);
      observer.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        display: 'block',
        background: '#000',
        zIndex: 0,
      }}
    />
  );
}
