import { geoZarrMetadata } from './geozarr.js';

const SPATIAL_DIMENSIONS = new Set([
  "x",
  "y",
  "lon",
  "lat",
  "longitude",
  "latitude",
]);

export function normalizeStoreUrl(value) {
  const url = String(value ?? "")
    .trim()
    .replace(/\/(?:\.zmetadata|zarr\.json)\/?$/, "")
    .replace(/\/$/, "");
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("Enter an HTTP or HTTPS Zarr store URL.");
  }
  return url;
}

function v3Metadata(document) {
  const consolidated = document?.consolidated_metadata?.metadata;
  if (!consolidated || typeof consolidated !== "object") return null;
  const metadata = { ".zattrs": document.attributes ?? {} };
  for (const [path, node] of Object.entries(consolidated)) {
    const cleanPath = String(path).replace(/^\/+|\/+$/g, "");
    if (!cleanPath || !node || typeof node !== "object") continue;
    if (node.node_type === "array") {
      metadata[`${cleanPath}/.zarray`] = {
        shape: node.shape,
        fill_value: node.fill_value,
      };
      metadata[`${cleanPath}/.zattrs`] = {
        ...(node.attributes ?? {}),
        ...(Array.isArray(node.dimension_names)
          ? { _ARRAY_DIMENSIONS: node.dimension_names }
          : {}),
      };
    } else if (node.node_type === "group") {
      metadata[`${cleanPath}/.zattrs`] = node.attributes ?? {};
    }
  }
  return metadata;
}

export function metadataFromDocument(document) {
  if (document?.metadata && typeof document.metadata === "object") {
    return { zarrVersion: 2, metadata: document.metadata };
  }
  const metadata = v3Metadata(document);
  if (metadata) return { zarrVersion: 3, metadata };
  throw new Error(
    "No consolidated Zarr metadata was found. Expected .zmetadata (v2) or consolidated metadata in zarr.json (v3)."
  );
}

