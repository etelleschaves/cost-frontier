"""Exact Foundry wrapper logic. Bind actual new seed RIDs before activation/build."""
import hashlib
from transforms.api import Input,Output,transform
from pyspark.sql.types import StructType,StructField,StringType,LongType,DoubleType,BooleanType,DateType
from .bindings_r5 import INPUTS,OUTPUTS,INPUT_INTEGRITY
from .producer_r5 import produce_routing,RELEASE_ID,require
from .serialization_r5 import SCHEMAS,output_rows

def read_config(dataset,name):
 rows=dataset.dataframe().select('id','releaseId','configJson').limit(2).collect()
 require(len(rows)==1,'Expected exactly one config row: '+name)
 row=rows[0].asDict(recursive=True)
 require(all(isinstance(row[key],str) for key in ['id','releaseId','configJson']),'Config identity/payload must be String: '+name)
 if name in INPUT_INTEGRITY:
  expected=INPUT_INTEGRITY[name];raw=row['configJson'].encode('utf-8')
  require(row['releaseId']==RELEASE_ID and row['id'].startswith(RELEASE_ID+':'),'Input release mismatch: '+name)
  require(type(expected['bytes']) is int and len(raw)==expected['bytes'] and hashlib.sha256(raw).hexdigest()==expected['sha256'],'Input string length/digest mismatch or binding not finalized: '+name)
 return row['configJson']

def schema_for(name):
 types={'string':StringType,'long':LongType,'double':DoubleType,'boolean':BooleanType,'date':DateType}
 return StructType([StructField(key,types[kind](),nullable) for key,kind,nullable in SCHEMAS[name]])

@transform(**{name:Input(rid) for name,rid in INPUTS.items()},**{name:Output(path) for name,path in OUTPUTS.items()})
def compute(ctx,base_config,locations,warehouse_config,routing_config,road_grid_config,cells,inland_options,destination_options,origin_options,ocean_routes,road_routes,records,control,validation):
 require(all(rid.startswith('ri.foundry.main.dataset.') for rid in INPUTS.values()),'All five inputs must be bound before execution')
 base=read_config(base_config,'base_config');warehouse=read_config(warehouse_config,'warehouse_config')
 routing=read_config(routing_config,'routing_config');matrix=read_config(road_grid_config,'road_grid_config')
 location_rows=[row.asDict(recursive=True) for row in locations.dataframe().collect()]
 result=produce_routing(base,location_rows,warehouse,routing,matrix)
 rows=output_rows(result)
 outputs={'cells':cells,'inland_options':inland_options,'destination_options':destination_options,'origin_options':origin_options,'ocean_routes':ocean_routes,'road_routes':road_routes,'records':records,'control':control,'validation':validation}
 # Validate all nine collections before writing; schema nullability is explicit.
 frames={name:ctx.spark_session.createDataFrame(rows[name],schema=schema_for(name)) for name in SCHEMAS}
 for name,frame in frames.items():outputs[name].write_dataframe(frame)
