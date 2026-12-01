import assert from 'node:assert/strict';
import test from 'node:test';
import { configFromMetadata, metadataFromDocument } from '../src/metadata.js';
import { geoZarrMetadata } from '../src/geozarr.js';
import { axisLabels, yearMarkers } from '../src/time-axis.js';

const dimensions = ['time', 'row', 'column'];
const shape = [2, 3, 4];
const spatial = {
  'spatial:dimensions': ['row', 'column'],
  'spatial:transform': [10, 0, 100, 0, -10, 200],
  'proj:code': 'EPSG:32651',
};
function metadata(attrs = spatial) {
  return {
    '.zattrs': attrs,
    'evi/.zarray': { shape, fill_value: -9999 },
    'evi/.zattrs': { _ARRAY_DIMENSIONS: dimensions },
  };
}

test('discovers GeoZarr axes, CRS and affine bounds without coordinate arrays', () => {
  const config = configFromMetadata(metadata());
  assert.equal(config.xDimension, 'column');
  assert.equal(config.yDimension, 'row');
  assert.equal(config.timeDimension, 'time');
  assert.equal(config.crs, 'EPSG:32651');
  assert.equal(config.sourceBounds, '100, 170, 140, 200');
  assert.equal(config.gridWidth, 4);
  assert.equal(config.gridHeight, 3);
});

test('discovers consolidated v3 GeoZarr with nonstandard spatial dimension order', () => {
  const doc = { attributes: spatial, consolidated_metadata: { metadata: {
    evi: { node_type: 'array', shape: [4, 2, 3], dimension_names: ['column', 'time', 'row'], attributes: {} },
  } } };
  const discovered = metadataFromDocument(doc);
  assert.equal(discovered.zarrVersion, 3);
  const config = configFromMetadata(discovered.metadata);
  assert.equal(config.sourceBounds, '100, 170, 140, 200');
  assert.equal(config.timeCount, 2);
});

test('node registration expands bounds by half a cell', () => {
  const result = geoZarrMetadata(metadata({ ...spatial, 'spatial:registration': 'node' }), 'evi', shape, dimensions);
  assert.deepEqual(result.bounds, [95, 175, 135, 205]);
  const bbox = geoZarrMetadata(metadata({ 'spatial:dimensions': ['row', 'column'], 'spatial:bbox': [100, 170, 130, 190], 'spatial:registration': 'node' }), 'evi', shape, dimensions);
  assert.deepEqual(bbox.bounds, [95, 165, 135, 195]);
});

test('array CRS overrides parent CRS without keeping the parent WKT', () => {
  const data = metadata({ ...spatial, 'proj:wkt2': 'parent WKT' });
  data['evi/.zattrs']['proj:code'] = 'EPSG:4326';
  const config = configFromMetadata(data, { proj4: 'stale WKT' });
  assert.equal(config.crs, 'EPSG:4326');
  assert.equal(config.proj4, '');
});

test('GeoZarr defaults inherit from direct parent, not the root ancestor', () => {
  const data = metadata();
  data['group/evi/.zattrs'] = { _ARRAY_DIMENSIONS: dimensions };
  assert.equal(geoZarrMetadata(data, 'group/evi', shape, dimensions).crs, '');
  data['group/.zattrs'] = spatial;
  assert.equal(geoZarrMetadata(data, 'group/evi', shape, dimensions).crs, 'EPSG:32651');
});

test('WKT and authority-identified PROJJSON are supported', () => {
  assert.equal(geoZarrMetadata(metadata({ 'proj:wkt2': 'WKT' }), 'evi', shape, dimensions).wkt, 'WKT');
  assert.equal(geoZarrMetadata(metadata({ 'proj:projjson': { id: { authority: 'EPSG', code: 4326 } } }), 'evi', shape, dimensions).crs, 'EPSG:4326');
});

test('unsupported and invalid grids fail clearly instead of being misplaced', () => {
  for (const attrs of [
    { ...spatial, 'spatial:transform': [10, 1, 100, 0, -10, 200] },
    { ...spatial, 'spatial:dimensions': ['missing', 'column'] },
    { ...spatial, 'spatial:transform_type': 'rpc' },
    { ...spatial, 'spatial:bbox': [5, 5, 1, 1] },
    { 'proj:projjson': { type: 'ProjectedCRS' } },
  ]) assert.throws(() => configFromMetadata(metadata(attrs)), /GeoZarr|PROJJSON/);
});

test('Sentinel-1 style resolution group uses standard axes and nanosecond time', () => {
  const data = {
    'ascending/r720m/.zattrs': { 'proj:code': 'EPSG:32632', 'spatial:transform': [720, 0, 600000, 0, -720, 5700000] },
    'ascending/r720m/vv/.zarray': { shape: [3, 153, 153] },
    'ascending/r720m/vv/.zattrs': { _ARRAY_DIMENSIONS: ['time', 'y', 'x'] },
    'ascending/r720m/time/.zattrs': { units: 'nanoseconds since 1970-01-01' },
  };
  const config = configFromMetadata(data);
  assert.equal(config.sourceBounds, '600000, 5589840, 710160, 5700000');
  assert.equal(config.dateUnit, 'nanoseconds');
  const coordinates = [1782320896000000000, 1782407230000000000, 1783011536000000000];
  const labels = axisLabels(coordinates, config);
  assert.ok(labels.every(label => label.includes('2026')));
  assert.deepEqual(yearMarkers(coordinates, config), [{ year: 2026, index: 0 }]);
});
