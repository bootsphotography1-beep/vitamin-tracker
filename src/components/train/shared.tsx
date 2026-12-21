import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MotionSheet } from "../motion/MotionSheet";
import { useReducedMotion } from "../motion/useReducedMotion";

/** The coach's mark: a whistle on a round tile. */
export function Coach({size=36}: {size?:number}) {
  return <span className="tr-coach" style={{width:size,height:size}} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.75 9.25h11.5v3.9h-6.36A5.25 5.25 0 1 1 8.75 9.25Z"/>
      <circle cx="8.75" cy="14.5" r="1.75"/>
      <path d="M8.75 6.4V4.5M5.3 7.2 4.1 5.7M12.2 7.2l1.2-1.5"/>
    </svg>
  </span>;
}
export function Sheet({open,close,label,children}: {open:boolean;close:()=>void;label:string;children:ReactNode}) {
  const last = useRef(children);
  if (open) last.current = children;
  // Closing with the keyboard up: the keyboard goes first, then the sheet
  // slides down. Closing both at once hid the sheet's exit behind the
  // keyboard, and iOS flashed its letter layout while the two moved together.
  const [held, hold] = useState(false);
  useLayoutEffect(() => {
    if (open) { hold(false); return; }
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.closest(".tr-sheet")) return;
    const typing = active.matches("input, textarea");
    active.blur();
    const vv = window.visualViewport;
    if (!typing || !vv || vv.height >= window.innerHeight - 1) return;
    hold(true);
    let timer = window.setTimeout(() => hold(false), 420);
    const onResize = () => {
      if (vv.height < window.innerHeight - 1) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => hold(false), 40);
    };
    vv.addEventListener("resize", onResize);
    return () => { window.clearTimeout(timer); vv.removeEventListener("resize", onResize); };
  }, [open]);
  return <MotionSheet className="tr tr-sheet" open={open || held} onClose={close} aria-label={label}>
    {open ? children : last.current}
  </MotionSheet>;
}

export function Burst() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced || !canvas.current) return;
    const c = canvas.current;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const width = c.clientWidth;
    c.width = width * 2; c.height = 640;
    ctx.scale(2,2);
    const colors = ["#5DBB3F","#4C7DF0","#F0604D","#ffb42c","#26ce94"];
    const pieces = Array.from({length:54}, (_,i) => ({
      x:width*Math.random(), y:Math.random()*95, vx:Math.random()*120-60,
      vy:-50-Math.random()*125, spin:(Math.random()-.5)*15, color:colors[i%5]
    }));
    const start = performance.now();
    let frame = 0;
    function draw(time:number) {
      const t = Math.max(0,(time-start)/1000);
      ctx!.clearRect(0,0,width,320);
      if (t>=1.15) return;
      pieces.forEach((p,i) => {
        ctx!.save();
        ctx!.globalAlpha = Math.min(1,(1.15-t)*3);
        ctx!.translate(p.x+p.vx*t, p.y+55+p.vy*t+242*t*t);
        ctx!.rotate(i+p.spin*t); ctx!.fillStyle=p.color;
        ctx!.fillRect(-2,-5,5,i%3 ? 12 : 6); ctx!.restore();
      });
      frame=requestAnimationFrame(draw);
    }
    frame=requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  },[reduced]);
  return reduced ? null : <canvas className="tr-burst" ref={canvas} aria-hidden="true"/>;
}
