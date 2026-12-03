import { useMemo, type ReactNode } from "react";
import { getEda, NotReadyError } from "../api";
import { useAsync, useElementWidth } from "../lib/useAsync";
import type { Eda } from "../types";
import { fmtDec, fmtInt, fmtPct, monthShort, uz } from "../lib/format";
import { regionShort } from "../lib/regions";
import { tr } from "../lib/i18n";
import { cx, EmptyState, ErrorState, GlassCard, SkeletonRows } from "../components/ui";
import { IconChart, IconCycle, IconInfo, IconLink } from "../components/Icons";
import { useRole } from "../context/RoleContext";

/* ---------------- defensive readers for /api/eda ---------------- */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
function pick(o: Obj | undefined, ...keys: string[]): unknown {
  if (!o) return undefined;
  for (const k of keys) if (o[k] !== undefined) return o[k];
  return undefined;
}
/** Section may be an array, or an object holding the array under a common key. */
function rows(sec: unknown, ...keys: string[]): Obj[] {
  if (Array.isArray(sec)) return sec.filter(isObj);
  if (isObj(sec)) {
    for (const k of [...keys, "items", "points", "data", "rows", "bins", "months"]) {
      const v = sec[k];
      if (Array.isArray(v)) return v.filter(isObj);
    }
  }
  return [];
}
const takeaway = (sec: unknown) => (isObj(sec) ? str(pick(sec, "takeaway_uz", "takeaway", "insight", "text")) : null);
const asShare = (v: number | null) => (v === null ? null : v > 1.0001 ? v / 100 : v);

/* ---------------- small SVG charts ---------------- */
function LineChart({ pts, xLabel, yFmt }: { pts: { x: number; y: number; label?: string }[]; xLabel: string; yFmt: (v: number) => string }) {
  const [ref, w] = useElementWidth<HTMLDivElement>();
  const H = 200;
  const padL = 46;
  const padB = 30;
  const padT = 12;
  const padR = 12;
  const xs = pts.map((p) => p.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const maxY = Math.max(0.0001, ...pts.map((p) => p.y)) * 1.12;
  const x = (v: number) => padL + ((v - minX) / (maxX - minX || 1)) * (w - padL - padR);
  const y = (v: number) => padT + (1 - v / maxY) * (H - padT - padB);
  return (
    <div ref={ref} className="w-full">
      {w > 0 && (
        <svg width={w} height={H} className="block overflow-visible" role="img" aria-label={xLabel}>
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line x1={padL} x2={w - padR} y1={y(maxY * t)} y2={y(maxY * t)} stroke="#dfe6f3" strokeDasharray={t ? "3 4" : undefined} />
              <text x={padL - 8} y={y(maxY * t) + 4} textAnchor="end" fontSize="12" fill="#4b5878">
                {yFmt(maxY * t)}
              </text>
            </g>
          ))}
          <polyline points={pts.map((p) => `${x(p.x)},${y(p.y)}`).join(" ")} fill="none" stroke="#2f6bff" strokeWidth="2.4" strokeLinejoin="round" />
          {pts.map((p) => (
            <g key={p.x}>
              <circle cx={x(p.x)} cy={y(p.y)} r="4" fill="#fff" stroke="#2f6bff" strokeWidth="2" />
              <text x={x(p.x)} y={H - 10} textAnchor="middle" fontSize="12" fill="#2b3a63">
                {p.label ?? p.x}
              </text>
            </g>
          ))}
          <text x={w - padR} y={H + 8} textAnchor="end" fontSize="11.5" fill="#4b5878">
            {xLabel}
          </text>
        </svg>
      )}
    </div>
  );
}

