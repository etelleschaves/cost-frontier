import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SCENARIO, loadIsocostModel, resolveOrigin, type IsocostModel, type IsocostScenario } from './model';
import type { SurfaceResult } from './surface';
import type { SurfaceWorkerRequest } from './isocost.worker';

/** The immutable model is cloned only on the first request to a worker/snapshot.
 * Remember successful posts, so a failed post or a restarted worker still gets
 * the full initialization payload on the next attempt. */
export class SurfaceWorkerSender {
  private target: Pick<Worker, 'postMessage'> | null = null;
  private modelKey = '';

  post(target: Pick<Worker, 'postMessage'>, requestId: number, model: IsocostModel, scenario: IsocostScenario) {
    const modelKey = JSON.stringify([model.version, model.sourceReleaseId, model.sourceSnapshotId, model.export?.sourcePayloadSha256 ?? null]);
    const message: SurfaceWorkerRequest = {
      requestId, modelKey, scenario,
      ...(this.target !== target || this.modelKey !== modelKey ? { model } : {}),
    };
    target.postMessage(message);
    this.target = target;
    this.modelKey = modelKey;
  }
}

export function useIsocost() {
  const [model, setModel] = useState<IsocostModel | null>(null);
  const [scenario, setScenarioState] = useState<IsocostScenario>({ ...DEFAULT_SCENARIO });
  const [surface, setSurface] = useState<SurfaceResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const worker = useRef<Worker | null>(null);
  const sender = useRef(new SurfaceWorkerSender());
  const request = useRef(0);
  const currentScenario = useRef(scenario);

  useEffect(() => {
    let active = true;
    const instance = new Worker(new URL('./isocost.worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    instance.onmessage = ({ data }) => {
      if (!active || data.requestId !== request.current) return;
      if (data.error) { setSurface(null); setError(data.error); setLoading(false); return; }
      setSurface(data.surface); setLoading(false); setError(null);
    };
    instance.onerror = () => { if (active) { setSurface(null); setLoading(false); setError('Map calculations could not start. Reload to try again.'); } };
    loadIsocostModel().then(value => { if (active) {
      const initial = { ...DEFAULT_SCENARIO, originId: resolveOrigin(value, DEFAULT_SCENARIO).id };
      currentScenario.current = initial; setScenarioState(initial); setModel(value);
    } }).catch(cause => {
      if (active) { setLoading(false); setError(cause instanceof Error ? cause.message : 'The map model could not be loaded.'); }
    });
    return () => { active = false; instance.terminate(); worker.current = null; };
  }, []);

  useEffect(() => {
    if (!model || !worker.current) return;
    const requestId = ++request.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const target = worker.current;
      if (!target) return;
      try { sender.current.post(target, requestId, model, scenario); }
      catch (cause) {
        if (requestId !== request.current) return;
        setSurface(null); setLoading(false);
        setError(cause instanceof Error ? cause.message : 'Map calculations could not be sent.');
      }
    }, 90);
    return () => window.clearTimeout(timer);
  }, [model, scenario]);

  const setScenario = useCallback((next: IsocostScenario) => {
    const limit = (value: number, min: number, max: number, fallback: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    const nextScenario: IsocostScenario = {
      ...(model ? { originId: resolveOrigin(model, next).id } : next.originId ? { originId: next.originId } : {}),
      budget: limit(next.budget, 2500, 20000, DEFAULT_SCENARIO.budget),
      cargoValue: limit(next.cargoValue, 0, 1000000, DEFAULT_SCENARIO.cargoValue),
      maxDays: limit(next.maxDays, 20, 90, DEFAULT_SCENARIO.maxDays),
      annualRate: limit(next.annualRate, 0, 0.5, DEFAULT_SCENARIO.annualRate),
      laDelayDays: limit(next.laDelayDays, 0, 30, 0),
      costBasis: next.costBasis === 'freight' ? 'freight' : 'economic',
    };
    // Invalidate synchronously, before React renders new origin controls. An older
    // worker result must never be accepted while the new origin is being queued.
    request.current++;
    if (model && resolveOrigin(model, currentScenario.current).id !== resolveOrigin(model, nextScenario).id) setSurface(null);
    currentScenario.current = nextScenario;
    setLoading(true); setError(null); setScenarioState(nextScenario);
  }, [model]);
  const reset = useCallback(() => setScenario({ ...DEFAULT_SCENARIO }), [setScenario]);
  return { model, scenario, setScenario, surface, loading, error, reset };
}
