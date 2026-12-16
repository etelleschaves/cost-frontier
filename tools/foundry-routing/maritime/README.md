# Maritime geometry for the three-origin map

List of ports and 9 routes between Shanghai, Hamburg, and Santos to LA/LB, Savannah, and NY/NJ, in `ports.json` and `routes.json`. These are approximate lines suitable for display purposes only, bearing no relation to actual ships' tracks, schedules, or charts. Cost and number of days to sail are estimated elsewhere, and do not make use of the length of any of these lines.

## Building the routes

Routes are calculated using [searoute-py 1.6.0](https://pypi.org/project/searoute/), which applies Dijkstra's algorithm to a graph of world shipping lanes supplied by [Eurostat](https://github.com/eurostat/searoute). Various straits and passages are disallowed, so that all inter-ocean voyages use the Pacific and Panama Canal. 4 additions are made to the standard graph in `build_routes.py`: short links off Santos and into Newark Bay to allow vessels to reach pilots, and 2 short diversions around islands off the coast of S Korea and Guadalupe Island.

All longitudes are reduced to the range `-180` to `+180`, and any lines crossing the 180-degree meridian are split. All routes clear the land, using Natural Earth 1:10m coastlines, except where they pass through the narrow Elbe estuary and Panama Canal, as noted in `validation.json`.

Rebuild in an isolated Python environment (`searoute==1.6.0`, `shapely`, `pyshp`):

```sh
python3 build_routes.py --land-zip /path/to/ne_10m_land.zip
```

Natural Earth 1:10m land 5.1.1 is available from `https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip` (not bundled; its SHA-256 is stored in `validation.json`).

## Endpoint references

| Port | Reference | Notes |
| --- | --- | --- |
| Shanghai | Yangtze-estuary graph node; `CNSGH` from [Flexport's origin list](https://support.portal.flexport.com/hc/en-us/articles/17384703380119-List-of-Origin-Countries-Currently-Supported-for-Importing-to-US-by-Flexport) | Approximate marine approach, not an inland city point. |
| Hamburg | Elbe graph node ([Hamburg Port Authority Guide](https://www.hamburg-port-authority.de/fileadmin/user_upload/HPA_PIG_2023.pdf), pp. 33–34) | LA route exits via English Channel; Savannah and NY/NJ go north of Scotland. |
| Santos | Pilot boarding area ([Granel](https://www.granel.com.br/wp-content/uploads/2020/12/PIB-GAL-000100-12-12-2020.pdf), [Port of Santos](https://www.portodesantos.com.br/wp-content/uploads/REPS_160415-1.pdf)) | Estuary entrance coordinate, not a berth. |
| LA / LB | Outer harbor graph node; road point near POLA berths 302–305 ([USCG plan](https://homeport.uscg.mil/Lists/Content/Attachments/61020/LA-LB%20MTS%20Recovery%20Plan%202020.pdf)) | Road reference is separate from the water marker. |
| Savannah | River approach; road point geocoded from [GPA Garden City Terminal](https://gaports.com/facilities/port-of-savannah/garden-city-terminal/garden-city-terminal-address-driving-directions/) (`2 Main Street, Garden City, GA 31408`) | Upstream river transit and terminal transfer are left unlinked. |
| NY / NJ | Newark Bay channel ([USCG notice](https://www.navcen.uscg.gov/sites/default/files/pdf/lnms/lnm01372024.pdf)); road point at Elizabeth Marine Terminal (`1210 Corbin Street`, [PANYNJ schedule](https://www.panynj.gov/content/dam/port-authority/pdfs/professional-services/Addendum3_6000000157.pdf)) | Water marker sits in Newark Bay, not Manhattan. |

## Release r2 label fix

It was noted that 2 of the routes from Hamburg, to Savannah and NY/NJ, were described as via English Channel in r1, although inspection showed that the lines ran north of Scotland. Accordingly, for r2 (`fcf-isocost-warehouse-routes-2026-11-23-r2`), the description of whether a route passes via each corridor is derived from its bounding box, and duplicate corridor descriptions removed. No other changes are made, so coordinates, lines, and lengths are all unchanged. See `correction-receipt.json`.

## Licenses

`searoute-py` is released under Apache 2.0 (`LICENSE.searoute-py.txt`), the underlying graph data under EUPL 1.2 (`LICENSE.eurostat-upstream.txt`), and [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) is public domain.
