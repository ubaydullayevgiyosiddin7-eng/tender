import type { MouseEvent as RMouseEvent } from "react";
import type { Arc } from "../types";

export interface ArcGeom {
  a: Arc;
  i: number;
  d: string;
  pa: [number, number];
  pb: [number, number];
  dist: number;
}

interface Packet {
  key: string;
  T: number; // full period (travel + rest), s
  k: number; // fraction of the period spent travelling
  begin: number; // negative offset, s
}

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1–3 packets per arc; more lots → more and faster packets. Deterministic (seeded). */
/** Regions where several arcs meet: keep at most 2 packets per arc there. */
const DENSE = new Set(["UZ-JI", "UZ-SI", "UZ-SA", "UZ-TK", "UZ-TO"]);

export function packetsFor(a: Arc, i: number): Packet[] {
  const rnd = mulberry(7919 * (i + 1) + a.lots * 31);
  void DENSE;
  const n = 1; // <= 6 comets in flight (one per shown arc)
  const travel = (2.4 - (Math.min(a.lots, 12) / 12) * 0.8) * 1.3; // ~2.1-3.1 s
  return Array.from({ length: n }, (_, j) => {
    const rest = 0.9 + rnd() * 1.4;
    const T = travel + rest;
    return { key: `${i}-${j}`, T, k: travel / T, begin: -(rnd() * T + (j * T) / n) };
  });
}

const LMAX = 20;
const f3 = (n: number) => n.toFixed(3);

/**
 * Arc layer for the home map: base arcs with arrowheads, comet packets (SMIL — no React re-render per frame),
 * and a wide invisible hit path for hover/click. `impacts` renders the arrival ripples above the region dots.
 */
export function MapFlows({
  arcs,
  layer,
  reduced,
  k,
  P,
  hover,
  onHover,
  onLeave,
  onOpen,
}: {
  arcs: ArcGeom[];
  layer: "arcs" | "impacts";
  reduced: boolean;
  k: number;
  P: (s: string) => string;
  hover: number | null;
  onHover?: (e: RMouseEvent, g: ArcGeom) => void;
  onLeave?: () => void;
  onOpen?: (g: ArcGeom) => void;
}) {
  if (layer === "impacts") {
    if (reduced) return null;
    return (
      <g pointerEvents="none">
        {arcs.map((g) =>
          packetsFor(g.a, g.i).map((p) => {
            const kh = p.k * (100 / (100 + LMAX));
            const ki = Math.min(0.995, kh + 0.8 / p.T);
            const pre = Math.max(0.001, kh - 0.002);
            const kt = `0;${f3(pre)};${f3(kh)};${f3(ki)};1`;
            const [x, y] = g.pb;
            const common = { dur: `${p.T.toFixed(2)}s`, begin: `${p.begin.toFixed(2)}s`, repeatCount: "indefinite" as const, keyTimes: kt };
            return (
              <g key={p.key}>
                <circle cx={x} cy={y} r={3} fill="none" stroke="#ef6a55" strokeWidth={2} opacity={0}>
                  <animate attributeName="r" values={`3;3;3;${22 * k + 6};${22 * k + 6}`} {...common} />
                  <animate attributeName="opacity" values="0;0;.95;0;0" {...common} />
                </circle>
                <circle cx={x} cy={y} r={7 * k + 3} fill="#fff" opacity={0}>
                  <animate attributeName="opacity" values="0;0;.9;0;0" {...common} />
                </circle>
                <text x={x} y={y - 14} textAnchor="middle" fontSize={11 * Math.max(0.85, k)} fontWeight={800} fill="#b2392b" stroke="#fff" strokeWidth={3} paintOrder="stroke" opacity={0} style={{ fontFamily: "var(--font-display)" }}>
                  +1 lot
                  <animate attributeName="opacity" values="0;0;1;0;0" {...common} />
                  <animate attributeName="y" values={`${y - 12};${y - 12};${y - 14};${y - 30};${y - 30}`} {...common} />
                </text>
              </g>
            );
          }),
        )}
      </g>
    );
  }

  return (
    <g>
      {arcs.map((g) => {
        const { a, i, d } = g;
        const w = (1.4 + Math.min(a.lots, 14) * 0.12) * Math.max(0.8, k);
        const on = hover === null || hover === i;
        const hot = hover === i;
        return (
          <g key={i} opacity={on ? 1 : 0.25} style={{ transition: "opacity .2s" }}>
            <path d={d} fill="none" stroke={`url(#${P(`arc${i}`)})`} strokeWidth={w * (hot ? 7 : 5)} strokeOpacity={hot ? 0.3 : 0.16} strokeLinecap="round" pointerEvents="none" />
            <path d={d} fill="none" stroke={`url(#${P(`arc${i}`)})`} strokeWidth={hot ? w * 1.5 : w} strokeLinecap="round" markerEnd={`url(#${P("arrow")})`} pointerEvents="none" />
            {!reduced &&
              packetsFor(a, i).map((p) => {
                const kh = p.k * (100 / (100 + LMAX));
                const common = { dur: `${p.T.toFixed(2)}s`, begin: `${p.begin.toFixed(2)}s`, repeatCount: "indefinite" as const };
                return (
                  <g key={p.key} pointerEvents="none">
                    {/* trail: two lagging dots on the same motion path (cheap, no dash/gradient repaint) */}
                    {[0.16, 0.08].map((lag, j) => (
                      <circle key={lag} r={(1.4 + j * 0.6) * k + 0.4} fill="#b9a2f7" opacity={0}>
                        <animateMotion path={d} keyPoints="0;1;1" keyTimes={`0;${f3(kh)};1`} calcMode="linear" dur={common.dur} begin={`${(p.begin + lag).toFixed(2)}s`} repeatCount="indefinite" />
                        <animate attributeName="opacity" values={`0;${0.35 + j * 0.25};${0.35 + j * 0.25};0;0`} keyTimes={`0;0.02;${f3(kh)};${f3(Math.min(0.999, kh + 0.01))};1`} dur={common.dur} begin={`${(p.begin + lag).toFixed(2)}s`} repeatCount="indefinite" />
                      </circle>
                    ))}
                    <circle r={4.5 * k + 1} fill="#fff" opacity={0}>
                      <animateMotion path={d} keyPoints="0;1;1" keyTimes={`0;${f3(kh)};1`} calcMode="linear" {...common} />
                      <animate attributeName="opacity" values="0;.85;.85;0;0" keyTimes={`0;0.02;${f3(kh)};${f3(Math.min(0.999, kh + 0.01))};1`} {...common} />
                    </circle>
                    <circle r={2.1 * k + 0.6} fill="#fff" opacity={0}>
                      <animateMotion path={d} keyPoints="0;1;1" keyTimes={`0;${f3(kh)};1`} calcMode="linear" {...common} />
                      <animate attributeName="opacity" values="0;1;1;0;0" keyTimes={`0;0.02;${f3(kh)};${f3(Math.min(0.999, kh + 0.01))};1`} {...common} />
                    </circle>
                  </g>
                );
              })}
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              className="cursor-pointer"
              pointerEvents="stroke"
              onMouseMove={(e) => onHover?.(e, g)}
              onMouseLeave={onLeave}
              onClick={() => onOpen?.(g)}
            />
          </g>
        );
      })}
    </g>
  );
}
