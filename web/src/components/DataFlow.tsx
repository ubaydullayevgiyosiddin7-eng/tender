import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAsync, useElementWidth, useReducedMotion } from "../lib/useAsync";
import { fmtDateDots, fmtInt, uz } from "../lib/format";
import { tr } from "../lib/i18n";
import { cx, ErrorState, GlassCard, Sparkline } from "./ui";
import { IconShield, IconX } from "./Icons";

/* ---------------- data (static export: Integratsiya katalogi, NeoTech/Risk) ---------------- */
type Status = "real" | "sintetik" | "real+sintetik" | "rejada";
interface Source {
  id: string;
  agency: string;
  status: Status;
  status_note?: string;
  fields: string[];
  frequency: string;
  method: string;
  indicators: string[];
  vm653: string[];
  legal: string;
  icon_hint?: string;
  example_payload?: Record<string, unknown> | null;
  need?: "minimal" | "kerak" | "keyinroq" | "portal" | "allaqachon" | string;
  need_label?: string;
  need_reason?: string;
  /** one-sentence "what it gives" */
  gives?: string;
  last_check?: string;
}
interface Catalog {
  legend: Record<string, string>;
  sources: Source[];
  feed_summary_30d: Record<string, number>;
  feed_note?: string;
  minimal_set?: string[];
  pitch_line?: string;
  qualification_fact?: string;
}
interface FeedEvent {
  ts: string;
  source: string;
  event_type: string;
  indicator: string;
  detail: string;
  entity_a: string;
  entity_b: string;
  lot: string;
  is_synthetic: boolean;
}
interface Daily {
  source: string;
  day: string;
  events: number;
}
interface Metric {
  mean: number;
}
interface SynthResult {
  label: string;
  results: Record<string, { faqat_ochiq_data: Record<string, Metric>; integratsiya_bilan: Record<string, Metric> }>;
}
interface FlowData {
  catalog: Catalog;
  feed: FeedEvent[];
  daily: Daily[];
  synth: SynthResult;
}

let cache: Promise<FlowData> | null = null;
function loadFlow(): Promise<FlowData> {
  if (!cache) {
    const j = <T,>(p: string) =>
      fetch(p).then((r) => {
        if (!r.ok) throw new Error(`${p}: ${r.status}`);
        return r.json() as Promise<T>;
      });
    cache = Promise.all([
      j<Catalog>("/integrations/catalog.json"),
      j<FeedEvent[]>("/integrations/feed_recent.json"),
      j<Daily[]>("/integrations/feed_daily.json"),
      j<SynthResult>("/integrations/synthetic_result.json"),
    ])
      .then(([catalog, feed, daily, synth]) => ({ catalog, feed: feed.filter((e) => e.is_synthetic), daily, synth }))
      .catch((e) => {
        cache = null;
        throw e;
      });
  }
  return cache;
}

/* Monograms + short names (no state emblems / logos). */
const SHORT: Record<string, { code: string; name: string }> = {
  uzex: { code: "UZEX", name: "UZEX" },
  icppa: { code: "icppa", name: "Xarid portali (icppa)" },
  registry: { code: "Adliya", name: "Adliya vazirligi · my.gov.uz" },
  fhdy: { code: "FHDY", name: "FHDY arxivi" },
  labor: { code: "Mehnat", name: "Mehnat vazirligi" },
  tax: { code: "Soliq", name: "Soliq qo‘mitasi" },
  customs: { code: "Bojxona", name: "Bojxona qo‘mitasi" },
  depository: { code: "Depozitariy", name: "Markaziy depozitariy" },
  beneficiary: { code: "Benefitsiar", name: "Benefitsiarlar reyestri" },
  mib: { code: "MIB", name: "MIB" },
  banks: { code: "Bank", name: "Banklar (Markaziy bank)" },
  committee: { code: "Raqobat", name: "Raqobat qo‘mitasi" },
  portal_rejections: { code: "Portal", name: "Portal rad etish jurnali" },
  complaints: { code: "Shikoyat", name: "Shikoyatlar kanali" },
  orginfo: { code: "Reyestr", name: "Ochiq reyestr" },
  telegram: { code: "Telegram", name: "Telegram kanal" },
};
const short = (s: Source) => SHORT[s.id] ?? { code: s.id.slice(0, 3).toUpperCase(), name: s.agency.split("—")[0].trim() };

/** Logo files (another agent downloads them); FHDY reuses Adliya. No logo → monogram tile. */
const LOGO_FILES: Record<string, string[]> = {
  uzex: ["uzex"],
  icppa: ["icppa"],
  registry: ["mygov", "adliya"],
  fhdy: ["adliya"],
  labor: ["mehnat"],
  tax: ["soliq"],
  customs: ["bojxona"],
  depository: ["depozitariy"],
  beneficiary: ["adliya"],
  mib: [],
  banks: ["cbu"],
  committee: ["raqobat"],
  portal_rejections: ["mygov"],
  complaints: [],
  telegram: [],
  orginfo: [],
};
const LOGO_VER = "v=3";
const logoCache = new Map<string, Promise<string | null>>();
function findLogo(id: string): Promise<string | null> {
  if (!logoCache.has(id)) {
    const cands = (LOGO_FILES[id] ?? []).flatMap((b) => [`/integrations/logos/${b}.svg?${LOGO_VER}`, `/integrations/logos/${b}.png?${LOGO_VER}`]);
    const p = (async () => {
      for (const c of cands) {
        try {
          const r = await fetch(c, { method: "HEAD" });
          if (r.ok && (r.headers.get("content-type") ?? "").startsWith("image/")) return c;
        } catch {
          /* try next */
        }
      }
      return null;
    })();
    logoCache.set(id, p);
  }
  return logoCache.get(id)!;
}

const GREEN = "#1fae74";
/** Procurement already covers these: no packets, greyed tile. */
const covered = (s: Source) => s.need === "portal" || s.need === "allaqachon";
const minimal = (s: Source) => s.need === "minimal";
const PURPLE = "#8b5cf6";
const isSynth = (st: Status) => st === "sintetik" || st === "real+sintetik";
const isReal = (st: Status) => st === "real" || st === "real+sintetik";

