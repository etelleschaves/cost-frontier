import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Crosshair, Globe2, Map as FlatMap, Minus, Plus } from 'lucide-react';
import type { FeatureCollection, LineString, MultiLineString } from 'geojson';
import { isRoadGridModel, resolveOrigin, type Destination, type IsocostModel, type IsocostScenario, type RoadRoute, type RouteOption } from './model';
import { routeBounds, routeGeometryPoints } from './mapGeometry';
import { isMappedFacility, type WarehouseFacility } from './useWarehouseCatalog';
import { pointInGeometry, type SurfaceResult } from './surface';
import { SurfaceSourceWriter } from './surfaceSources';
import 'maplibre-gl/dist/maplibre-gl.css';
import './atlas-map.css';

maplibregl.setWorkerUrl(maplibreWorkerUrl);
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const US_BOUNDS: maplibregl.LngLatBoundsLike = [[-125, 24], [-66, 50]];
const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
const gatewayColor = (name: string) => /Los Angeles|Long Beach/i.test(name) ? '#70a7a0' : /Savannah/i.test(name) ? '#b79b71' : '#8b94be';
const featureData = (map: maplibregl.Map, id: string, data: FeatureCollection) => (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data);

export interface AtlasCameraRequest { sequence: number; mode: 'origin' | 'route' | 'inland' | 'warehouses' | 'facility'; facilityId?: string }
interface Props {
  surface: SurfaceResult | null; model: IsocostModel; scenario: IsocostScenario;
  selection: Destination; selectedGateway: string | null;
  onSelect: (destination: Destination) => void; onGatewaySelect: (id: string) => void;
  view: 'cost' | 'gateway'; showBudget: boolean;
  cameraRequest?: AtlasCameraRequest | null;
  warehouses: WarehouseFacility[]; showWarehouses: boolean; selectedWarehouseId: string | null;
  onWarehouseSelect: (id: string) => void;
  roadRoutes: RoadRoute[]; routeOptions: RouteOption[];
  operationsMode?: boolean;
  persona?: 'ops' | 'sales';
  allowFreeMapClick?: boolean;
  showShockwaveOverlay?: boolean;
  onToggleShockwaveOverlay?: () => void;
  mapStateBadge?: string;
  routeLineLabel?: string;
}

