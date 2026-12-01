# Zarr Time Series Viewer

A configurable GeoLibre plugin for exploring gridded Zarr time series from a
local folder or a remote store URL.

The viewer bundles its own Zarr renderer and COG encoder. It only uses the
public plugin APIs available in GeoLibre 3.3.0, so it does not require a
GeoLibre source change. It adds:

- local Zarr folders and remote Zarr v2 and v3 stores;
- configurable variables, time dimensions, regular or explicit coordinates;
- CRS, spatial dimensions, source bounds, and WGS84 map extents;
- variable discovery for local and consolidated remote stores, plus direct
  acquisition selection;
- keeping selected variables as separate reusable entries in GeoLibre's Layers
  panel;
- adding the current acquisition as a separate map layer for comparison;
- exporting the current acquisition at full resolution as a tiled, overviewed
  Cloud Optimized GeoTIFF, deriving its WGS84 footprint from projected source
  bounds when map bounds are not supplied;
- NDVI, Viridis, Plasma, Blues, Turbo, grayscale, and custom color palettes;
- animated playback and click-to-chart pixel histories;
- exporting the selected pixel history as a labelled PNG plot with its Y-axis
  clipped to the 2nd–98th percentile range; and
- project-state persistence for viewer settings.

## GeoZarr metadata support

The viewer reads `proj:code`, `proj:wkt2`, and authority-identified
`proj:projjson` CRSs, plus `spatial:dimensions`, `spatial:bbox`, and
axis-aligned `spatial:transform` metadata. Both pixel and node registration
are supported. Spatial defaults come from the array's direct parent group;
array attributes take precedence. Spatial dimension declarations work even
when axis names are not `x` and `y`, or when their array order is reversed.

Use the existing folder picker or remote URL field. No GeoZarr-specific import
button is needed. Variable discovery currently requires consolidated metadata
(`.zmetadata` for v2 or consolidated `zarr.json` for v3), and a time/sequence
axis plus two spatial axes. Rotated/sheared grids, non-affine transforms, and
PROJJSON definitions without an authority identifier or accompanying WKT/code
produce an explicit error. This is support for the spatial/projection subset,
not a claim of full GeoZarr conformance or all multiscale layouts.

Conventions: https://github.com/zarr-conventions/spatial and
https://github.com/zarr-conventions/proj.

## Screenshots

### Generic Zarr time series

![Zarr Time Series Viewer showing a non-NDVI NIR time series](screenshots/generic-zarr-viewer.png)

Open **Data source and display settings** in the panel to configure another
dataset. Use **Choose Zarr folder** for a directory on disk. Consolidated Zarr
v2 or v3 metadata prefills the variable, dimensions, time count, date units,
CRS, bounds, color range, and available variables when present. When explicit
bounds are absent, the viewer derives the full pixel-edge extent from the
spatial coordinate arrays and uses it for both zoom controls. A store nested
inside a selected wrapper folder is detected automatically. Use **Read metadata
and variables** to refresh discovery for either a selected local folder or a
remote URL. Remote stores must permit browser CORS requests and expose
consolidated metadata.
