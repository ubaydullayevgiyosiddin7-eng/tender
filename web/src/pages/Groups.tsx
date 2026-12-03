import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useRole } from "../context/RoleContext";
import { getGroup, getGroups } from "../api";
import { useAsync } from "../lib/useAsync";
import type { GroupKind, GroupSummary } from "../types";
import { clean, fmtInt, fmtSom } from "../lib/format";
import { REGIONS, regionShort } from "../lib/regions";
import { Button, ButtonLink, cx, EmptyState, ErrorState, GlassCard, SkeletonRows } from "../components/ui";
import { IconArrowRight, IconBuilding, IconChart, IconChevronDown, IconCoins, IconCycle, IconLink, IconPin, IconUsers } from "../components/Icons";
import { KIND_LABEL } from "./Group";
import { tr } from "../lib/i18n";

interface Enriched {
  regions: string[];
  customer: string | null;
}
const cache = new Map<string, Enriched>();

/** GroupSummary has no regions (yet): enrich from GroupDetail, 6 at a time, cached for the session. */
function useEnriched(groups: GroupSummary[] | null) {
  const [map, setMap] = useState<Map<string, Enriched>>(() => new Map(cache));
  useEffect(() => {
    if (!groups) return;
    let alive = true;
    const todo = groups.filter((g) => !cache.has(g.group_id));
    groups.forEach((g) => g.regions && !cache.has(g.group_id) && cache.set(g.group_id, { regions: g.regions, customer: null }));
    const queue = todo.filter((g) => !cache.has(g.group_id));
    const worker = async () => {
      while (alive && queue.length) {
        const g = queue.shift()!;
        try {
          const d = await getGroup(g.group_id);
          const cs = Array.from(new Set(d.lots.map((l) => clean(l.customer)).filter(Boolean)));
          cache.set(g.group_id, { regions: d.regions, customer: cs.length === 1 ? cs[0] : null });
        } catch {
          cache.set(g.group_id, { regions: [], customer: null });
        }
        if (alive) setMap(new Map(cache));
      }
    };
    Promise.all(Array.from({ length: 6 }, worker));
    setMap(new Map(cache));
    return () => {
      alive = false;
    };
  }, [groups]);
  return map;
}

const AMOUNTS = [
  { id: "lt1b", label: "1 mlrd gacha", test: (n: number) => n < 1e9 },
  { id: "1b-5b", label: "1–5 mlrd", test: (n: number) => n >= 1e9 && n < 5e9 },
  { id: "gt5b", label: "5 mlrd dan ortiq", test: (n: number) => n >= 5e9 },
];

const KINDS: { kind: GroupKind; icon: typeof IconLink }[] = [
  { kind: "refusal", icon: IconLink },
  { kind: "always_loser", icon: IconUsers },
  { kind: "rotation", icon: IconCycle },
];

export default function GroupsPage() {
  const { role } = useRole();
  if (role !== "inspector")
    return (
      <GlassCard className="mx-auto mt-2 max-w-xl">
        <EmptyState title={tr("Bu bo‘lim faqat Qo‘mita inspektori uchun")} hint={tr("Komissiya a’zosi faqat o‘z lotidagi ochiq faktlarni ko‘radi.")} action={<ButtonLink to="/navbat">{tr("Lotlarimga o‘tish")}</ButtonLink>} />
      </GlassCard>
    );
  return <GroupsInspector />;
}

