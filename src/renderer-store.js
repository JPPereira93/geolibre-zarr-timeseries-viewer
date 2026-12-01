// The renderer resolves dimension arrays from the store root. Nested variables
// instead need their sibling coordinates, while data paths must stay unchanged.
export function rendererStore(store, config) {
  const variable = String(config.variable ?? '');
  const slash = variable.lastIndexOf('/');
  if (slash < 0) return store;
  const prefix = variable.slice(0, slash + 1);
  const dimensions = new Set(config.dimensions ?? []);
  const resolve = key => {
    const path = String(key).replace(/^\//, '');
    return dimensions.has(path.split('/')[0]) ? `/${prefix}${path}` : key;
  };
  return {
    get(key, options) {
      return store.get(resolve(key), options);
    },
    async getRange(key, range, options) {
      if (store.getRange) return store.getRange(resolve(key), range, options);
      const bytes = await store.get(resolve(key), options);
      if (!bytes) return undefined;
      return 'suffixLength' in range ? bytes.slice(-range.suffixLength)
        : bytes.slice(range.offset, range.offset + range.length);
    },
  };
}
