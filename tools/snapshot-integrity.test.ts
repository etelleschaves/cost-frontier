import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { generateSnapshot } from './generate-data.js';
import { sourceDataSha256 } from './snapshot-integrity.js';
import { validateArtifactManifest, validateSnapshotStructure } from './validate-snapshot.js';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
describe('snapshot release integrity', () => {
  it('ignores export metadata and row order but detects a change outside the golden cohort', () => {
    const source = generateSnapshot(); const original = sourceDataSha256(source);
    const reordered = structuredClone(source); reordered.manifest.exportedAt = '2027-01-01T00:00:00Z'; reordered.customers.reverse(); reordered.shipmentCharges.reverse();
    expect(sourceDataSha256(reordered)).toBe(original);
    reordered.customers.find(c => !c.demoCohort)!.inventoryValueCents += 100;
    expect(sourceDataSha256(reordered)).not.toBe(original);
  });
  it('requires an artifact manifest for full release validation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fcf-integrity-')); folders.push(directory);
    const { snapshot, report } = validateSnapshotStructure(generateSnapshot());
    await expect(validateArtifactManifest(join(directory, 'snapshot.json'), snapshot, report)).rejects.toThrow('artifact manifest is required');
  });
  it('rejects missing snapshot entry even when a manifest exists', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fcf-integrity-')); folders.push(directory);
    const { snapshot, report } = validateSnapshotStructure(generateSnapshot());
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ ...snapshot.manifest, files: [] }));
    await validateArtifactManifest(join(directory, 'snapshot.json'), snapshot, report);
    expect(report.errors).toContain('Artifact manifest must identify snapshot.json exactly once.');
  });
  it('rejects corrupted bytes and mismatched snapshot identity', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fcf-integrity-')); folders.push(directory);
    const { snapshot, report } = validateSnapshotStructure(generateSnapshot()); const original = JSON.stringify(snapshot);
    await writeFile(join(directory, 'snapshot.json'), `${original} `);
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ ...snapshot.manifest, snapshotId: 'wrong-version', files: [{ path: 'snapshot.json', bytes: Buffer.byteLength(original), sha256: createHash('sha256').update(original).digest('hex'), required: true }] }));
    await validateArtifactManifest(join(directory, 'snapshot.json'), snapshot, report);
    expect(report.errors).toContain('Artifact manifest snapshotId disagrees with the snapshot.');
    expect(report.errors).toContain('Artifact byte count mismatch: snapshot.json');
    expect(report.errors).toContain('Artifact SHA-256 mismatch: snapshot.json');
  });
});
