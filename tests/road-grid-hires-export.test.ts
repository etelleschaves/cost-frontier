import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { assertIsocostModel, isRoadGridModel, evaluateFoundryRoadGridRoute, DEFAULT_SCENARIO, type RoadGridIsocostModel } from '../apps/web/src/isocost/model';
import { readRoadGridRows, ISOCOST_RELEASE, extractRoadGridIsocost, envelopeSha256, EXPECTED_COUNTS, type RoadGridSdkClient } from '../tools/export-road-grid-hires';
const historical=async()=>JSON.parse(await readFile('apps/web/public/snapshots/isocost/fcf-isocost-road-grid-2026-11-23-r1-osdk-2026-11-23T18-53-07-898Z/model.json','utf8')) as RoadGridIsocostModel;
describe('approved road-grid model resolutions',()=>{
 test('keeps the accepted200×120 model valid and its unavailable values null',async()=>{
  const model=await historical();expect(()=>assertIsocostModel(model)).not.toThrow();expect(isRoadGridModel(model)).toBe(true);
  const cell=model.dense.status[0].findIndex(s=>s!=='routed');expect(evaluateFoundryRoadGridRoute(model,0,cell,DEFAULT_SCENARIO)).toBeNull();
 });
 test('cannot relabel a coarse artifact as the high-resolution release',async()=>{
  const model=await historical();model.version='isocost-4.3.0';expect(()=>assertIsocostModel(model)).toThrow(/approved model-version dimensions/);
 });
 test('cannot alter the accepted old model dimensions or choose an arbitrary new resolution',async()=>{
  const model=await historical();model.grid.width=400;model.grid.height=240;expect(()=>assertIsocostModel(model)).toThrow(/approved model-version dimensions/);
  model.version='isocost-4.3.0';model.grid.width=600;model.grid.height=360;expect(()=>assertIsocostModel(model)).toThrow(/approved model-version dimensions/);
 });
});

describe('bounded high-resolution OSDK snapshot paging',()=>{
 const fields=['id','releaseId'];
 const rows=Array.from({length:405},(_,i)=>({id:`row-${i}`,releaseId:ISOCOST_RELEASE}));
 type PageArgs=Parameters<ReturnType<RoadGridSdkClient>['fetchPage']>[0];
 const mockClient=(read:ReturnType<RoadGridSdkClient>['fetchPage'])=>{
  const set:ReturnType<RoadGridSdkClient>={where(filter){expect(filter).toEqual({releaseId:{$eq:ISOCOST_RELEASE}});return set;},fetchPage:read};
  return (()=>set) as RoadGridSdkClient;
 };
 test('loads all405 objects across17 bounded pages with snapshots on every request',async()=>{
  const calls:PageArgs[]=[];
  const client=mockClient(async(args)=>{
   calls.push(args);const start=args.$nextPageToken===undefined?0:Number(args.$nextPageToken);
   return {data:rows.slice(start,start+25),nextPageToken:start+25<rows.length?String(start+25):undefined};
  });
  expect(await readRoadGridRows(client,{},fields,'records')).toEqual(rows);
  expect(calls).toHaveLength(17);
  for(const args of calls)expect(args).toMatchObject({$pageSize:25,$snapshot:true,$select:fields});
  expect(calls[0]).not.toHaveProperty('$nextPageToken');expect(calls[16].$nextPageToken).toBe('400');
 });
 test('discards a failed traversal and restarts from its first page',async()=>{
  let failed=false;const starts:(string|undefined)[]=[];
  const client=mockClient(async(args)=>{
   starts.push(args.$nextPageToken);
   if(!failed&&args.$nextPageToken==='25'){failed=true;throw Object.assign(new Error('temporary backend failure'),{status:503});}
   const start=args.$nextPageToken===undefined?0:Number(args.$nextPageToken);
   return {data:rows.slice(start,start+25),nextPageToken:start+25<rows.length?String(start+25):undefined};
  });
  const result=await readRoadGridRows(client,{},fields,'records');
  expect(starts.slice(0,3)).toEqual([undefined,'25',undefined]);expect(result).toEqual(rows);expect(new Set(result.map(r=>r.id)).size).toBe(405);
 });
 test('rejects token cycles before any accepted result can be promoted',async()=>{
  let accepted=false,calls=0;
  const client=mockClient(async()=>{calls++;return {data:rows.slice(0,25),nextPageToken:'repeated'};});
  await expect(readRoadGridRows(client,{},fields,'records').then(()=>{accepted=true;})).rejects.toThrow(/no partial traversal retained/);
  expect(calls).toBe(2);expect(accepted).toBe(false);
 });
 test('rejects partial terminal pages and sanitizes permanent read failures',async()=>{
  let accepted=false;
  const partial=mockClient(async()=>({data:rows.slice(0,25)}));
  await expect(readRoadGridRows(partial,{},fields,'records').then(()=>{accepted=true;})).rejects.toThrow(/no partial traversal retained/);
  let message='';const rejected=mockClient(async()=>{throw Object.assign(new Error('sensitive raw body must not escape'),{status:403});});
  try{await readRoadGridRows(rejected,{},fields,'records');}catch(e){message=(e as Error).message;}
  expect(message).toMatch(/records read failed/);expect(message).toMatch(/403/);expect(message).not.toMatch(/sensitive raw body/);expect(accepted).toBe(false);
 });
});