function HBars({ items, fmt, max: maxIn }: { items: { label: string; value: number; sub?: string }[]; fmt: (v: number) => string; max?: number }) {
  const max = maxIn ?? Math.max(0.0001, ...items.map((i) => i.value));
  return (
    <ul className="flex flex-col gap-2">
      {items.map((i) => (
        <li key={i.label} className="grid grid-cols-[minmax(0,9rem)_1fr_3.6rem] items-center gap-3 text-[13.5px]">
          <span className="truncate text-ink-2" title={i.label} lang="uz">
            {i.label}
          </span>
          <span className="h-2.5 overflow-hidden rounded-full bg-[#e3eaf6]">
            <span className="block h-full rounded-full bg-gradient-to-r from-[#86d8d3] via-[#f2d97c] to-[#f1695a]" style={{ width: `${(i.value / max) * 100}%` }} />
          </span>
          <span className="text-right font-bold tabular text-ink">{fmt(i.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function Histogram({ bins, threshold, fmtX }: { bins: { from: number; to: number; count: number }[]; threshold: number | null; fmtX: (v: number) => string }) {
  const [ref, w] = useElementWidth<HTMLDivElement>();
  const H = 190;
  const padB = 28;
  const padT = 18;
  const lo = Math.min(...bins.map((b) => b.from));
  const hi = Math.max(...bins.map((b) => b.to));
  const max = Math.max(1, ...bins.map((b) => b.count));
  const x = (v: number) => 8 + ((v - lo) / (hi - lo || 1)) * (w - 16);
  return (
    <div ref={ref} className="w-full">
      {w > 0 && (
        <svg width={w} height={H} className="block overflow-visible" role="img" aria-label="Taqsimot">
          {bins.map((b, i) => {
            const bx = x(b.from);
            const bw = Math.max(1, x(b.to) - bx - 1.5);
            const bh = (b.count / max) * (H - padT - padB);
            const below = threshold !== null && b.to <= threshold;
            return <rect key={i} x={bx} y={H - padB - bh} width={bw} height={bh} rx={2} fill={below ? "#f2a33a" : "#8fb0ff"} opacity={0.9} />;
          })}
          {threshold !== null && threshold >= lo && threshold <= hi && (
            <g>
              <line x1={x(threshold)} x2={x(threshold)} y1={4} y2={H - padB + 4} stroke="#13234b" strokeWidth="2" strokeDasharray="4 3" />
              <text x={x(threshold) + 5} y={14} fontSize="12" fontWeight={700} fill="#13234b">
                {tr("chegara")} {fmtX(threshold)}
              </text>
            </g>
          )}
          <text x={8} y={H - 8} fontSize="12" fill="#4b5878">
            {fmtX(lo)}
          </text>
          <text x={w - 8} y={H - 8} textAnchor="end" fontSize="12" fill="#4b5878">
            {fmtX(hi)}
          </text>
        </svg>
      )}
    </div>
  );
}

function MonthBars({ items, fmt }: { items: { month: string; value: number }[]; fmt: (v: number) => string }) {
  const [ref, w] = useElementWidth<HTMLDivElement>();
  const H = 190;
  const padB = 26;
  const padT = 20;
  const max = Math.max(0.0001, ...items.map((i) => i.value));
  const bw = w / Math.max(1, items.length);
  return (
    <div ref={ref} className="w-full">
      {w > 0 && (
        <svg width={w} height={H} className="block overflow-visible" role="img" aria-label="Oylar bo'yicha">
          {items.map((it, i) => {
            const dec = it.month.slice(5, 7) === "12" || /dek|дек/i.test(it.month);
            const h = (it.value / max) * (H - padT - padB);
            return (
              <g key={i}>
                <rect x={i * bw + bw * 0.18} y={H - padB - h} width={bw * 0.64} height={h} rx={4} fill={dec ? "#ec5f4f" : "#8fb0ff"} />
                {dec && (
                  <text x={i * bw + bw / 2} y={H - padB - h - 6} textAnchor="middle" fontSize="12" fontWeight={800} fill="#b2392b">
                    {fmt(it.value)}
                  </text>
                )}
                <text x={i * bw + bw / 2} y={H - 8} textAnchor="middle" fontSize="11.5" fill="#2b3a63">
                  {/^\d{4}-\d{2}/.test(it.month) ? monthShort(it.month) : it.month}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function Kpis({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      {items.map((k) => (
        <div key={k.label} className="rounded-2xl border border-white bg-white/70 px-3 py-3">
          <div className="font-display text-[24px] font-extrabold leading-none text-ink tabular">{k.value}</div>
          <div className="mt-1 text-[13px] leading-snug text-ink-2" lang="uz">
            {k.label}
          </div>
        </div>
      ))}
    </div>
  );
}

function EdaCard({ title, icon, note, children, className, empty }: { title: string; icon: ReactNode; note: string | null; children: ReactNode; className?: string; empty: boolean }) {
  return (
    <GlassCard className={cx("flex min-w-0 flex-col p-5 sm:p-6", className)}>
      <div className="mb-3 flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-white bg-gradient-to-b from-white to-[#e4ecff] text-primary shadow-[0_8px_18px_-10px_rgba(31,90,224,0.45)]">{icon}</span>
        <h2 className="font-display text-[18px] font-bold leading-snug text-ink">{title}</h2>
      </div>
      {empty ? <p className="rounded-2xl border border-dashed border-[#c9d6ef] bg-white/40 px-4 py-6 text-center text-[13.5px] text-muted">{tr("Bu bo‘lim uchun ma’lumot hali yo‘q")}</p> : children}
      {note && !empty && (
        <p className="mt-3 flex gap-2 rounded-xl bg-[#eef3ff] px-3 py-2 text-[13.5px] font-medium leading-snug text-[#1d47b8]" lang="uz">
          <IconInfo size={16} className="mt-0.5 shrink-0" /> {uz(note)}
        </p>
      )}
    </GlassCard>
  );
}

/* ---------------- page ---------------- */
export default function TahlilPage() {
  const { role } = useRole();
  const { data, loading, error, reload } = useAsync(() => getEda(), []);
  if (role !== "inspector")
    return (
      <GlassCard className="mx-auto max-w-xl">
        <EmptyState title={tr("Bu bo‘lim faqat Qo‘mita inspektori uchun")} />
      </GlassCard>
    );
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-4">
        <span className="hidden size-14 shrink-0 place-items-center rounded-2xl bg-white/90 text-primary shadow-[0_8px_20px_-10px_rgba(25,45,110,0.4)] sm:grid">
          <IconChart size={28} />
        </span>
        <div>
          <h1 className="font-display text-[26px] font-extrabold tracking-[-0.02em] text-ink sm:text-[32px]">{tr("Ma’lumot tahlili")}</h1>
          <p className="text-[15.5px] text-ink-2">{tr("Davlat xaridlari ma’lumotlarining asosiy qonuniyatlari (EDA)")}</p>
        </div>
      </header>
      {loading && !data ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonRows key={i} n={1} h={280} />
          ))}
        </div>
      ) : error && !data ? (
        error instanceof NotReadyError ? (
          <GlassCard>
            <EmptyState title={tr("Tahlil ma’lumoti hali yo‘q")} hint={tr("Backend /api/eda endpointini qo‘shgach, grafiklar shu yerda paydo bo‘ladi.")} />
          </GlassCard>
        ) : (
          <GlassCard>
            <ErrorState message={error.message} onRetry={reload} />
          </GlassCard>
        )
      ) : data ? (
        <EdaGrid eda={data} />
      ) : null}
    </div>
  );
}

function EdaGrid({ eda }: { eda: Eda }) {
  const sec = (...k: string[]) => pick(eda as Obj, ...k);

  const comp = sec("competition_curve", "competition", "participants_drop");
  const compPts = useMemo(
    () =>
      rows(comp)
        .map((r) => ({ x: num(pick(r, "participants", "n_participants", "n", "x")), y: asShare(num(pick(r, "median_drop", "median_price_drop", "drop", "y"))) }))
        .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null)
        .sort((a, b) => a.x - b.x)
        .map((p) => ({ ...p, label: p.x >= 10 ? `${p.x}+` : String(p.x) })),
    [comp],
  );

  const byRegion = sec("low_comp_by_region", "low_competition_by_region", "regions");
  const regionItems = rows(byRegion)
    .map((r) => {
      const code = str(pick(r, "code", "region"));
      return { label: code && /^UZ-/.test(code) ? regionShort(code) : str(pick(r, "name", "region_name", "region")) ?? "—", value: asShare(num(pick(r, "share", "low_comp_share", "value"))) ?? 0 };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 14);

  const bySector = sec("low_comp_by_sector", "low_competition_by_sector", "sectors");
  const sectorItems = rows(bySector)
    .map((r) => ({ label: str(pick(r, "sector", "name", "label")) ?? "—", value: asShare(num(pick(r, "share", "low_comp_share", "value"))) ?? 0 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 12);

  const bhm = sec("bhm_bunching", "bunching", "bhm");
  const bhmObj = isObj(bhm) ? bhm : undefined;
  const bins = rows(bhm, "bins", "histogram")
    .map((b) => ({ from: num(pick(b, "from", "lo", "left", "x0")), to: num(pick(b, "to", "hi", "right", "x1")), count: num(pick(b, "count", "n", "lots")) }))
    .filter((b): b is { from: number; to: number; count: number } => b.from !== null && b.to !== null && b.count !== null);
  const threshold = num(pick(bhmObj, "threshold", "threshold_som", "limit"));
  const below = num(pick(bhmObj, "below", "below_count", "n_below"));
  const above = num(pick(bhmObj, "above", "above_count", "n_above"));
  const bhmScale = threshold !== null && threshold >= 1e6 ? 1e6 : 1;
  const fmtBhm = (v: number) => (bhmScale === 1e6 ? `${fmtDec(v / 1e6, v >= 1e8 ? 0 : 1)} mln` : fmtInt(v));

  const dec = sec("december", "december_effect", "monthly");
  const monthItems = rows(dec, "months")
    .map((r) => ({ month: str(pick(r, "month", "label", "m")) ?? "", value: num(pick(r, "share", "count", "lots", "amount", "value")) ?? 0 }))
    .filter((r) => r.month);
  const decIsShare = monthItems.every((m) => m.value <= 1);

  const refusal = sec("refusal_chains", "refusals", "refusal");
  const refusalKpis = isObj(refusal)
    ? (rows(refusal, "kpis", "tiles").length
        ? rows(refusal, "kpis", "tiles").map((k) => ({ label: str(pick(k, "label_uz", "label")) ?? "", value: typeof k.value === "number" ? fmtInt(k.value) : String(k.value ?? "") }))
        : Object.entries(refusal)
            .filter(([k, v]) => typeof v === "number" && !/takeaway/.test(k))
            .slice(0, 6)
            .map(([k, v]) => ({ label: KPI_LABEL[k] ?? k.replace(/_/g, " "), value: fmtInt(v as number) })))
    : [];

  const rot = sec("rotation", "bid_rotation");
  const rotCount = num(pick(isObj(rot) ? rot : undefined, "count", "n", "customers"));
  const rotExamples = rows(rot, "examples")
    .slice(0, 4)
    .map((e) => str(pick(e, "text", "text_uz")) ?? [str(pick(e, "customer")), Array.isArray(e.firms) ? (e.firms as string[]).join(" → ") : null].filter(Boolean).join(": "));

  const proto = sec("protocol_screen", "protocol", "cover_bids");
  const protoObj = isObj(proto) ? proto : undefined;
  const coverShare = asShare(num(pick(protoObj, "cover_share", "non_circular_cover_share", "share")));
  const protoN = num(pick(protoObj, "n", "lots", "protocols"));

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <EdaCard title={tr("Raqobat egri chizig‘i")} icon={<IconChart size={22} />} note={takeaway(comp)} empty={compPts.length < 2}>
        <LineChart pts={compPts} xLabel={tr("ishtirokchilar soni → narx pasayishi (median)")} yFmt={(v) => fmtPct(v, 0)} />
      </EdaCard>

      <EdaCard title={tr("25 000 BHM chegarasida to‘planish")} icon={<IconChart size={22} />} note={takeaway(bhm)} empty={bins.length < 2}>
        <Histogram bins={bins} threshold={threshold} fmtX={fmtBhm} />
        {(below !== null || above !== null) && (
          <div className="mt-2 flex flex-wrap gap-2 text-[13.5px]">
            {below !== null && (
              <span className="rounded-full bg-[#fff3dc] px-3 py-1 font-semibold text-[#8a5300]">
                {tr("chegaradan pastda")}: {fmtInt(below)}
              </span>
            )}
            {above !== null && (
              <span className="rounded-full bg-[#e7eeff] px-3 py-1 font-semibold text-[#1d47b8]">
                {tr("chegaradan yuqorida")}: {fmtInt(above)}
              </span>
            )}
          </div>
        )}
      </EdaCard>

      <EdaCard title={tr("Past raqobat: viloyatlar")} icon={<IconChart size={22} />} note={takeaway(byRegion)} empty={!regionItems.length}>
        <HBars items={regionItems} fmt={(v) => fmtPct(v)} />
      </EdaCard>

      <EdaCard title={tr("Past raqobat: sohalar")} icon={<IconChart size={22} />} note={takeaway(bySector)} empty={!sectorItems.length}>
        <HBars items={sectorItems} fmt={(v) => fmtPct(v)} />
      </EdaCard>

      <EdaCard title={tr("Dekabr effekti")} icon={<IconChart size={22} />} note={takeaway(dec)} empty={monthItems.length < 2}>
        <MonthBars items={monthItems} fmt={(v) => (decIsShare ? fmtPct(v, 0) : fmtInt(v))} />
      </EdaCard>

      <EdaCard title={tr("Bayonnoma skrini")} icon={<IconInfo size={22} />} note={takeaway(proto)} empty={coverShare === null}>
        <Kpis
          items={[
            { label: tr("aylanma bo‘lmagan bezak takliflar ulushi"), value: coverShare !== null ? fmtPct(coverShare) : "—" },
            ...(protoN !== null ? [{ label: tr("tekshirilgan bayonnomalar"), value: fmtInt(protoN) }] : []),
          ]}
        />
      </EdaCard>

      <EdaCard title={tr("Rad etish zanjirlari")} icon={<IconLink size={22} />} note={takeaway(refusal)} empty={!refusalKpis.length}>
        <Kpis items={refusalKpis} />
      </EdaCard>

      <EdaCard title={tr("Navbat bilan yutish")} icon={<IconCycle size={22} />} note={takeaway(rot)} empty={rotCount === null && !rotExamples.length}>
        {rotCount !== null && <Kpis items={[{ label: tr("buyurtmachilarda navbatma-navbat yutish"), value: fmtInt(rotCount) }]} />}
        {rotExamples.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1.5 text-[13.5px] text-ink-2" lang="uz">
            {rotExamples.map((e, i) => (
              <li key={i} className="rounded-xl bg-white/70 px-3 py-2">
                {uz(e)}
              </li>
            ))}
          </ul>
        )}
      </EdaCard>
    </div>
  );
}

const KPI_LABEL: Record<string, string> = {
  chains: "zanjirlar",
  pairs: "takroriy juftliklar",
  reciprocal: "ikki tomonlama",
  cycles: "yopiq halqalar",
  lots: "lotlar",
  firms: "firmalar",
  groups: "guruhlar",
};