async function fetchJson(fetchImpl, url, signal) {
  const response = await fetchImpl(url, { signal });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Could not read ${url} (${response.status}).`);
  }
  return response.json();
}

export async function readRemoteMetadata(value, fetchImpl = fetch, signal) {
  const url = normalizeStoreUrl(value);
  const v2 = await fetchJson(fetchImpl, `${url}/.zmetadata`, signal);
  if (v2) return { url, ...metadataFromDocument(v2) };
  const v3 = await fetchJson(fetchImpl, `${url}/zarr.json`, signal);
  if (v3) return { url, ...metadataFromDocument(v3) };
  throw new Error(
    "No consolidated Zarr metadata was found. Remote variable discovery requires .zmetadata (v2) or consolidated metadata in zarr.json (v3)."
  );
}

export function configFromLayerSpatialMetadata(layer, current = {}) {
  const result = { ...current };
  const spatial = layer?.xyLimits ? layer : layer?.zarrStore ?? layer;
  const limits = spatial?.xyLimits;
  const bounds = limits
    ? [limits.xMin, limits.yMin, limits.xMax, limits.yMax]
    : [];
  if (
    !String(result.sourceBounds ?? "").trim() &&
    bounds.length === 4 &&
    bounds.every(Number.isFinite)
  ) {
    result.sourceBounds = bounds.join(", ");
  }
  const crs = spatial?.crs ?? layer?.crs;
  if (!String(result.crs ?? "").trim() && String(crs ?? "").trim()) {
    result.crs = String(crs).trim();
  }
  return result;
}

export function hasResolvableCrs(config = {}) {
  if (String(config.crs ?? "").trim() || String(config.proj4 ?? "").trim())
    return true;
  const x = String(config.xDimension ?? "").toLowerCase();
  const y = String(config.yDimension ?? "").toLowerCase();
  return ["lon", "longitude"].includes(x) && ["lat", "latitude"].includes(y);
}

export function finiteRange(
  values,
  { fillValue, scaleFactor = 1, addOffset = 0 } = {}
) {
  const numericFillValue = Number(fillValue);
  const hasFillValue =
    fillValue !== undefined &&
    fillValue !== null &&
    Number.isFinite(numericFillValue);
  const scale = Number.isFinite(Number(scaleFactor)) ? Number(scaleFactor) : 1;
  const offset = Number.isFinite(Number(addOffset)) ? Number(addOffset) : 0;
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const value of values ?? []) {
    const number = Number(value);
    if (!Number.isFinite(number)) continue;
    if (hasFillValue && number === numericFillValue) continue;
    const physical = number * scale + offset;
    if (!Number.isFinite(physical)) continue;
    if (physical < minimum) minimum = physical;
    if (physical > maximum) maximum = physical;
  }
  if (minimum > maximum) return null;
  if (minimum === maximum) {
    const padding = Math.max(Math.abs(minimum) * 0.01, 0.5);
    return [minimum - padding, maximum + padding];
  }
  return [minimum, maximum];
}

export function finitePercentileRange(
  values,
  {
    fillValue,
    scaleFactor = 1,
    addOffset = 0,
    lower = 0.02,
    upper = 0.98,
  } = {}
) {
  const numericFillValue = Number(fillValue);
  const hasFillValue =
    fillValue !== undefined &&
    fillValue !== null &&
    Number.isFinite(numericFillValue);
  const scale = Number.isFinite(Number(scaleFactor)) ? Number(scaleFactor) : 1;
  const offset = Number.isFinite(Number(addOffset)) ? Number(addOffset) : 0;
  const physical = Array.from(values ?? [], Number)
    .filter(
      (value) =>
        Number.isFinite(value) && (!hasFillValue || value !== numericFillValue)
    )
    .map((value) => value * scale + offset)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!physical.length) return null;
  const quantile = (probability) => {
    const position =
      (physical.length - 1) * Math.max(0, Math.min(1, Number(probability)));
    const before = Math.floor(position);
    const after = Math.ceil(position);
    if (before === after) return physical[before];
    const weight = position - before;
    return physical[before] * (1 - weight) + physical[after] * weight;
  };
  const minimum = quantile(lower);
  const maximum = quantile(upper);
  if (minimum !== maximum) return [minimum, maximum];
  const padding = Math.max(Math.abs(minimum) * 0.01, 0.5);
  return [minimum - padding, maximum + padding];
}

function multiscaleVariables(arrays, rootAttrs) {
  const paths = rootAttrs?.multiscales?.[0]?.datasets
    ?.map((dataset) => String(dataset?.path ?? "").replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);
  const firstPath = paths?.[0];
  if (!firstPath) return arrays;
  const prefix = `${firstPath}/`;
  const variables = arrays
    .filter((item) => item.name.startsWith(prefix))
    .map((item) => ({
      ...item,
      metadataName: item.name,
      name: item.name.slice(prefix.length),
    }));
  return variables.length ? variables : arrays;
}

function gridMappingNames(metadata) {
  return new Set(
    Object.entries(metadata)
      .filter(([key]) => key.endsWith("/.zattrs"))
      .map(([, attributes]) => String(attributes?.grid_mapping ?? "").trim())
      .filter(Boolean)
      .map((value) => value.split(/[\s:]+/, 1)[0])
  );
}

function epsgFromText(value) {
  if (
    Number.isInteger(value) &&
    String(value).length >= 4 &&
    String(value).length <= 6
  ) {
    return `EPSG:${value}`;
  }
  const text = String(value ?? "");
  const direct = text.match(/EPSG(?:\s*[:/]\s*|::)(\d{4,6})/i);
  if (direct) return `EPSG:${direct[1]}`;
  const matches = [
    ...text.matchAll(/(?:AUTHORITY|ID)\s*\[\s*["']EPSG["']\s*,\s*["']?(\d{4,6})/gi),
  ];
  return matches.length ? `EPSG:${matches.at(-1)[1]}` : "";
}

function referencedAttributes(metadata, variableName, reference) {
  const cleanReference = String(reference ?? "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  if (!cleanReference) return null;
  const slash = variableName.lastIndexOf("/");
  const prefix = slash >= 0 ? variableName.slice(0, slash + 1) : "";
  const paths = cleanReference.includes("/")
    ? [cleanReference]
    : [`${prefix}${cleanReference}`, cleanReference];
  for (const path of new Set(paths)) {
    const attributes = metadata[`${path}/.zattrs`];
    if (attributes && typeof attributes === "object") return attributes;
  }
  return null;
}

function spatialMetadataAttributes(
  metadata,
  variableName,
  variableAttrs,
  xDimension,
  yDimension
) {
  const mappingName = String(variableAttrs.grid_mapping ?? "")
    .trim()
    .split(/[\s:]+/, 1)[0];
  const coordinateNames = String(variableAttrs.coordinates ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const references = [
    mappingName,
    ...coordinateNames,
    xDimension,
    yDimension,
  ].filter(Boolean);
  const attributes = references
    .map((reference) => referencedAttributes(metadata, variableName, reference))
    .filter(Boolean);
  return [...new Set(attributes)];
}

function metadataCrs(
  metadata,
  variableName,
  variableAttrs,
  rootAttrs,
  xDimension,
  yDimension
) {
  const spatialAttrs = spatialMetadataAttributes(
    metadata,
    variableName,
    variableAttrs,
    xDimension,
    yDimension
  );
  const candidates = [
    variableAttrs.crs,
    variableAttrs.epsg,
    variableAttrs.epsg_code,
    variableAttrs.crs_wkt,
    variableAttrs.spatial_ref,
    ...spatialAttrs.flatMap((attributes) => [
      attributes.crs,
      attributes.epsg,
      attributes.epsg_code,
      attributes.crs_wkt,
      attributes.spatial_ref,
    ]),
    rootAttrs.crs,
    rootAttrs.epsg,
    rootAttrs.epsg_code,
    rootAttrs.crs_wkt,
    rootAttrs.spatial_ref,
  ];
  for (const candidate of candidates) {
    const epsg = epsgFromText(candidate);
    if (epsg) return epsg;
  }
  return "";
}

function metadataProjectionDefinition(
  metadata,
  variableName,
  variableAttrs,
  rootAttrs,
  xDimension,
  yDimension
) {
  const spatialAttrs = spatialMetadataAttributes(
    metadata,
    variableName,
    variableAttrs,
    xDimension,
    yDimension
  );
  const candidates = [
    variableAttrs.crs_wkt,
    variableAttrs.spatial_ref,
    ...spatialAttrs.flatMap((attributes) => [
      attributes.crs_wkt,
      attributes.spatial_ref,
    ]),
    rootAttrs.crs_wkt,
    rootAttrs.spatial_ref,
  ];
  return (
    candidates.find(
      (candidate) =>
        typeof candidate === "string" && candidate.trim().length > 0
    )?.trim() ?? ""
  );
}

export function configFromMetadata(metadata, current = {}) {
  const rootAttrs = metadata[".zattrs"] ?? {};
  const coordinateReferenceArrays = gridMappingNames(metadata);
  const arrays = Object.entries(metadata)
    .filter(
      ([key, value]) =>
        key.endsWith("/.zarray") &&
        Array.isArray(value?.shape) &&
        value.shape.length >= 3 &&
        !coordinateReferenceArrays.has(key.slice(0, -8))
    )
    .map(([key, array]) => ({
      name: key.slice(0, -8),
      metadataName: key.slice(0, -8),
      array,
    }));
  const variables = multiscaleVariables(arrays, rootAttrs);
  const selected =
    variables.find((item) => item.name === current.variable) ?? variables[0];
  if (!selected) {
    throw new Error(
      "The store contains no time-series arrays. Expected a variable with at least three dimensions: a time or sequence axis plus two spatial axes."
    );
  }

  const variableAttrs = metadata[`${selected.metadataName}/.zattrs`] ?? {};
  const dimensions = variableAttrs._ARRAY_DIMENSIONS ?? [];
  const geo = geoZarrMetadata(metadata, selected.metadataName, selected.array.shape, dimensions);
  const xDimension =
    geo.axes?.[1] ??
    dimensions.find((name) =>
      ["x", "lon", "longitude"].includes(String(name).toLowerCase())
    ) ?? "x";
  const yDimension =
    geo.axes?.[0] ??
    dimensions.find((name) =>
      ["y", "lat", "latitude"].includes(String(name).toLowerCase())
    ) ?? "y";
  const timeDimension =
    dimensions.find((name) => String(name).toLowerCase() === "time") ??
    dimensions.find(
      (name) => name !== xDimension && name !== yDimension && !SPATIAL_DIMENSIONS.has(String(name).toLowerCase())
    ) ??
    dimensions[0] ??
    "time";
  const timeIndex = dimensions.indexOf(timeDimension);
  const xIndex = dimensions.indexOf(xDimension);
  const yIndex = dimensions.indexOf(yDimension);
  const variableDirectory = selected.metadataName.includes("/")
    ? selected.metadataName.slice(0, selected.metadataName.lastIndexOf("/") + 1)
    : "";
  const coordinateArrays = Object.entries(metadata)
    .filter(([key, value]) => key.endsWith("/.zarray") && Array.isArray(value?.shape))
    .map(([key, array]) => {
      const path = key.slice(0, -8);
      return {
        path,
        name: path.split("/").at(-1),
        array,
        attrs: metadata[`${path}/.zattrs`] ?? {},
      };
    });
  const coordinateNames = String(variableAttrs.coordinates ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const previousSelectors = new Map(
    (current.dimensionSelectors ?? []).map((selector) => [selector.name, selector])
  );
  const dimensionSelectors = dimensions
    .map((name, dimensionIndex) => ({ name, dimensionIndex }))
    .filter(
      ({ name }) =>
        name !== timeDimension && name !== xDimension && name !== yDimension
    )
    .map(({ name, dimensionIndex }) => {
      const candidates = coordinateArrays.filter(
        (item) =>
          Array.isArray(item.attrs._ARRAY_DIMENSIONS) &&
          item.attrs._ARRAY_DIMENSIONS.length === 1 &&
          item.attrs._ARRAY_DIMENSIONS[0] === name
      );
      const preferredPath = `${variableDirectory}${name}`;
      const coordinate =
        candidates.find((item) => item.path === preferredPath) ??
        candidates.find((item) => item.name === name);
      const namedCoordinates = candidates.filter((item) =>
        coordinateNames.includes(item.name)
      );
      const scale =
        namedCoordinates.find((item) => /(?:^|_)scale$/i.test(item.name)) ??
        candidates.find((item) => /(?:^|_)scale$/i.test(item.name));
      const offset =
        namedCoordinates.find((item) => /(?:^|_)offset$/i.test(item.name)) ??
        candidates.find((item) => /(?:^|_)offset$/i.test(item.name));
      const previous = previousSelectors.get(name);
      const size = selected.array.shape[dimensionIndex] ?? 1;
      return {
        name,
        dimensionIndex,
        size,
        coordinatePath: coordinate?.path ?? "",
        scalePath: scale?.path ?? "",
        offsetPath: offset?.path ?? "",
        values: previous?.values ?? [],
        scales: previous?.scales ?? [],
        offsets: previous?.offsets ?? [],
        selectedIndex: Math.max(
          0,
          Math.min(size - 1, Number(previous?.selectedIndex) || 0)
        ),
      };
    });
  const coordinate =
    metadata[
      `${selected.metadataName.slice(
        0,
        selected.metadataName.lastIndexOf("/") + 1
      )}${timeDimension}/.zattrs`
    ] ??
    metadata[`${timeDimension}/.zattrs`] ??
    {};
  const units = String(coordinate.units ?? "").match(
    /^(nanoseconds|microseconds|milliseconds|seconds|minutes|hours|days)\s+since\s+(.+)$/i
  );
  const declaredRange =
    variableAttrs.actual_range ??
    variableAttrs.valid_range ??
    rootAttrs.variable_ranges?.[selected.name];
  const normalizedVariable = selected.name.toLowerCase().split("/").at(-1);
  const suggestedRange = normalizedVariable === "ndvi" ? [-1, 1] : null;
  const scaleFactor = Number(variableAttrs.scale_factor);
  const addOffset = Number(variableAttrs.add_offset);
  const latitudeLongitude = [xDimension, yDimension].every((name) =>
    ["lon", "longitude", "lat", "latitude"].includes(String(name).toLowerCase())
  );
  const detectedCrs = metadataCrs(
    metadata,
    selected.metadataName,
    variableAttrs,
    rootAttrs,
    xDimension,
    yDimension
  );
  const detectedProjection = metadataProjectionDefinition(
    metadata,
    selected.metadataName,
    variableAttrs,
    rootAttrs,
    xDimension,
    yDimension
  );

  return {
    ...current,
    variable: selected.name,
    availableVariables: variables.map((item) => item.name),
    valueLabel:
      variableAttrs.long_name ??
      variableAttrs.standard_name ??
      variableAttrs.units ??
      ((current.gridVariable ?? current.variable) === selected.name && current.valueLabel
        ? current.valueLabel
        : selected.name),
    dimensions,
    timeDimension,
    dimensionSelectors,
    timeCount: selected.array.shape[timeIndex >= 0 ? timeIndex : 0] ?? 1,
    timeStart: 0,
    timeStep: 1,
    timeValuesText: "",
    dateUnit: units ? units[1].toLowerCase() : "days",
    dateOrigin: units ? units[2] : "",
    xDimension,
    yDimension,
    gridVariable: selected.name,
    gridWidth: selected.array.shape[xIndex],
    gridHeight: selected.array.shape[yIndex],
    ...(geo.bounds ? { sourceBounds: geo.bounds.join(', ') } : {}),
    nodata: Number.isFinite(Number(selected.array.fill_value))
      ? Number(selected.array.fill_value)
      : -9999,
    scaleFactor: Number.isFinite(scaleFactor) ? scaleFactor : 1,
    addOffset: Number.isFinite(addOffset) ? addOffset : 0,
    hasDeclaredRange:
      Array.isArray(declaredRange) &&
      declaredRange.length >= 2 &&
      declaredRange.every(Number.isFinite),
    hasSuggestedRange: Boolean(suggestedRange),
    palette: selected.name.toLowerCase() === "ndvi" ? "ndvi" : "viridis",
    ...(Array.isArray(declaredRange) &&
    declaredRange.length >= 2 &&
    declaredRange.every(Number.isFinite)
      ? { climMin: Number(declaredRange[0]), climMax: Number(declaredRange[1]) }
      : suggestedRange
      ? { climMin: suggestedRange[0], climMax: suggestedRange[1] }
      : {}),
    ...(geo.crs ? { crs: geo.crs } : !current.crs && detectedCrs
      ? { crs: detectedCrs }
      : latitudeLongitude && !current.crs
      ? { crs: "EPSG:4326" }
      : {}),
    ...(geo.wkt ? { proj4: geo.wkt } : geo.crs ? { proj4: '' } : !current.proj4 && detectedProjection
      ? { proj4: detectedProjection }
      : {}),
  };
}
