import { useEffect, useRef } from 'react';
import { usePrefersReducedMotion } from '../lib/hooks';
import { useSnowEnabled } from '../lib/snow';

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
}

/**
 * Quiet, lightweight snow. A small canvas (12–30 flakes, paused when the tab is hidden,
 * disabled under prefers-reduced-motion or the footer toggle). CPU cost stays minimal.
 */
export function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduced = usePrefersReducedMotion();
  const enabled = useSnowEnabled();

  useEffect(() => {
    if (reduced || !enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let flakes: Flake[] = [];
    let frame = 0;
    let last = 0;
    let running = true;

    const buildFlakes = () => {
      const mobile = width < 640;
      const tablet = width < 1024;
      const count = mobile ? 14 : tablet ? 22 : 32;
      flakes = Array.from({ length: count }, () => {
        const depth = Math.random();
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          r: 0.7 + depth * 1.9,
          speed: 9 + depth * 22,
          drift: 6 + Math.random() * 14,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.22 + depth * 0.38,
        };
      });
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildFlakes();
    };

    const draw = (time: number) => {
      if (!running) return;
      const delta = last === 0 ? 16 : Math.min(time - last, 48);
      last = time;
      const dt = delta / 1000;
      context.clearRect(0, 0, width, height);

      for (const flake of flakes) {
        flake.y += flake.speed * dt;
        const sway = Math.sin(time * 0.00045 + flake.phase) * flake.drift;
        const x = flake.x + sway;
        if (flake.y > height + 12) {
          flake.y = -12;
          flake.x = Math.random() * width;
          flake.phase = Math.random() * Math.PI * 2;
        }
        context.beginPath();
        context.fillStyle = `rgba(255, 248, 232, ${flake.alpha})`;
        context.arc(x, flake.y, flake.r, 0, Math.PI * 2);
        context.fill();
      }

      frame = window.requestAnimationFrame(draw);
    };

    const start = () => {
      if (running) return;
      running = true;
      last = 0;
      frame = window.requestAnimationFrame(draw);
    };

    const stop = () => {
      running = false;
      window.cancelAnimationFrame(frame);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') start();
      else stop();
    };

    resize();
    running = false;
    if (document.visibilityState === 'visible') start();

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      context.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [enabled, reduced]);

  if (reduced || !enabled) return null;

  return <canvas ref={canvasRef} className="snowfall" aria-hidden="true" />;
}
