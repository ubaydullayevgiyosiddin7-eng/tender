import { useEffect, useId, useMemo, useState, type MouseEvent as RMouseEvent } from "react";
import { useNavigate } from "react-router";
import { geoContains, geoMercator, geoPath, type GeoStream, type GeoStreamWrapper } from "d3-geo";
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { Arc, RegionStat } from "../types";
import { mapColor, wallColor } from "../lib/risk";
import { regionMeta } from "../lib/regions";
import { fmtInt, fmtPct } from "../lib/format";
import { useElementWidth, useReducedMotion } from "../lib/useAsync";
import { MapFlows } from "./MapFlows";
import { tr } from "../lib/i18n";

type RegionFeature = Feature<Polygon | MultiPolygon, { iso: string }>;
type FC = FeatureCollection<Polygon | MultiPolygon, { iso: string }>;

/* Geo boundaries: geoBoundaries gbOpen UZB ADM1 (simplified), © OpenStreetMap contributors, ODbL 1.0 */
let geoPromise: Promise<FC> | null = null;
function loadGeo(): Promise<FC> {
  if (!geoPromise) {
    geoPromise = fetch("/geo/uzb-adm1.json")
      .then((r) => {
        if (!r.ok) throw new Error(`geo ${r.status}`);
        return r.json() as Promise<FC>;
      })
      .catch((e) => {
        geoPromise = null;
        throw e;
      });
  }
  return geoPromise;
}

/** Hand-placed label/dot anchors [lon, lat] — centroids of multipart regions land in odd places. */
const ANCHOR: Record<string, [number, number]> = {
  "UZ-QR": [59.3, 43.2],
  "UZ-XO": [60.75, 41.45],
  "UZ-NW": [64.1, 41.75],
  "UZ-BU": [63.75, 40.05],
  "UZ-SA": [66.15, 39.72],
  "UZ-QA": [65.85, 38.75],
  "UZ-SU": [67.55, 37.95],
  "UZ-JI": [67.95, 40.32],
  "UZ-SI": [68.62, 40.5],
  "UZ-TO": [70.1, 41.72],
  "UZ-TK": [69.27, 41.31],
  "UZ-NG": [71.2, 41.3],
  "UZ-AN": [72.45, 40.78],
  "UZ-FA": [71.62, 40.36],
};

const SQUASH = 0.8;
/** Small regions whose labels collide on narrow screens (tap shows the tooltip instead). */
const COMPACT_HIDE = new Set(["UZ-SI", "UZ-NG", "UZ-AN", "UZ-TO"]);
/** Small regions: name only, no permanent badge (details in the tooltip). */
const SMALL = new Set(["UZ-SI", "UZ-TO", "UZ-NG", "UZ-AN", "UZ-FA", "UZ-XO"]); // flattens latitude for a gentle "tilted relief" perspective

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bboxOf(f: RegionFeature): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys)
    for (const [x, y] of poly[0]) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  return [x0, y0, x1, y1];
}

interface Tip {
  x: number;
  y: number;
  code: string;
  kind: "region" | "arc";
  arc?: Arc;
}

