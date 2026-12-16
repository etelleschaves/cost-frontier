# Flexport public warehouse source audit

Reviewed at **2026-11-23T04:27:28Z** (November 22 local task date). The machine-readable result is [catalog.json](catalog.json). It records publicly documented facilities and associations, not an exhaustive private-network inventory or assurance that every facility currently accepts freight.

## Coverage and status

The catalog contains **25 entries**: 15 currently published locations, 9 uncertain entries, and 1 historical announcement. The current set includes every one of the 13 warehouse addresses in Flexport’s [warehouse directory](https://www.flexport.com/products/warehouse-network/), cross-checked against its [global network directory](https://www.flexport.com/company/global-network/). Des Plaines fulfillment and North Lake sortation are separate city-only references in the product-page narrative; they are not merged with the Franklin Park street address.

The additional source groups are:

| Source group | Additional entries | Treatment |
| --- | ---: | --- |
| [Replenishment transfer guidance](https://support.portal.flexport.com/hc/en-us/articles/12722570540439-Replenishment-Transfers-to-eCommerce) |2 | Perris and Custom Goods/Fontana; current operation uncertain. San Bernardino and Phillipsburg match directory addresses and are merged. |
| [Canada/UK launch](https://www.flexport.com/blog/flexport-launches-fulfillment-services-in-canada-and-the-united-kingdom/) |1 | The September 2, 2026 announcement explicitly describes two partner-run Manchester facilities, but the directory supplies only one address. The second is retained as an unresolved, unlocated record. |
| [Amazon preparation glossary](https://www.flexport.com/glossary/ship-from-address/) |6 | Richmond, Ipswich, Hamburg, Springfield Gardens, North Bergen and Edison; publicly documented, current operation unconfirmed. The undated page retains older Buena Park wording, so these are not promoted to current status. |
| [Vietnam warehouse announcement](https://www.flexport.com/blog/flexport-announces-new-warehouse-in-vietnam/) |1 | Dedicated ITL partner space in Thu Dau Mot, announced October 29, 2019; historical evidence with current operation unknown. Historical does not mean confirmed closure. |

The glossary’s [East Coast address image](https://cdn.sanity.io/images/ynj1yl20/development/28fd6adb457dc0ea31a73c4bf6b5955eea8c38af-500x264.png?fit=max&fm=jpg&q=75&w=480) was visually inspected to transcribe the three street addresses. Other glossary address facts are preserved with the parent source. These entries are reference data, not shipment instructions.

## Identity and affiliation

The [returns integration instructions](https://support.portal.flexport.com/hc/en-us/articles/7366551356183-Setting-up-a-Returns-Management-System-to-integrate-with-Flexport) place `RET_ATL_1` at 190 Bridgeport Parkway, Moreland. This is the existing Atlanta directory location, not another warehouse. `RET_ATL_1` is the only independently verified facility code included. Pricing-region labels such as LAX/EWR/DFW are not assigned as site codes.

Flexport’s [B2B page](https://www.flexport.com/products/b2b-fulfillment/) says its five named US regional hubs are directly operated. This is paired with the facility descriptions to classify Moreland, Lewisville, San Bernardino, Phillipsburg and Des Plaines as operated. The [high-value-goods page](https://www.flexport.com/solutions/high-value-goods/) explicitly identifies operated Hong Kong warehousing. These are operational affiliations, not real-estate ownership claims. Manchester and the historical ITL site are explicit partners. Other directory entries remain associated where exact operator evidence is insufficient. Generic network claims are not applied indiscriminately to every site.

## Coordinates

Coordinates are independent of the evidence that establishes the Flexport association. No marker position is used in route pricing.

- **6 address-range coordinates:** US Census Public_AR_Current address matches for Franklin Park, Lewisville, San Bernardino, Pleasant Prairie, Perris and Fontana. These interpolate a street address range; they are not surveyed building centroids or entrances. Full responses are in [census-geocoding-evidence.json](census-geocoding-evidence.json).
- **18 locality/metro coordinates:** GeoNames public gazetteers, explicitly labeled `metro`, even when a street address is known. This covers the relevant locality only. [GeoNames evidence](geonames-coordinate-evidence.json) records IDs, downloaded sources and values. Attribution: GeoNames, [CC BY 4.0](https://www.geonames.org/about.html).
- **1 unlocated entry:** unresolved second Manchester partner facility; both coordinates and coordinate source are null.

The Amsterdam record uses Rozenburg **Noord-Holland** (GeoNames 2747869), not the namesake near Rotterdam. Moreland uses Georgia (4210088), not Idaho. Richmond uses British Columbia (6122085). North Lake is mapped only to Northlake municipality, with the spelling interpretation disclosed.

The official Los Angeles address remains exactly as published. It did not match Census. A second query for Compton changed `N MCKINLEY` to `S MCKINLEY`; that false match was rejected and retained only in the geocoder audit file. The map uses a clearly labeled Los Angeles metro pin. No rooftop was guessed.

## Exclusions and limits

Excluded: offices in the 60-location global directory; customer-owned warehouses from case studies; Amazon fulfillment centers; virtual inventory locations in software-configuration examples (including 110 Sutter and 577 Howard in San Francisco); the Shopify tutorial’s Paris Warehouse example; and planned Ningbo/second Shenzhen expansion mentioned in the [2018 Shenzhen announcement](https://www.flexport.com/blog/growing-our-warehousing-services-in-shenzhen/) without confirmation of an actual additional facility. The old Shenzhen opening is context for the known location, not evidence for another independently identified address.

The [Skubana integration guide](https://support.portal.flexport.com/hc/en-us/articles/360022533393-Connecting-Skubana) explicitly explains that its warehouse represents a virtual network and that its address is not meaningful. The [ChannelAdvisor instructions](https://support.portal.flexport.com/hc/en-us/articles/360008790253-How-Do-I-Connect-ChannelAdvisor) are therefore not treated as physical-site evidence.

Source search covered current directory and product pages, Reserve/replenishment and returns support, international fulfillment launches, Amazon preparation guidance, and dated cross-dock announcements. No verified additional Seattle or Memphis facility emerged. Absence from this audit is not evidence that a facility does not exist. Public summaries conflict on network counts; individual location evidence takes priority. Authentication-only warehouse APIs and private partner inventories were not accessed.

## Delivery

The reviewed catalog was copied unchanged into `cost-frontier/tools/foundry-warehouses/catalog.json`; its one-row seed is `seed.csv` in that directory. It is independent of all pricing releases. The deterministic producer validates identities, dates, coordinates and source references before constructing 26 transport records (1 catalog + 25 facilities). A local seed/fixture is not a completed Foundry or OSDK export.
