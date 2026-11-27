// Stand-in for the decision engine (a black box to the rest of the system).
// For each load, earliest pickup first, pick the nearest truck not already used.
// Shortcut: straight-line miles; ignores hours of service and destination.
// Deliberate flaw (Failure 2): it ignores equipment, so it can put a dry van on a load that
// needs a reefer. B2 would catch that with an equipment hard-rule check; this stand-in's
// checks (run.ts hardRuleChecks) don't include equipment, so the planner catches it instead.

export const MODEL_VERSION = 'nearest-truck-0.1'

export interface Recommendation {
  loadId: string
  truckId: string | null
  miles: number | null
}

export function recommend(snapshot: { trucks: any[]; loads: any[] }): Recommendation[] {
  const used = new Set<string>()
  const loads = [...snapshot.loads].sort((a, b) => a.pickup_at.localeCompare(b.pickup_at))

  return loads.map((load) => {
    let best: { truckId: string; miles: number } | null = null
    for (const t of snapshot.trucks) {
      if (used.has(t.id) || t.lat == null) continue
      const miles = milesBetween(load.origin_lat, load.origin_lon, t.lat, t.lon)
      if (!best || miles < best.miles) best = { truckId: t.id, miles }
    }
    if (best) used.add(best.truckId)
    return { loadId: load.id, truckId: best?.truckId ?? null, miles: best ? Math.round(best.miles) : null }
  })
}

export function milesBetween(lat1: number, lon1: number, lat2: number, lon2: number) {
  const rad = (d: number) => (d * Math.PI) / 180
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2
  return 3959 * 2 * Math.asin(Math.sqrt(a))
}
