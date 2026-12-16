import { buildSailingSurface, buildSurface } from './surface';
import type { IsocostModel, IsocostScenario } from './model';
import type { SailingSurfaceSpec } from '../operations/types';

let modelKey = '';
let activeModel: IsocostModel | null = null;

/** Model is present only when initializing or switching an immutable snapshot. */
export interface SurfaceWorkerRequest {
  requestId: number;
  modelKey: string;
  model?: IsocostModel;
  scenario: IsocostScenario;
  sailingSpec?: SailingSurfaceSpec;
}

self.onmessage = (event: MessageEvent<SurfaceWorkerRequest>) => {
  const { requestId, modelKey: requestedKey, model, scenario, sailingSpec } = event.data;
  try {
    if (model) {
      const suppliedKey = JSON.stringify([model.version, model.sourceReleaseId, model.sourceSnapshotId, model.export?.sourcePayloadSha256 ?? null]);
      if (suppliedKey !== requestedKey) throw new Error('Surface snapshot identity does not match its initialization payload.');
      if (requestedKey !== modelKey || !activeModel) { modelKey = requestedKey; activeModel = model; }
    }
    // Never calculate an old/new snapshot request using whichever model happens
    // to be cached. The UI separately rejects results by its request token.
    if (!activeModel || requestedKey !== modelKey) throw new Error('Surface snapshot has not been initialized in this worker.');
    const surface = sailingSpec
      ? buildSailingSurface(activeModel, sailingSpec)
      : buildSurface(activeModel, scenario);
    self.postMessage({ requestId, surface });
  }
  catch (error) { self.postMessage({ requestId, error: error instanceof Error ? error.message : 'The cost surface could not be calculated.' }); }
};
