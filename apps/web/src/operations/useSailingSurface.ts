import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SCENARIO, loadIsocostModel, resolveOrigin, type IsocostModel, type IsocostScenario } from '../isocost/model';
import type { SurfaceResult } from '../isocost/surface';
import type { SurfaceWorkerRequest } from '../isocost/isocost.worker';
import type { SailingSurfaceSpec } from './types';

export function useSailingSurface(sailingSpec: SailingSurfaceSpec) {
  const [model, setModel] = useState<IsocostModel | null>(null);
  const [surface, setSurface] = useState<SurfaceResult | null>(null);
  const [computing, setComputing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [computeMs, setComputeMs] = useState<number | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const initializedKeyRef = useRef<string>('');
  const requestIdRef = useRef(0);
  const startedAtRef = useRef(0);

  const specKey = JSON.stringify(sailingSpec);

  useEffect(() => {
    let active = true;
    const worker = new Worker(new URL('../isocost/isocost.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = ({ data }) => {
      if (!active || data.requestId !== requestIdRef.current) return;
      if (data.error) {
        setError(data.error);
        setComputing(false);
        return;
      }
      setSurface(data.surface);
      setComputeMs(Math.round(performance.now() - startedAtRef.current));
      setError(null);
      setComputing(false);
    };
    worker.onerror = () => {
      if (active) {
        setError('Map frontier worker failed to initialize.');
        setComputing(false);
      }
    };
    loadIsocostModel()
      .then(loaded => {
        if (active) setModel(loaded);
      })
      .catch(cause => {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'Could not load 400x240 US grid.');
          setComputing(false);
        }
      });
    return () => {
      active = false;
      worker.terminate();
      workerRef.current = null;
      initializedKeyRef.current = '';
    };
  }, []);

  useEffect(() => {
    if (!model || !workerRef.current) return;
    const requestId = ++requestIdRef.current;
    const modelKey = JSON.stringify([
      model.version,
      model.sourceReleaseId,
      model.sourceSnapshotId,
      model.export?.sourcePayloadSha256 ?? null,
    ]);
    const scenario: IsocostScenario = {
      ...DEFAULT_SCENARIO,
      originId: resolveOrigin(model, DEFAULT_SCENARIO).id,
      budget: sailingSpec.budgetUsd,
      maxDays: sailingSpec.deadlineDay,
      costBasis: 'freight',
    };
    setComputing(true);
    startedAtRef.current = performance.now();
    const message: SurfaceWorkerRequest = {
      requestId,
      modelKey,
      scenario,
      sailingSpec,
      ...(initializedKeyRef.current !== modelKey ? { model } : {}),
    };
    workerRef.current.postMessage(message);
    initializedKeyRef.current = modelKey;
  }, [model, specKey]);

  return { model, surface, computing, error, computeMs };
}
