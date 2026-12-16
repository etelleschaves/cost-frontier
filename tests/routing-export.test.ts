import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { extractRoutingIsocost, envelopeSha256, EXPECTED_COUNTS, type RoutingSource } from '../tools/export-routing';
import { assertIsocostModel, evaluateDestination, DEFAULT_SCENARIO, type IsocostModel } from '../apps/web/src/isocost/model';
const path = 'tools/foundry-routing/fixtures/';
const at = '2026-11-23T07:00:00.000Z';
const fixture = async () => ({ records: JSON.parse(await readFile(`${path}reference-records.json`, 'utf8')), control: JSON.parse(await readFile(`${path}reference-control.json`, 'utf8')) });
const source = (f: Awaited<ReturnType<typeof fixture>>): RoutingSource => ({ readControl: async () => [structuredClone(f.control)], readRecords: async () => structuredClone(f.records) });
const change = (f: Awaited<ReturnType<typeof fixture>>, kind: string, mutate: (p: any) => void) => { const record = f.records.find((r: any) => r.entityType === kind); const p = JSON.parse(record.payloadJson); mutate(p); record.payloadJson = JSON.stringify(p); f.control.sourcePayloadSha256 = envelopeSha256(f.records); };
describe('v4 Foundry warehouse routing export', () => {
  test('assembles all source routes and all exact US warehouse prices with consumer compatibility', async () => {
    const f = await fixture(), result = await extractRoutingIsocost(source(f), at);
    expect(result.model.export.counts).toEqual(EXPECTED_COUNTS);
    expect(() => assertIsocostModel(result.model)).not.toThrow();
    const model = result.model as unknown as IsocostModel;
    expect(model.origins!.map(o => o.name)).toEqual(['Shanghai', 'Hamburg', 'Santos']);
    expect(model.destinations.filter(d => d.kind === 'warehouse')).toHaveLength(14);
    for (const d of model.destinations.filter(d => d.kind === 'warehouse')) {
      const options = evaluateDestination(model, d, DEFAULT_SCENARIO);
      for (const [g, option] of options.entries()) {
        const road = model.roadRoutes!.find(r => r.destinationId === d.id && r.gatewayId === option.gatewayId)!;
        expect(option.inlandMiles).toBeCloseTo(road.distanceMeters / 1609.344, 7);
        expect(option.originFreight).toBe(model.origins![0].baseFreight[g]);
        expect(option.inlandFreight).toBeCloseTo(option.inlandMiles * model.gateways[g].perMile, 6);
        expect(option.freight).toBeCloseTo(option.originFreight! + option.inlandFreight!, 9);
      }
    }
  });
  test('r2 corrects Hamburg passage labels without changing any prices or route geometry', async () => {
    const f = await fixture(), r1 = JSON.parse(await readFile('tools/foundry-routing/releases/r1/fixtures/reference-records.json', 'utf8'));
    const r1Id = 'fcf-isocost-warehouse-routes-2026-11-23-r1', r2Id = 'fcf-isocost-warehouse-routes-2026-11-23-r2';
    for (const old of r1) {
      const current = f.records.find((r: any) => r.entityId === old.entityId.replaceAll(r1Id, r2Id));
      expect(current).toBeDefined();
      const expected = JSON.parse(old.payloadJson.replaceAll(r1Id, r2Id)), actual = JSON.parse(current.payloadJson);
      if (old.entityType === 'isocostOceanRoute') {
        expect(actual.geometry).toEqual(expected.geometry);
        expect(actual.distanceKm).toBe(expected.distanceKm);
        for (let i=1;i<actual.via.length;i++) expect(actual.via[i]).not.toBe(actual.via[i-1]);
        if (actual.originId.endsWith(':DEHAM') && !actual.gatewayId.endsWith('-la')) {
          expect(actual.via).toContain('North of Scotland'); expect(actual.via).not.toContain('English Channel');
        }
      } else expect(actual).toEqual(expected);
    }
  });
  test('retains validation compatibility with accepted immutable r1', async () => {
    const old = JSON.parse(await readFile('apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z/model.json', 'utf8'));
    expect(() => assertIsocostModel(old)).not.toThrow();
    const facility = old.destinations.find((d: any) => d.kind === 'warehouse');
    expect(evaluateDestination(old, facility, DEFAULT_SCENARIO)).toHaveLength(3);
  });
  test('uses selected origin base and capital on complete ocean+inland transit', async () => {
    const { model: raw } = await extractRoutingIsocost(source(await fixture()), at); const model = raw as unknown as IsocostModel;
    const d = model.destinations.find(x => x.kind === 'warehouse')!;
    const shanghai = evaluateDestination(model, d, DEFAULT_SCENARIO);
    const hamburg = evaluateDestination(model, d, { ...DEFAULT_SCENARIO, originId: model.origins![1].id });
    expect(hamburg[2].inlandFreight).toBeCloseTo(shanghai[2].inlandFreight!, 9);
    expect(hamburg[2].originFreight).toBe(2550);
    expect(hamburg[2].capital).toBeCloseTo(80000 * .12 * hamburg[2].transitDays / 365, 9);
    expect(hamburg[2].transitDays).toBeCloseTo(shanghai[2].transitDays - 20, 9);
    expect(evaluateDestination(model, d, { ...DEFAULT_SCENARIO, maxDays: 1 }).every(r => !r.feasible)).toBe(true);
    expect(() => evaluateDestination(model, { ...d, id: 'unknown' }, DEFAULT_SCENARIO)).toThrow(/fallback/);
  });
  test('rejects resealed missing public gateway provenance', async () => { const f=await fixture(); change(f,'isocostModel',p=>delete p.gateways[2].coordinateNote); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/provenance/); });
  test('rejects partial paging and exact-count mismatch', async () => { const f=await fixture(); f.records.pop(); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/incomplete/); });
  test('rejects payload mutation without source digest approval', async () => { const f=await fixture(); f.records[0].payloadJson += ' '; await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/SHA-256/); });
  test('rejects full control change during extraction', async () => { const f=await fixture(); let n=0; const s=source(f); s.readControl=async()=>[{...f.control,note:++n===1?'before':'after'}]; await expect(extractRoutingIsocost(s,at)).rejects.toThrow(/changed/); });
  test('rejects missing source cutoff even with otherwise ready control', async () => { const f=await fixture(); delete f.control.sourceAsOfDate; await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/cutoff/); });
  test('rejects resealed warehouse distance/pricing disagreement', async () => { const f=await fixture(); change(f,'isocostRoadRoute',p=>p.distanceMeters+=1000); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/reconcile/); });
  test('rejects resealed unsplit dateline jump', async () => { const f=await fixture(); change(f,'isocostOceanRoute',p=>p.geometry={type:'LineString',coordinates:[[179,0],[-179,0]]}); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/antimeridian/); });
  test('rejects resealed route destination coordinates that differ from catalog', async () => { const f=await fixture(); change(f,'isocostRoadRoute',p=>p.requestedEnd[0]+=.1); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/catalog/); });
  test('rejects resealed duplicate route pairs', async () => { const f=await fixture(); const roads=f.records.filter((r:any)=>r.entityType==='isocostRoadRoute'); const p=JSON.parse(roads[0].payloadJson),q=JSON.parse(roads[1].payloadJson); change(f,'isocostRoadRoute',r=>{r.gatewayId=q.gatewayId;r.destinationId=q.destinationId;}); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/identity|mismatch/); });
  test('rejects all-land mask even with valid digest', async () => { const f=await fixture(); for(const r of f.records.filter((r:any)=>r.entityType==='isocostGridChunk')) {const p=JSON.parse(r.payloadJson);p.land.fill(true);r.payloadJson=JSON.stringify(p);}f.control.sourcePayloadSha256=envelopeSha256(f.records); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/offshore/); });
  test('rejects unexpected public route properties even when source hash matches', async () => { const f=await fixture(); change(f,'isocostRoadRoute',p=>p.unapproved='extra'); await expect(extractRoutingIsocost(source(f),at)).rejects.toThrow(/unexpected keys/); });
});
