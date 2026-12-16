import { useEffect, useState } from 'react';
import { parseWarehouseCatalog, type WarehouseCatalog, type WarehouseFacility } from '../../../../packages/warehouse-catalog/src';

export type { WarehouseCatalog, WarehouseFacility, WarehouseSource } from '../../../../packages/warehouse-catalog/src';

export function isMappedFacility(facility: WarehouseFacility): facility is WarehouseFacility & { longitude: number; latitude: number } {
  return facility.longitude !== null && facility.latitude !== null && facility.locationPrecision !== 'unlocated';
}

export function displayedFacilities(facilities: WarehouseFacility[], includeUncertain: boolean, includeHistorical: boolean): WarehouseFacility[] {
  return facilities.filter(facility => facility.status === 'current' || (facility.status === 'uncertain' && includeUncertain) || (facility.status === 'historical' && includeHistorical));
}

/** Separate public-source catalog. It never enters the pricing model or worker. */
export function useWarehouseCatalog() {
  const [catalog, setCatalog] = useState<WarehouseCatalog | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(false), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(false);
    fetch(`${import.meta.env.BASE_URL}maps/warehouses.json`, { signal: controller.signal, cache: 'no-cache' })
      .then(response => { if (!response.ok) throw new Error('Warehouse catalog unavailable.'); return response.json(); })
      .then(value => { const parsed = parseWarehouseCatalog(value); if (!controller.signal.aborted) { setCatalog(parsed); setLoading(false); } })
      .catch(() => { if (!controller.signal.aborted) { setError(true); setLoading(false); } });
    return () => controller.abort();
  }, [attempt]);
  return { catalog, loading, error, retry: () => setAttempt(value => value + 1) };
}
