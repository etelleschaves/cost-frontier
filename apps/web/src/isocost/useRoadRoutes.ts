import { useEffect, useRef, useState } from 'react';
import type { Destination, IsocostModel, RoadRoute } from './model';
import { roadRouteClient, routeSelectionKey, RouteRequestGate } from './roadClient';
import { pointInGeometry } from './surface';

export interface RoadRoutingResult {
  selectionKey: string; status: 'ready' | 'loading' | 'unavailable'; source: 'foundry' | 'live-osrm';
  routes: RoadRoute[]; error: string | null;
}

export function useRoadRoutes(model: IsocostModel | null, destination: Destination | null) {
  const key = model && destination ? routeSelectionKey(model.sourceSnapshotId, destination, model.gateways) : '';
  const named = !!model?.destinations.some(item => item.id === destination?.id);
  const inside = !!model && !!destination && pointInGeometry(destination.longitude, destination.latitude, model.mainlandGeometry);
  const gate = useRef(new RouteRequestGate()); gate.current.select(key);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<RoadRoutingResult | null>(null);
  useEffect(() => {
    if (!model || !destination || named || !inside) return;
    const token = gate.current.start();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      roadRouteClient.routes(model.sourceSnapshotId, model.gateways, destination, controller.signal).then(({ routes, errors }) => {
        if (controller.signal.aborted || !gate.current.accepts(token)) return;
        setResult({ selectionKey: key, status: routes.length === model.gateways.length ? 'ready' : 'unavailable', source: 'live-osrm', routes, error: errors.length ? errors.join(' ') : null });
      }).catch(error => {
        if (!controller.signal.aborted && gate.current.accepts(token)) setResult({ selectionKey: key, status: 'unavailable', source: 'live-osrm', routes: [], error: error instanceof Error ? error.message : 'Road routes unavailable.' });
      });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, named, inside, attempt]);
  const retry = () => { gate.current.invalidate(); setResult(null); setAttempt(value => value + 1); };
  if (model && destination && named) {
    const routes = (model.roadRoutes ?? []).filter(route => route.destinationId === destination.id);
    const complete = model.gateways.length === 3 && model.gateways.every(gateway => routes.some(route => route.gatewayId === gateway.id));
    return { selectionKey: key, status: complete ? 'ready' as const : 'unavailable' as const, source: 'foundry' as const, routes, error: complete ? null : 'This snapshot does not contain all three road routes for this destination.', retry };
  }
  if (model && destination && !inside) return { selectionKey: key, status: 'unavailable' as const, source: 'live-osrm' as const, routes: [], error: 'Choose a land point within the contiguous U.S. cost surface.', retry };
  const active = result?.selectionKey === key ? result : null;
  return { ...(active ?? { selectionKey: key, status: 'loading' as const, source: 'live-osrm' as const, routes: [], error: null }), retry };
}