export function UzMap({ regions, arcs, onSelect, selected }: { regions: RegionStat[]; arcs: Arc[]; onSelect?: (code: string) => void; selected?: string | null }) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [geo, setGeo] = useState<FC | null>(null);
  const [geoErr, setGeoErr] = useState(false);
  const [hover, setHover] = useState<Tip | null>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let onScreen = true;
    const apply = () => {
      const stop = !onScreen || document.hidden;
      setPaused(stop);
      const svg = el.querySelector<SVGSVGElement>("svg[data-map-anim]");
      if (svg && "pauseAnimations" in svg) (stop ? svg.pauseAnimations() : svg.unpauseAnimations());
    };
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      apply();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", apply);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", apply);
    };
  }, [wrapRef]);
  const reduced = useReducedMotion();
  const nav = useNavigate();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");

  useEffect(() => {
    let alive = true;
    loadGeo()
      .then((g) => alive && setGeo(g))
      .catch(() => alive && setGeoErr(true));
    return () => {
      alive = false;
    };
  }, []);

  const byCode = useMemo(() => new Map(regions.map((r) => [r.code, r])), [regions]);
  const [minS, maxS] = useMemo(() => {
    const v = regions.map((r) => r.low_comp_share);
    return v.length ? [Math.min(...v), Math.max(...v)] : [0, 1];
  }, [regions]);
  const tOf = (code: string) => {
    const r = byCode.get(code);
    return r ? Math.pow((r.low_comp_share - minS) / (maxS - minS || 1), 1.35) : -1;
  };
  const maxRisky = useMemo(() => Math.max(1, ...regions.map((r) => r.risky_count)), [regions]);

  const compact = width > 0 && width < 620;
  const height = Math.round(Math.max(260, Math.min(width * (compact ? 0.95 : 0.555), 610)));
  const depth = compact ? 6 : 11;
  const k = Math.max(0.62, Math.min(1.12, width / 1000));

  // Projection: Mercator fitted to the box, then latitude squashed.
  const geom = useMemo(() => {
    if (!geo || !width) return null;
    const padX = compact ? 8 : 24;
    const padTop = compact ? 16 : 34;
    const padBottom = depth + (compact ? 10 : 22);
    const merc = geoMercator().fitExtent(
      [
        [padX, padTop / SQUASH],
        [width - padX, (height - padBottom) / SQUASH],
      ],
      geo,
    );
    const tilted: GeoStreamWrapper = {
      stream: (out: GeoStream) =>
        merc.stream({
          point: (x: number, y: number) => out.point(x, y * SQUASH),
          lineStart: () => out.lineStart(),
          lineEnd: () => out.lineEnd(),
          polygonStart: () => out.polygonStart(),
          polygonEnd: () => out.polygonEnd(),
          sphere: () => out.sphere?.(),
        }),
    };
    const path = geoPath(tilted);
    const project = (ll: [number, number]): [number, number] => {
      const p = merc(ll) ?? [0, 0];
      return [p[0], p[1] * SQUASH];
    };
    const feats = (geo.features as RegionFeature[]).map((f) => ({
      code: f.properties.iso,
      d: path(f) ?? "",
      anchor: project(ANCHOR[f.properties.iso] ?? (merc.invert?.(path.centroid(f)) as [number, number])),
    }));
    return { feats, project };
  }, [geo, width, height, compact, depth]);

  // Sparkles: seeded random points inside each region (in lon/lat; independent of size).
  const sparklesLL = useMemo(() => {
    if (!geo) return [];
    const out: { ll: [number, number]; r: number; delay: number; code: string }[] = [];
    (geo.features as RegionFeature[]).forEach((f, fi) => {
      const stat = byCode.get(f.properties.iso);
      if (!stat) return;
      const n = Math.min(14, Math.round(stat.risky_count / 3));
      const rnd = mulberry32(1000 + fi * 97);
      const [x0, y0, x1, y1] = bboxOf(f);
      let tries = 0;
      let made = 0;
      while (made < n && tries < 400) {
        tries++;
        const ll: [number, number] = [x0 + rnd() * (x1 - x0), y0 + rnd() * (y1 - y0)];
        if (geoContains(f, ll)) {
          out.push({ ll, r: 0.9 + rnd() * 1.4, delay: rnd() * 3.2, code: f.properties.iso });
          made++;
        }
      }
    });
    return out;
  }, [geo, byCode]);

  const MAX_ARCS = 6;
  const shownArcs = useMemo(() => [...arcs].sort((a, b) => b.lots - a.lots || b.amount_som - a.amount_som).slice(0, MAX_ARCS), [arcs]);
  const arcGeom = useMemo(() => {
    if (!geom) return [];
    return shownArcs
      .map((a, i) => {
        const pa = geom.project(ANCHOR[a.from] ?? [0, 0]);
        const pb = geom.project(ANCHOR[a.to] ?? [0, 0]);
        if (!ANCHOR[a.from] || !ANCHOR[a.to]) return null;
        const dx = pb[0] - pa[0];
        const dy = pb[1] - pa[1];
        const dist = Math.hypot(dx, dy);
        let nx = -dy / (dist || 1);
        let ny = dx / (dist || 1);
        if (ny > 0) {
          nx = -nx;
          ny = -ny;
        }
        const bend = Math.min(dist * 0.42, 190 * k);
        const c: [number, number] = [(pa[0] + pb[0]) / 2 + nx * bend, (pa[1] + pb[1]) / 2 + ny * bend];
        const d = `M${pa[0].toFixed(1)},${pa[1].toFixed(1)} Q${c[0].toFixed(1)},${c[1].toFixed(1)} ${pb[0].toFixed(1)},${pb[1].toFixed(1)}`;
        return { a, i, pa, pb, c, d, dist };
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
  }, [shownArcs, geom, k]);

  const go = (code: string) => (onSelect ? onSelect(code) : nav(`/navbat?region=${encodeURIComponent(code)}`));
  const top5 = useMemo(() => new Set([...regions].sort((a, b) => b.risky_count - a.risky_count).slice(0, 5).map((r) => r.code)), [regions]);

  const tipFromEvent = (e: RMouseEvent, code: string, kind: Tip["kind"], arc?: Arc) => {
    const box = (e.currentTarget as Element).closest("[data-map-wrap]")?.getBoundingClientRect();
    if (!box) return;
    setHover({ x: e.clientX - box.left, y: e.clientY - box.top, code, kind, arc });
  };

  const hoveredFeat = geom?.feats.find((f) => f.code === (hover?.kind === "region" ? hover.code : selected));
  const hoverArc = hover?.kind === "arc" ? arcGeom.find((g) => g.a === hover.arc)?.i ?? null : null;
  const hottest = useMemo(() => [...regions].sort((x, y) => y.low_comp_share - x.low_comp_share)[0], [regions]);
  const hotFeat = hottest ? geom?.feats.find((f) => f.code === hottest.code) : undefined;
  const P = (s: string) => `${uid}-${s}`;
  // re-apply SMIL pause once the SVG exists (geometry loads asynchronously)
  useEffect(() => {
    const svg = wrapRef.current?.querySelector<SVGSVGElement>("svg[data-map-anim]");
    if (svg && "pauseAnimations" in svg) (paused ? svg.pauseAnimations() : svg.unpauseAnimations());
  }, [paused, geom, wrapRef]);

  return (
    <div ref={wrapRef} data-map-wrap className={`relative w-full select-none${paused ? " anim-paused" : ""}`} style={{ height: width ? height : 420 }}>
      {!geom && !geoErr && <div className="skeleton absolute inset-6 rounded-[40px] opacity-70" aria-label={tr("Xarita yuklanmoqda")} />}
      {geoErr && (
        <div className="absolute inset-0 grid place-items-center text-sm text-muted" role="alert">
          Xarita chegaralarini yuklab bo‘lmadi.{" "}
          <button className="ml-1 font-semibold text-primary underline" onClick={() => location.reload()}>
            {tr("Qayta yuklash")}
          </button>
        </div>
      )}
      {geom && (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label="O‘zbekiston viloyatlari xaritasi: rang — past raqobatli savdolar ulushi, nuqtalar — kuzatuvdagi lotlar, yoylar — bir necha viloyatda yutgan shubhali guruhlar"
          className="fade-up block overflow-visible"
          style={{ position: "absolute", inset: 0, willChange: "transform" }}
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            {geom.feats.map((f) => (
              <path key={f.code} id={P(f.code)} d={f.d} />
            ))}
            <clipPath id={P("land")}>
              {geom.feats.map((f) => (
                <use key={f.code} href={`#${P(f.code)}`} />
              ))}
            </clipPath>
            <linearGradient id={P("sheen")} x1="0" y1="0" x2="0.35" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity=".55" />
              <stop offset=".45" stopColor="#fff" stopOpacity=".12" />
              <stop offset="1" stopColor="#2a3f7a" stopOpacity=".08" />
            </linearGradient>
            <radialGradient id={P("spark")}>
              <stop offset="0" stopColor="#fff" stopOpacity="1" />
              <stop offset=".35" stopColor="#fffbe8" stopOpacity=".85" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </radialGradient>
            <filter id={P("shadow")} x="-10%" y="-10%" width="120%" height="140%">
              <feGaussianBlur stdDeviation={compact ? 6 : 14} />
            </filter>
            <filter id={P("halo")} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation={compact ? 8 : 22} />
            </filter>
            <filter id={P("glow")} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="3" />
            </filter>
            <filter id={P("lift")} x="-20%" y="-20%" width="140%" height="150%">
              <feDropShadow dx="0" dy="6" stdDeviation="7" floodColor="#1d2f6b" floodOpacity=".28" />
            </filter>
            <marker id={P("arrow")} viewBox="0 0 10 10" refX="9" refY="5" markerWidth={10 * Math.max(0.8, k)} markerHeight={10 * Math.max(0.8, k)} markerUnits="userSpaceOnUse" orient="auto">
              <path d="M0,1 L10,5 L0,9 L2.6,5 Z" fill="#ef6a55" />
            </marker>
            <radialGradient id={P("base")} cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#ffffff" stopOpacity=".95" />
              <stop offset=".55" stopColor="#e9f0ff" stopOpacity=".55" />
              <stop offset="1" stopColor="#e9f0ff" stopOpacity="0" />
            </radialGradient>
            {arcGeom.map(({ i, pa, pb }) => (
              <linearGradient key={i} id={P(`arc${i}`)} gradientUnits="userSpaceOnUse" x1={pa[0]} y1={pa[1]} x2={pb[0]} y2={pb[1]}>
                <stop offset="0" stopColor="#4d86ff" />
                <stop offset=".55" stopColor="#9b7cf4" />
                <stop offset="1" stopColor="#ef6a55" />
              </linearGradient>
            ))}
          </defs>

          {/* glass base under the relief */}
          <ellipse cx={width / 2} cy={height * 0.6} rx={width * 0.5} ry={height * 0.42} fill={`url(#${P("base")})`} pointerEvents="none" />

          {/* warm halo under the hottest regions */}
          <g filter={`url(#${P("halo")})`} opacity=".55" pointerEvents="none">
            {geom.feats.map((f) => {
              const t = tOf(f.code);
              return t > 0.6 ? <use key={f.code} href={`#${P(f.code)}`} fill={mapColor(t)} transform={`translate(0 ${depth})`} /> : null;
            })}
          </g>

          {/* soft floor shadow */}
          <g transform={`translate(0 ${depth + (compact ? 6 : 16)})`} opacity=".42" filter={`url(#${P("shadow")})`}>
            {geom.feats.map((f) => (
              <use key={f.code} href={`#${P(f.code)}`} fill="#6d83c4" />
            ))}
          </g>

          {/* extruded side walls */}
          {Array.from({ length: depth }, (_, li) => depth - li).map((dy) => (
            <g key={dy} transform={`translate(0 ${dy})`}>
              {geom.feats.map((f) => {
                const t = tOf(f.code);
                return <use key={f.code} href={`#${P(f.code)}`} fill={t < 0 ? "#b9c6dc" : wallColor(t)} />;
              })}
            </g>
          ))}
          <g transform="translate(0 1)" opacity=".5">
            {geom.feats.map((f) => (
              <use key={f.code} href={`#${P(f.code)}`} fill="none" stroke="#fff" strokeWidth="1" />
            ))}
          </g>

          {/* top faces (interactive) */}
          <g>
            {geom.feats.map((f) => {
              const t = tOf(f.code);
              const stat = byCode.get(f.code);
              const meta = regionMeta(f.code);
              const label = stat
                ? `${meta?.full ?? stat.name}: ${fmtInt(stat.deals)} ta savdo, past raqobat ${fmtPct(stat.low_comp_share)}, navbatda ${stat.queue_count} ta. Navbatni ochish`
                : meta?.full ?? f.code;
              return (
                <use
                  key={f.code}
                  href={`#${P(f.code)}`}
                  className="map-region"
                  fill={t < 0 ? "#dfe6f2" : mapColor(t)}
                  stroke="#fff"
                  strokeOpacity=".95"
                  strokeWidth={compact ? 0.9 : 1.4}
                  strokeLinejoin="round"
                  tabIndex={0}
                  role="link"
                  aria-label={label}
                  onMouseMove={(e) => tipFromEvent(e, f.code, "region")}
                  onClick={() => go(f.code)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      go(f.code);
                    }
                  }}
                  onFocus={() => setHover({ x: f.anchor[0], y: f.anchor[1], code: f.code, kind: "region" })}
                  onBlur={() => setHover(null)}
                />
              );
            })}
          </g>

          {/* glass sheen */}
          <rect x="0" y="0" width={width} height={height} fill={`url(#${P("sheen")})`} clipPath={`url(#${P("land")})`} pointerEvents="none" />

          {/* hovered region lifted */}
          {hoveredFeat && (
            <g pointerEvents="none" transform="translate(0 -4)" filter={`url(#${P("lift")})`}>
              <use
                href={`#${P(hoveredFeat.code)}`}
                fill={tOf(hoveredFeat.code) < 0 ? "#e8eef8" : mapColor(tOf(hoveredFeat.code))}
                stroke="#fff"
                strokeWidth="2.4"
              />
              <use href={`#${P(hoveredFeat.code)}`} fill="#fff" fillOpacity=".16" />
            </g>
          )}

        </svg>
      )}

      {/* animated overlay: sparkles, flows, pulses (separate layer so the relief is never repainted per frame) */}
      {geom && (
        <svg data-map-anim width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="block overflow-visible" style={{ position: "absolute", inset: 0, willChange: "transform" }} pointerEvents="none">
          {/* sparkles: individual watched lots */}
          <g pointerEvents="none">
            {sparklesLL.map((s, i) => {
              const [x, y] = geom.project(s.ll);
              const r = s.r * k * 1.25;
              return (
                <g key={i} className={reduced ? undefined : "map-twinkle"} style={{ animationDelay: `${s.delay}s` }}>
                  <circle cx={x} cy={y} r={r * 3.2} fill={`url(#${P("spark")})`} opacity=".7" />
                  <circle cx={x} cy={y} r={r * 0.75} fill="#fff" />
                </g>
              );
            })}
          </g>

          {/* flows: same suspicious group winning in several regions (source -> target) */}
          <MapFlows
            arcs={arcGeom}
            layer="arcs"
            reduced={reduced}
            k={k}
            P={P}
            hover={hoverArc}
            onHover={(e, g) => tipFromEvent(e, g.a.from, "arc", g.a)}
            onLeave={() => setHover(null)}
            onOpen={(g) => nav(`/guruh/${encodeURIComponent(g.a.group_id)}`)}
          />

          {/* pulsing dots: risky lots per region */}
          <g pointerEvents="none">
            {geom.feats.map((f) => {
              const stat = byCode.get(f.code);
              if (!stat || stat.risky_count <= 0 || f.code === "UZ-TK") return null;
              const t = tOf(f.code);
              const r = (2.6 + Math.sqrt(stat.risky_count / maxRisky) * 5.2) * k;
              const color = t > 0.62 ? "#ef5d4c" : t > 0.35 ? "#f2a33a" : "#2fb3a6";
              const [x, y] = f.anchor;
              return (
                <g key={f.code}>
                  <circle cx={x} cy={y} r={r * 1.1} fill="none" stroke={color} strokeWidth="1.6" className="map-pulse" style={{ animationDelay: `${(t * 2.2).toFixed(2)}s` }} />
                  <circle cx={x} cy={y} r={r * 2.6} fill={`url(#${P(`dg${f.code}`)})`} />
                  <defs>
                    <radialGradient id={P(`dg${f.code}`)}>
                      <stop offset="0" stopColor={color} stopOpacity=".35" />
                      <stop offset="1" stopColor={color} stopOpacity="0" />
                    </radialGradient>
                  </defs>
                  <circle cx={x} cy={y} r={r} fill={color} stroke="#fff" strokeWidth={1.8} />
                  <circle cx={x - r * 0.28} cy={y - r * 0.3} r={r * 0.36} fill="#fff" opacity=".75" />
                </g>
              );
            })}
          </g>

          <MapFlows arcs={arcGeom} layer="impacts" reduced={reduced} k={k} P={P} hover={hoverArc} />

        </svg>
      )}

      {/* static top layer: labels + Toshkent shahri callout */}
      {geom && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="block overflow-visible" style={{ position: "absolute", inset: 0, willChange: "transform" }} pointerEvents="none">
          {/* labels */}
          <g pointerEvents="none">
            {geom.feats.map((f) => {
              if (f.code === "UZ-TK") return null;
              if (compact && COMPACT_HIDE.has(f.code)) return null;
              if (!compact && (f.code === "UZ-TO" || f.code === "UZ-SI")) return null; // small: hover tooltip only
              const small = SMALL.has(f.code);
              const stat = byCode.get(f.code);
              const meta = regionMeta(f.code);
              const name = meta?.short ?? f.code;
              const [x, y] = f.anchor;
              const fs = (compact ? 10 : 14) * (compact ? 1 : k);
              const ly = y - (compact ? 9 : 14) * k - 2;
              const count = stat?.risky_count;
              const pillText = count !== undefined ? tr("kuzatuvda {n}", { n: count }) : "";
              const pillW = (pillText.length * 6.3 + 14) * k;
              const pillH = (compact ? 13 : 17) * (compact ? 1 : k);
              return (
                <g key={f.code}>
                  <text
                    x={x}
                    y={ly}
                    textAnchor="middle"
                    fontSize={fs}
                    fontWeight={700}
                    fill="#13234b"
                    stroke="#fff"
                    strokeWidth={3.2}
                    strokeOpacity=".85"
                    paintOrder="stroke"
                    style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.01em" }}
                  >
                    {name}
                  </text>
                  {count !== undefined && !compact && !small && (top5.has(f.code) || hover?.code === f.code || selected === f.code) && (
                    <g transform={`translate(${x} ${y + 12 * k + pillH / 2})`}>
                      <rect x={-pillW / 2} y={-pillH / 2} width={pillW} height={pillH} rx={pillH / 2} fill="#fff" fillOpacity=".88" stroke="#fff" />
                      <text y={4 * k} textAnchor="middle" fontSize={11 * k} fontWeight={700} fill="#13234b" style={{ fontFamily: "var(--font-display)" }}>
                        {pillText}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Toshkent shahri: tiny polygon → marker + callout */}
          {(() => {
            const f = geom.feats.find((x) => x.code === "UZ-TK");
            if (!f) return null;
            const stat = byCode.get("UZ-TK");
            const [x, y] = f.anchor;
            const bx = x - (compact ? 22 : 46) * k;
            const by = y - (compact ? 36 : 74) * k;
            const w = (compact ? 78 : 126) * (compact ? 1 : k);
            const h = (compact ? 22 : 40) * (compact ? 1 : k);
            return (
              <g
                className="cursor-pointer"
                pointerEvents="all"
                onMouseMove={(e) => tipFromEvent(e, "UZ-TK", "region")}
                onClick={() => go("UZ-TK")}
              >
                <line x1={x} y1={y} x2={bx} y2={by + h / 2} stroke="#13234b" strokeWidth="1.3" strokeOpacity=".7" />
                {!reduced && <circle cx={x} cy={y} r={6 * k} fill="none" stroke="#2f6bff" strokeWidth="1.5" className="map-pulse" />}
                <circle cx={x} cy={y} r={4.2 * k + 0.8} fill="#2f6bff" stroke="#fff" strokeWidth="2" />
                <g transform={`translate(${bx - w / 2} ${by - h / 2})`}>
                  <rect width={w} height={h} rx={compact ? 7 : 12} fill="#fff" fillOpacity=".9" stroke="#fff" filter={`url(#${P("lift")})`} />
                  <text x={w / 2} y={compact ? 14.5 : 16 * k} textAnchor="middle" fontSize={(compact ? 9.5 : 12.5) * (compact ? 1 : k)} fontWeight={700} fill="#13234b" style={{ fontFamily: "var(--font-display)" }}>
                    {tr("Toshkent shahri")}
                  </text>
                  {!compact && stat && (
                    <text x={w / 2} y={32 * k} textAnchor="middle" fontSize={11.5 * k} fontWeight={700} fill="#4b5878" style={{ fontFamily: "var(--font-display)" }}>
                      {tr("kuzatuvda {n}", { n: stat.risky_count })}
                    </text>
                  )}
                </g>
              </g>
            );
          })()}
        </svg>
      )}

      {/* permanent glass callout: hottest region */}
      {geom && hottest && hotFeat && !hover && !selected && !compact && (
        <div
          className="glass-strong pointer-events-none absolute z-10 w-[210px] px-4 py-3 text-[14px] leading-relaxed text-ink"
          style={{ left: Math.min(hotFeat.anchor[0] + 34 * k, width - 220), top: Math.min(hotFeat.anchor[1] + 26 * k, height - 120) }}
          aria-hidden
        >
          <div className="font-display text-[15.5px] font-bold">{regionMeta(hottest.code)?.full ?? hottest.name}</div>
          <div>
            {fmtInt(hottest.deals)} {tr("ta savdo")}
          </div>
          <div>
            {tr("past raqobat")} <b className="text-coral">{fmtPct(hottest.low_comp_share)}</b>
          </div>
          <div>
            {tr("navbatda")} <b>{hottest.queue_count} ta</b>
          </div>
        </div>
      )}

      {/* tooltip */}
      {hover && geom && <MapTooltip tip={hover} stat={byCode.get(hover.code)} width={width} height={height} />}
    </div>
  );
}

function MapTooltip({ tip, stat, width, height }: { tip: Tip; stat?: RegionStat; width: number; height: number }) {
  const top = Math.min(Math.max(8, tip.y + 14), Math.max(8, height - 120));
  if (tip.kind === "arc" && tip.arc) {
    const a = tip.arc;
    return (
      <div className="glass-strong pointer-events-none absolute z-20 max-w-[330px] px-4 py-2.5 text-[13.5px] leading-snug text-ink" style={{ left: Math.min(Math.max(8, tip.x + 18), Math.max(8, width - 338)), top }} role="tooltip">
        <b>Guruh {a.group_id}:</b> {regionMeta(a.from)?.short} ↔ {regionMeta(a.to)?.short} · {fmtInt(a.lots)} lot
        <div className="mt-0.5 text-[12.5px] text-muted">{tr("Bosing: guruhni ochish")}</div>
      </div>
    );
  }
  const meta = regionMeta(tip.code);
  return (
    <div className="glass-strong pointer-events-none absolute z-20 max-w-[300px] px-3.5 py-2.5 text-[13.5px] leading-snug text-ink" style={{ left: Math.min(Math.max(8, tip.x + 18), Math.max(8, width - 308)), top }} role="tooltip">
      <div className="font-display text-[15px] font-bold">{meta?.full ?? stat?.name ?? tip.code}</div>
      {stat ? (
        <div className="text-ink-2">
          {fmtInt(stat.deals)} {tr("ta savdo")} · {tr("past raqobat")} <b className="text-coral">{fmtPct(stat.low_comp_share)}</b> · {tr("navbatda")} <b>{stat.queue_count}</b>
        </div>
      ) : (
        <div className="text-muted">{tr("Ma’lumot yo‘q")}</div>
      )}
    </div>
  );
}

export function MapLegend({ regions }: { regions: RegionStat[]; arcCount?: number }) {
  if (!regions.length) return null;
  const v = regions.map((r) => r.low_comp_share);
  const min = Math.min(...v);
  const max = Math.max(...v);
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `${mapColor(Math.pow(t, 1.35))} ${t * 100}%`).join(",");
  return (
    <div className="flex items-center gap-x-4 overflow-hidden whitespace-nowrap text-[13px] font-medium text-ink-2">
      <span className="flex items-center gap-1.5">
        {tr("Past raqobat")}
        <span className="tabular font-semibold">{fmtPct(min)}</span>
        <span className="h-2.5 w-20 rounded-full border border-white shadow-sm" style={{ background: `linear-gradient(90deg, ${stops})` }} aria-hidden />
        <span className="tabular font-semibold">{fmtPct(max)}</span>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-2.5 rounded-full border-2 border-white bg-coral shadow" aria-hidden />
        {tr("kuzatuvda")}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-[3px] w-5 rounded-full bg-gradient-to-r from-[#4d86ff] to-[#ef6a55]" aria-hidden />
        {tr("guruh oqimi")}
      </span>
      <span className="hidden text-muted sm:inline">· {tr("viloyatni bosing")}</span>
    </div>
  );
}
