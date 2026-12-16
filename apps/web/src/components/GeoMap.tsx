import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Crosshair, Minus, Plus } from 'lucide-react';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

export interface MapPoint { id: string; name: string; longitude: number; latitude: number; kind?: string; value?: number; status?: 'feasible' | 'infeasible' | 'unmodeled' | 'gateway' }
export interface MapRoute { id: string; gateway: MapPoint; destination: MapPoint; selected?: boolean }

function path(from: MapPoint, to: MapPoint, bend = 4) {
  const points: number[][] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    points.push([from.longitude + (to.longitude - from.longitude) * t, from.latitude + (to.latitude - from.latitude) * t + Math.sin(t * Math.PI) * bend]);
  }
  return points;
}

export function GeoMap({ points, routes, selectedId, onSelect, metricLabel }: { points: MapPoint[]; routes: MapRoute[]; selectedId?: string; onSelect: (id: string) => void; metricLabel: string }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const select = useRef(onSelect);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState(false);
  const values = points.flatMap(p => p.value == null ? [] : [p.value]);
  const minimum = values.length ? Math.min(...values) : 0;
  const maximum = values.length ? Math.max(...values) : 0;
  const format = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n / 100);
  select.current = onSelect;

  useEffect(() => {
    if (!container.current) return;
    try {
      const instance = new maplibregl.Map({
        container: container.current,
        style: {
          version: 8,
          sources: { land: { type: 'geojson', data: `${import.meta.env.BASE_URL}maps/world.geojson` } },
          layers: [
            { id: 'water', type: 'background', paint: { 'background-color': '#e6edef' } },
            { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f7f8f5', 'fill-outline-color': '#ccd7d6' } },
            { id: 'borders', type: 'line', source: 'land', paint: { 'line-color': '#d0d9d6', 'line-width': 0.8 } },
          ],
        },
        bounds: [[-129, 22], [-65, 52]],
        fitBoundsOptions: { padding: { top: 60, bottom: 55, left: 20, right: 20 } },
        minZoom: 1.5, maxZoom: 7, attributionControl: false,
        dragRotate: false, pitchWithRotate: false, renderWorldCopies: true,
      });
      instance.touchZoomRotate.disableRotation();
      instance.on('load', () => { setReady(true); instance.resize(); });
      instance.on('error', () => setFailure(true));
      map.current = instance;
      const observer = new ResizeObserver(() => instance.resize());
      observer.observe(container.current);
      return () => { observer.disconnect(); markers.current.forEach(x => x.remove()); markers.current = []; instance.remove(); map.current = null; };
    } catch { setFailure(true); }
  }, []);

  useEffect(() => {
    if (!ready || !map.current) return;
    const instance = map.current;
    markers.current.forEach(x => x.remove());
    markers.current = points.map(point => {
      const button = document.createElement('button');
      button.className = `map-market ${point.id === selectedId ? 'is-selected' : ''} ${point.kind === 'gateway' ? 'is-gateway' : ''} ${point.status === 'infeasible' || point.status === 'unmodeled' ? 'is-excluded' : ''}`;
      button.dataset.featured = /Chicago|Seattle|Denver|Dallas|Atlanta|Miami|Boston/.test(point.name) ? 'true' : 'false';
      button.setAttribute('aria-label', `Select ${point.name}`);
      button.title = point.status === 'infeasible' ? `${point.name} · selected route is outside modeled constraints` : point.status === 'unmodeled' ? `${point.name} · customer economics not modeled` : point.value == null ? point.name : `${point.name} · ${format(point.value)} · representative customer`;
      const dot = document.createElement('span'); dot.className = 'map-market-dot';
      if (point.value != null) {
        const proportion = Math.max(0, Math.min(1, (point.value - minimum) / Math.max(1, maximum - minimum)));
        dot.style.backgroundColor = `rgb(${Math.round(162 - proportion * 111)}, ${Math.round(193 - proportion * 71)}, ${Math.round(170 - proportion * 69)})`;
      }
      const label = document.createElement('span'); label.className = 'map-market-name'; label.textContent = point.name.replace('New York / New Jersey', 'New York').replace('Los Angeles / Long Beach', 'Los Angeles');
      button.append(dot, label);
      button.addEventListener('click', e => { e.stopPropagation(); select.current(point.id); });
      return new maplibregl.Marker({ element: button, anchor: 'center' }).setLngLat([point.longitude, point.latitude]).addTo(instance);
    });
    const features = routes.flatMap(route => {
      const start = { id: 'sha', name: 'Shanghai', longitude: -238.5, latitude: 31.2 };
      return [
        { type: 'Feature' as const, properties: { selected: route.selected ? 1 : 0, ocean: 0 }, geometry: { type: 'LineString' as const, coordinates: path(route.gateway, route.destination, route.selected ? 2 : -1) } },
        { type: 'Feature' as const, properties: { selected: route.selected ? 1 : 0, ocean: 1 }, geometry: { type: 'LineString' as const, coordinates: path(start, route.gateway, 18) } },
      ];
    });
    const data = { type: 'FeatureCollection' as const, features };
    if (instance.getSource('routes')) (instance.getSource('routes') as maplibregl.GeoJSONSource).setData(data);
    else {
      instance.addSource('routes', { type: 'geojson', data });
      instance.addLayer({ id: 'route-shadow', type: 'line', source: 'routes', paint: { 'line-color': '#c8ded2', 'line-width': ['case', ['==', ['get', 'selected'], 1], 8, 3], 'line-opacity': .5 } });
      instance.addLayer({ id: 'route-lines', type: 'line', source: 'routes', paint: { 'line-color': ['case', ['==', ['get', 'selected'], 1], '#26826b', '#93a8b0'], 'line-width': ['case', ['==', ['get', 'selected'], 1], 2.5, 1.5], 'line-dasharray': [3, 2], 'line-opacity': .8 } });
    }
  }, [ready, points, routes, selectedId]);

  const reset = () => map.current?.fitBounds([[-129, 22], [-65, 52]], { padding: { top: 60, bottom: 55, left: 20, right: 20 }, duration: 500 });

  return <div className="geo-map">
    <div ref={container} className="map-canvas" />
    {failure && <div className="map-fallback"><div className="map-fallback-grid" /><span className="map-fallback-status">Simplified market view · geographic outline unavailable</span>{points.filter(p => p.kind !== 'origin').map(p => <button key={p.id} className={`fallback-dot ${p.id === selectedId ? 'active' : ''} ${p.status === 'infeasible' || p.status === 'unmodeled' ? 'is-excluded' : ''}`}  style={{ left: `${(p.longitude + 130) / 66 * 100}%`, top: `${(53 - p.latitude) / 32 * 100}%` }} onClick={() => onSelect(p.id)}><i />{p.name}</button>)}</div>}
    <div className="map-origin"><span className="origin-mark">SHA</span><div><strong>Shanghai</strong><small>Origin port · 40′ dry container</small></div></div>
    <div className="map-ocean-label">PACIFIC OCEAN</div>
    <div className="map-scale"><span className="scale-title">{metricLabel}</span><div className="scale-gradient"/><div className="scale-labels"><span>{format(minimum)}</span><span>{format(maximum)}</span></div></div>
    <div className="map-controls"><button onClick={() => map.current?.zoomIn()} aria-label="Zoom in"><Plus size={17}/></button><button onClick={() => map.current?.zoomOut()} aria-label="Zoom out"><Minus size={17}/></button><button onClick={reset} aria-label="Reset map view"><Crosshair size={17}/></button></div>
    <div className="map-attribution">Schematic routes · Made with Natural Earth</div>
  </div>;
}
