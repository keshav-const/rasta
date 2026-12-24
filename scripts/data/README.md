# Boundary data

`india-states-assign.geojson` and `india-states-display.geojson` are simplified copies of the
36 state / union-territory polygons in **DataMeet's `States/Admin2` shapefile**
(<https://github.com/datameet/maps/tree/master/States>), by the
[DataMeet India community](http://datameet.org/), licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The layer reflects the current
36 states/UTs (Ladakh separate from Jammu & Kashmir; Dadra & Nagar Haveli and Daman & Diu
merged) and India's official northern extent.

| file | simplification | used for |
|---|---|---|
| `india-states-assign.geojson` | mapshaper `-simplify 4% keep-shapes` | point-in-polygon assignment of entities to states (offline, `scripts/export_state_coverage.py`) |
| `india-states-display.geojson` | mapshaper `-simplify 0.5% keep-shapes` | the SVG shapes drawn on the website (projected by the same script) |

Regenerate (mapshaper 0.6):

```bash
mapshaper Admin2.shp -simplify 4%   keep-shapes -o format=geojson precision=0.0005 india-states-assign.geojson
mapshaper Admin2.shp -simplify 0.5% keep-shapes -o format=geojson precision=0.001  india-states-display.geojson
```

**Lakshadweep is the exception in the assign file.** At 4% its feature kept only 5 of 35 islands
(Agatti, Bangaram and Kalpeni were gone), so that one feature is unsimplified, written at
precision 0.0001:

```bash
mapshaper Admin2.shp -filter "ST_NM=='Lakshadweep'" -o format=geojson precision=0.0001 lak.geojson
# then replace the Lakshadweep feature's geometry in india-states-assign.geojson with lak.geojson's
```

The assign file is also India's boundary for the geocoders (`pipeline/india_boundary.py`): a hit
outside every state, beyond the offshore margin, is rejected.

Simplification moves borders slightly, so an entity within a few hundred metres of a state
border can be assigned to the neighbour; the site labels state shapes as indicative.
