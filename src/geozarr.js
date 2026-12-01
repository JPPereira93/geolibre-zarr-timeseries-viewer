// GeoZarr defaults apply to arrays in the direct parent group only.
export function geoZarrMetadata(metadata, path, shape, dimensions) {
  const slash = path.lastIndexOf('/');
  const parent = slash < 0 ? '.zattrs' : `${path.slice(0, slash)}/.zattrs`;
  const own = metadata[`${path}/.zattrs`] ?? {};
  const inherited = metadata[parent] ?? {};
  const attrs = { ...inherited, ...own };
  // A local CRS replaces the parent's complete CRS definition.
  const projection = ['proj:code', 'proj:wkt2', 'proj:projjson'].some(key => key in own) ? own : inherited;
  const declaredAxes = attrs['spatial:dimensions'];
  const x = dimensions.find(name => ['x', 'lon', 'longitude'].includes(String(name).toLowerCase()));
  const y = dimensions.find(name => ['y', 'lat', 'latitude'].includes(String(name).toLowerCase()));
  const axes = declaredAxes ?? (x && y ? [y, x] : undefined);
  if (axes !== undefined && (!Array.isArray(axes) || axes.length !== 2 ||
      axes[0] === axes[1] || !axes.every(axis => dimensions.includes(axis))))
    throw new Error('GeoZarr spatial:dimensions must identify the Y and X array dimensions.');
  const id = projection['proj:projjson']?.id;
  const crs = projection['proj:code'] || (id?.authority && id?.code ? `${id.authority}:${id.code}` : '');
  const wkt = projection['proj:wkt2'];
  if (projection['proj:projjson'] && !crs && !wkt)
    throw new Error('This GeoZarr PROJJSON CRS requires proj:code or proj:wkt2.');
  const transform = attrs['spatial:transform'];
  const registration = attrs['spatial:registration'] ?? 'pixel';
  if (!['pixel', 'node'].includes(registration)) throw new Error('Invalid GeoZarr spatial:registration.');
  let bounds = attrs['spatial:bbox'];
  if (attrs['spatial:transform_type'] && attrs['spatial:transform_type'] !== 'affine')
    throw new Error('This GeoZarr spatial transform type is not supported.');
  if (transform !== undefined) {
    if (!Array.isArray(transform) || transform.length !== 6 || !transform.every(Number.isFinite))
      throw new Error('GeoZarr spatial:transform must contain six finite coefficients.');
    if (transform[1] !== 0 || transform[3] !== 0 || transform[0] === 0 || transform[4] === 0)
      throw new Error('Rotated, sheared, or degenerate GeoZarr grids are not supported.');
  }
  if (bounds !== undefined) {
    if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3])
      throw new Error('GeoZarr spatial:bbox must contain valid xmin, ymin, xmax, ymax bounds.');
    if (registration === 'node') {
      if (!axes) throw new Error('Node-registered GeoZarr bounds require spatial:dimensions.');
      const width = shape[dimensions.indexOf(axes[1])], height = shape[dimensions.indexOf(axes[0])];
      if (!transform && (width < 2 || height < 2)) throw new Error('Node-registered bounds require at least two nodes per spatial axis.');
      const dx = transform ? Math.abs(transform[0]) / 2 : (bounds[2] - bounds[0]) / (width - 1) / 2;
      const dy = transform ? Math.abs(transform[4]) / 2 : (bounds[3] - bounds[1]) / (height - 1) / 2;
      bounds = [bounds[0] - dx, bounds[1] - dy, bounds[2] + dx, bounds[3] + dy];
    }
  } else if (transform) {
    if (!axes) throw new Error('GeoZarr spatial:transform requires spatial:dimensions.');
    const [a, , c, , e, f] = transform;
    const width = shape[dimensions.indexOf(axes[1])], height = shape[dimensions.indexOf(axes[0])];
    const node = registration === 'node';
    const x0 = c - (node ? a / 2 : 0), y0 = f - (node ? e / 2 : 0);
    const x1 = x0 + a * width, y1 = y0 + e * height;
    bounds = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
  }
  return { axes, crs, wkt, bounds };
}
