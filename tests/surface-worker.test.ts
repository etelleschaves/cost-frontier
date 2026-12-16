import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SurfaceWorkerSender } from '../apps/web/src/isocost/useIsocost';
import type { SurfaceWorkerRequest } from '../apps/web/src/isocost/isocost.worker';
import { DEFAULT_SCENARIO, type IsocostModel } from '../apps/web/src/isocost/model';

const buildSurface = vi.hoisted(() => vi.fn((_model: unknown, _scenario: unknown) => ({ stats: { landCells: 1, feasibleCells: 1, affordableCells: 1 } })));
vi.mock('../apps/web/src/isocost/surface', () => ({ buildSurface }));

const model = (snapshot: string, hash = snapshot) => ({
  version: 'isocost-4.1.0', sourceReleaseId: 'release', sourceSnapshotId: snapshot,
  export: { sourcePayloadSha256: hash },
  // Large route arrays are deliberately unrelated to scenario messages.
  roadRoutes: [{ geometry: { type: 'LineString', coordinates: Array.from({ length: 1000 }, (_, n) => [-100 + n / 10000, 40]) } }],
} as unknown as IsocostModel);
const key = (m: IsocostModel) => JSON.stringify([m.version, m.sourceReleaseId, m.sourceSnapshotId, m.export?.sourcePayloadSha256 ?? null]);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('surface sender initialization', () => {
  test('sends the full model once, then only scenario inputs including origin changes', () => {
    const target = { postMessage: vi.fn() }, sender = new SurfaceWorkerSender(), a = model('A');
    sender.post(target, 1, a, DEFAULT_SCENARIO);
    sender.post(target, 2, a, { ...DEFAULT_SCENARIO, budget: 5000 });
    sender.post(target, 3, a, { ...DEFAULT_SCENARIO, originId: 'Hamburg' });
    expect(target.postMessage.mock.calls[0][0].model).toBe(a);
    for (const [message] of target.postMessage.mock.calls.slice(1)) {
      expect(Object.keys(message).sort()).toEqual(['modelKey', 'requestId', 'scenario']);
      expect(JSON.stringify(message).length).toBeLessThan(500);
    }
    expect(target.postMessage.mock.calls[2][0].requestId).toBe(3);
    expect(target.postMessage.mock.calls[2][0].scenario.originId).toBe('Hamburg');
  });

  test('reinitializes after snapshot changes, source-hash changes or worker restart', () => {
    const target = { postMessage: vi.fn() }, restarted = { postMessage: vi.fn() };
    const sender = new SurfaceWorkerSender();
    const a = model('A'), b = model('B'), corrected = model('B', 'new-content-hash');
    sender.post(target, 1, a, DEFAULT_SCENARIO);
    sender.post(target, 2, b, DEFAULT_SCENARIO);
    sender.post(target, 3, corrected, DEFAULT_SCENARIO);
    sender.post(restarted, 4, corrected, DEFAULT_SCENARIO);
    expect(target.postMessage.mock.calls.map(([message]) => message.model)).toEqual([a, b, corrected]);
    expect(restarted.postMessage.mock.calls[0][0].model).toBe(corrected);
  });

  test('a failed initialization post does not suppress the next model payload', () => {
    const target = { postMessage: vi.fn().mockImplementationOnce(() => { throw new Error('clone failed'); }) };
    const sender = new SurfaceWorkerSender(), a = model('A');
    expect(() => sender.post(target, 1, a, DEFAULT_SCENARIO)).toThrow('clone failed');
    sender.post(target, 2, a, DEFAULT_SCENARIO);
    expect(target.postMessage.mock.calls[1][0].model).toBe(a);
  });
});

describe('worker snapshot isolation', () => {
  async function boot() {
    vi.resetModules();
    const scope = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<SurfaceWorkerRequest>) => void) | null };
    vi.stubGlobal('self', scope);
    await import('../apps/web/src/isocost/isocost.worker');
    const send = (message: SurfaceWorkerRequest) => scope.onmessage!({ data: message } as MessageEvent<SurfaceWorkerRequest>);
    return { scope, send };
  }

  test('scenario-only messages reuse the exact initialized model object and echo request IDs', async () => {
    const { scope, send } = await boot(), a = model('A');
    send({ requestId: 10, modelKey: key(a), model: a, scenario: DEFAULT_SCENARIO });
    send({ requestId: 11, modelKey: key(a), scenario: { ...DEFAULT_SCENARIO, budget: 5000 } });
    expect(buildSurface.mock.calls[0][0]).toBe(a);
    expect(buildSurface.mock.calls[1][0]).toBe(a);
    expect(scope.postMessage.mock.calls.map(([message]) => message.requestId)).toEqual([10, 11]);
  });

  test('rejects uninitialized and mismatched snapshot messages without calculating', async () => {
    const { scope, send } = await boot(), a = model('A'), b = model('B');
    send({ requestId: 1, modelKey: key(a), scenario: DEFAULT_SCENARIO });
    expect(scope.postMessage.mock.calls[0][0].error).toMatch(/not been initialized/);
    send({ requestId: 2, modelKey: key(b), model: a, scenario: DEFAULT_SCENARIO });
    expect(scope.postMessage.mock.calls[1][0].error).toMatch(/identity/);
    expect(buildSurface).not.toHaveBeenCalled();
  });

  test('a late old-snapshot scenario cannot calculate against the newly active model', async () => {
    const { scope, send } = await boot(), a = model('A'), b = model('B');
    send({ requestId: 1, modelKey: key(a), model: a, scenario: DEFAULT_SCENARIO });
    send({ requestId: 2, modelKey: key(b), model: b, scenario: DEFAULT_SCENARIO });
    send({ requestId: 1, modelKey: key(a), scenario: DEFAULT_SCENARIO });
    expect(buildSurface).toHaveBeenCalledTimes(2);
    expect(buildSurface.mock.calls[1][0]).toBe(b);
    expect(scope.postMessage.mock.calls[2][0]).toMatchObject({ requestId: 1, error: expect.stringMatching(/not been initialized/) });
  });
});
