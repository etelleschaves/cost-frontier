/** Independent review only. Never promotes a model or modifies source data. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractRoadGridIsocost } from '../../export-road-grid-hires/index.ts';
import { assertIsocostModel, DEFAULT_SCENARIO, evaluateFoundryRoadGridRoute, evaluateDestination, evaluateRoadRoutes, getFoundryRouteOptions, nearestGridSample } from '../../../apps/web/src/isocost/model.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const read = filename => JSON.parse(fs.readFileSync(path.resolve(root, filename), 'utf8'));
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const previousSnapshot = 'fcf-isocost-road-grid-2026-11-23-r1-osdk-2026-11-23T18-53-07-898Z';
const previous = read(`apps/web/public/snapshots/isocost/${previousSnapshot}/model.json`);
const matrix = read('tools/foundry-road-grid-hires/source/matrix.json');
const receipt = read('tools/foundry-road-grid-hires/source/validation.json');
assert.equal(receipt.status, 'passed', 'Acquisition must be frozen before pricing review');
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === '--actual'), 'Optional --actual <immutable model path>');
const records = read('tools/foundry-road-grid-hires/fixtures/reference-records.json');
const control = read('tools/foundry-road-grid-hires/fixtures/reference-control.json');
const largestPayload = records.reduce((maximum, record) => {
  const bytes=Buffer.byteLength(record.payloadJson,'utf8');
  return bytes>maximum.bytes?{bytes,entityType:record.entityType,entityId:record.entityId}:maximum;
}, {bytes:0,entityType:null,entityId:null});
let model, artifact;
if (args.length) {
  artifact = path.resolve(root, args[1]);
  model = JSON.parse(fs.readFileSync(artifact, 'utf8'));
  assert.deepEqual(read('apps/web/public/maps/isocost-grid.json'), model, 'Actual review requires the selected immutable artifact');
} else {
  ({ model } = await extractRoadGridIsocost({ readControl: async () => [control], readRecords: async () => records }, new Date().toISOString()));
}
assertIsocostModel(model);
assert.equal(model.version, 'isocost-4.3.0');
assert.equal(model.sourceReleaseId, 'fcf-isocost-road-grid-2026-11-23-r2');
assert.deepEqual(model.grid, { width:400, height:240, bounds:[-125,24,-66,50], projection:'mercator' });
assert.deepEqual(model.mainlandGeometry, previous.mainlandGeometry);
assert.deepEqual(model.dense.land, matrix.land);
assert.deepEqual(model.dense.snappedDestinations, matrix.snappedDestinations);
assert.deepEqual(model.dense.snapDistancesMeters, matrix.snapDistancesMeters);
const rates = [.9,1.4,1.5];
let sourcePairs = 0, routedPairs = 0, maxBaseDifference = 0;
for (let g=0; g<3; g++) for (let cell=0; cell<96000; cell++) {
  for (const key of ['distanceMeters','durationSeconds','status']) assert.equal(model.dense[key][g][cell], matrix[key][g][cell]);
  sourcePairs++;
  if (matrix.status[g][cell] === 'routed') {
    routedPairs++;
    const miles = matrix.distanceMeters[g][cell]/1609.344;
    for (const [key, value] of Object.entries({inlandMiles:miles,inlandFreight:miles*rates[g],inlandDays:miles/480})) {
      const delta = Math.abs(model.dense[key][g][cell]-value);
      maxBaseDifference = Math.max(maxBaseDifference, delta); assert(delta < 1e-8);
    }
  } else for (const key of ['inlandMiles','inlandFreight','inlandDays']) assert.equal(model.dense[key][g][cell], null);
}
let preservedDestinations = 0, preservedRoadRoutes = 0;
for (const d of model.destinations) {
  const old = previous.destinations.find(p => d.kind === 'warehouse' ? p.facilityId === d.facilityId : p.id === d.id); assert(old);
  assert.deepEqual(model.dense.destinations[d.id], previous.dense.destinations[old.id]); preservedDestinations++;
  for (const g of model.gateways) {
    const actual = model.roadRoutes.find(r => r.destinationId === d.id && r.gatewayId === g.id);
    const prior = previous.roadRoutes.find(r => r.destinationId === old.id && r.gatewayId === g.id);
    assert.deepEqual({...actual,id:prior.id,destinationId:prior.destinationId}, prior); preservedRoadRoutes++;
  }
}
const profiles = {CNSGH:[[3000,3200,3450],[24,35,33]],DEHAM:[[4100,2700,2550],[29,16,13]],BRSSZ:[[3900,2800,2950],[25,17,19]]};
const cells = [...new Set(read('tools/foundry-road-grid-hires/source/comparisons.json').gridRouteSamples.map(s => s.cellIndex))];
const winner = routes => routes.filter(x => x && x.feasible).sort((a,b) => a.total-b.total)[0] ?? null;
let checks=0, maxRuntimeDifference=0;
for (const origin of model.origins) for (const cargoValue of [80000,300000]) for (const costBasis of ['freight','economic']) for (const maxDays of [15,30,45]) for (const laDelayDays of [0,7]) for (const cell of cells) {
  const scenario = {...DEFAULT_SCENARIO,originId:origin.id,cargoValue,costBasis,maxDays,laDelayDays};
  const actualRoutes=[], independentRoutes=[];
  for (let g=0; g<3; g++) {
    const miles=matrix.distanceMeters[g][cell]/1609.344;
    const freight=profiles[origin.sourceCode][0][g]+rates[g]*miles;
    const transitDays=profiles[origin.sourceCode][1][g]+miles/480+(g===0?laDelayDays:0);
    const capital=cargoValue*.12*transitDays/365;
    const total=freight+(costBasis==='economic'?capital:0);
    const actual=evaluateFoundryRoadGridRoute(model,g,cell,scenario); assert(actual);
    for (const [key,value] of Object.entries({inlandMiles:miles,freight,transitDays,capital,total})) {
      const delta=Math.abs(actual[key]-value); maxRuntimeDifference=Math.max(maxRuntimeDifference,delta); assert(delta<1e-5);
    }
    assert.equal(actual.feasible,transitDays<=maxDays);
    assert.deepEqual(actual,evaluateFoundryRoadGridRoute(model,g,cell,{...scenario,budget:1}));
    actualRoutes.push(actual); independentRoutes.push({gatewayId:model.gateways[g].id,total,feasible:transitDays<=maxDays}); checks++;
  }
  assert.equal(winner(actualRoutes)?.gatewayId,winner(independentRoutes)?.gatewayId);
  evaluateRoadRoutes(model,model.gateways.map((g,i)=>({gatewayId:g.id,distanceMeters:matrix.distanceMeters[i][cell]})),scenario).forEach((r,g)=>assert(Math.abs(r.total-actualRoutes[g].total)<1e-5));
}
for (const status of ['offshore','snap-too-far','no-route']) {
  const cell=matrix.status[0].indexOf(status);
  if (cell>=0) assert.equal(evaluateFoundryRoadGridRoute(model,0,cell,DEFAULT_SCENARIO), null);
}
const comparisons=[];
for (const origin of model.origins) for (const cargoValue of [80000,300000]) for (const d of model.destinations) {
  const scenario={...DEFAULT_SCENARIO,originId:origin.id,cargoValue};
  const exact=winner(evaluateDestination(model,d,scenario)); const cell=nearestGridSample(model,d);
  const grid=winner(getFoundryRouteOptions(model,cell.index,scenario));
  comparisons.push({origin:origin.sourceCode,cargoValue,destination:d.name,destinationId:d.id,cellIndex:cell.index,cellCoordinate:[cell.longitude,cell.latitude],exactWinner:exact?.gatewayId??null,gridWinner:grid?.gatewayId??null,exactCost:exact?.total??null,gridCost:grid?.total??null,status:matrix.status[0][cell.index]});
}
const qa=[];
for (const [name,code,cargo,maxDays,warehouse] of [
  ['Chicago standard','CNSGH',80000,45,false],['Chicago high value','CNSGH',300000,45,false],['Chicago tight deadline','CNSGH',80000,30,false],['Hamburg Chicago','DEHAM',80000,45,false],['Santos Chicago','BRSSZ',80000,45,false],['Shanghai Franklin Park warehouse','CNSGH',80000,45,true]]) {
  const d=model.destinations.find(x=>warehouse?x.facilityId==='chicago-franklin-park':x.id.endsWith('market-chicago'));
  const old=previous.destinations.find(x=>warehouse?x.facilityId==='chicago-franklin-park':x.id.endsWith('market-chicago'));
  const origin=model.origins.find(o=>o.sourceCode===code), oldOrigin=previous.origins.find(o=>o.sourceCode===code);
  const scenario={...DEFAULT_SCENARIO,cargoValue:cargo,maxDays,originId:origin.id};
  const actual=winner(evaluateDestination(model,d,scenario));
  const prior=winner(evaluateDestination(previous,old,{...scenario,originId:oldOrigin.id}));
  assert.deepEqual(actual,prior);
  qa.push({case:name,gateway:actual.gatewayName,totalUsd:actual.total,transitDays:actual.transitDays,withinBudget:actual.total<=scenario.budget});
}
const differences=comparisons.filter(x=>x.exactWinner!==x.gridWinner);
const review={status:'passed',reviewedAt:new Date().toISOString(),evidenceKind:artifact?'actual-selected-osdk-export':'local-reference-runtime-validation-actual-export-pending',sourceSnapshotId:model.sourceSnapshotId,sourceReleaseId:model.sourceReleaseId,sourcePayloadSha256:model.export.sourcePayloadSha256,sourceMatrixSha256:model.roadGrid.sourceMatrixSha256,sourceMatrixFileSha256:digest(fs.readFileSync(path.join(here,'matrix.json'))),sourcePairsReconciled:sourcePairs,routedPairs,unavailablePairs:sourcePairs-routedPairs,allMetersDurationsStatusesSnapsAndLandMaskMatch:true,originalMainlandGeometryPreserved:true,maxUnroundedBaseArithmeticDifference:maxBaseDifference,preservedNamedDestinations:preservedDestinations,preservedRoadRecords:preservedRoadRoutes,preservationRule:'All named vectors and road records exactly match prior actual export after normalizing only new release identities.',runtimeScenarioChecks:checks,maxRuntimeArithmeticDifference:maxRuntimeDifference,namedVsGridComparisons:comparisons.length,availableNeighborComparisons:comparisons.filter(x=>x.gridWinner!==null).length,availableNeighborWinnerMatches:comparisons.filter(x=>x.gridWinner!==null&&x.gridWinner===x.exactWinner).length,unavailableNeighborComparisons:comparisons.filter(x=>x.gridWinner===null).length,winnerDifferences:differences,allComparisons:comparisons,qaExpectations:qa,limitations:'Each independently measured grid center represents a cell footprint; exact addresses can differ. Offshore status means outside the contiguous-US land mask, including non-US land. Null samples are not filled. Table and Route source methods can differ slightly at identical coordinates. Source acquisition checks do not certify all grid paths as domestic-only or truck-approved. This review does not attest browser screenshots or Foundry operator actions.'};
const output=path.join(root,'docs/road-grid-hires-pricing-review.json');
review.largestReferencePayloadJsonUtf8=largestPayload;
review.referencePayloadDigestEqualsReviewedModel=control.sourcePayloadSha256===model.export.sourcePayloadSha256;
review.serializedModelUtf8Bytes=Buffer.byteLength(JSON.stringify(model),'utf8');
if (artifact) {
  review.artifactPath=path.relative(root,artifact); review.artifactSha256=digest(fs.readFileSync(artifact));
  const local=JSON.parse(fs.readFileSync(output,'utf8')); local.actualExportValidation=review;
  fs.writeFileSync(output,JSON.stringify(local,null,2)+'\n');
} else fs.writeFileSync(output,JSON.stringify(review,null,2)+'\n');
console.log(JSON.stringify({...review,allComparisons:undefined,winnerDifferences:undefined,qaExpectations:undefined,reviewFileSha256:digest(fs.readFileSync(output))},null,2));
