import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import {
  BellRing,
  CarFront,
  Clock3,
  Gauge,
  RefreshCcw,
  Search,
  ShieldCheck,
  Siren,
  Truck,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useGeography } from "../Registry/geo";
import { useScope } from "../../lib/scope";
import IncidentDrawer from "./IncidentDrawer";
import { EmptyRow, Pager, SkeletonRows, SortHeader, useTableSort } from "../../components/ui/page";
import {
  API_BASE_URL,
  Board,
  BoardCase,
  EVENT_META,
  STEP_META,
  Vehicle,
  stepOf,
  type EventKind,
  type Step,
  activeDispatch,
  apiError,
  eventKind,
  eventText,
  formatElapsed,
  formatTime,
  minutesSince,
  normalizeList,
  outcomeChip,
  outcomeLabel,
  slaTone,
  stageStartedAt,
  statusOf,
  vehicleLabel,
} from "./shared";

type Summary = {
  open: number;
  newCount: number;
  last24h: number;
  realThreats30d: number;
  falseAlarms30d: number;
  technicalFaults30d: number;
  avgAcknowledgeMinutes?: number | null;
  avgDispatchMinutes?: number | null;
  avgArrivalMinutes?: number | null;
  avgCloseMinutes?: number | null;
};

const REFRESH_MS = 15000;

type Tab = "OPEN" | Step;
type SortKey = "id" | "transformer" | "partner" | "step" | "triggers" | "detected" | "time" | "handler";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "OPEN", label: "All open" },
  { id: "NEW", label: "New" },
  { id: "ACKNOWLEDGED", label: "Acknowledged" },
  { id: "ON_SITE", label: "On site" },
  { id: "CLOSED", label: "Closed · 24 h" },
];
const selectCls =
  "h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";
const SOUND_KEY = "responseDesk.sound";

/** Short two-tone chime via WebAudio: no audio file needed. */
const chime = () => {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 660].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.22 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.22 + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.22);
      osc.stop(ctx.currentTime + i * 0.22 + 0.22);
    });
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    /* audio unavailable */
  }
};

