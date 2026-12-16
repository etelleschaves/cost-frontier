import type { FeatureCollection } from 'geojson';
import type { SurfaceResult } from './surface';

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const FIXED_SOURCES = ['cost-bands', 'gateway-regions', 'gateway-frontier', 'unavailable', 'no-road'] as const;
interface Source { setData(data: FeatureCollection): unknown }
interface SourceMap { getSource(id: string): unknown }

/** Avoid retiling unchanged regional geometry during budget-only updates.
 * Source identity is checked too: a recreated map/style must always be filled. */
export class SurfaceSourceWriter {
  private key: string | null = null;
  private sources: unknown[] = [];

  reset() { this.key = null; this.sources = []; }

  update(map: SourceMap, surface: SurfaceResult | null) {
    const sources = FIXED_SOURCES.map(id => map.getSource(id));
    const key = surface?.costFieldKey ?? null;
    const unchanged = key !== null && key === this.key && sources.every((source, index) => source && source === this.sources[index]);
    const write = (id: string, data: FeatureCollection) => {
      const source = map.getSource(id) as Source | undefined;
      source?.setData(data);
    };
    if (!unchanged) {
      write('cost-bands', surface?.costBands ?? EMPTY);
      write('gateway-regions', surface?.gatewayRegions ?? EMPTY);
      write('gateway-frontier', surface?.gatewayFrontier ?? surface?.gatewayRegions ?? EMPTY);
      write('shockwave-regions', surface?.shockwaveRegions ?? EMPTY);
      write('shockwave-frontier', surface?.shockwaveFrontier ?? EMPTY);
      write('baseline-frontier', surface?.baselineGatewayFrontier ?? EMPTY);
      write('unavailable', surface?.unavailable ?? EMPTY);
      write('no-road', surface?.noRoad ?? EMPTY);
      this.key = key; this.sources = sources;
    }
    write('budget-boundary', surface?.budgetFrontier ?? surface?.budgetBoundary ?? EMPTY);
    write('unaffordable', surface?.unaffordable ?? EMPTY);
  }
}
