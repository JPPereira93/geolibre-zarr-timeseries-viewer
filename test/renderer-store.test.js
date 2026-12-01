import assert from 'node:assert/strict';
import test from 'node:test';
import { rendererStore } from '../src/renderer-store.js';

test('nested variables resolve sibling coordinates and preserve data and range requests', async () => {
  const calls = [];
  const store = {
    get(key, options) { calls.push(['get', key, options]); return new Uint8Array([1, 2, 3]); },
    getRange(key, range, options) { calls.push(['range', key, range, options]); return new Uint8Array([2]); },
  };
  const wrapped = rendererStore(store, { variable: 'ascending/r720m/vv', dimensions: ['time', 'y', 'x'] });
  const options = { signal: new AbortController().signal };
  await wrapped.get('/time/zarr.json', options);
  await wrapped.get('/x/c/0');
  await wrapped.get('/ascending/r720m/vv/c/0/0/0');
  await wrapped.getRange('/ascending/r720m/vv/c/0/0/0', { suffixLength: 16 }, options);
  assert.equal(calls[0][1], '/ascending/r720m/time/zarr.json');
  assert.equal(calls[0][2], options);
  assert.equal(calls[1][1], '/ascending/r720m/x/c/0');
  assert.equal(calls[2][1], '/ascending/r720m/vv/c/0/0/0');
  assert.equal(calls[3][1], calls[2][1]);
  assert.equal(calls[3][3], options);
});

test('local nested stores can serve ranges for sharded chunks', async () => {
  const wrapped = rendererStore({ get: async () => new Uint8Array([1, 2, 3, 4]) }, { variable: 'group/vv' });
  assert.deepEqual(await wrapped.getRange('/group/vv/c/0', { suffixLength: 2 }), new Uint8Array([3, 4]));
  assert.deepEqual(await wrapped.getRange('/group/vv/c/0', { offset: 1, length: 2 }), new Uint8Array([2, 3]));
});

test('top-level variables preserve the original store', () => {
  const store = {};
  assert.equal(rendererStore(store, { variable: 'ndvi' }), store);
});
