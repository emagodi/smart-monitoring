import { useEffect, useMemo, useState, useCallback } from "react";
import { cachedGet, invalidateCache } from "../../lib/cache";
import { useAuth } from "../../context/AuthContext";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "";

export type Region = { id: number; name: string };
export type District = { id: number; name: string; regionId?: number | null; region_id?: number | null; region?: { id: number } | null };
export type Depot = { id: number; name: string; districtId?: number | null; district_id?: number | null; district?: { id: number; regionId?: number } | null };

const list = <T,>(payload: unknown): T[] => {
  if (Array.isArray(payload)) return payload as T[];
  const obj = payload as Record<string, unknown> | null;
  if (!obj) return [];
  for (const key of ["data", "content", "items", "records"]) {
    const v = obj[key];
    if (Array.isArray(v)) return v as T[];
  }
  return [];
};

export const districtRegionId = (d: District) => d.regionId ?? d.region_id ?? d.region?.id ?? null;
export const depotDistrictId = (d: Depot) => d.districtId ?? d.district_id ?? d.district?.id ?? null;

/** The signed-in user's area of responsibility (from Users → Area of responsibility). Most specific wins. */
export type Area = { level: "NATIONAL" | "REGION" | "DISTRICT" | "DEPOT"; regionId: number | null; districtId: number | null; depotId: number | null };

export const areaOf = (user: { regionId?: number | null; districtId?: number | null; depotId?: number | null } | null | undefined): Area => {
  const regionId = user?.regionId ?? null;
  const districtId = user?.districtId ?? null;
  const depotId = user?.depotId ?? null;
  const level = depotId != null ? "DEPOT" : districtId != null ? "DISTRICT" : regionId != null ? "REGION" : "NATIONAL";
  return { level, regionId, districtId, depotId };
};

/** Ids inside the user's area, or null for national users (no limit). Mirrors AccessScopeService on the backend. */
export type AreaIds = { regionIds: Set<number>; districtIds: Set<number>; depotIds: Set<number> } | null;

export function areaIdsOf(area: Area, districts: District[], depots: Depot[]): AreaIds {
  if (area.level === "NATIONAL") return null;
  const districtRegion = new Map(districts.map((d) => [d.id, districtRegionId(d)]));
  let depotIds: number[];
  let districtIds: number[];
  if (area.level === "DEPOT") {
    depotIds = [area.depotId as number];
    const own = depots.find((d) => d.id === area.depotId);
    const dist = (own ? depotDistrictId(own) : null) ?? area.districtId;
    districtIds = dist != null ? [dist] : [];
  } else if (area.level === "DISTRICT") {
    districtIds = [area.districtId as number];
    depotIds = depots.filter((d) => depotDistrictId(d) === area.districtId).map((d) => d.id);
  } else {
    districtIds = districts.filter((d) => districtRegionId(d) === area.regionId).map((d) => d.id);
    const inRegion = new Set(districtIds);
    depotIds = depots.filter((d) => inRegion.has(depotDistrictId(d) ?? -1)).map((d) => d.id);
  }
  const regionIds = new Set<number>();
  if (area.regionId != null) regionIds.add(area.regionId);
  districtIds.forEach((id) => {
    const r = districtRegion.get(id);
    if (r != null) regionIds.add(r);
  });
  return { regionIds, districtIds: new Set(districtIds), depotIds: new Set(depotIds) };
}

/** Keep only the items inside the area (all of them for national users). */
export const inArea = <T extends { id: number }>(items: T[], ids: Set<number> | null | undefined) =>
  ids ? items.filter((i) => ids.has(Number(i.id))) : items;

export type GeoPath = { regionId: number | null; regionName: string; districtId: number | null; districtName: string; depotName: string };

/**
 * Loads the Region → District → Depot hierarchy once and offers lookups.
 * regions / districts / depots are limited to the signed-in user's area of responsibility, so every filter and
 * picker built from them only offers what the user may see. The lookups (pathOf, *ById) still know the whole
 * hierarchy so names always resolve.
 */
