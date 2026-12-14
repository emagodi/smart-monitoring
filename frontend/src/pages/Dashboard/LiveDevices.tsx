import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Radio, Search, Siren } from "lucide-react";
import { cachedGet } from "../../lib/cache";
import { API_BASE_URL, type GeoPath } from "../Registry/geo";
import { fmtNum, timeAgo } from "../../components/ui/page";

/**
 * Live telemetry on the dashboard: one card per transformer device (status, signal, arm state, alerts, gateway),
 * with All / Online / Warning / Offline tabs. Uses the same server-side list as the Transformers page, so it is
 * already limited to the user's region / district / depot. Busiest (most open alerts) first.
 */

type Status = "ONLINE" | "DELAYED" | "OFFLINE" | "NEVER_SEEN" | "NO_DEVICE";
type Row = {
  id: number;
  name: string;
  transformerNumber?: string | null;
  type?: "GROUND_MOUNTED" | "POLE_MOUNTED" | null;
  depotId?: number | null;
  lastSignalAt?: string | null;
  status: Status;
  controllerCount: number;
  reportedArmState?: "ARMED" | "DISARMED" | null;
  openAlerts: number;
};
type PageResponse = { content: Row[]; totalElements: number; counts?: Partial<Record<Status, number>> };
type GatewayLink = { gatewayId: number; name?: string | null; rssi?: number | null; gatewayCount: number };

type Tab = "ALL" | "ONLINE" | "WARNING" | "OFFLINE";
const TABS: Array<{ id: Tab; label: string; dot: string; statuses: string }> = [
  { id: "ALL", label: "All", dot: "bg-blue-600", statuses: "" },
  { id: "ONLINE", label: "Online", dot: "bg-emerald-500", statuses: "ONLINE" },
  { id: "WARNING", label: "Warning", dot: "bg-amber-500", statuses: "DELAYED" },
  { id: "OFFLINE", label: "Offline", dot: "bg-red-500", statuses: "OFFLINE,NEVER_SEEN" },
];

const STATUS_PILL: Record<Status, { label: string; cls: string; dot: string }> = {
  ONLINE: { label: "Online", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300", dot: "bg-emerald-500" },
  DELAYED: { label: "Warning", cls: "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300", dot: "bg-amber-500" },
  OFFLINE: { label: "Offline", cls: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300", dot: "bg-red-500" },
  NEVER_SEEN: { label: "Never heard", cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300", dot: "bg-slate-400" },
  NO_DEVICE: { label: "No device", cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300", dot: "bg-slate-300" },
};

const PAGE = 9;

export default function LiveDevices({ token, pathOf }: { token: string | null; pathOf: (depotId?: number | null) => GeoPath }) {
  const [tab, setTab] = useState<Tab>("ALL");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [data, setData] = useState<PageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gateways, setGateways] = useState<Record<string, GatewayLink>>({});

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!token) return;
    cachedGet<Record<string, GatewayLink>>(`${API_BASE_URL}/api/v1/gateways/links/by-transformer`, token, 30_000)
      .then((m) => setGateways(m ?? {}))
      .catch(() => setGateways({}));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let live = true;
    const qs = new URLSearchParams({ page: "0", size: String(PAGE), sort: "alerts", dir: "desc" });
    const statuses = TABS.find((t) => t.id === tab)?.statuses;
    if (statuses) qs.set("status", statuses);
    if (debounced) qs.set("q", debounced);
    setLoading(true);
    cachedGet<PageResponse>(`${API_BASE_URL}/api/v1/transformers/registry/page?${qs}`, token, 20_000)
      .then((r) => {
        if (!live) return;
        setData(r);
        setError(null);
      })
      .catch(() => live && setError("Could not load live devices."))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [token, tab, debounced]);

  // Counts are kept from the last answer so the tab badges don't blink while a tab loads.
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  useEffect(() => {
    if (data?.counts) setCounts(data.counts);
  }, [data]);
  const n = (s: Status) => counts[s] ?? 0;
  const tabCount: Record<Tab, number> = {
    ALL: n("ONLINE") + n("DELAYED") + n("OFFLINE") + n("NEVER_SEEN") + n("NO_DEVICE"),
    ONLINE: n("ONLINE"),
    WARNING: n("DELAYED"),
    OFFLINE: n("OFFLINE") + n("NEVER_SEEN"),
  };
  const rows = data?.content ?? [];
  const viewAll = `/transformers${tab === "ALL" ? "" : `?status=${TABS.find((t) => t.id === tab)?.statuses}`}`;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,34,51,0.04)] sm:p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-blue-700 dark:text-blue-300">Live telemetry</p>
          <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">Transformer devices</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm text-slate-500 focus-within:border-blue-500 dark:border-slate-700">
            <Search className="h-4 w-4" aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search devices"
              placeholder="Name, number or EUI"
              className="w-44 bg-transparent text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
            />
          </label>
          <Link
            to={viewAll}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-slate-700 transition hover:border-blue-300 hover:text-blue-700 dark:border-slate-700 dark:text-slate-200"
          >
            View all <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <div role="tablist" aria-label="Device status" className="mt-4 flex flex-wrap gap-2">
        {TABS.map((t) => {
          const on = t.id === tab;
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
              <span className={`h-2 w-2 rounded-full ${on ? "bg-white" : t.dot}`} />
              {t.label}
              <span className={`rounded-full px-2 py-0.5 text-xs ${on ? "bg-white/20" : "bg-slate-100 dark:bg-slate-800"}`}>{fmtNum(tabCount[t.id])}</span>
            </button>
          );
        })}
      </div>

      {error ? <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p> : null}

      <div className="mt-4 grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
        {loading && !rows.length
          ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[232px] animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800" />)
          : rows.map((r) => <DeviceCard key={r.id} row={r} path={pathOf(r.depotId)} gateway={gateways[String(r.id)]} />)}
      </div>
      {!loading && !rows.length && !error ? (
        <p className="mt-2 rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500 dark:bg-slate-800/50">No devices in this view.</p>
      ) : null}
      {data && data.totalElements > rows.length ? (
        <p className="mt-4 text-center text-xs text-slate-500">
          Showing the {rows.length} busiest of {fmtNum(data.totalElements)} ·{" "}
          <Link to={viewAll} className="font-semibold text-blue-700 hover:underline dark:text-blue-300">
            open the full list
          </Link>
        </p>
      ) : null}
    </section>
  );
}