export function AtlasMap({ surface, model, scenario, selection, selectedGateway, onSelect, onGatewaySelect, view, showBudget, cameraRequest, warehouses, showWarehouses, selectedWarehouseId, onWarehouseSelect, roadRoutes, routeOptions, operationsMode = false, persona = 'ops', allowFreeMapClick = true, showShockwaveOverlay = false, onToggleShockwaveOverlay, mapStateBadge, routeLineLabel }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<maplibregl.Map | null>(null);
  const latest = useRef({ model, onSelect, onGatewaySelect, onWarehouseSelect, allowFreeMapClick });
  latest.current = { model, onSelect, onGatewaySelect, onWarehouseSelect, allowFreeMapClick };
  const markers = useRef<maplibregl.Marker[]>([]);
  const selectionMarker = useRef<maplibregl.Marker | null>(null);
  const originMarker = useRef<maplibregl.Marker | null>(null);
  const warehouseMarkers = useRef<maplibregl.Marker[]>([]);
  const surfaceWriter = useRef(new SurfaceSourceWriter());
  const [ready, setReady] = useState(false);
  const [styleRevision, setStyleRevision] = useState(0);
  const [failure, setFailure] = useState(false);
  const [roadBasemapUnavailable, setRoadBasemapUnavailable] = useState(false);
  const [projection, setProjection] = useState<'mercator' | 'globe'>(operationsMode ? 'globe' : 'mercator');
  const [inlandFocus, setInlandFocus] = useState(false);
  const [zoom, setZoom] = useState(operationsMode ? 2.55 : 3);
  const winner = useMemo(() => [...routeOptions].filter(option => option.feasible).sort((a, b) => a.total - b.total)[0], [routeOptions]);
  const origin = resolveOrigin(model, scenario);
  const roadGrid = isRoadGridModel(model);

  useEffect(() => {
    if (!container.current) return;
    let observer: ResizeObserver | undefined;
    try {
      const map = new maplibregl.Map({
        container: container.current,
        style: { version: 8, sources: { world: { type: 'geojson', data: `${import.meta.env.BASE_URL}maps/world.geojson` } }, layers: [
          { id: 'ocean', type: 'background', paint: { 'background-color': '#dce8f3' } },
          { id: 'land', type: 'fill', source: 'world', paint: { 'fill-color': '#f3f4ef', 'fill-outline-color': '#cbd5da' } },
          { id: 'country-lines', type: 'line', source: 'world', paint: { 'line-color': '#c2cdd5', 'line-width': 0.7 } },
        ] },
        center: [-96, 38], zoom: 3, minZoom: -0.5, maxZoom: 13.5,
        attributionControl: false, dragRotate: false, pitchWithRotate: false,
        canvasContextAttributes: { antialias: true }, renderWorldCopies: false,
      });
      instance.current = map;
      map.touchZoomRotate.disableRotation();
      map.on('error', event => { if ('sourceId' in event && event.sourceId === 'road-detail-map') setRoadBasemapUnavailable(true); else setFailure(true); });
      let initialFit = false;
      map.on('style.load', () => {
        surfaceWriter.current.reset();
        const addSource = (id: string) => { if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY }); };
        const addLayer = (layer: maplibregl.LayerSpecification) => { if (!map.getLayer(layer.id)) map.addLayer(layer); };
        ['cost-bands', 'gateway-regions', 'gateway-frontier', 'shockwave-regions', 'shockwave-frontier', 'baseline-frontier', 'unaffordable', 'unavailable', 'no-road', 'budget-boundary', 'origin-connections'].forEach(addSource);
        if (!map.hasImage('shockwave-hatch')) {
          const hatchCanvas = document.createElement('canvas');
          hatchCanvas.width = 12;
          hatchCanvas.height = 12;
          const ctx = hatchCanvas.getContext('2d');
          if (ctx) {
            ctx.strokeStyle = 'rgba(180, 83, 9, 0.56)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(-2, 14);
            ctx.lineTo(14, -2);
            ctx.moveTo(-2, 2);
            ctx.lineTo(2, -2);
            ctx.moveTo(10, 14);
            ctx.lineTo(14, 10);
            ctx.stroke();
            const imgData = ctx.getImageData(0, 0, 12, 12);
            map.addImage('shockwave-hatch', { width: 12, height: 12, data: imgData.data }, { pixelRatio: 2 });
          }
        }
        if (!map.hasImage('spot-surge-zigzag')) {
          const zigCanvas = document.createElement('canvas');
          zigCanvas.width = 16;
          zigCanvas.height = 16;
          const zctx = zigCanvas.getContext('2d');
          if (zctx) {
            zctx.strokeStyle = 'rgba(225, 29, 72, 0.86)';
            zctx.lineWidth = 2.1;
            zctx.lineJoin = 'miter';
            zctx.beginPath();
            // Seamless tiling jagged pink/crimson zigzag lines over pure LA teal-green
            zctx.moveTo(-2, 6);
            zctx.lineTo(4, 2);
            zctx.lineTo(12, 8);
            zctx.lineTo(18, 4);
            zctx.moveTo(-2, 14);
            zctx.lineTo(4, 10);
            zctx.lineTo(12, 16);
            zctx.lineTo(18, 12);
            zctx.stroke();
            const imgData = zctx.getImageData(0, 0, 16, 16);
            map.addImage('spot-surge-zigzag', { width: 16, height: 16, data: imgData.data }, { pixelRatio: 2 });
          }
        }
        if (!map.getSource('gateway-connections')) map.addSource('gateway-connections', { type: 'geojson', data: EMPTY, tolerance: .05, maxzoom: 14 });
        addLayer({ id: 'cost-fill', type: 'fill', source: 'cost-bands', paint: { 'fill-color': operationsMode ? ['interpolate', ['linear'], ['get', 'cost'], 7000, '#2a9d8f', 8000, '#6bbf8a', 9000, '#c9d97e', 10000, '#f4b942', 11000, '#ee7b30', 12200, '#d94238', 13500, '#9e1f46', 15000, '#5c0d35'] : ['interpolate', ['linear'], ['get', 'cost'], 3000, '#e0e8fa', 4000, '#c4d6eb', 5000, '#9abcc8', 6000, '#96a4d3', 7000, '#9985c9', 8500, '#a76baf', 10000, '#b95f8d', 14000, '#9c4166'], 'fill-opacity': operationsMode ? 0.92 : 0.88 } });
        addLayer({ id: 'cost-lines', type: 'line', source: 'cost-bands', paint: { 'line-color': '#ffffff', 'line-width': 0.6, 'line-opacity': 0.4 } });
        const [firstGateway, secondGateway, thirdGateway] = latest.current.model.gateways;
        const colors: maplibregl.ExpressionSpecification = ['match', ['get', 'gatewayId'], firstGateway.id, gatewayColor(firstGateway.name), secondGateway.id, gatewayColor(secondGateway.name), thirdGateway.id, gatewayColor(thirdGateway.name), '#b9c2cf'];
        addLayer({ id: 'gateway-fill', type: 'fill', source: 'gateway-regions', paint: { 'fill-color': colors, 'fill-opacity': 0.82 } });
        addLayer({ id: 'gateway-lines', type: 'line', source: 'gateway-frontier', paint: { 'line-color': '#ffffff', 'line-width': 1.2, 'line-opacity': 0.92 } });
        addLayer({ id: 'shockwave-flip-hatch', type: 'fill', source: 'shockwave-regions', filter: ['==', ['get', 'kind'], 'gateway-flip'], paint: { 'fill-pattern': 'shockwave-hatch', 'fill-opacity': 0.92 } });
        addLayer({ id: 'shockwave-spot-fill', type: 'fill', source: 'shockwave-regions', filter: ['==', ['get', 'kind'], 'spot-surge'], paint: { 'fill-pattern': 'spot-surge-zigzag', 'fill-opacity': 0.92 } });
        addLayer({ id: 'baseline-frontier-line', type: 'line', source: 'baseline-frontier', paint: { 'line-color': '#1e293b', 'line-width': 2.0, 'line-dasharray': [4, 3], 'line-opacity': 0.82 } });
        addLayer({ id: 'shockwave-outline', type: 'line', source: 'shockwave-frontier', paint: { 'line-color': '#b45309', 'line-width': 2.4, 'line-opacity': 0.96 } });
        addLayer({ id: 'budget-fade', type: 'fill', source: 'unaffordable', paint: { 'fill-color': '#f4f6fa', 'fill-opacity': 0.72 } });
        addLayer({ id: 'no-service', type: 'fill', source: 'unavailable', paint: { 'fill-color': '#c8d0d7', 'fill-opacity': 0.82 } });
        addLayer({ id: 'no-road', type: 'fill', source: 'no-road', paint: { 'fill-color': '#dfddd5', 'fill-opacity': .94 } });
        if (!map.getSource('state-boundaries')) map.addSource('state-boundaries', { type: 'geojson', data: `${import.meta.env.BASE_URL}maps/us-state-lines.geojson` });
        addLayer({ id: 'state-lines', type: 'line', source: 'state-boundaries', paint: { 'line-color': operationsMode ? '#1e293b' : '#68798a', 'line-width': operationsMode ? 0.75 : 0.65, 'line-opacity': operationsMode ? 0.3 : 0.22 } });
        if (operationsMode) {
          addLayer({ id: 'country-lines-top', type: 'line', source: 'world', paint: { 'line-color': '#334155', 'line-width': 1.25, 'line-opacity': 0.68 } });
        }
        addLayer({ id: 'budget-line', type: 'line', source: 'budget-boundary', paint: { 'line-color': '#5043a4', 'line-width': 2, 'line-opacity': 0.95 } });
        // Standard viewport tile loading only: no prefetch, offline cache, or
        // request-header overrides. The browser preserves its normal Referer.
        if (!map.getSource('road-detail-map')) map.addSource('road-detail-map', { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' });
        addLayer({ id: 'road-detail-map', type: 'raster', source: 'road-detail-map', minzoom: 7, paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 7, .25, 9, .72, 12, .85], 'raster-saturation': -.65 } });
        addLayer({ id: 'origin-routes', type: 'line', source: 'origin-connections', paint: { 'line-color': '#294e78', 'line-width': ['case', ['==', ['get', 'selected'], true], 3, 1.2], 'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.88, 0.25] } });
        addLayer({ id: 'connections-casing', type: 'line', source: 'gateway-connections', paint: { 'line-color': '#ffffff', 'line-width': ['case', ['==', ['get', 'selected'], true], 5.2, 0], 'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.82, 0] } });
        addLayer({ id: 'connections', type: 'line', source: 'gateway-connections', paint: { 'line-color': '#4c1d95', 'line-width': ['case', ['==', ['get', 'selected'], true], 3.2, 1.1], 'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.98, 0.28], 'line-dasharray': [3, 2] } });
        const width = container.current?.clientWidth ?? 1200;
        if (operationsMode) {
          map.setProjection({ type: 'globe' });
          map.setSky({ 'sky-color': '#0f1523', 'horizon-color': '#8eb8e5', 'sky-horizon-blend': 0.14, 'atmosphere-blend': 0.68 });
          if (!initialFit) {
            const globeZoom = width > 1320 ? 2.65 : width > 1020 ? 2.35 : 1.95;
            const offsetX = width > 1020 ? 18 : 0;
            map.easeTo({ center: [-96.5, 37.5], zoom: globeZoom, offset: [offsetX, 18], duration: 0 });
            initialFit = true;
          }
        } else if (!initialFit) {
          map.fitBounds(US_BOUNDS, { padding: width > 1000 ? { left: 385, right: 75, top: 195, bottom: 210 } : width > 700 ? { left: 340, right: 30, top: 210, bottom: 200 } : { left: 24, right: 24, top: 255, bottom: 285 }, duration: 0 });
          initialFit = true;
        }
        map.resize(); setReady(true); setStyleRevision(value => value + 1);
      });
      map.on('click', event => {
        if (!map.getLayer('cost-fill') || !latest.current.allowFreeMapClick) return;
        const { lng, lat } = event.lngLat;
        if (!pointInGeometry(lng, lat, latest.current.model.mainlandGeometry)) return;
        const cities = latest.current.model.destinations.filter(d => d.kind === 'city');
        let nearest: Destination | null = null;
        let bestDistSq = Number.POSITIVE_INFINITY;
        const cosLat = Math.cos((lat * Math.PI) / 180);
        for (const city of cities) {
          const dx = (city.longitude - lng) * cosLat;
          const dy = city.latitude - lat;
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            nearest = city;
          }
        }
        const approxMiles = Math.round(Math.sqrt(bestDistSq) * 69);
        const label =
          nearest && approxMiles <= 25
            ? nearest.name
            : nearest
              ? `Near ${nearest.name}`
              : `${lat.toFixed(2)}° N, ${Math.abs(lng).toFixed(2)}° W`;
        latest.current.onSelect({ id: `point-${lng.toFixed(6)}-${lat.toFixed(6)}`, name: label, longitude: lng, latitude: lat });
      });
      map.on('mousemove', event => {
        if (!map.getLayer('cost-fill')) return;
        map.getCanvas().style.cursor =
          latest.current.allowFreeMapClick &&
          pointInGeometry(event.lngLat.lng, event.lngLat.lat, latest.current.model.mainlandGeometry)
            ? 'crosshair'
            : 'grab';
      });
      map.on('zoomend', () => setZoom(map.getZoom()));
      observer = new ResizeObserver(() => map.resize()); observer.observe(container.current);
    } catch { setFailure(true); }
    return () => { observer?.disconnect(); markers.current.forEach(marker => marker.remove()); markers.current = []; warehouseMarkers.current.forEach(marker => marker.remove()); warehouseMarkers.current = []; selectionMarker.current?.remove(); selectionMarker.current = null; originMarker.current?.remove(); originMarker.current = null; instance.current?.remove(); instance.current = null; setReady(false); };
  }, []);

  useEffect(() => {
    const map = instance.current; if (!ready || !map) return;
    surfaceWriter.current.update(map, surface);
  }, [ready, surface, styleRevision]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map) return;
    map.setLayoutProperty('cost-fill', 'visibility', !inlandFocus && view === 'cost' ? 'visible' : 'none');
    // Dense road samples retain exact fills without bright outlines around
    // each cost-band hole. Gateway lines use shared known-category edges only.
    map.setLayoutProperty('cost-lines', 'visibility', !roadGrid && !inlandFocus && view === 'cost' ? 'visible' : 'none');
    ['gateway-fill', 'gateway-lines'].forEach(id => map.setLayoutProperty(id, 'visibility', !inlandFocus && view === 'gateway' ? 'visible' : 'none'));
    ['shockwave-flip-hatch', 'shockwave-spot-fill'].forEach(id => map.setLayoutProperty(id, 'visibility', !inlandFocus && view === 'gateway' && showShockwaveOverlay ? 'visible' : 'none'));
    ['shockwave-outline', 'baseline-frontier-line'].forEach(id => map.setLayoutProperty(id, 'visibility', !inlandFocus && showShockwaveOverlay ? 'visible' : 'none'));
    map.setPaintProperty('gateway-lines', 'line-width', roadGrid ? .8 : 1.1);
    map.setPaintProperty('gateway-lines', 'line-opacity', roadGrid ? .55 : .9);
    ['budget-fade', 'budget-line'].forEach(id => map.setLayoutProperty(id, 'visibility', !inlandFocus && showBudget ? 'visible' : 'none'));
    ['origin-routes', 'no-service', 'no-road'].forEach(id => map.setLayoutProperty(id, 'visibility', inlandFocus ? 'none' : 'visible'));
  }, [ready, view, showBudget, showShockwaveOverlay, inlandFocus, roadGrid, styleRevision]);

  useEffect(() => {
    const map = instance.current;
    if (!ready || !map || !operationsMode) return;
    if (persona === 'sales') {
      // Deep obsidian-midnight commercial atmosphere so Sales Desk is unmistakably distinct at a glance
      map.setSky({ 'sky-color': '#050914', 'horizon-color': '#233654', 'sky-horizon-blend': 0.14, 'atmosphere-blend': 0.48 });
      if (map.getLayer('ocean')) map.setPaintProperty('ocean', 'background-color', '#1a2840');
      if (map.getLayer('land')) {
        map.setPaintProperty('land', 'fill-color', '#243147');
        map.setPaintProperty('land', 'fill-outline-color', '#344562');
      }
      if (map.getLayer('country-lines')) map.setPaintProperty('country-lines', 'line-color', '#3a4c6b');
      if (map.getLayer('country-lines-top')) map.setPaintProperty('country-lines-top', 'line-color', '#cbd5e1');
      if (map.getLayer('origin-routes')) map.setPaintProperty('origin-routes', 'line-color', '#7dd3fc');
    } else {
      // Crisp daylight/steel-navy execution control tower atmosphere for Ocean Ops
      map.setSky({ 'sky-color': '#1a2a47', 'horizon-color': '#a6ccf0', 'sky-horizon-blend': 0.2, 'atmosphere-blend': 0.72 });
      if (map.getLayer('ocean')) map.setPaintProperty('ocean', 'background-color', '#dce8f3');
      if (map.getLayer('land')) {
        map.setPaintProperty('land', 'fill-color', '#f3f4ef');
        map.setPaintProperty('land', 'fill-outline-color', '#cbd5da');
      }
      if (map.getLayer('country-lines')) map.setPaintProperty('country-lines', 'line-color', '#c2cdd5');
      if (map.getLayer('country-lines-top')) map.setPaintProperty('country-lines-top', 'line-color', '#334155');
      if (map.getLayer('origin-routes')) map.setPaintProperty('origin-routes', 'line-color', '#294e78');
    }
  }, [ready, operationsMode, persona, styleRevision]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map) return;
    markers.current.forEach(marker => marker.remove());
    markers.current = model.destinations.filter(d => d.kind !== 'warehouse' && !model.gateways.some(g => Math.abs(g.longitude - d.longitude) < .3 && Math.abs(g.latitude - d.latitude) < .3)).map(destination => {
      const button = document.createElement('button');
      button.className = `isomap-city ${destination.id === selection.id ? 'selected' : ''}`;
      button.dataset.featured = /Chicago|Denver|Dallas|Seattle|Miami|Atlanta|Boston|Houston|Phoenix|Kansas City|Minneapolis|Salt Lake City/.test(destination.name) ? 'true' : 'false';
      button.setAttribute('aria-label', `Inspect ${destination.name}`);
      const dot = document.createElement('i'); const text = document.createElement('span'); text.textContent = destination.name;
      button.append(dot, text); button.addEventListener('click', event => { event.stopPropagation(); latest.current.onSelect(destination); });
      return new maplibregl.Marker({ element: button }).setLngLat([destination.longitude, destination.latitude]).addTo(map);
    });
    model.gateways.forEach(gateway => {
      const button = document.createElement('button'); button.className = `isomap-gateway ${selectedGateway === gateway.id ? 'selected' : ''}`;
      button.style.setProperty('--gateway-color', gatewayColor(gateway.name)); button.setAttribute('aria-label', `Compare ${gateway.name} gateway`);
      const icon = document.createElement('span'); icon.className = 'isomap-port-icon'; icon.textContent = '⚓';
      const label = document.createElement('span'); label.textContent = gateway.name.replace(' / Long Beach', '').replace(' / New Jersey', '');
      button.append(icon, label); button.addEventListener('click', event => { event.stopPropagation(); latest.current.onGatewaySelect(gateway.id); });
      markers.current.push(new maplibregl.Marker({ element: button }).setLngLat([gateway.longitude, gateway.latitude]).addTo(map));
    });
    return () => { markers.current.forEach(marker => marker.remove()); markers.current = []; };
  }, [ready, model, selection.id, selectedGateway]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map) return;
    originMarker.current?.remove();
    const element = document.createElement('div'); element.className = 'isomap-origin';
    element.setAttribute('role', 'img'); element.setAttribute('aria-label', `Origin: ${origin.name}`);
    const dot = document.createElement('span'); dot.className = 'isomap-origin-dot';
    const label = document.createElement('span'); label.className = 'isomap-origin-label'; label.textContent = origin.name;
    element.append(dot, label);
    originMarker.current = new maplibregl.Marker({ element, anchor: 'left', offset: [-7, 0] }).setLngLat([origin.longitude, origin.latitude]).addTo(map);
    const keepLabelVisible = () => {
      const markerBox = element.getBoundingClientRect();
      const mapBox = map.getContainer().getBoundingClientRect();
      // In Globe mode, smoothly hide Origin marker when rotated onto the far hemisphere
      // or near the top bar so Shanghai never peeks from behind the top bar/dock.
      if (operationsMode) {
        const c = map.getCenter();
        const toRad = Math.PI / 180;
        const lat1 = c.lat * toRad;
        const lat2 = origin.latitude * toRad;
        const dLng = (origin.longitude - c.lng) * toRad;
        const cosAng = Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLng);
        const visible = cosAng > 0.28 && markerBox.top - mapBox.top > 110;
        element.style.opacity = visible ? '1' : '0';
        element.style.pointerEvents = visible ? '' : 'none';
      }
      label.style.transform = markerBox.left + label.offsetWidth + 28 > mapBox.right - 12 ? 'translateX(calc(-100% - 28px))' : '';
    };
    map.on('move', keepLabelVisible); map.on('resize', keepLabelVisible); keepLabelVisible();
    return () => { map.off('move', keepLabelVisible); map.off('resize', keepLabelVisible); originMarker.current?.remove(); originMarker.current = null; };
  }, [ready, origin.id, origin.longitude, origin.latitude, origin.name]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map) return;
    warehouseMarkers.current.forEach(marker => marker.remove()); warehouseMarkers.current = [];
    if (!showWarehouses) return;
    warehouseMarkers.current = warehouses.filter(isMappedFacility).map(facility => {
      const overlapsOrigin = Math.abs(facility.longitude - origin.longitude) < .06 && Math.abs(facility.latitude - origin.latitude) < .06;
      const button = document.createElement('button');
      button.type = 'button'; button.className = `isomap-warehouse ${facility.status} ${facility.locationPrecision} ${selectedWarehouseId === facility.id ? 'selected' : ''} ${overlapsOrigin ? 'offset-origin' : ''}`;
      button.dataset.facilityId = facility.id;
      const status = facility.status === 'current' ? 'Currently listed' : facility.status === 'uncertain' ? 'Status unconfirmed' : 'Historical listing';
      const precision = facility.locationPrecision === 'address' ? 'Approximate address geocode, not a rooftop location' : facility.locationPrecision === 'region' ? 'Regional reference, not a facility address' : 'Metro/locality reference, not a facility address';
      button.setAttribute('aria-label', `Inspect warehouse: ${facility.name}, ${facility.city}. ${status}. ${precision}.`);
      button.setAttribute('aria-pressed', String(selectedWarehouseId === facility.id));
      if (selectedWarehouseId === facility.id) button.setAttribute('aria-controls', facility.countryCode === 'US' ? 'destination-route' : 'warehouse-detail');
      button.title = `${facility.name} · ${status} · ${precision}`;
      const icon = document.createElement('span'); icon.className = 'isomap-warehouse-icon'; icon.setAttribute('aria-hidden', 'true');
      // Static icon markup only. Catalog strings are assigned via textContent.
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m3 8 9-5 9 5v13H3V8Z"/><path d="M8 21V12h8v9M8 16h8M8 19h8"/></svg>';
      const label = document.createElement('span'); label.className = 'isomap-warehouse-label'; label.textContent = facility.name;
      button.append(icon, label);
      button.addEventListener('click', event => { event.stopPropagation(); latest.current.onWarehouseSelect(facility.id); });
      return new maplibregl.Marker({ element: button, offset: overlapsOrigin ? [-32, 38] : [0, 0] }).setLngLat([facility.longitude, facility.latitude]).addTo(map);
    });
    return () => { warehouseMarkers.current.forEach(marker => marker.remove()); warehouseMarkers.current = []; };
  }, [ready, warehouses, showWarehouses, selectedWarehouseId, origin.id]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map) return;
    selectionMarker.current?.remove();
    const marker = document.createElement('div'); marker.className = 'isomap-selection'; marker.setAttribute('aria-hidden', 'true');
    selectionMarker.current = new maplibregl.Marker({ element: marker }).setLngLat([selection.longitude, selection.latitude]).addTo(map);
    const chosenId = selectedGateway ?? winner?.gatewayId;
    const features: FeatureCollection<LineString> = { type: 'FeatureCollection', features: model.gateways.flatMap(g => {
      const road = roadRoutes.find(route => route.gatewayId === g.id && route.destinationId === selection.id);
      if (road) return [{ type: 'Feature' as const, properties: { selected: g.id === chosenId, mode: 'road' }, geometry: road.geometry }];
      if (g.id === chosenId) {
        return [{
          type: 'Feature' as const,
          properties: { selected: true, mode: 'road' },
          geometry: { type: 'LineString' as const, coordinates: [[g.longitude, g.latitude], [selection.longitude, selection.latitude]] },
        }];
      }
      return [];
    }) };
    featureData(map, 'gateway-connections', features);
    const ocean: FeatureCollection<LineString | MultiLineString> = { type: 'FeatureCollection', features: (model.oceanRoutes ?? []).filter(route => route.originId === origin.id).map(route => ({ type: 'Feature', properties: { selected: route.gatewayId === chosenId, mode: 'ocean', via: route.via.join(' · ') }, geometry: route.geometry })) };
    featureData(map, 'origin-connections', ocean);
  }, [ready, model, selection, selectedGateway, winner?.gatewayId, origin.id, roadRoutes, styleRevision]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map || !cameraRequest) return;
    setInlandFocus(!operationsMode && cameraRequest.mode === 'inland');
    let fitFrame: number | undefined;
    const width = container.current?.clientWidth ?? 1200;
    const padding = width > 1000 ? { left: 385, right: 350, top: 210, bottom: 180 } : width > 760 ? { left: 340, right: 325, top: 220, bottom: 230 } : { left: 30, right: 30, top: 275, bottom: 340 };
    if (cameraRequest.mode !== 'warehouses') map.setTransformConstrain(null);
    if (cameraRequest.mode === 'warehouses') {
      const locations = warehouses.filter(isMappedFacility); if (!locations.length) return;
      // A flat overview can show the whole published network at once. The globe
      // necessarily hides one hemisphere, so this explicit action uses flat view.
      setProjection('mercator'); map.setProjection({ type: 'mercator' }); map.setSky({ 'sky-color': '#dce8f3', 'atmosphere-blend': 0 }); map.setRenderWorldCopies(true);
      // Mercator's default constraint zooms in to fill a portrait viewport's
      // height, clipping this global network horizontally. This supported
      // override permits ocean margins for the explicit overview, while still
      // bounding zoom and latitude. Other camera actions restore the default.
      map.setTransformConstrain((center, requestedZoom) => ({
        center: new maplibregl.LngLat(center.lng, Math.max(-85, Math.min(85, center.lat))),
        zoom: Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), requestedZoom)),
      }));
      map.fitBounds(routeBounds(locations), { padding: width > 760 ? { left: 75, right: 75, top: 215, bottom: 170 } : { left: 42, right: 42, top: 290, bottom: 280 }, maxZoom: 4.7, duration: 750 });
    } else if (cameraRequest.mode === 'facility') {
      const facility = warehouses.find(candidate => candidate.id === cameraRequest.facilityId);
      if (!facility || !isMappedFacility(facility)) return;
      map.setRenderWorldCopies(false);
      const facilityBottom = width > 760 ? padding.bottom : (container.current?.clientHeight ?? 800) * .48 + 105;
      map.easeTo({ center: [facility.longitude, facility.latitude], zoom: facility.locationPrecision === 'region' ? 3.7 : 4.8, offset: [(padding.left - padding.right) / 2, (padding.top - facilityBottom) / 2], duration: 650 });
    } else if (cameraRequest.mode === 'origin') {
      map.setRenderWorldCopies(false);
      map.easeTo({ center: [origin.longitude, origin.latitude], zoom: 3.6, offset: [(padding.left - padding.right) / 2, (padding.top - padding.bottom) / 2], duration: 650 });
    } else {
      const gateway = model.gateways.find(candidate => candidate.id === (selectedGateway ?? winner?.gatewayId));
      const ocean = model.oceanRoutes?.find(route => route.originId === origin.id && route.gatewayId === gateway?.id);
      const road = roadRoutes.find(route => route.destinationId === selection.id && route.gatewayId === gateway?.id);
      if (cameraRequest.mode === 'inland' && !road) return;
      const bounds = cameraRequest.mode === 'inland' ? routeBounds([selection, ...routeGeometryPoints(road?.geometry)]) : routeBounds([origin, ...(gateway ? [gateway] : []), selection, ...routeGeometryPoints(ocean?.geometry), ...routeGeometryPoints(road?.geometry)]);
      // A complete intercontinental journey may exceed the globe's visible
      // hemisphere. Fit route intentionally uses a flat, fully visible path.
      setProjection('mercator'); map.setProjection({ type: 'mercator' }); map.setSky({ 'sky-color': '#dce8f3', 'atmosphere-blend': 0 }); map.setRenderWorldCopies(true);
      map.setTransformConstrain((center, requestedZoom) => ({ center: new maplibregl.LngLat(center.lng, Math.max(-85, Math.min(85, center.lat))), zoom: Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), requestedZoom)) }));
      const routePadding = width > 1000 ? { left: 90, right: 100, top: 215, bottom: 190 } : width > 760 ? { left: 60, right: 100, top: 220, bottom: 210 } : { left: 30, right: 70, top: 265, bottom: 280 };
      // A tall north/south corridor (for example Santos) must also clear
      // the measured legend and collapsed price summary, not just the footer.
      // The focused legend changes size; measure after React has rendered it.
      fitFrame = requestAnimationFrame(() => {
        const canvasBox = map.getContainer().getBoundingClientRect();
        const overlays = container.current?.closest('.af-app')?.querySelectorAll('.isomap-legend, .af-reopen-detail');
        const overlayClearance = Math.max(0, ...Array.from(overlays ?? []).map(element => {
          const box = element.getBoundingClientRect();
          return box.height > 0 ? canvasBox.bottom - box.top + 28 : 0;
        }));
        routePadding.bottom = Math.max(routePadding.bottom, Math.min(overlayClearance, canvasBox.height - routePadding.top - 100));
        map.fitBounds(bounds, { padding: routePadding, maxZoom: cameraRequest.mode === 'inland' ? 11 : 4.5, duration: 700 });
      });
    }
    // Camera requests are deliberate UI actions; ordinary recalculation does not
    // move the viewport away from the US cost surface.
    // Popover/modal action buttons may have unmounted. Continue keyboard use on
    // the map; facility inspection instead focuses its own persistent detail card.
    const focusFrame = cameraRequest.mode === 'facility' ? undefined : requestAnimationFrame(() => map.getCanvas().focus({ preventScroll: true }));
    return () => { if (focusFrame !== undefined) cancelAnimationFrame(focusFrame); if (fitFrame !== undefined) cancelAnimationFrame(fitFrame); };
  }, [ready, cameraRequest?.sequence]);

  useEffect(() => {
    const map = instance.current; if (!ready || !map || !container.current) return;
    const point = map.project([selection.longitude, selection.latitude]);
    const { clientWidth: width, clientHeight: height } = container.current;
    const left = width > 760 ? 385 : 35;
    const right = width > 1100 ? 350 : 35;
    const top = width > 760 ? 185 : 260;
    const bottom = width > 760 ? 170 : 300;
    if (point.x < left || point.x > width - right || point.y < top || point.y > height - bottom) {
      map.easeTo({ center: [selection.longitude, selection.latitude], offset: [(left - right) / 2, (top - bottom) / 2], duration: 650 });
    }
  }, [ready, selection.id]);

  const resetCamera = () => {
    const map = instance.current; if (!map) return;
    setInlandFocus(false);
    map.setTransformConstrain(null);
    map.setRenderWorldCopies(false);
    const width = container.current?.clientWidth ?? 1200;
    if (operationsMode) {
      const globeZoom = width > 1320 ? 2.65 : width > 1020 ? 2.35 : 1.95;
      const offsetX = width > 1020 ? 18 : 0;
      map.flyTo({ center: [-96.5, 37.5], zoom: globeZoom, offset: [offsetX, 18], duration: 750 });
      return;
    }
    map.fitBounds(US_BOUNDS, { padding: width > 1000 ? { left: 385, right: 75, top: 195, bottom: 210 } : width > 700 ? { left: 340, right: 30, top: 210, bottom: 200 } : { left: 24, right: 24, top: 255, bottom: 285 }, duration: 650 });
  };
  const changeProjection = (value: 'mercator' | 'globe') => {
    setInlandFocus(false);
    setProjection(value); const map = instance.current; if (!map) return;
    map.setTransformConstrain(null);
    map.setRenderWorldCopies(false);
    map.setProjection({ type: value });
    if (value === 'globe') {
      map.setSky({ 'sky-color': '#0f1523', 'horizon-color': '#c9dcf0', 'sky-horizon-blend': 0.12, 'atmosphere-blend': 0.65 });
      map.flyTo({ center: [-99, 37], zoom: 2, duration: 900 });
    } else { map.setSky({ 'sky-color': '#dce8f3', 'atmosphere-blend': 0 }); resetCamera(); }
  };

  return <div className={`isomap ${projection}`}>
    <div ref={container} className="isomap-canvas" aria-label="Interactive United States cost map" />
    {roadBasemapUnavailable && zoom >= 7 && <div className="isomap-detail-unavailable" role="status">Street tiles unavailable · road geometry remains visible</div>}
    {failure && <div className="isomap-failure" role="alert"><strong>The map could not start.</strong><span>This browser needs WebGL to display the geographic surface.</span><button onClick={() => location.reload()}>Reload map</button></div>}
    <div className="isomap-navigation" aria-label="Map navigation">
      {!operationsMode && (
        <div className="isomap-button-group"><button aria-label="Globe view" title="Globe view" aria-pressed={projection === 'globe'} onClick={() => changeProjection('globe')}><Globe2 size={18}/></button><button aria-label="Flat map view" title="Flat map view" aria-pressed={projection === 'mercator'} onClick={() => changeProjection('mercator')}><FlatMap size={18}/></button></div>
      )}
      <div className="isomap-button-group"><button aria-label="Reset map camera" title="Fit United States" onClick={resetCamera}><Crosshair size={18}/></button><button aria-label="Zoom in" onClick={() => instance.current?.zoomIn()} disabled={zoom >= 13.5}><Plus size={18}/></button><button aria-label="Zoom out" onClick={() => instance.current?.zoomOut()} disabled={zoom <= -0.5}><Minus size={18}/></button></div>
    </div>
    <div className={`isomap-legend ${inlandFocus ? 'isomap-inland-legend' : ''}`} aria-label="Map legend">
      {inlandFocus ? <><div className="isomap-legend-title">Inland road route</div><div className="isomap-route-key"><span><i className="inland"/>Selected gateway to destination</span></div><small className="isomap-inland-caption">OSRM · general driving estimate</small></> : <>
      <div className="isomap-surface-scope">{operationsMode ? <>{mapStateBadge ? <span className="cf-legend-state-pill">{mapStateBadge}</span> : null}Map Shading: Next Open 40ft<small>Cheapest open ship + port pickup + truck</small></> : roadGrid ? <>Road-based grid · {model.grid.width} × {model.grid.height}<small>Exact destinations may vary within a cell</small></> : 'Regional distance-proxy surface'}</div><div className="isomap-legend-title">{operationsMode ? (view === 'cost' ? 'Total buy cost (Ocean + Port + Truck)' : 'Best U.S. Port (cheapest open route)') : view === 'cost' ? (scenario.costBasis === 'economic' ? 'Freight + transit carrying cost' : 'Customer freight charge') : 'Lowest-cost feasible gateway'}</div>
      {view === 'cost' ? <><div className="isomap-cost-ramp"/><div className="isomap-ramp-labels"><span>{operationsMode ? '$7,000' : roadGrid ? '< $3,500' : '$3,000'}</span><span>{operationsMode ? '$11,000' : '$6,000'}</span><span>{operationsMode ? '$15,000+' : '$10,000+'}</span></div></> : <div className="isomap-gateway-key">{model.gateways.map(g => <span key={g.id}><i style={{ background: gatewayColor(g.name) }}/>{/Los Angeles/.test(g.name) ? 'LA / LB' : /Savannah/.test(g.name) ? 'Savannah' : 'NY / NJ'}</span>)}</div>}
      {operationsMode && ((surface?.sailingStats?.flippedGatewayCells ?? 0) > 0 || (surface?.sailingStats?.spotSurgeCells ?? 0) > 0) && (
        <div className="cf-legend-shockwave">
          <div className="cf-legend-shockwave-top">
            <span>Shockwave overlay</span>
            {onToggleShockwaveOverlay && (
              <button
                type="button"
                className={`cf-legend-tint-toggle ${showShockwaveOverlay ? 'is-on' : ''}`}
                onClick={onToggleShockwaveOverlay}
              >
                {showShockwaveOverlay ? 'ON' : 'OFF'}
              </button>
            )}
          </div>
          {showShockwaveOverlay && (
            <div className="isomap-gateway-key" style={{ marginTop: 5 }}>
              {(surface?.sailingStats?.flippedGatewayCells ?? 0) > 0 && (
                <>
                  <span>
                    <i className={view === 'cost' ? 'cf-orange-line-swatch' : 'cf-hatch-swatch'}/>
                    {view === 'cost' ? 'Flipped Port Zone' : 'Flipped Port (hatched)'}
                  </span>
                  <span><i className="cf-baseline-swatch"/>Before Divide</span>
                </>
              )}
              {view !== 'cost' && (surface?.sailingStats?.spotSurgeCells ?? 0) > 0 && (
                <span>
                  <i className="cf-zigzag-swatch"/>
                  Spot Surge (+${(surface?.sailingStats?.spotMinDeltaUsd ?? 2800).toLocaleString('en-US')})
                </span>
              )}
            </div>
          )}
        </div>
      )}
      <div className="isomap-legend-bottom">{showBudget && <span><i className="isomap-budget-key"/>Within {money(scenario.budget)}</span>}{!!surface?.noRoad?.features.length && <span><i className="isomap-no-road-key"/>No routable sample</span>}{surface && surface.stats.feasibleCells < (surface.stats.routableCells ?? surface.stats.landCells) && <span><i className="isomap-no-service-key"/>Outside delivery limit</span>}</div>
      {operationsMode && routeLineLabel && <div className="cf-legend-route-note">{routeLineLabel}</div>}
      {model.oceanRoutes && <div className="isomap-route-key"><span><i className="ocean"/>Ocean corridor</span><span><i className="inland"/>Inland road estimate</span></div>}
      {showWarehouses && warehouses.length > 0 && <div className="isomap-warehouse-legend"><i/><span>Published warehouse locations<small>Approximate address or locality references</small></span></div>}
      </>}
    </div>
    <div className="isomap-attribution"><span>Natural Earth · SeaRoute</span><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a><a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">OSRM</a><a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Fix the map</a></div>
  </div>;
}
