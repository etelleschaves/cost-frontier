import { useCallback, useEffect, useRef, useState } from 'react';
import { parseSnapshot, parseScenario, type Snapshot, type ScenarioInput, type EvaluationResult } from '@fcf/contracts';
import { createBaselineScenario, createProposalScenario, evaluateScenario } from '@fcf/finance';

export function useModel() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [scenario, setScenario] = useState<ScenarioInput | null>(null);
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState<ScenarioInput[]>([]);
  const worker = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const initial = useRef(true);

  useEffect(() => {
    const abort = new AbortController();
    const directory = `${import.meta.env.BASE_URL}snapshots/current/`;
    Promise.all([
      fetch(`${directory}manifest.json`, { signal: abort.signal, cache: 'no-cache' }).then(response => { if (!response.ok) throw new Error(`Snapshot manifest unavailable (${response.status}).`); return response.json(); }),
      fetch(`${directory}snapshot.json`, { signal: abort.signal }).then(response => { if (!response.ok) throw new Error(`Snapshot unavailable (${response.status}).`); return response.arrayBuffer(); }),
    ]).then(async ([manifest, bytes]) => {
        const entry = manifest.files?.find((file: { path: string }) => file.path === 'snapshot.json');
        if (!entry?.required || entry.bytes !== bytes.byteLength || typeof entry.sha256 !== 'string') throw new Error('Snapshot manifest does not match the complete data artifact.');
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(b => b.toString(16).padStart(2, '0')).join('');
        if (digest !== entry.sha256) throw new Error('Snapshot integrity check failed. Reload to fetch a consistent published release.');
        const data = parseSnapshot(JSON.parse(new TextDecoder().decode(bytes)));
        for (const key of ['snapshotId', 'releaseId', 'schemaVersion', 'modelVersion', 'engineVersion', 'provenance'] as const) if (manifest[key] !== data.manifest[key]) throw new Error(`Snapshot metadata mismatch: ${key}.`);
        const proposal = createProposalScenario(data);
        setSnapshot(data); setScenario(proposal); setResult(evaluateScenario(data, proposal));
        try {
          const key = `fcf:scenarios:${data.manifest.snapshotId}:${data.manifest.schemaVersion}:${data.manifest.engineVersion}`;
          const savedRecords: unknown = JSON.parse(localStorage.getItem(key) || '[]');
          if (Array.isArray(savedRecords)) setSaved(savedRecords.flatMap(value => {
            try { const record = parseScenario(value); return record.snapshotId === data.manifest.snapshotId && record.modelVersion === data.manifest.modelVersion && record.engineVersion === data.manifest.engineVersion ? [record] : []; } catch { return []; }
          }));
        } catch { setNotice('Saved scenarios are unavailable in this browser. Your current analysis still works.'); }
      }).catch(e => { if (e.name !== 'AbortError') setError(e.message); });
    return () => abort.abort();
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    const instance = new Worker(new URL('./model.worker.ts', import.meta.url), { type: 'module' });
    instance.postMessage({ type: 'init', snapshot });
    instance.onmessage = (event: MessageEvent<{ requestId: number; result?: EvaluationResult; error?: string }>) => {
      if (event.data.requestId !== requestId.current) return;
      if (event.data.error) setError(event.data.error);
      else if (event.data.result && event.data.result.snapshotId === snapshot.manifest.snapshotId && event.data.result.engineVersion === snapshot.manifest.engineVersion) { setResult(event.data.result); setError(null); }
      setBusy(false);
    };
    instance.onerror = () => { setError('The calculation worker stopped. Reload to restore the published baseline.'); setBusy(false); };
    worker.current = instance;
    return () => { instance.terminate(); worker.current = null; };
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot || !scenario) return;
    if (initial.current) { initial.current = false; return; }
    const current = ++requestId.current;
    setBusy(true);
    const timer = window.setTimeout(() => {
      if (worker.current) worker.current.postMessage({ type: 'evaluate', requestId: current, scenario });
      else { try { setResult(evaluateScenario(snapshot, scenario)); setError(null); } catch (e) { setError(e instanceof Error ? e.message : 'Calculation failed'); } setBusy(false); }
    }, 65);
    return () => window.clearTimeout(timer);
  }, [snapshot, scenario]);

  const update = useCallback((patch: Partial<ScenarioInput>) => {
    ++requestId.current;
    setBusy(true);
    setScenario(current => current ? { ...current, ...patch, revision: current.revision + 1 } : current);
  }, []);
  const reset = () => { if (snapshot) { ++requestId.current; setBusy(true); setScenario(current => ({ ...createBaselineScenario(snapshot), revision: (current?.revision ?? 0) + 1 })); } };
  const pilot = () => { if (snapshot) { ++requestId.current; setBusy(true); setScenario(current => ({ ...createProposalScenario(snapshot), revision: (current?.revision ?? 0) + 1 })); } };
  const save = (name: string) => {
    if (!snapshot || !scenario) return;
    ++requestId.current;
    setBusy(true);
    const record = { ...scenario, id: `saved-${Date.now()}`, name: name.trim() || 'Untitled scenario', revision: scenario.revision + 1 };
    const next = [record, ...saved.filter(x => x.name !== record.name)].slice(0, 12);
    setSaved(next); setScenario(record);
    try { localStorage.setItem(`fcf:scenarios:${snapshot.manifest.snapshotId}:${snapshot.manifest.schemaVersion}:${snapshot.manifest.engineVersion}`, JSON.stringify(next)); setNotice(`“${record.name}” saved in this browser.`); }
    catch { setNotice('The scenario is available for this session, but browser storage is unavailable.'); }
  };
  const load = (id: string) => { const record = saved.find(x => x.id === id); if (record) { ++requestId.current; setBusy(true); setScenario(current => ({ ...record, revision: (current?.revision ?? 0) + 1 })); } };
  return { snapshot, scenario, result, busy, error, notice, setNotice, saved, update, reset, pilot, save, load };
}
