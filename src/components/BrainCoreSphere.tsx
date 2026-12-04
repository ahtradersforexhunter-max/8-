import { useEffect, useRef } from 'react';

interface BrainCoreSphereProps {
  status: 'online' | 'listening' | 'speaking' | 'thinking' | 'stopped';
  audioLevel?: number;
  size?: number;
}

export function BrainCoreSphere({
  status,
  audioLevel = 0,
  size = 188,
}: BrainCoreSphereProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusRef = useRef(status);
  const levelRef = useRef(audioLevel);

  statusRef.current = status;
  levelRef.current = audioLevel;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    // Fibonacci sphere lattice points
    const count = 420;
    const points: Array<{ x: number; y: number; z: number; phase: number }> = [];
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y);
      const theta = goldenAngle * i;
      points.push({
        x: Math.cos(theta) * radiusAtY,
        y,
        z: Math.sin(theta) * radiusAtY,
        phase: i * 0.17,
      });
    }

    let animId = 0;
    let angleY = 0;
    let angleX = 0.22;

    const render = (t: number) => {
      const time = t * 0.001;
      const st = statusRef.current;
      const amp = levelRef.current;

      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const baseRadius = size * 0.36;

      // Ambient radial core glow
      const glow = ctx.createRadialGradient(cx, cy, baseRadius * 0.1, cx, cy, size * 0.48);
      if (st === 'stopped') {
        glow.addColorStop(0, 'rgba(239, 68, 68, 0.28)');
        glow.addColorStop(0.6, 'rgba(239, 68, 68, 0.08)');
        glow.addColorStop(1, 'rgba(2, 10, 12, 0)');
      } else if (st === 'listening' || st === 'speaking') {
        glow.addColorStop(0, 'rgba(0, 240, 255, 0.48)');
        glow.addColorStop(0.55, 'rgba(0, 216, 232, 0.22)');
        glow.addColorStop(1, 'rgba(2, 10, 12, 0)');
      } else {
        glow.addColorStop(0, 'rgba(0, 216, 232, 0.36)');
        glow.addColorStop(0.55, 'rgba(14, 74, 82, 0.24)');
        glow.addColorStop(1, 'rgba(2, 10, 12, 0)');
      }
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
      ctx.fill();

      const speed =
        st === 'thinking' ? 0.016 : st === 'speaking' ? 0.014 : st === 'listening' ? 0.01 : 0.0055;
      angleY += speed;
      angleX = 0.2 + Math.sin(time * 0.5) * 0.12;

      const cosY = Math.cos(angleY);
      const sinY = Math.sin(angleY);
      const cosX = Math.cos(angleX);
      const sinX = Math.sin(angleX);

      const projected: Array<{ sx: number; sy: number; z: number; alpha: number; r: number }> = [];

      for (const p of points) {
        const pulse =
          st === 'speaking' || st === 'listening'
            ? 1 + Math.sin(time * 5 + p.phase) * (0.04 + amp * 0.18)
            : st === 'thinking'
              ? 1 + Math.sin(time * 3 + p.phase) * 0.05
              : 1 + Math.sin(time * 1.4 + p.phase) * 0.015;

        // Rotate Y then X
        const x1 = p.x * cosY - p.z * sinY;
        const z1 = p.z * cosY + p.x * sinY;
        const y2 = p.y * cosX - z1 * sinX;
        const z2 = z1 * cosX + p.y * sinX;

        const r = baseRadius * pulse;
        const perspective = 2.6 / (2.6 - z2 * 0.65);
        const sx = cx + x1 * r * perspective;
        const sy = cy + y2 * r * perspective;
        const depth = (z2 + 1) / 2;
        const alpha = 0.28 + depth * 0.72;
        const dotR = (1.05 + depth * 1.35) * (size / 188);

        projected.push({ sx, sy, z: z2, alpha, r: dotR });
      }

      projected.sort((a, b) => a.z - b.z);

      for (const pt of projected) {
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, pt.r, 0, Math.PI * 2);
        if (st === 'stopped') {
          ctx.fillStyle = `rgba(239, 68, 68, ${pt.alpha})`;
        } else if (pt.z > 0.35) {
          ctx.fillStyle = `rgba(0, 240, 255, ${pt.alpha})`;
        } else {
          ctx.fillStyle = `rgba(0, 216, 232, ${pt.alpha * 0.85})`;
        }
        ctx.fill();
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [size]);

  return (
    <div className="relative flex items-center justify-center">
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size }}
        className="block"
        aria-label="SENTEX Brain Core"
      />
    </div>
  );
}