export default function ResponseDesk() {
  const { token, hasPermission } = useAuth();
  const headers = useMemo(() => (token ? { Authorization: `Bearer ${token}` } : undefined), [token]);
  const [rawBoard, setBoard] = useState<Board | null>(null);
  const geo = useGeography(token);
  const { isDepot } = useScope();
  // Alerts carry a depot id; show the depot's real name from the geography instead of the stored placeholder.
  const board = useMemo<Board | null>(() => {
    if (!rawBoard || !geo.loaded) return rawBoard;
    const fix = (c: BoardCase) => {
      const name = c.alert.depotId != null ? geo.depotById.get(c.alert.depotId)?.name : undefined;
      return name ? { ...c, alert: { ...c.alert, depotName: name } } : c;
    };
    return { ...rawBoard, open: rawBoard.open.map(fix), recentlyClosed: (rawBoard.recentlyClosed ?? []).map(fix) };
  }, [rawBoard, geo.loaded, geo.depotById]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [search, setSearch] = useState("");
  const [depotFilter, setDepotFilter] = useState("all");
  const [partnerFilter, setPartnerFilter] = useState("all");
  const [eventFilter, setEventFilter] = useState("all");
  const [tab, setTab] = useState<Tab>("OPEN");
  const [sound, setSound] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const knownNew = useRef<Set<number> | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      try {
        if (!quiet) setLoading(true);
        const [b, v, s] = await Promise.all([
          axios.get(`${API_BASE_URL}/api/v1/response/board`, { headers }),
          axios.get(`${API_BASE_URL}/api/v1/response/vehicles`, { headers }).catch(() => ({ data: [] })),
          axios.get(`${API_BASE_URL}/api/v1/alerts/summary`, { headers }).catch(() => ({ data: null })),
        ]);
        const next = b.data as Board;
        // Chime when an alert we have not seen before lands in "New".
        const newIds = new Set(next.open.filter((c) => statusOf(c.alert) === "NEW").map((c) => c.alert.id));
        if (knownNew.current && sound) {
          for (const id of newIds) {
            if (!knownNew.current.has(id)) {
              chime();
              break;
            }
          }
        }
        knownNew.current = newIds;
        setBoard(next);
        setVehicles(normalizeList<Vehicle>(v.data));
        setSummary(s.data as Summary | null);
        setError(null);
      } catch (e) {
        setError(apiError(e, "Could not load the response board."));
      } finally {
        setLoading(false);
      }
    },
    [headers, sound]
  );

  useEffect(() => {
    if (!token) return;
    void load();
    const poll = window.setInterval(() => void load(true), REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 30000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load, token]);

  const toggleSound = () => {
    setSound((s) => {
      try {
        localStorage.setItem(SOUND_KEY, s ? "off" : "on");
      } catch {
        /* ignore */
      }
      if (!s) chime();
      return !s;
    });
  };

  // Everything on the desk: open incidents plus the ones closed in the last 24 hours.
  const all = useMemo(() => (board ? [...board.open, ...(board.recentlyClosed ?? [])] : []), [board]);

  const depots = useMemo(() => [...new Set(all.map((c) => c.alert.depotName).filter(Boolean) as string[])].sort(), [all]);
  const partners = useMemo(
    () => [...new Set(all.map((c) => c.alert.supplierName || c.alert.supplierCode).filter(Boolean) as string[])].sort(),
    [all]
  );
  const eventKinds = useMemo(() => [...new Set(all.map((c) => eventKind(c.alert)))].sort() as EventKind[], [all]);

  // Search and the drop-down filters (the step tabs come after, so their counts follow these filters).
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter(({ alert: a }) => {
      if (depotFilter !== "all" && a.depotName !== depotFilter) return false;
      if (partnerFilter !== "all" && (a.supplierName || a.supplierCode) !== partnerFilter) return false;
      if (eventFilter !== "all" && eventKind(a) !== eventFilter) return false;
      if (!q) return true;
      return [String(a.id), a.transformerName, a.depotName, a.deviceName, a.deviceId, a.value, a.message, a.supplierName, a.assignedToName, a.assignedToEmail]
        .filter(Boolean)
        .some((t) => String(t).toLowerCase().includes(q));
    });
  }, [all, depotFilter, eventFilter, partnerFilter, search]);

  const stepCounts = useMemo(() => {
    const out: Record<Step, number> = { NEW: 0, ACKNOWLEDGED: 0, ON_SITE: 0, CLOSED: 0 };
    filtered.forEach((c) => (out[stepOf(c.alert)] += 1));
    return out;
  }, [filtered]);

  const rows = useMemo(
    () => filtered.filter((c) => (tab === "OPEN" ? stepOf(c.alert) !== "CLOSED" : stepOf(c.alert) === tab)),
    [filtered, tab]
  );

  const STEP_ORDER: Record<Step, number> = { NEW: 0, ACKNOWLEDGED: 1, ON_SITE: 2, CLOSED: 3 };
  const { sorted, sort, onSort } = useTableSort<BoardCase, SortKey>(
    rows,
    {
      id: (c: BoardCase) => c.alert.id,
      transformer: (c: BoardCase) => c.alert.transformerName,
      partner: (c: BoardCase) => c.alert.supplierName || c.alert.supplierCode,
      step: (c: BoardCase) => STEP_ORDER[stepOf(c.alert)],
      triggers: (c: BoardCase) => c.alert.occurrenceCount ?? 1,
      detected: (c: BoardCase) => new Date(c.alert.createdAt || 0).getTime(),
      time: (c: BoardCase) => minutesSince(stepOf(c.alert) === "CLOSED" ? c.alert.closedAt : stageStartedAt(c.alert), now) ?? 0,
      handler: (c: BoardCase) => c.alert.assignedToName || c.alert.assignedToEmail,
    },
    // Longest waiting first: that is the one breaching its target.
    { key: "time", dir: -1 }
  );

  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  useEffect(() => setPage(0), [tab, search, depotFilter, partnerFilter, eventFilter, pageSize, sort]);
  const shown = sorted.slice(page * pageSize, page * pageSize + pageSize);

  const selected = useMemo(() => {
    if (selectedId == null || !board) return null;
    return [...board.open, ...board.recentlyClosed].find((c) => c.alert.id === selectedId) || null;
  }, [board, selectedId]);

  const totalOpen = board?.open.length ?? 0;
  const vehiclesTotal = (board?.vehiclesAvailable ?? 0) + (board?.vehiclesDispatched ?? 0) + (board?.vehiclesOutOfService ?? 0);

  return (
    <div className="space-y-4">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-2xl ptel-hero px-5 py-4 shadow-[0_18px_40px_-24px_rgba(0,124,190,0.7)]">
        <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-red-500/20 blur-3xl" />
        <div className="pointer-events-none absolute bottom-0 left-1/3 h-40 w-80 rounded-full bg-sky-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-sky-200/80">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              Live · refreshes every 15s
            </p>
            <h1 className="mt-0.5 text-xl font-semibold tracking-tight sm:text-2xl">Response Desk</h1>
            <p className="mt-1 max-w-xl text-sm text-blue-100/80">
              Every intrusion from detection to closure, in the same four steps as the mobile app: acknowledge, get the team on site, close with what they found.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleSound}
              className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-2 text-xs font-semibold ring-1 ring-white/15 transition hover:bg-white/15"
              title="Play a chime when a new alert arrives"
            >
              {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              {sound ? "Chime on" : "Chime off"}
            </button>
            {hasPermission("fleet.read") ? (
              <Link to="/fleet" className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-2 text-xs font-semibold ring-1 ring-white/15 transition hover:bg-white/15">
                <Truck className="h-4 w-4" /> Fleet
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 transition hover:bg-blue-50"
            >
              <RefreshCcw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
        </div>

        <div className="relative mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <HeroStat icon={<Siren className="h-4 w-4" />} label="Open incidents" value={totalOpen} accent="text-red-300" />
          <HeroStat icon={<BellRing className="h-4 w-4" />} label="Waiting for ack" value={board?.open.filter((c) => stepOf(c.alert) === "NEW").length ?? 0} accent="text-amber-300" />
          <HeroStat
            icon={<CarFront className="h-4 w-4" />}
            label="Vehicles free"
            value={`${board?.vehiclesAvailable ?? 0}/${vehiclesTotal}`}
            accent="text-emerald-300"
          />
          <HeroStat icon={<Clock3 className="h-4 w-4" />} label="Avg to acknowledge" value={fmtMin(summary?.avgAcknowledgeMinutes)} />
          <HeroStat icon={<Gauge className="h-4 w-4" />} label="Avg to arrive" value={fmtMin(summary?.avgArrivalMinutes)} />
          <HeroStat
            icon={<ShieldCheck className="h-4 w-4" />}
            label="Real threats · 30d"
            value={summary ? `${summary.realThreats30d ?? 0} / ${(summary.realThreats30d ?? 0) + (summary.falseAlarms30d ?? 0) + (summary.technicalFaults30d ?? 0)}` : "—"}
          />
        </div>
      </section>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</div>
      ) : null}

      {/* Incidents: one table with filters (replaces the stage lanes) */}
      <section className="ui-panel overflow-hidden">
        <div className="space-y-3 border-b border-slate-200/80 p-4 dark:border-slate-800">
          <div role="tablist" aria-label="Incident step" className="flex flex-wrap gap-2">
            {TABS.map((t) => {
              const on = t.id === tab;
              const n = t.id === "OPEN" ? stepCounts.NEW + stepCounts.ACKNOWLEDGED + stepCounts.ON_SITE : stepCounts[t.id];
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTab(t.id)}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition ${
                    on
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${on ? "bg-white" : t.id === "OPEN" ? "bg-slate-400" : STEP_META[t.id].dot}`} />
                  {t.label}
                  <span className={`rounded-full px-2 py-0.5 text-xs ${on ? "bg-white/20" : "bg-slate-100 dark:bg-slate-800"}`}>{n}</span>
                </button>
              );
            })}
          </div>
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,200px))]">
            <label className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm focus-within:border-blue-500 dark:border-slate-700 dark:bg-slate-900">
              <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search incidents"
                placeholder="Search transformer, incident #, device, handler…"
                className="w-full bg-transparent outline-none placeholder:text-slate-400 dark:text-slate-100"
              />
            </label>
            {isDepot ? (
              <span className="hidden md:block" />
            ) : (
              <select aria-label="Depot" value={depotFilter} onChange={(e) => setDepotFilter(e.target.value)} className={selectCls}>
                <option value="all">All depots</option>
                {depots.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
            <select aria-label="Partner" value={partnerFilter} onChange={(e) => setPartnerFilter(e.target.value)} className={selectCls}>
              <option value="all">All partners</option>
              {partners.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select aria-label="Trigger" value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} className={selectCls}>
              <option value="all">All triggers</option>
              {eventKinds.map((k) => (
                <option key={k} value={k}>
                  {EVENT_META[k].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-left">
            <thead>
              <tr>
                <SortHeader k="id" sort={sort} onSort={onSort}>Incident</SortHeader>
                <SortHeader k="transformer" sort={sort} onSort={onSort}>Transformer</SortHeader>
                <SortHeader k="partner" sort={sort} onSort={onSort}>Partner</SortHeader>
                <SortHeader k="step" sort={sort} onSort={onSort}>Step</SortHeader>
                <SortHeader k="triggers" sort={sort} onSort={onSort}>Triggers</SortHeader>
                <SortHeader k="detected" sort={sort} onSort={onSort}>Detected</SortHeader>
                <SortHeader k="time" sort={sort} onSort={onSort}>{tab === "CLOSED" ? "Outcome" : "Time in step"}</SortHeader>
                <SortHeader k="handler" sort={sort} onSort={onSort}>Handled by</SortHeader>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && !board ? (
                <SkeletonRows rows={6} cols={9} />
              ) : shown.length === 0 ? (
                <EmptyRow cols={9}>{tab === "CLOSED" ? "No incidents closed in the last 24 hours match." : "No open incidents match these filters."}</EmptyRow>
              ) : (
                shown.map((c) => {
                  const a = c.alert;
                  const ev = EVENT_META[eventKind(a)];
                  const step = stepOf(a);
                  const d = activeDispatch(c.dispatches);
                  const path = geo.pathOf(a.depotId);
                  const outcome = a.outcome || (statusOf(a) === "FALSE_ALARM" ? "FALSE_ALARM" : null);
                  return (
                    <tr
                      key={a.id}
                      onClick={() => setSelectedId(a.id)}
                      className={`cursor-pointer ${step === "NEW" ? "bg-red-50/50 dark:bg-red-500/5" : ""}`}
                    >
                      <td>
                        <div className="flex items-center gap-2.5">
                          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${ev.tone}`}>{ev.icon}</span>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">#{a.id}</p>
                            <p className="max-w-[180px] truncate text-slate-500">{eventText(a)}</p>
                          </div>
                        </div>
                      </td>
                      <td>
                        <p className="max-w-[240px] truncate font-semibold text-slate-900 dark:text-slate-100" title={a.transformerName || ""}>
                          {a.transformerName || "Unknown transformer"}
                        </p>
                        <p className="max-w-[240px] truncate text-slate-500">
                          {path.regionId != null ? `${path.regionName} › ${path.districtName} › ${path.depotName}` : a.depotName || (a.depotId != null ? `Depot ${a.depotId}` : "No depot")}
                        </p>
                      </td>
                      <td className="text-slate-700 dark:text-slate-200">{a.supplierName || a.supplierCode || "—"}</td>
                      <td>
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STEP_META[step].chip}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${STEP_META[step].dot}`} />
                          {STEP_META[step].label}
                        </span>
                        {d ? (
                          <p className="mt-1 flex items-center gap-1 text-[11px] text-blue-700 dark:text-blue-300">
                            <Truck className="h-3 w-3" /> {vehicleLabel(d)}
                          </p>
                        ) : null}
                      </td>
                      <td>
                        {(a.occurrenceCount ?? 1) > 1 ? (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700 dark:bg-red-500/10 dark:text-red-300">×{a.occurrenceCount}</span>
                        ) : (
                          <span className="text-slate-500">1</span>
                        )}
                      </td>
                      <td>
                        <p className="whitespace-nowrap text-slate-800 dark:text-slate-100">{formatTime(a.createdAt)}</p>
                        <p className="text-slate-500">{formatElapsed(minutesSince(a.createdAt, now))} ago</p>
                      </td>
                      <td>
                        {step === "CLOSED" ? (
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${outcomeChip(outcome)}`}>{outcomeLabel(outcome)}</span>
                        ) : (
                          <span className={`inline-flex items-center gap-1 whitespace-nowrap font-semibold ${slaTone(a, now)}`}>
                            <Clock3 className="h-3.5 w-3.5" />
                            {formatElapsed(minutesSince(stageStartedAt(a), now))}
                          </span>
                        )}
                      </td>
                      <td className="max-w-[180px] truncate text-slate-600 dark:text-slate-300">{a.assignedToName || a.assignedToEmail || "Unassigned"}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(a.id);
                          }}
                          className={`inline-flex min-h-9 items-center rounded-lg px-3 text-xs font-semibold transition ${
                            step === "NEW" ? "bg-red-600 text-white hover:bg-red-700" : "bg-blue-50 text-blue-800 hover:bg-blue-100 dark:bg-blue-500/10 dark:text-blue-300"
                          }`}
                        >
                          {step === "NEW" ? "Acknowledge" : step === "CLOSED" ? "View" : "Open"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pager page={page} pageSize={pageSize} total={sorted.length} onPage={setPage} onPageSize={setPageSize} />
      </section>

      <IncidentDrawer item={selected} vehicles={vehicles} onClose={() => setSelectedId(null)} onChanged={() => void load(true)} />
    </div>
  );
}

function HeroStat({ icon, label, value, accent }: { icon: ReactNode; label: string; value: string | number; accent?: string }) {
  return (
    <div className="rounded-2xl bg-white/[0.07] p-3 ring-1 ring-white/10 backdrop-blur">
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-blue-100/75">
        <span className={accent || "text-blue-200"}>{icon}</span>
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold tracking-tight">{value}</p>
    </div>
  );
}

const fmtMin = (m?: number | null) => (m == null ? "—" : m < 60 ? `${m.toFixed(m < 10 ? 1 : 0)} min` : `${(m / 60).toFixed(1)} h`);