export function useGeography(token: string | null) {
  const { user } = useAuth();
  const regionKey = user?.regionId ?? null;
  const districtKey = user?.districtId ?? null;
  const depotKey = user?.depotId ?? null;
  const [regions, setRegions] = useState<Region[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [depots, setDepots] = useState<Depot[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!token) return;
    // Cached for the session (5 min): the hierarchy rarely changes and many screens need it.
    const get = (url: string) => cachedGet<unknown>(`${API_BASE_URL}${url}`, token, 300_000).catch(() => []);
    void Promise.all([get("/api/v1/regions"), get("/api/v1/districts?page=0&size=1000"), get("/api/v1/depots")]).then(([r, d, p]) => {
      setRegions(list<Region>(r).slice().sort((a, b) => a.name.localeCompare(b.name)));
      setDistricts(list<District>(d).slice().sort((a, b) => a.name.localeCompare(b.name)));
      setDepots(list<Depot>(p).slice().sort((a, b) => a.name.localeCompare(b.name)));
      setLoaded(true);
    });
  }, [token, version]);

  const lookup = useMemo(() => {
    const regionById = new Map(regions.map((r) => [r.id, r]));
    const districtById = new Map(districts.map((d) => [d.id, d]));
    const depotById = new Map(depots.map((d) => [d.id, d]));
    const pathOf = (depotId?: number | null): GeoPath => {
      const depot = depotId != null ? depotById.get(depotId) : undefined;
      const district = depot ? districtById.get(depotDistrictId(depot) ?? -1) : undefined;
      const region = district ? regionById.get(districtRegionId(district) ?? -1) : undefined;
      return {
        regionId: region?.id ?? null,
        regionName: region?.name ?? (depot ? "Unmapped region" : "—"),
        districtId: district?.id ?? null,
        districtName: district?.name ?? (depot ? "Unmapped district" : "—"),
        depotName: depot?.name ?? (depotId != null ? `Depot ${depotId}` : "No depot"),
      };
    };
    return { regionById, districtById, depotById, pathOf };
  }, [depots, districts, regions]);

  const area = useMemo(() => areaOf({ regionId: regionKey, districtId: districtKey, depotId: depotKey }), [regionKey, districtKey, depotKey]);
  const areaIds = useMemo(() => areaIdsOf(area, districts, depots), [area, districts, depots]);
  const scoped = useMemo(
    () => ({ regions: inArea(regions, areaIds?.regionIds), districts: inArea(districts, areaIds?.districtIds), depots: inArea(depots, areaIds?.depotIds) }),
    [regions, districts, depots, areaIds],
  );

  /** Re-read the hierarchy after a region / district / depot was created, renamed or removed. */
  const refresh = useCallback(() => {
    invalidateCache("/api/v1/regions");
    invalidateCache("/api/v1/districts");
    invalidateCache("/api/v1/depots");
    setVersion((v) => v + 1);
  }, []);

  // One stable object per data change. Returning a fresh object on every render made every screen that lists
  // `geo` in a dependency array re-run its effects on each render (on the Transformers page: an endless
  // fetch/render loop that froze clicks and paging).
  return useMemo(
    () => ({ ...scoped, allRegions: regions, allDistricts: districts, allDepots: depots, area, areaIds, loaded, refresh, ...lookup }),
    [scoped, regions, districts, depots, area, areaIds, loaded, refresh, lookup],
  );
}

/** Suggest a depot from free text such as the partner's station name ("Kuwadzana"). */
export const suggestDepot = (depots: Depot[], ...hints: Array<string | null | undefined>) => {
  const words = hints
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 4);
  if (!words.length) return null;
  let best: { depot: Depot; score: number } | null = null;
  for (const d of depots) {
    const name = d.name.toLowerCase();
    const score = words.reduce((s, w) => s + (name.includes(w) ? w.length : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { depot: d, score };
  }
  return best?.depot ?? null;
};
