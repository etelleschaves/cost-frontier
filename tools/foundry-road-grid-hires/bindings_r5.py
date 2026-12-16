"""Deployment bindings only. Fill the two new RIDs/hashes after actual seed freeze."""
INPUTS={
 'base_config':'ri.foundry.main.dataset.d3747661-4ddd-4a70-ace5-0b5061881c98',
 'locations':'ri.foundry.main.dataset.b64252bc-b4bc-4882-aa05-c75d2302e27b',
 'warehouse_config':'ri.foundry.main.dataset.22387920-cb37-4509-ae7e-fd7c47971752',
 'routing_config':'ri.foundry.main.dataset.3cc554dd-2b3e-4996-943b-fdea6195d31c',
 'road_grid_config':'ri.foundry.main.dataset.8689597e-186b-4914-ac5b-0b899b8a481e',
}
PREFIX='/YOUR-FOUNDRY-ORG/Flexport Cost Frontier/10_road_grid_hires_dev/'
OUTPUTS={name:PREFIX+'road_grid_hires_'+name for name in ['cells','inland_options','destination_options','origin_options','ocean_routes','road_routes','records','control','validation']}
INPUT_INTEGRITY={
 'routing_config':{'bytes':6062401,'sha256':'ed2ae01acb343b14a10a7dd73079a95e90754452ef793fff64fa833ca98884ab'},
 'road_grid_config':{'bytes':9763325,'sha256':'c90cd276a06735685eb081cdb118810b4de790dd133d181a2466cc05b855a5b4'},
}
