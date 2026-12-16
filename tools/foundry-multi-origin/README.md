# Multi-origin US-import model (v3)

Various functions to generate input data and check results for the multi-origin version of the model on Foundry. All the following are for local test purposes only; actual data to populate the website maps comes from the Foundry build and OSDK export.

## Source scope

25 ports of origin are taken from [Flexport's published US-import origin list](https://support.portal.flexport.com/hc/en-us/articles/17384703380119-List-of-Origin-Countries-Currently-Supported-for-Importing-to-US-by-Flexport) (Flexport Fulfillment Network scope). 14 additional ports handling only LCL, of 8 CBM or less, are omitted from this 40' container model. The `sourceCode` field is kept as published, for example `CNSGH`; other names may be associated with a particular origin in [Atlas](https://atlas.flexport.com/oceanport/locode:CNSHG/cbp:57035/name:shanghai-china). Latitude and longitude are taken from [GeoNames](https://download.geonames.org/export/dump/), under [CC BY 4.0](https://www.geonames.org/export/), at the fixed date and time `2026-11-23T03:28:43Z`, and logged in `coordinate-evidence.json`. In general they relate to some prominent feature of the town or port rather than a specific berth.

## Synthetic cost assumptions

All rates and numbers of days to travel are fictitious, and bear no relation to current rates or expected sailing times. They comprise base ocean rate plus origin and destination THC, all per 40', plus an adjustment specific to each origin, applying to all 3 US gateways.

| Regional profile | LA ($) | Savannah ($) | New York ($) | LA (d) | Savannah (d) | New York (d) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| bangladesh | 4400 | 3800 | 3750 | 41 | 34 | 32 |
| east-china | 3000 | 3200 | 3450 | 24 | 35 | 33 |
| hong-kong | 3100 | 3300 | 3500 | 23 | 34 | 33 |
| india-east | 4250 | 3650 | 3600 | 39 | 32 | 30 |
| india-west | 4100 | 3350 | 3300 | 37 | 29 | 27 |
| indonesia | 3500 | 3550 | 3800 | 28 | 38 | 36 |
| north-china | 2900 | 3350 | 3550 | 26 | 37 | 35 |
| south-china | 3100 | 3300 | 3500 | 22 | 33 | 32 |
| south-korea | 2850 | 3350 | 3550 | 20 | 35 | 33 |
| sri-lanka | 4200 | 3500 | 3450 | 38 | 30 | 28 |
| taiwan | 2950 | 3250 | 3450 | 21 | 34 | 32 |
| vietnam | 3250 | 3450 | 3650 | 25 | 36 | 34 |

| Origin | Code | Profile | Added freight ($) | Added days |
| --- | --- | --- | ---: | ---: |
| Xiamen | CNXMN | south-china | 50 | 1 |
| Dalian | CNDLC | north-china | 100 | 1 |
| Ningbo | CNNGB | east-china | -75 | 0.5 |
| Shanghai | CNSGH | east-china | 0 | 0 |
| Fuzhou | CNFZH | south-china | 125 | 2 |
| Qingdao | CNTAO | north-china | 25 | 0.5 |
| Tianjin | CNTXG | north-china | 150 | 2 |
| Yantian | CNYTN | south-china | 0 | 0 |
| Hong Kong | HKHKG | hong-kong | 0 | 0 |
| Jakarta | IDJKT | indonesia | 0 | 0 |
| Mundra | INMUN | india-west | -100 | 0 |
| Nhava Sheva | INNSA | india-west | 0 | 1 |
| Keelung | TWKEL | taiwan | 75 | 1 |
| Kaohsiung | TWKHH | taiwan | 0 | 0 |
| Taipei | TWTPE | taiwan | 100 | 1 |
| Taichung | TWTXG | taiwan | 125 | 1.5 |
| Taoyuan | TWTYN | taiwan | 150 | 2 |
| Da Nang | VNDAD | vietnam | 150 | 2 |
| Ho Chi Minh | VNSGN | vietnam | 75 | 1 |
| Vung Tau | VNVUT | vietnam | 0 | 0 |
| Chittagong | BDCGP | bangladesh | 0 | 0 |
| Busan | KRPUS | south-korea | 0 | 0 |
| Colombo | LKCMB | sri-lanka | 0 | 0 |
| Haiphong | VNHPH | vietnam | 125 | 2 |
| Chennai | INMAA | india-east | 0 | 0 |

Inland rates are great-circle distance x 1.18, at `$0.90`, `$1.40`, and `$1.50` per mile from LA, Savannah, and NY respectively, 480 miles per day. An appropriate interest rate applied to the value of goods, pro-rata over the number of days to travel, gives a carrying charge.

For example, Chicago with goods worth `$80,000`, interest 12% p.a., maximum 45 days to destination: from Shanghai cheapest is Savannah, `$4,468.88` plus `$970.21` interest = `$5,439.09`; from Mundra cheapest is NY, `$4,459.63` plus `$756.16` = `$5,215.79`. Increasing Shanghai cargo value to `$300,000` makes LA cheapest, at `$7,638.51`.

## Run locally

```sh
python3 tools/foundry-multi-origin/run_reference.py
python3 -m unittest discover -s tools/foundry-multi-origin -p 'test_*.py' -v
```

`build_seed.py` should not normally be run over an existing set of input files, as it will download current data from GeoNames and update the date and time. See [contract.md](contract.md) for the transport schema.
