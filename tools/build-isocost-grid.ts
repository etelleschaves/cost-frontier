import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { snapshotSchema } from '@fcf/contracts';
import { assertIsocostModel, createIsocostModel } from '../apps/web/src/isocost/model';

async function assertLocalOverwriteAllowed(output: string, forceLocal: boolean) {
  if (forceLocal) return;
  let existing: { version?: string; provenance?: { kind?: string } };
  try { existing = JSON.parse(await readFile(output, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (existing?.version === 'isocost-2.0.0' || existing?.provenance?.kind === 'foundry-osdk-export') {
    throw new Error('Refusing to overwrite a Foundry OSDK model with the local v1 illustration. Use --output <development-file> to keep it separate, or --force-local to explicitly replace it.');
  }
}

async function main() {
  const root = resolve(import.meta.dirname, '..');
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: node --import tsx tools/build-isocost-grid.ts [--output <path>] [--force-local]\nBuilds the legacy local v1 illustration. Default output: apps/web/public/maps/isocost-grid.json.\nAn existing Foundry OSDK model is protected. Prefer --output for development; --force-local explicitly permits replacing it with v1.');
    return;
  }
  let output = resolve(root, 'apps/web/public/maps/isocost-grid.json'), forceLocal = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--force-local') forceLocal = true;
    else if (arg === '--output' && args[index + 1] && !args[index + 1].startsWith('--')) output = resolve(root, args[++index]);
    else throw new Error(`Unknown or incomplete argument: ${arg}. Use --help for usage.`);
  }
  await assertLocalOverwriteAllowed(output, forceLocal);
  const snapshotText = await readFile(resolve(root, 'apps/web/public/snapshots/current/snapshot.json'), 'utf8');
  const snapshot = snapshotSchema.parse(JSON.parse(snapshotText));
  const world = JSON.parse(await readFile(resolve(root, 'apps/web/public/maps/world.geojson'), 'utf8'));
  const model = createIsocostModel(snapshot, world);
  model.provenance.sourceSnapshotSha256 = createHash('sha256').update(snapshotText).digest('hex');
  assertIsocostModel(model);
  // Recheck immediately before writing in case an export finished during generation.
  await assertLocalOverwriteAllowed(output, forceLocal);
  await writeFile(output, `${JSON.stringify(model)}\n`);
  console.log(JSON.stringify({ output, sourceSnapshotId: model.sourceSnapshotId, gateways: model.gateways.length, destinations: model.destinations.length, gridCells: model.grid.width * model.grid.height, provenance: model.provenance.kind }, null, 2));
}

await main().catch(error => { console.error(error instanceof Error ? error.message : 'Local isocost generation failed.'); process.exitCode = 1; });