describe('acquired high-resolution source export acceptance',()=>{
 const at='2026-11-23T20:30:00.000Z';
 const fixture=async()=>({records:JSON.parse(await readFile('tools/foundry-road-grid-hires/fixtures/reference-records.json','utf8')),control:JSON.parse(await readFile('tools/foundry-road-grid-hires/fixtures/reference-control.json','utf8'))});
 const source=(f:Awaited<ReturnType<typeof fixture>>)=>({readControl:async()=>[structuredClone(f.control)],readRecords:async()=>structuredClone(f.records)});
 const change=(f:Awaited<ReturnType<typeof fixture>>,kind:string,mutate:(payload:any)=>void)=>{
  const row=f.records.find((row:any)=>row.entityType===kind),payload=JSON.parse(row.payloadJson);mutate(payload);row.payloadJson=JSON.stringify(payload);f.control.sourcePayloadSha256=envelopeSha256(f.records);
 };
 const routedChunk=(f:Awaited<ReturnType<typeof fixture>>,mutate:(payload:any,cell:number)=>void)=>{
  const row=f.records.find((row:any)=>row.entityType==='isocostGridChunk'&&JSON.parse(row.payloadJson).status[0].includes('routed'));
  const payload=JSON.parse(row.payloadJson);mutate(payload,payload.status[0].indexOf('routed'));row.payloadJson=JSON.stringify(payload);f.control.sourcePayloadSha256=envelopeSha256(f.records);
 };
 const extract=async()=>{const f=await fixture();return(await extractRoadGridIsocost(source(f),at)).model as unknown as RoadGridIsocostModel;};
 test('assembles405 real-source envelopes through bounded pages and preserves the entire independently acquired matrix',async()=>{
  const f=await fixture(),calls:any[]=[];
  const set:ReturnType<RoadGridSdkClient>={where(){return set;},async fetchPage(args){
   calls.push(args);const start=args.$nextPageToken===undefined?0:Number(args.$nextPageToken);
   return{data:f.records.slice(start,start+25),nextPageToken:start+25<f.records.length?String(start+25):undefined};
  }};
  const model=(await extractRoadGridIsocost({readControl:async()=>[f.control],readRecords:()=>readRoadGridRows(()=>set,{},['id','releaseId','entityType','entityId','payloadJson'],'records')},at)).model as unknown as RoadGridIsocostModel;
  expect(calls).toHaveLength(17);expect(model.export.counts).toEqual(EXPECTED_COUNTS);expect(model.grid).toEqual({width:400,height:240,bounds:[-125,24,-66,50],projection:'mercator'});
  const matrix=JSON.parse(await readFile('tools/foundry-road-grid-hires/source/matrix.json','utf8'));
  for(const field of ['land','distanceMeters','durationSeconds','status','snappedDestinations','snapDistancesMeters'] as const)assert.deepStrictEqual(model.dense[field],matrix[field]);
  expect(model.dense.land.filter(Boolean)).toHaveLength(53946);
  const routed=model.dense.status[0].indexOf('routed'),unavailable=model.dense.status[0].findIndex(s=>s!=='routed');
  expect(evaluateFoundryRoadGridRoute(model,0,unavailable,DEFAULT_SCENARIO)).toBeNull();
  expect(evaluateFoundryRoadGridRoute(model,0,routed,DEFAULT_SCENARIO)!.inlandFreight).toBeCloseTo(matrix.distanceMeters[0][routed]/1609.344*model.gateways[0].perMile,8);
 });
 test('keeps all114 named road sources, nine sea routes and named prices equal to the accepted coarse release',async()=>{
  const model=await extract(),old=await historical();
  const normalize=(v:unknown)=>JSON.parse(JSON.stringify(v).replaceAll(model.sourceReleaseId,old.sourceReleaseId));
  for(const field of ['origins','gateways','destinations','warehouseCatalog','mainlandGeometry'] as const)assert.deepStrictEqual(normalize(model[field]),old[field]);
  const byId=(rows:any[])=>Object.fromEntries(rows.map(row=>[row.id,row]));
  for(const field of ['oceanRoutes','roadRoutes'] as const)assert.deepStrictEqual(byId(normalize(model[field])),byId(old[field]!));
  assert.deepStrictEqual(normalize(model.dense.destinations),old.dense.destinations);
 });
 test('rejects missing envelopes and altered original JSON text',async()=>{
  let f=await fixture();f.records.pop();await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/incomplete/);
  f=await fixture();f.records[0].payloadJson+=' ';await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/SHA-256/);
 });
 test('rejects resealed partial rows, altered row offsets and unapproved dimensions',async()=>{
  let f=await fixture();change(f,'isocostGridChunk',p=>p.distanceMeters[0].pop());await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/length/);
  f=await fixture();change(f,'isocostGridChunk',p=>p.startIndex++);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/startIndex/);
  f=await fixture();change(f,'isocostModel',p=>p.grid.width=200);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/grid/i);
 });
 test('rejects resealed price tampering and fabricated costs for unavailable cells',async()=>{
  let f=await fixture();routedChunk(f,(p,i)=>p.inlandFreight[0][i]+=1);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/reconcile/);
  f=await fixture();change(f,'isocostGridChunk',p=>{const i=p.status[0].findIndex((s:string)=>s!=='routed');p.inlandFreight[0][i]=0;});await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/fabricated/);
 });
 test('rejects unresolved acquisitions and resealed excessive snaps',async()=>{
  let f=await fixture();routedChunk(f,(p,i)=>p.status[0][i]='network-error');await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/unresolved/);
  f=await fixture();routedChunk(f,(p,i)=>p.snapDistancesMeters[i]=2001);await expect(extractRoadGridIsocost(source(f),at)).rejects.toThrow(/snap status/);
 });
 test('rejects source-control changes across otherwise valid405-record traversal',async()=>{
  const f=await fixture();let calls=0;
  await expect(extractRoadGridIsocost({readRecords:async()=>f.records,readControl:async()=>[{...f.control,note:++calls===1?'before':'after'}]},at)).rejects.toThrow(/changed/);
 });
});