/** indicator code → readable chip label (code itself is shown too; labels are UI copy) */
const IND_LABEL: Record<string, string> = {
  same_ip: "bir IP",
  same_esign: "bir ERI",
  same_founder: "bir ta’sischi",
  relative_founders: "qarindosh ta’sischilar",
  einvoice_link: "e-faktura bog‘i",
  cover_pair: "bezak juftlik",
  subcontract_to_loser: "yutqazganga subpudrat",
  shell_firm: "qobiq firma",
  same_beneficiary: "bir benefitsiar",
  customs_link: "bojxona bog‘i",
  overpricing: "narx oshirish",
  shared_staff: "umumiy xodim",
  same_address: "bir manzil",
  low_comp_no_drop: "2 ishtirokchi + narx tushmagan",
  same_phone: "bir telefon",
};
const indCode = (s: string) => s.split(/[\s(]/)[0];

/* ---------------- section ---------------- */
export function DataFlowSection() {
  const { data, error, reload } = useAsync(() => loadFlow(), []);
  const [open, setOpen] = useState<Source | null>(null);
  const [laterOpen, setLaterOpen] = useState(false);
  const cat = data?.catalog;
  const built = useMemo(() => (cat ? buildItems(cat) : null), [cat]);
  const counts = useMemo(() => {
    // header counts follow the integration catalog (public/integrations/catalog.json), not the drawn tiles
    const c = { real: 0, mixed: 0, synth: 0, plan: 0 };
    cat?.sources.forEach((s) => {
      if (s.status === "real") c.real++;
      else if (s.status === "real+sintetik") c.mixed++;
      else if (s.status === "sintetik") c.synth++;
      else c.plan++;
    });
    return c;
  }, [cat]);

  return (
    <section id="malumot-oqimi" aria-labelledby="oqim-title" className="order-4 scroll-mt-6 lg:order-4">
      <GlassCard className="overflow-hidden p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 id="oqim-title" className="font-display text-[22px] font-extrabold tracking-[-0.01em] text-ink sm:text-[24px]">
              {tr("Ma’lumot oqimi")}
            </h2>
            <p className="text-[14px] text-ink-2">{tr("Qaysi davlat tizimlari ulanadi va qanday ma’lumot keladi")}</p>
            {cat?.pitch_line && (
              <p className="mt-1 line-clamp-1 max-w-[760px] text-[13.5px] font-semibold text-[#1d47b8]" title={cat.pitch_line} lang="uz">
                {tr("Portal tekshirayotganini takrorlamaymiz \u2014 yashirin bog\u2018lanishlarni qo\u2018shamiz")}
              </p>
            )}
          </div>
          {cat && (
            <div className="flex flex-col items-start gap-1.5 lg:items-end" title={tr("VM-653, 4-band: idoralar tizimlari 3 oyda integratsiya qilinadi")}>
              <div className="flex flex-wrap gap-1.5 text-[13px] font-semibold">
                <span className="rounded-full bg-white/80 px-2.5 py-1 text-ink">
                  {cat.sources.length} {tr("ta manba")}
                </span>
                <span className="rounded-full bg-[#e2f7ee] px-2.5 py-1 text-[#0f7a4f]">
                  {counts.real} real
                </span>
                <span className="rounded-full bg-[linear-gradient(90deg,#e2f7ee_50%,#f0eaff_50%)] px-2.5 py-1 text-ink-2">
                  {counts.mixed} real+{tr("sintetik")}
                </span>
                <span className="rounded-full bg-[#f0eaff] px-2.5 py-1 text-[#5b34c4]">
                  {counts.synth} {tr("sintetik")}
                </span>
                <span className="rounded-full bg-[#eef1f7] px-2.5 py-1 text-muted">
                  {counts.plan} {tr("kutilmoqda")}
                </span>
              </div>
            </div>
          )}
        </div>

        {error && !data ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : !data ? (
          <div className="skeleton mt-4 h-[420px]" />
        ) : (
          <>
            {built && <Hub items={built.items} onOpen={setOpen} onLater={() => setLaterOpen(true)} />}
            <div className="mt-4">
              <Ticker data={data} />
            </div>
            {built && built.covered.length > 0 && (
              <p className="mt-3 text-[12px] text-faint" lang="uz">
                {tr("Xaridda allaqachon tekshiriladi")}: {built.covered.map((s) => short(s).name + (s.need === "portal" ? " (portal)" : "")).join(", ")}
              </p>
            )}
            <p className="mt-1 flex flex-wrap justify-between gap-2 text-[12px] text-muted">
              <span>{tr("Logotiplar tegishli tashkilotlarga tegishli; prototip namoyishi uchun")}</span>
              <span>{tr("Integratsiya katalogi: NeoTech (Risk)")}</span>
            </p>
          </>
        )}
      </GlassCard>
      {laterOpen && built && (
        <LaterDrawer
          list={built.later}
          onClose={() => setLaterOpen(false)}
          onOpen={(s) => {
            setLaterOpen(false);
            setOpen(s);
          }}
        />
      )}
      {open && data && <SourceDrawer s={open} daily={data.daily} legend={data.catalog.legend} onClose={() => setOpen(null)} />}
    </section>
  );
}

/* ---------------- hub & spokes ---------------- */
function Led({ status }: { status: Status }) {
  const bg = status === "real" ? GREEN : status === "sintetik" ? PURPLE : status === "real+sintetik" ? `linear-gradient(90deg, ${GREEN} 50%, ${PURPLE} 50%)` : "#b7c0d3";
  return <span className="inline-block size-2.5 shrink-0 rounded-full shadow-[0_0_0_2px_#fff,0_0_8px_rgba(31,174,116,0.5)]" style={{ background: bg }} aria-hidden />;
}

function SynthChip({ small }: { small?: boolean }) {
  return <span className={cx("inline-flex shrink-0 items-center rounded-full bg-[#f0eaff] font-bold uppercase tracking-wide text-[#5b34c4]", small ? "px-1.5 py-px text-[9.5px]" : "px-2 py-0.5 text-[10.5px]")}>{tr("SINTETIK")}</span>;
}

function statusLabel(st: Status) {
  return st === "rejada" ? tr("kutilmoqda") : st === "real+sintetik" ? `real + ${tr("sintetik")}` : st === "sintetik" ? tr("sintetik") : "real";
}

const aspectCache = new Map<string, number>();
/** Resolves the logo file and its natural aspect ratio (cached). */
function useLogo(id: string): { src: string | null | undefined; aspect: number } {
  const [st, setSt] = useState<{ src: string | null | undefined; aspect: number }>({ src: undefined, aspect: 1 });
  useEffect(() => {
    let alive = true;
    findLogo(id).then((src) => {
      if (!alive) return;
      if (!src) return setSt({ src: null, aspect: 1 });
      const known = aspectCache.get(src);
      if (known) return setSt({ src, aspect: known });
      const img = new Image();
      img.onload = () => {
        const asp = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
        aspectCache.set(src, asp);
        if (alive) setSt({ src, aspect: asp });
      };
      img.onerror = () => alive && setSt({ src: null, aspect: 1 });
      img.src = src;
    });
    return () => {
      alive = false;
    };
  }, [id]);
  return st;
}

/** White glass tile; logo at ~60% of the tile (wide marks keep the same height so they read the same size). */
function Logo({ s, size = 44, logo }: { s: Source; size?: number; logo?: { src: string | null | undefined; aspect: number } }) {
  const own = useLogo(s.id);
  const { src, aspect } = logo ?? own;
  if (s.id === "telegram") return <TelegramLogo size={size} />;
  if (src === undefined) return <span className="shrink-0 rounded-xl bg-white/70" style={{ width: size, height: size }} aria-hidden />;
  if (!src) return <Monogram s={s} size={size} />;
  const inner = Math.round(size * 0.62);
  const w = aspect > 1.25 ? Math.min(Math.round(size * 1.35), Math.round(inner * aspect) + size - inner) : size;
  return (
    <span className="grid shrink-0 place-items-center rounded-xl border border-white bg-white shadow-[0_6px_14px_-8px_rgba(31,90,224,0.45),inset_0_1px_0_#fff]" style={{ width: w, height: size }}>
      <img src={src} alt="" className="object-contain" style={{ height: inner, maxWidth: w - (size - inner) }} draggable={false} />
    </span>
  );
}

const ICONS: Record<string, ReactNode> = {
  gavel: <path d="m14 4 6 6M11 7l6 6M9 9l4 4M4 20l7-7M12.5 5.5l6 6-2.5 2.5-6-6z" />,
  cart: <path d="M3 4h2l2.4 10.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 7H6.2M9 19.5a.5.5 0 1 0 0 .01M17 19.5a.5.5 0 1 0 0 .01" />,
  building: <path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h8A1.5 1.5 0 0 1 15 5.5V21M15 10h3.5A1.5 1.5 0 0 1 20 11.5V21M2.5 21h19M8 8h3M8 12h3M8 16h3" />,
  family: <path d="M8 8a2.5 2.5 0 1 0 0-.01M16 8a2.5 2.5 0 1 0 0-.01M3.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5M11.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5" />,
  badge: <path d="M7 3h10v18l-5-3-5 3zM10 8h4M10 11h4" />,
  receipt: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" />,
  ship: <path d="M3 17c1.5 1.5 3.5 1.5 5 0 1.5 1.5 3.5 1.5 5 0 1.5 1.5 3.5 1.5 5 0M5 14l1-5h12l1 5M9 9V5h6v4" />,
  "chart-pie": <path d="M12 3v9h9A9 9 0 1 1 12 3zM15 3.5A8.5 8.5 0 0 1 20.5 9H15z" />,
  key: <path d="M14 10a4 4 0 1 0-.01 0M11 13l-7 7M7 17l2 2M5 19l2 2" />,
  scale: <path d="M12 3v18M5 21h14M5 7h14M7 7l-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z" />,
  bank: <path d="M3 9 12 4l9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />,
  shield: <path d="M12 3 5 6v5c0 4.5 3 8.2 7 9.5 4-1.3 7-5 7-9.5V6z" />,
  ban: <path d="M12 3a9 9 0 1 0 .01 0M5.6 5.6l12.8 12.8" />,
  doc: <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h4" />,
  message: <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />,
};

function Monogram({ s, size = 36 }: { s: Source; size?: number }) {
  const icon = s.icon_hint ? ICONS[s.icon_hint] : undefined;
  const bg = s.status === "rejada" ? "linear-gradient(150deg,#fff,#eef1f7)" : isSynth(s.status) && !isReal(s.status) ? "linear-gradient(150deg,#fff,#efe7ff)" : "linear-gradient(150deg,#fff,#e2f5ec)";
  return (
    <span className="grid shrink-0 place-items-center rounded-xl border border-white font-display text-[11px] font-extrabold text-ink shadow-[0_6px_14px_-8px_rgba(31,90,224,0.45)]" style={{ background: bg, width: size, height: size }} aria-hidden>
      {icon ? (
        <svg width={size * 0.52} height={size * 0.52} viewBox="0 0 24 24" fill="none" stroke={s.status === "rejada" ? "#75819f" : isSynth(s.status) && !isReal(s.status) ? "#6d45d9" : "#16946a"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          {icon}
        </svg>
      ) : (
        <IconShield size={Math.round(size * 0.5)} />
      )}
    </span>
  );
}

function SourceDrawer({ s, daily, legend, onClose }: { s: Source; daily: Daily[]; legend: Record<string, string>; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  const series = useMemo(() => {
    const days = Array.from(new Set(daily.map((d) => d.day))).sort();
    const m = new Map(daily.filter((d) => d.source === s.id).map((d) => [d.day, d.events]));
    return days.map((d) => m.get(d) ?? 0);
  }, [daily, s.id]);
  const total = series.reduce((a, b) => a + b, 0);
  const gives = s.gives ?? s.need_reason ?? s.status_note ?? "";
  const simple = s.id === "orginfo";
  const Block = ({ k, children }: { k: string; children: ReactNode }) => (
    <section className="rounded-2xl border border-white bg-white/70 px-4 py-3">
      <h4 className="text-[12.5px] font-semibold uppercase tracking-wide text-muted">{k}</h4>
      <div className="mt-1 text-[14px] leading-snug text-ink-2" lang="uz">
        {children}
      </div>
    </section>
  );
  const Row = ({ k, children }: { k: string; children: ReactNode }) => (
    <div>
      <dt className="text-[12px] font-semibold uppercase tracking-wide text-muted">{k}</dt>
      <dd className="mt-0.5 text-[13.5px] text-ink-2" lang="uz">
        {children}
      </dd>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#13234b]/20 backdrop-blur-[2px]" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-labelledby="src-title" className="glass-strong fade-up flex h-full w-full max-w-[440px] flex-col !rounded-none !rounded-l-[26px] p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <Logo s={s} size={48} />
          <div className="min-w-0 flex-1">
            <h3 id="src-title" className="font-display text-[18px] font-extrabold leading-snug text-ink" lang="uz">
              {s.agency}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
              <Led status={s.status} /> {statusLabel(s.status)}
              {isSynth(s.status) && <SynthChip />}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Yopish")} className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-ink-2">
            <IconX size={18} />
          </button>
        </div>
        <div className="mt-4 flex flex-col gap-2.5 overflow-y-auto pr-1">
          {gives && <Block k={tr("Nima beradi")}>{uz(gives)}</Block>}
          <Block k={tr("Qaysi maydonlar")}>
            <span className="flex flex-wrap gap-1.5">
              {s.fields.map((f) => (
                <span key={f} className="rounded-full border border-white bg-white px-2.5 py-0.5 text-[13px] font-semibold text-ink-2">
                  {uz(f.split("(")[0].trim())}
                </span>
              ))}
            </span>
          </Block>
          <Block k={tr("Holat")}>
            <span className="font-semibold text-ink">{statusLabel(s.status)}</span>
            {s.need_label && !simple ? ` · ${uz(s.need_label)}` : ""}
            {s.status_note && !simple && <span className="mt-0.5 block text-[13px]">{uz(s.status_note)}</span>}
            {s.last_check && (
              <span className="mt-0.5 block text-[13px]">
                {tr("oxirgi tekshiruv")}: <b className="tabular">{fmtDateDots(s.last_check)}</b>
              </span>
            )}
          </Block>
          {!simple && (
            <details className="group rounded-2xl border border-white bg-white/50 px-4 py-3">
              <summary className="cursor-pointer list-none text-[13.5px] font-semibold text-primary">
                {tr("Batafsil")} <span className="inline-block transition-transform group-open:rotate-90">›</span>
              </summary>
              <dl className="mt-3 flex flex-col gap-3">
                <Row k={tr("Chastota")}>{s.frequency}</Row>
                <Row k={tr("Usul")}>{s.method}</Row>
                <Row k={tr("Ochiladigan indikatorlar")}>
                  <span className="flex flex-wrap gap-1">
                    {s.indicators.map((i) => (
                      <span key={i} className="rounded-full border border-white bg-white/80 px-2 py-0.5 text-[12.5px] font-semibold text-ink-2">
                        {IND_LABEL[indCode(i)] ? `${IND_LABEL[indCode(i)]} · ` : ""}
                        <span className="font-mono text-[11.5px]">{i}</span>
                      </span>
                    ))}
                  </span>
                </Row>
                {s.example_payload && (
                  <Row k={tr("Namuna yozuv")}>
                    <span className="mb-1 flex items-center gap-1.5">
                      {s.example_payload.is_synthetic === true ? <SynthChip small /> : <span className="rounded-full bg-[#e2f7ee] px-1.5 py-px text-[10.5px] font-bold uppercase text-[#0f7a4f]">{tr("real, ochiq")}</span>}
                    </span>
                    <pre className="max-h-48 overflow-auto rounded-xl border border-white bg-[#0f1b3d] px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-[#cfe0ff]">{JSON.stringify(s.example_payload, null, 2)}</pre>
                  </Row>
                )}
                {s.vm653.length > 0 && <Row k="VM-653">{s.vm653.join("; ")}</Row>}
                <Row k={tr("Huquqiy asos")}>{s.legal}</Row>
                <Row k={tr("30 kunlik oqim")}>
                  {s.status === "rejada" ? (
                    <span className="text-muted">
                      {tr("kutilmoqda")} — {uz(legend.rejada ?? "")}
                    </span>
                  ) : total > 0 ? (
                    <span className="flex items-center gap-3">
                      <Sparkline values={series} color={PURPLE} width={180} height={44} />
                      <span>
                        <b className="tabular text-ink">{fmtInt(total)}</b> {tr("hodisa")} <SynthChip small />
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted">{tr("Real ochiq ma’lumot — hajm sintetik oqimda hisoblanmaydi")}</span>
                  )}
                </Row>
              </dl>
            </details>
          )}
        </div>
      </aside>
    </div>
  );
}

/* ---------------- live ticker (synthetic events only) ---------------- */
function Ticker({ data }: { data: FlowData }) {
  const reduced = useReducedMotion();
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState(false);
  const feed = data.feed;
  const bySrc = useMemo(() => new Map(data.catalog.sources.map((s) => [s.id, s])), [data.catalog]);
  useEffect(() => {
    if (reduced || paused || feed.length < 2) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % feed.length), 1500);
    return () => window.clearInterval(id);
  }, [reduced, paused, feed.length]);
  const Row = ({ e, anim }: { e: FeedEvent; anim?: boolean }) => {
    const s = bySrc.get(e.source);
    return (
      <span className={cx("flex min-w-0 items-center gap-2 text-[13px]", anim && !reduced && "fade-up")}>
        <SynthChip small />
        <span className="shrink-0 tabular text-muted">{e.ts.slice(11, 16)}</span>
        <span className="shrink-0 rounded-md bg-[#f0eaff] px-1.5 font-display text-[11.5px] font-extrabold text-[#5b34c4]">{s ? short(s).name.split(/[ (·]/)[0] : e.source}</span>
        <span className="min-w-0 truncate text-ink-2" lang="uz">
          {uz(e.detail)}
        </span>
        <span className="hidden shrink-0 font-mono text-[11.5px] text-muted sm:inline">
          {e.entity_a}
          {e.entity_b && e.entity_b !== "—" ? ` ↔ ${e.entity_b}` : ""}
          {e.lot ? ` · ${e.lot}` : ""}
        </span>
      </span>
    );
  };
  const cur = feed[i % Math.max(1, feed.length)];
  return (
    <div onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} className="min-w-0 rounded-2xl border border-white bg-white/60">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-left">
        <span className="relative flex size-2.5 shrink-0" aria-hidden>
          {!reduced && !paused && <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#8b5cf6] opacity-60" />}
          <span className="relative inline-flex size-2.5 rounded-full bg-[#8b5cf6]" />
        </span>
        <span className="shrink-0 text-[13px] font-bold text-ink">{tr("Jonli oqim")}</span>
        {cur && (
          <span key={i} className="min-w-0 flex-1">
            <Row e={cur} anim />
          </span>
        )}
        <span className={cx("shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <ul className="flex flex-col gap-1 border-t border-white px-3 pb-3 pt-2">
          {Array.from({ length: Math.min(8, feed.length) }, (_, k) => feed[(i + k + 1) % feed.length]).map((e, k) => (
            <li key={`${e.ts}-${e.entity_a}-${k}`} className="rounded-lg bg-white/80 px-2.5 py-1.5">
              <Row e={e} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}



/** Hover card: 3-4 most important arriving fields + unlocked indicators (compact). */
/* ================= simplified hub (9 tiles, one rAF loop) ================= */
type Item = { kind: "source"; s: Source } | { kind: "later"; list: Source[] };
const itemKey = (it: Item) => (it.kind === "source" ? it.s.id : "later");

const ORGINFO: Source = {
  id: "orginfo",
  agency: "Ochiq reyestr (orginfo.uz)",
  status: "real",
  fields: ["ta\u2019sischi", "direktor", "manzil", "telefon"],
  frequency: "lot bo\u2018yicha so\u2018rovda",
  method: "ochiq veb-reyestr",
  indicators: ["same_founder", "same_address", "same_phone"],
  vm653: [],
  legal: "ochiq manba",
  need: "kerak",
  icon_hint: "building",
  gives: "G\u2018olib va zahira firmaning ta\u2019sischi, direktor, manzil va telefonini solishtirib, yashirin bog\u2018liqlikni ko\u2018rsatadi.",
  last_check: "2026-12-02",
};

const TELEGRAM: Source = {
  id: "telegram",
  agency: "Telegram kanal — Ochiq tekshiruvlar (@revizor_uzb)",
  status: "real",
  fields: ["lot raqami", "buyurtmachi", "firmalar", "sxema", "post havolasi"],
  frequency: "har kuni (yangi postlar)",
  method: "ochiq kanal postlari (yarim avtomatik)",
  indicators: ["same_address", "same_founder", "same_phone", "low_comp_no_drop"],
  vm653: [],
  legal: "ochiq manba — jurnalist tekshiruvlari",
  need: "kerak",
  need_label: "Kerak",
  gives: "Jurnalist tekshiruvlari: 321 holat, 149 etender loti. Tizim uchun real tekshirish to\u2018plami va yangi qoidalar manbai.",
  need_reason:
    "Jurnalist tekshiruvlari: 321 holat, 149 etender loti; g‘olib↔zahira bog‘liqligi (ta’sischi, manzil, telefon) ochiq reyestrlardan topilgan. Tizim uchun: real tekshirish to‘plami va yangi qoidalar manbai.",
};

function buildItems(cat: Catalog) {
  const later = cat.sources.filter((s) => s.need === "keyinroq");
  const cov = cat.sources.filter(covered);
  const main = cat.sources.filter((s) => !covered(s) && s.need !== "keyinroq");
  const mins = main.filter(minimal);
  const rest = main.filter((s) => !minimal(s));
  const items: Item[] = [...mins.map((s) => ({ kind: "source" as const, s })), { kind: "source", s: TELEGRAM }, ...rest.map((s) => ({ kind: "source" as const, s }))];
  if (later.length) items.push({ kind: "later", list: later });
  return { items, later, covered: cov, visible: [ORGINFO, ...mins, TELEGRAM, ...rest] };
}

const hasFlow = (it: Item) => it.kind === "source" && it.s.status !== "rejada";

function Hub({ items, onOpen, onLater }: { items: Item[]; onOpen: (s: Source) => void; onLater: () => void }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const reduced = useReducedMotion();
  const compact = width > 0 && width < 760;
  const [railOpen, setRailOpen] = useState(false);
  const railW = compact ? 0 : railOpen ? 214 : 132;
  const W = Math.max(0, width - railW - (compact ? 0 : 16));
  const tileW = Math.round(Math.min(196, Math.max(150, W * 0.21)));
  const tileH = 66;
  const H = 500;
  const cx0 = W / 2;
  const cy0 = H / 2;
  const coreR = 56;

  const layout = useMemo(() => {
    if (!W || compact) return [];
    const n = items.length;
    const rx = W / 2 - tileW / 2 - 6;
    const ry = H / 2 - tileH / 2 - 6;
    return items.map((it, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      const x = cx0 + rx * Math.cos(a);
      const y = cy0 + ry * Math.sin(a);
      const dx = cx0 - x;
      const dy = cy0 - y;
      const len = Math.hypot(dx, dy) || 1;
      const ex = cx0 - (dx / len) * (coreR + 6);
      const ey = cy0 - (dy / len) * (coreR + 6);
      // start at the tile edge facing the core
      const tx = Math.abs(dx) / (tileW / 2) > Math.abs(dy) / (tileH / 2) ? (tileW / 2) * Math.sign(dx) : (dx / Math.abs(dy || 1)) * (tileH / 2);
      const ty = Math.abs(dx) / (tileW / 2) > Math.abs(dy) / (tileH / 2) ? (dy / Math.abs(dx || 1)) * (tileW / 2) : (tileH / 2) * Math.sign(dy);
      const sx = x + tx;
      const sy = y + ty;
      const c = [(sx + ex) / 2 + (-dy / len) * len * 0.1, (sy + ey) / 2 + (dx / len) * len * 0.1];
      const d = `M${sx.toFixed(1)},${sy.toFixed(1)} Q${c[0].toFixed(1)},${c[1].toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`;
      return { it, key: itemKey(it), x, y, d };
    });
  }, [W, compact, items, tileW, cx0, cy0]);
  // "Ochiq reyestr" sits close to the core (used today by every lot card)
  const inner = useMemo(() => {
    if (!W || compact) return null;
    const x = cx0;
    const y = cy0 + coreR + 62;
    const d = `M${x.toFixed(1)},${(y - tileH / 2).toFixed(1)} L${x.toFixed(1)},${(cy0 + coreR + 4).toFixed(1)}`;
    return { it: { kind: "source" as const, s: ORGINFO }, key: "orginfo", x, y, d };
  }, [W, compact, cx0, cy0, tileH]);
  const all = useMemo(() => (inner ? [...layout, inner] : layout), [layout, inner]);

  const rail = useMemo(() => {
    const m = new Map<string, { code: string; vm: string; synthetic: boolean }>();
    items.forEach((it) => {
      if (it.kind !== "source" || it.s.status === "rejada") return;
      it.s.indicators.forEach((ind) => {
        const code = indCode(ind);
        if (IND_LABEL[code] && !m.has(code)) m.set(code, { code, vm: it.s.vm653.join("; "), synthetic: isSynth(it.s.status) });
      });
    });
    return [...m.values()].slice(0, 8);
  }, [items]);

  const pathRefs = useRef(new Map<string, SVGPathElement>());
  const dotRefs = useRef(new Map<string, SVGCircleElement>());
  const railRefs = useRef(new Map<string, HTMLSpanElement>());
  const coreRing = useRef<SVGCircleElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);

  // single rAF loop, DOM transforms only; paused off-screen / hidden tab
  useEffect(() => {
    if (reduced || compact || !all.length) return;
    const flows = all
      .filter((l) => hasFlow(l.it))
      .map((l, idx) => {
        const path = pathRefs.current.get(l.key);
        const dots = [0, 1, 2].map((j) => dotRefs.current.get(`${l.key}:${j}`));
        if (!path || dots.some((d) => !d)) return null;
        const len = path.getTotalLength();
        const N = 120;
        const pts = Array.from({ length: N + 1 }, (_, k) => path.getPointAtLength((len * k) / N));
        const s = (l.it as { s: Source }).s;
        const travel = minimal(s) ? 3.0 : 3.8;
        const period = travel + 0.9 + ((idx * 0.37) % 1.1);
        const ind = s.indicators.map(indCode).find((c) => IND_LABEL[c]) ?? "";
        return { dots: dots as SVGCircleElement[], pts, travel, period, offset: idx * 0.83, ind, last: 0 };
      })
      .filter((f): f is NonNullable<typeof f> => !!f);
    let raf = 0;
    let running = false;
    let onScreen = true;
    let lastRail = 0;
    const t0 = performance.now();
    const at = (pts: DOMPoint[], u: number) => pts[Math.max(0, Math.min(pts.length - 1, Math.round(u * (pts.length - 1))))];
    const restart = (el: Element | null | undefined, cls: string) => {
      if (!el) return;
      el.classList.remove(cls);
      void (el as HTMLElement).getBoundingClientRect();
      el.classList.add(cls);
    };
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      for (const f of flows) {
        const ph = (t + f.offset) % f.period;
        if (ph < f.travel) {
          const u = ph / f.travel;
          const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2; // easeInOutQuad
          f.dots.forEach((d, j) => {
            const p = at(f.pts, Math.max(0, e - j * 0.035));
            d.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
            d.style.opacity = String(j === 0 ? 1 : 0.45 - j * 0.12);
          });
        } else {
          f.dots.forEach((d) => (d.style.opacity = "0"));
        }
        if (f.last < f.travel && ph >= f.travel) {
          restart(coreRing.current, "df-pulse");
          if (now - lastRail > 1500 && f.ind) {
            lastRail = now;
            restart(railRefs.current.get(f.ind), "df-flash");
          }
        }
        f.last = ph;
      }
      raf = requestAnimationFrame(frame);
    };
    const sync = () => {
      const should = onScreen && !document.hidden;
      if (should && !running) {
        running = true;
        raf = requestAnimationFrame(frame);
      } else if (!should && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    };
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      sync();
    });
    if (sectionRef.current) io.observe(sectionRef.current);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [all, reduced, compact]);

  const hover = all.find((l) => l.key === hoverKey);

  return (
    <div ref={ref} className="mt-4 w-full">
      {compact ? (
        <CompactHub items={items} onOpen={onOpen} onLater={onLater} reduced={reduced} />
      ) : (
        width > 0 && (
          <div ref={sectionRef} className="flex gap-4">
            <div className="relative shrink-0" style={{ width: W, height: H }}>
              <svg width={W} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label={tr("Davlat tizimlaridan Risk yadrosiga ma’lumot oqimi")}>
                <defs>
                  <radialGradient id="df-core" cx="50%" cy="40%" r="60%">
                    <stop offset="0" stopColor="#ffffff" />
                    <stop offset=".55" stopColor="#dbe6ff" />
                    <stop offset="1" stopColor="#9db8ff" />
                  </radialGradient>
                  <filter id="df-soft" x="-50%" y="-50%" width="200%" height="200%">
                    <feGaussianBlur stdDeviation="16" />
                  </filter>
                  <filter id="df-glow" x="-50%" y="-50%" width="200%" height="200%">
                    <feGaussianBlur stdDeviation="3" />
                  </filter>
                </defs>
                <circle cx={cx0} cy={cy0} r={coreR + 60} fill="#b9ccff" opacity=".32" filter="url(#df-soft)" />
                {all.map((l) => {
                  const s = l.it.kind === "source" ? l.it.s : null;
                  const min = s ? minimal(s) : false;
                  const flow = hasFlow(l.it);
                  const col = !s || s.status === "rejada" ? "#c8d0e0" : s.status === "real" ? "#8fd6bb" : "#c2acfa";
                  return (
                    <g key={l.key}>
                      {min && flow && <path d={l.d} fill="none" stroke={col} strokeWidth="9" opacity=".3" filter="url(#df-glow)" />}
                      <path
                        ref={(el) => {
                          if (el) pathRefs.current.set(l.key, el);
                        }}
                        d={l.d}
                        fill="none"
                        stroke={col}
                        strokeWidth={min && flow ? 2.6 : 1.6}
                        strokeDasharray={flow ? undefined : "4 6"}
                        opacity={l.it.kind === "later" ? 0.5 : 0.9}
                      />
                      {flow &&
                        !reduced &&
                        [2, 1, 0].map((j) => (
                          <circle
                            key={j}
                            ref={(el) => {
                              if (el) dotRefs.current.set(`${l.key}:${j}`, el);
                            }}
                            r={j === 0 ? 4 : 3 - j * 0.6}
                            fill={s && s.status === "real" ? GREEN : PURPLE}
                            stroke={j === 0 ? "#fff" : "none"}
                            strokeWidth={1.5}
                            style={{ opacity: 0 }}
                          />
                        ))}
                    </g>
                  );
                })}
                <circle ref={coreRing} cx={cx0} cy={cy0} r={coreR} fill="none" stroke="#2f6bff" strokeWidth="2" opacity="0" style={{ transformOrigin: `${cx0}px ${cy0}px` }} />
                <circle cx={cx0} cy={cy0} r={coreR} fill="url(#df-core)" stroke="#fff" strokeWidth="3" />
                <g transform={`translate(${cx0 - 18} ${cy0 - 30})`}>
                  <svg width="36" height="40" viewBox="0 0 34 38" aria-hidden>
                    <path d="M17 1.5 2.5 6.6v10.2c0 9.3 6.1 16.6 14.5 19.7 8.4-3.1 14.5-10.4 14.5-19.7V6.6L17 1.5Z" fill="#1f4fd8" />
                    <path d="m11 18.5 4.2 4.2 7.8-8.4" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </g>
                <text x={cx0} y={cy0 + 28} textAnchor="middle" fontSize="16" fontWeight={800} fill="#13234b" style={{ fontFamily: "var(--font-display)" }}>
                  Risk
                </text>
              </svg>
              {all.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  data-tile
                  onClick={() => (l.it.kind === "source" ? onOpen(l.it.s) : onLater())}
                  onMouseEnter={() => setHoverKey(l.key)}
                  onMouseLeave={() => setHoverKey(null)}
                  onFocus={() => setHoverKey(l.key)}
                  onBlur={() => setHoverKey(null)}
                  className={cx(
                    "glass-strong absolute flex items-center gap-2.5 !rounded-2xl px-2.5 py-2 text-left transition-transform duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary",

                    l.it.kind === "later" && "opacity-75",
                  )}
                  style={{ left: l.x - tileW / 2, top: l.y - tileH / 2, width: tileW, height: tileH }}
                  aria-label={l.it.kind === "source" ? `${l.it.s.agency}: ${statusLabel(l.it.s.status)}` : tr("Keyinchalik")}
                >
                  <TileBody it={l.it} />
                </button>
              ))}
              {hover && <TileTip it={hover.it} x={hover.x} y={hover.y} W={W} H={H} tileW={tileW} tileH={tileH} />}
            </div>
            <div className="min-w-0 flex-1">
              <button type="button" aria-expanded={railOpen} onClick={() => setRailOpen((o) => !o)} className="flex items-center gap-1 rounded-lg text-[13px] font-semibold uppercase tracking-wide text-muted hover:text-ink">
                {tr("Indikatorlar")} <span className={cx("transition-transform", railOpen && "rotate-90")}>›</span>
              </button>
              <ul className={cx("mt-2 flex-col gap-1.5", railOpen ? "flex" : "hidden")}>
                {rail.map((r) => (
                  <li key={r.code}>
                    <span
                      ref={(el) => {
                        if (el) railRefs.current.set(r.code, el);
                      }}
                      title={`${r.code}${r.vm ? ` · VM-653: ${r.vm}` : ""}`}
                      className="flex cursor-help items-center gap-1.5 rounded-xl border border-white bg-white/70 px-2.5 py-1.5 text-[13px] font-semibold text-ink-2"
                    >
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: r.synthetic ? PURPLE : GREEN }} aria-hidden />
                      <span lang="uz">{IND_LABEL[r.code]}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )
      )}
    </div>
  );
}

function TelegramLogo({ size }: { size: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-xl border border-white bg-white shadow-[0_6px_14px_-8px_rgba(31,90,224,0.45)]" style={{ width: size, height: size }} aria-hidden>
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="12" fill="#2AABEE" />
        <path d="M5.4 11.7 17 7.2c.55-.2 1.03.13.85.95l-2 9.4c-.15.67-.55.83-1.1.52l-3.05-2.25-1.47 1.42c-.16.16-.3.3-.62.3l.22-3.1 5.64-5.1c.25-.22-.05-.34-.38-.12l-6.97 4.39-3-.94c-.65-.2-.66-.65.14-.97z" fill="#fff" />
      </svg>
    </span>
  );
}

function LaterThumb({ list, size = 42 }: { list: Source[]; size?: number }) {
  return (
    <span className="relative shrink-0" style={{ width: size, height: size }} aria-hidden>
      {list.slice(0, 3).map((s, i) => (
        <span key={s.id} className="absolute" style={{ left: i * (size * 0.22), top: i * (size * 0.12), zIndex: 3 - i }}>
          <Logo s={s} size={Math.round(size * 0.62)} />
        </span>
      ))}
    </span>
  );
}

function StatusMini({ st }: { st: Status }) {
  return isSynth(st) ? <SynthChip small /> : st === "rejada" ? <span className="text-[10.5px] font-semibold text-muted">{tr("kutilmoqda")}</span> : <span className="text-[10.5px] font-semibold text-[#0f7a4f]">real</span>;
}

/** Tile: logo + name (≤2 lines) + one status chip. */
function TileBody({ it, stacked }: { it: Item; stacked?: boolean }) {
  const name = it.kind === "source" ? short(it.s).name : tr("Keyinchalik ({n})", { n: it.list.length });
  const logo = it.kind === "source" ? <Logo s={it.s} size={stacked ? 38 : 42} /> : <LaterThumb list={it.list} size={stacked ? 38 : 42} />;
  const chip = it.kind === "source" ? <StatusMini st={it.s.status} /> : <span className="text-[10.5px] font-semibold text-muted">{tr("keyinroq")}</span>;
  const led = it.kind === "source" ? <Led status={it.s.status} /> : null;
  const first = it.kind === "source" && minimal(it.s) ? (
    <span className="ml-1 inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#fff4d6] px-1.5 py-px text-[10px] font-bold text-[#8a5a00]" title={tr("Birinchi navbatdagi integratsiya")}>
      <span className="size-1.5 rounded-full bg-[#f2b42e]" aria-hidden />
      {tr("1-navbat")}
    </span>
  ) : null;
  if (stacked)
    return (
      <>
        <span className="grid h-10 place-items-center">{logo}</span>
        <span className="flex max-w-full items-start justify-center gap-1">
          {led && <span className="mt-1">{led}</span>}
          <span className="line-clamp-2 text-[12px] font-bold leading-tight text-ink" lang="uz">
            {name}
          </span>
        </span>
        <span className="flex items-center">
          {chip}
          {first}
        </span>
      </>
    );
  return (
    <>
      {logo}
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1.5">
          {led && <span className="mt-1">{led}</span>}
          <span className="line-clamp-2 text-[12.5px] font-bold leading-[1.2] text-ink" lang="uz">
            {name}
          </span>
        </span>
        <span className="mt-0.5 flex items-center pl-4">
          {chip}
          {first}
        </span>
      </span>
    </>
  );
}

function TileTip({ it, x, y, W, H, tileW, tileH }: { it: Item; x: number; y: number; W: number; H: number; tileW: number; tileH: number }) {
  const w = 290;
  const left = Math.min(Math.max(4, x < W / 2 ? x + tileW / 2 + 8 : x - tileW / 2 - w - 8), W - w - 4);
  const top = Math.min(Math.max(4, y - tileH / 2), H - 170);
  return (
    <div className="glass-strong pointer-events-none absolute z-20 px-3.5 py-3 fade-up" style={{ left, top, width: w }} role="tooltip">
      {it.kind === "later" ? (
        <>
          <div className="text-[13px] font-bold text-ink">{tr("Keyinchalik ({n})", { n: it.list.length })}</div>
          <ul className="mt-1 flex flex-col gap-0.5 text-[12.5px] text-ink-2" lang="uz">
            {it.list.map((s) => (
              <li key={s.id}>
                <b>{short(s).name}</b>
                {s.need_reason ? ` — ${uz(s.need_reason)}` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="flex items-start gap-1.5 text-[13px] font-bold leading-snug text-ink" lang="uz">
            <span className="mt-1">
              <Led status={it.s.status} />
            </span>
            <span>{it.s.agency}</span>
          </div>
          {isSynth(it.s.status) && (
            <div className="mt-1">
              <SynthChip small />
            </div>
          )}
          {it.s.need_reason && (
            <p className="mt-1.5 rounded-lg bg-[#fff8e6] px-2 py-1 text-[12px] leading-snug text-[#7a5200]" lang="uz">
              {uz(it.s.need_reason)}
            </p>
          )}
          {it.s.status !== "rejada" && (
            <p className="mt-1 text-[12.5px] leading-snug text-ink-2" lang="uz">
              {it.s.fields
                .slice(0, 5)
                .map((f) => f.split("(")[0].trim())
                .join(" · ")}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap gap-1">
            {it.s.indicators.slice(0, 4).map((i) => (
              <span key={i} className="rounded-full bg-[#eef3ff] px-1.5 py-0.5 text-[11px] font-semibold text-[#1d47b8]" lang="uz">
                {IND_LABEL[indCode(i)] ?? indCode(i)}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function CompactHub({ items, onOpen, onLater, reduced }: { items: Item[]; onOpen: (s: Source) => void; onLater: () => void; reduced: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative grid size-24 place-items-center rounded-full border-[3px] border-white bg-[radial-gradient(circle_at_50%_40%,#fff,#dbe6ff_55%,#9db8ff)] shadow-[0_0_40px_rgba(47,107,255,0.35)]">
        {!reduced && <span className="df-pulse-loop absolute inset-0 rounded-full border-2 border-primary" aria-hidden />}
        <div className="text-center">
          <IconShield size={26} className="mx-auto text-primary" />
          <div className="font-display text-[14px] font-extrabold text-ink">Risk</div>
        </div>
      </div>
      <div className="no-scrollbar -mx-4 flex w-[calc(100%+2rem)] snap-x gap-2 overflow-x-auto px-4 pb-1">
        {[{ kind: "source" as const, s: ORGINFO }, ...items].map((it, i) => (
          <button
            key={itemKey(it)}
            type="button"
            onClick={() => (it.kind === "source" ? onOpen(it.s) : onLater())}
            className={cx(
              "glass-strong relative flex w-[136px] shrink-0 snap-start flex-col items-center gap-1 !rounded-2xl px-1.5 py-2.5 text-center",

              it.kind === "later" && "opacity-75",
            )}
          >
            {!reduced && hasFlow(it) && it.kind === "source" && <span className="df-dot absolute right-2 top-2 size-1.5 rounded-full" style={{ background: it.s.status === "real" ? GREEN : PURPLE, animationDelay: `${(i % 6) * 0.45}s` }} aria-hidden />}
            <TileBody it={it} stacked />
          </button>
        ))}
      </div>
    </div>
  );
}

function LaterDrawer({ list, onClose, onOpen }: { list: Source[]; onClose: () => void; onOpen: (s: Source) => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#13234b]/20 p-4 backdrop-blur-[2px]" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="later-title" className="glass-strong fade-up w-full max-w-[440px] p-5">
        <div className="flex items-center justify-between">
          <h3 id="later-title" className="font-display text-[18px] font-extrabold text-ink">
            {tr("Keyinchalik ({n})", { n: list.length })}
          </h3>
          <button type="button" onClick={onClose} aria-label={tr("Yopish")} className="grid size-9 place-items-center rounded-full bg-white text-ink-2">
            <IconX size={18} />
          </button>
        </div>
        <ul className="mt-3 flex flex-col gap-2">
          {list.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onOpen(s)} className="flex w-full items-center gap-3 rounded-2xl bg-white/80 px-3 py-2.5 text-left hover:bg-white">
                <Logo s={s} size={38} />
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold text-ink" lang="uz">
                    {short(s).name}
                  </span>
                  <span className="block text-[13px] text-ink-2" lang="uz">
                    {s.need_reason ? uz(s.need_reason) : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
