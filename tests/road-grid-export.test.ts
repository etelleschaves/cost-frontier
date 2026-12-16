import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { extractRoadGridIsocost, envelopeSha256, EXPECTED_COUNTS, type RoadGridSource } from '../tools/export-road-grid';
import { assertIsocostModel, isRoadGridModel, evaluateFoundryRoadGridRoute, evaluateDestination, DEFAULT_SCENARIO, type RoadGridIsocostModel } from '../apps/web/src/isocost/model';
const at='2026-11-23T18:00:00.000Z';
const fixture=async()=>({records:JSON.parse(await readFile('tools/foundry-road-grid/fixtures/reference-records.json','utf8')),control:JSON.parse(await readFile('tools/foundry-road-grid/fixtures/reference-control.json','utf8'))});
const source=(f:Awaited<ReturnType<typeof fixture>>):RoadGridSource=>({readControl:async()=>[structuredClone(f.control)],readRecords:async()=>structuredClone(f.records)});
const change=(f:Awaited<ReturnType<typeof fixture>>,kind:string,mutate:(p:any)=>void)=>{const r=f.records.find((r:any)=>r.entityType===kind);const p=JSON.parse(r.payloadJson);mutate(p);r.payloadJson=JSON.stringify(p);f.control.sourcePayloadSha256=envelopeSha256(f.records);};
const routedChunk=(f:Awaited<ReturnType<typeof fixture>>,mutate:(p:any,i:number)=>void)=>{
 const r=f.records.find((r:any)=>r.entityType==='isocostGridChunk'&&JSON.parse(r.payloadJson).status[0].includes('routed'));
 const p=JSON.parse(r.payloadJson),i=p.status[0].indexOf('routed');mutate(p,i);r.payloadJson=JSON.stringify(p);f.control.sourcePayloadSha256=envelopeSha256(f.records);
};
const extract=async()=>{const f=await fixture();return (await extractRoadGridIsocost(source(f),at)).model as unknown as RoadGridIsocostModel;};
describe('road grid source and no-fallback export',()=>{
 test('accepts285 records and reconciles every routed grid pair to original source metres',async()=>{
  const m=await extract();expect(isRoadGridModel(m)).toBe(true);expect(()=>assertIsocostModel(m)).not.toThrow();expect(m.export.counts).toEqual(EXPECTED_COUNTS);
  const raw=JSON.parse(await readFile('tools/foundry-road-grid/source/matrix.json','utf8'));
  for(const field of ['land','distanceMeters','durationSeconds','status','snappedDestinations','snapDistancesMeters'] as const)expect(m.dense[field]).toEqual(raw[field]);
  expect(m.roadGrid.statusCounts).toEqual({'no-route':9,offshore:31686,routed:35973,'snap-too-far':4332});
  for(let g=0;g<3;g++)for(let i=0;i<24000;i++){
   const option=evaluateFoundryRoadGridRoute(m,g,i,DEFAULT_SCENARIO);
   if(raw.status[g][i]!=='routed'){expect(option).toBeNull();continue;}
   const miles=raw.distanceMeters[g][i]/1609.344;expect(option!.inlandMiles).toBeCloseTo(miles,8);expect(option!.inlandFreight).toBeCloseTo(miles*m.gateways[g].perMile,8);
  }
 });
 test('keeps all named route prices and geometry unchanged except release identifiers',async()=>{
  const m=await extract(),old=JSON.parse(await readFile('apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r3-osdk-2026-11-23T17-03-25-964Z/model.json','utf8'));
  const normalize=(v:unknown)=>JSON.parse(JSON.stringify(v).replaceAll(m.sourceReleaseId,old.sourceReleaseId));
  for(const field of ['origins','gateways','destinations','warehouseCatalog'] as const)expect(normalize(m[field])).toEqual(old[field]);
  const byId=(rows:any[])=>Object.fromEntries(rows.map(row=>[row.id,row]));
  for(const field of ['oceanRoutes','roadRoutes'] as const)expect(byId(normalize(m[field]))).toEqual(byId(old[field]));
  expect(normalize(m.dense.destinations)).toEqual(old.dense.destinations);
  for(const d of m.destinations)expect(evaluateDestination(m,d,DEFAULT_SCENARIO)).toHaveLength(3);
 });
 test('excludes resolved no-route gateways without fabricating a cost and preserves deadline semantics',async()=>{
  const m=await extract(),i=m.dense.status[0].indexOf('routed');
  m.dense.status[0][i]='no-route';for(const field of ['inlandFreight','inlandDays','inlandMiles','distanceMeters','durationSeconds'] as const)m.dense[field][0][i]=null;
  m.roadGrid.statusCounts.routed--;m.roadGrid.statusCounts['no-route']++;
  expect(()=>assertIsocostModel(m)).not.toThrow();expect(evaluateFoundryRoadGridRoute(m,0,i,DEFAULT_SCENARIO)).toBeNull();
  expect(evaluateFoundryRoadGridRoute(m,1,i,{...DEFAULT_SCENARIO,maxDays:0})?.feasible).toBe(false);
 });
 test('retains valid zero road distance while applying origin and scenario components',async()=>{
  const m=await extract(),i=m.dense.status[0].indexOf('routed');for(const field of ['inlandFreight','inlandDays','inlandMiles','distanceMeters','durationSeconds'] as const)m.dense[field][0][i]=0;
  expect(()=>assertIsocostModel(m)).not.toThrow();const option=evaluateFoundryRoadGridRoute(m,0,i,{...DEFAULT_SCENARIO,originId:m.origins[1].id,laDelayDays:2})!;
  expect(option.freight).toBe(4100);expect(option.inlandFreight).toBe(0);expect(option.transitDays).toBe(31);expect(option.capital).toBeCloseTo(80000*.12*31/365,8);
 });
 test('rejects incomplete records and original payload hash changes',async()=>{
  let f=await fixture();f.records.pop();await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/incomplete/);
  f=await fixture();f.records[0].payloadJson+=' ';await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/SHA-256/);
 });
 test('rejects resealed price/source-distance discrepancies',async()=>{
  const f=await fixture();routedChunk(f,(p,i)=>p.inlandFreight[0][i]+=1);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/reconcile/);
 });
 test('rejects pending requests and values fabricated for unavailable pairs',async()=>{
  let f=await fixture();routedChunk(f,(p,i)=>p.status[0][i]='network-error');await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/unresolved/);
  f=await fixture();change(f,'isocostGridChunk',p=>{const i=p.status[0].findIndex((s:string)=>s!=='routed');p.inlandFreight[0][i]=0;});await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/fabricated/);
 });
 test('rejects resealed bad snap evidence, status counts, or grid dimensions',async()=>{
  let f=await fixture();routedChunk(f,(p,i)=>p.snapDistancesMeters[i]=2001);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/snap status/);
  f=await fixture();change(f,'isocostModel',p=>p.roadGrid.statusCounts.routed++);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/status count/);
  f=await fixture();change(f,'isocostGridChunk',p=>p.distanceMeters[0].pop());await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/length/);
 });
 test('rejects a changing full source control before artifact promotion',async()=>{
  const f=await fixture();let n=0;const s=source(f);s.readControl=async()=>[{...f.control,note:++n===1?'before':'after'}];await expect(extractRoadGridIsocost(s,at)).rejects.toThrow(/changed/);
 });
});