function GroupsInspector() {
  const [params, setParams] = useSearchParams();
  const kind = (params.get("tur") ?? "") as GroupKind | "";
  const region = params.get("viloyat") ?? "";
  const amount = params.get("summa") ?? "";
  const [shown, setShown] = useState(12);
  const { data, loading, error, reload } = useAsync(() => getGroups(), []);
  const enriched = useEnriched(data);

  const set = (k: string, v: string | null) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
    setShown(12);
  };

  const list = useMemo(() => {
    const amt = AMOUNTS.find((a) => a.id === amount);
    return [...(data ?? [])]
      .sort((a, b) => b.amount_som - a.amount_som)
      .filter((g) => !kind || g.kind === kind)
      .filter((g) => !amt || amt.test(g.amount_som))
      .filter((g) => !region || (enriched.get(g.group_id)?.regions ?? g.regions ?? []).includes(region));
  }, [data, kind, amount, region, enriched]);

  const byRegion = useMemo(() => {
    const c = new Map<string, number>();
    (data ?? []).forEach((g) => (enriched.get(g.group_id)?.regions ?? g.regions ?? []).forEach((r) => c.set(r, (c.get(r) ?? 0) + 1)));
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [data, enriched]);
  const loaded = data ? data.filter((g) => enriched.has(g.group_id)).length : 0;
  const maxR = Math.max(1, ...byRegion.map((r) => r[1]));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-4">
        <span className="hidden size-14 shrink-0 place-items-center rounded-2xl bg-white/90 text-primary shadow-[0_8px_20px_-10px_rgba(25,45,110,0.4)] sm:grid">
          <IconUsers size={28} />
        </span>
        <div>
          <h1 className="font-display text-[26px] font-extrabold tracking-[-0.02em] text-ink sm:text-[32px]">
            Tekshirishga arziydigan guruhlar{data && <> · {fmtInt(list.length)} ta</>}
          </h1>
          <p className="text-[15.5px] text-ink-2">{tr("Lotlarni bir-biriga uzatadigan yoki doim birga qatnashadigan firmalar")}</p>
        </div>
      </header>

      <GlassCard className="no-scrollbar flex items-center gap-2 overflow-x-auto p-3 sm:flex-wrap sm:p-4">
        <PillSelect label={tr("Viloyat")} icon={<IconPin size={16} />} value={region} onChange={(v) => set("viloyat", v)} options={REGIONS.map((r) => ({ value: r.code, label: r.short }))} />
        <PillSelect label={tr("Summa")} icon={<IconCoins size={16} />} value={amount} onChange={(v) => set("summa", v)} options={AMOUNTS.map((a) => ({ value: a.id, label: a.label }))} />
        <span className="mx-1 hidden h-8 w-px bg-[#d9e2f3] sm:block" aria-hidden />
        {KINDS.map(({ kind: k, icon: I }) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => set("tur", kind === k ? null : k)}
            className={cx(
              "inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-2xl border px-4 text-[14px] font-semibold transition-colors",
              kind === k ? "border-primary bg-primary text-white shadow-[0_8px_18px_-8px_rgba(31,91,240,0.7)]" : "border-white bg-white/75 text-ink-2 hover:bg-white",
            )}
          >
            <I size={17} /> {KIND_LABEL[k]}
          </button>
        ))}
      </GlassCard>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0">
          {loading && !data ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="skeleton h-[300px] !rounded-[22px]" />
              ))}
            </div>
          ) : error && !data ? (
            <GlassCard>
              <ErrorState message={error.message} onRetry={reload} />
            </GlassCard>
          ) : list.length === 0 ? (
            <GlassCard>
              <EmptyState
                title={tr("Bu filtrlar bo‘yicha guruh topilmadi")}
                action={
                  <Button variant="secondary" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                    {tr("Filtrlarni tozalash")}
                  </Button>
                }
              />
            </GlassCard>
          ) : (
            <>
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {list.slice(0, shown).map((g) => (
                  <GroupCard key={g.group_id} g={g} e={enriched.get(g.group_id)} />
                ))}
              </ul>
              {list.length > shown && (
                <div className="mt-4 flex justify-center">
                  <Button variant="secondary" className="h-11 min-w-[240px] rounded-full border !border-[#cfdcff] px-6 text-primary" onClick={() => setShown((s) => s + 12)}>
                    Yana ko‘rsatish ({fmtInt(list.length - shown)})
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        <aside className="lg:sticky lg:top-4 lg:self-start">
          <GlassCard className="p-5">
            <h2 className="flex items-center gap-2 font-display text-[18px] font-bold text-ink">
              <IconChart size={20} className="text-primary" /> {tr("Guruhlar viloyatlar bo‘yicha")}
            </h2>
            {data && loaded < data.length && <p className="mt-1 text-[12px] text-muted">yuklanmoqda: {loaded} / {data.length}</p>}
            {!data ? (
              <div className="mt-4">
                <SkeletonRows n={6} h={18} />
              </div>
            ) : byRegion.length === 0 ? (
              <p className="mt-3 text-[13px] text-muted">{tr("Viloyat ma’lumoti yo‘q.")}</p>
            ) : (
              <ul className="mt-4 flex flex-col gap-2.5">
                {byRegion.map(([code, n]) => (
                  <li key={code}>
                    <button type="button" onClick={() => set("viloyat", region === code ? null : code)} aria-pressed={region === code} className={cx("grid w-full grid-cols-[minmax(0,8.5rem)_1fr_2rem] items-center gap-3 rounded-lg px-1 py-0.5 text-left text-[13.5px] hover:bg-white/60", region === code && "bg-white/80")}>
                      <span className="truncate text-ink-2">{regionShort(code)}</span>
                      <span className="h-2.5 overflow-hidden rounded-full bg-[#e3eaf6]">
                        <span className="block h-full rounded-full bg-gradient-to-r from-[#6f9bff] to-[#1f5bf0]" style={{ width: `${(n / maxR) * 100}%` }} />
                      </span>
                      <span className="text-right font-bold text-ink tabular">{n}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>
        </aside>
      </div>
    </div>
  );
}

function PillSelect({ label, icon, value, onChange, options }: { label: string; icon: React.ReactNode; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="relative shrink-0">
      <span className="sr-only">{label}</span>
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-primary">{icon}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cx(
          "h-11 cursor-pointer appearance-none rounded-2xl border pl-10 pr-9 text-[14px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          value ? "border-primary/30 bg-primary-soft text-primary" : "border-white bg-white/75 text-ink-2 hover:bg-white",
        )}
      >
        <option value="">{label}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <IconChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
    </label>
  );
}

function MiniRing({ n }: { n: number }) {
  const k = Math.max(2, Math.min(n, 8));
  const W = 150;
  const H = 104;
  const cx = W / 2;
  const cy = H / 2;
  const R = k === 2 ? 46 : 38;
  const pts = Array.from({ length: k }, (_, i) => {
    const a = -Math.PI / 2 + (i / k) * Math.PI * 2 + (k === 2 ? Math.PI / 2 : 0);
    return [cx + R * Math.cos(a) * (k === 2 ? 1 : 1.25), cy + R * Math.sin(a)] as [number, number];
  });
  const arcs = k === 2 ? [[0, 1]] : pts.map((_, i) => [i, (i + 1) % k]);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="mx-auto">
      <defs>
        <marker id="mr-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L10,5 L0,10 Z" fill="#2f6bff" />
        </marker>
      </defs>
      {arcs.map(([a, b], i) => {
        const p = pts[a];
        const q = pts[b];
        const mx = (p[0] + q[0]) / 2;
        const my = (p[1] + q[1]) / 2;
        const ox = (mx - cx) * 0.28;
        const oy = (my - cy) * 0.28;
        const dx = q[0] - p[0];
        const dy = q[1] - p[1];
        const l = Math.hypot(dx, dy) || 1;
        const s = [p[0] + (dx / l) * 13, p[1] + (dy / l) * 13];
        const e = [q[0] - (dx / l) * 14, q[1] - (dy / l) * 14];
        return <path key={i} d={`M${s[0]},${s[1]} Q${mx + ox},${my + oy} ${e[0]},${e[1]}`} fill="none" stroke="#2f6bff" strokeWidth="1.8" markerEnd="url(#mr-arrow)" opacity=".85" />;
      })}
      {k > 2 && (
        <g transform={`translate(${cx - 9} ${cy - 9})`} color="#7aa0ff">
          <IconBuilding size={18} />
        </g>
      )}
      {pts.map((p, i) => (
        <g key={i}>
          <circle cx={p[0]} cy={p[1]} r="11.5" fill="#fff" stroke="#dbe5fb" strokeWidth="1.5" />
          <text x={p[0]} y={p[1] + 4} textAnchor="middle" fontSize="11" fontWeight={800} fill="#13234b">
            {String.fromCharCode(65 + i)}
          </text>
        </g>
      ))}
      {n > 8 && (
        <text x={W - 4} y={H - 4} textAnchor="end" fontSize="10" fill="#5b6888">
          +{n - 8}
        </text>
      )}
    </svg>
  );
}

function GroupCard({ g, e }: { g: GroupSummary; e?: Enriched }) {
  const regions = e?.regions ?? g.regions;
  return (
    <li>
      <GlassCard className="flex h-full flex-col p-4 sm:p-5">
        <MiniRing n={g.n_firms} />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h2 className="truncate font-display text-[20px] font-extrabold text-ink">Guruh {g.group_id}</h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-[12px] font-semibold text-primary">
            <IconCycle size={13} /> {KIND_LABEL[g.kind] ?? g.kind}
          </span>
        </div>
        <ul className="mt-2.5 flex flex-col gap-1.5 text-[14px] text-ink-2">
          {regions && regions.length > 0 && (
            <li className="flex min-w-0 items-center gap-2">
              <IconPin size={16} className="shrink-0 text-primary" />
              <span className="truncate" title={e?.customer ?? undefined}>
                {regions.map((r) => regionShort(r)).join(", ")}
                {e?.customer && <span className="text-muted"> · {e.customer}</span>}
              </span>
            </li>
          )}
          <li className="flex items-center gap-2">
            <IconBuilding size={16} className="shrink-0 text-primary" />
            <span>
              <b className="text-ink">{fmtInt(g.n_firms)}</b> ta firma · <b className="text-ink">{fmtInt(g.lots)}</b> {tr("ta lot")}
            </span>
          </li>
          <li className="flex items-center gap-2">
            <IconCoins size={16} className="shrink-0 text-amber" />
            <b className="font-display text-[16px] text-ink tabular">{fmtSom(g.amount_som)}</b>
          </li>
        </ul>
        <Link to={`/guruh/${encodeURIComponent(g.group_id)}`} className="mt-auto inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-white bg-gradient-to-b from-[#f0f5ff] to-[#e2ebff] text-[14.5px] font-semibold text-primary shadow-[inset_0_1px_0_#fff] hover:from-[#e7efff] hover:to-[#d8e4ff]" style={{ marginTop: "auto" }}>
          {tr("Guruhni ochish")} <IconArrowRight size={16} />
        </Link>
      </GlassCard>
    </li>
  );
}