function DeviceCard({ row, path, gateway }: { row: Row; path: GeoPath; gateway?: GatewayLink }) {
  const s = STATUS_PILL[row.status] ?? STATUS_PILL.NO_DEVICE;
  const arm = row.reportedArmState === "ARMED" ? "Armed" : row.reportedArmState === "DISARMED" ? "Disarmed" : "—";
  const rssi = gateway?.rssi != null ? `${gateway.rssi} dBm` : "—";
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500/50">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-extrabold tracking-wide text-blue-800 dark:bg-blue-500/10 dark:text-blue-300">
          {row.type === "POLE_MOUNTED" ? "PMT" : row.type === "GROUND_MOUNTED" ? "GMT" : "TX"}
        </span>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${s.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
          {s.label}
        </span>
      </div>
      <div className="min-w-0">
        <h3 className="truncate text-[15px] font-bold text-slate-900 dark:text-white" title={row.name}>
          {row.name}
        </h3>
        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
          {path.regionName} › {path.districtName} › {path.depotName}
          {row.transformerNumber ? ` · #${row.transformerNumber}` : ""}
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
        <div className="min-w-0">
          <dt className="text-[11px] text-slate-500 dark:text-slate-400">Signal</dt>
          <dd className="truncate text-sm font-bold text-slate-900 dark:text-white">{rssi}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-slate-500 dark:text-slate-400">Arm state</dt>
          <dd className="truncate text-sm font-bold text-slate-900 dark:text-white">{arm}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-slate-500 dark:text-slate-400">Devices</dt>
          <dd className="truncate text-sm font-bold text-slate-900 dark:text-white">{row.controllerCount}</dd>
        </div>
      </dl>
      <div className="flex min-w-0 items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
        {row.openAlerts > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-bold text-red-700 dark:bg-red-500/10 dark:text-red-300">
            <Siren className="h-3 w-3" /> {row.openAlerts} open
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">No alerts</span>
        )}
        {gateway?.name ? (
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            <Radio className="h-3 w-3 shrink-0" /> via {gateway.name}
          </span>
        ) : null}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        <span className="text-xs text-slate-500 dark:text-slate-400">Last signal {timeAgo(row.lastSignalAt)}</span>
        <Link
          to={`/transformer/${row.id}`}
          className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-blue-50 px-3 text-[13px] font-semibold text-blue-800 transition hover:bg-blue-100 dark:bg-blue-500/10 dark:text-blue-300"
        >
          View details <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </article>
  );
}
