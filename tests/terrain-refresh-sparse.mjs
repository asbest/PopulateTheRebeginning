import assert from 'node:assert/strict';
import { createTerrainRefresh } from '../art/terrain-refresh.js';

class CountingMap extends Map {
    lookups = 0;
    get(key) {
        this.lookups++;
        return super.get(key);
    }
}

const terrainMods = new CountingMap();
const refresh = createTerrainRefresh({
    state: { terrainMods, matchSettings: {} },
    CONFIG: { TERRAIN: { CHUNK_RES: 80 } },
    CHUNK_SIZE: 40
});
const mesh = { geometry: { attributes: {} } };
const builds = [];
const build = (_mesh, _cx, _cz, bounds) => builds.push(bounds);
const update = () => refresh.update(mesh, -1, 0, build);

assert.equal(update(), true, 'first update builds the mesh');
assert.equal(update(), false, 'unchanged empty terrain is reused');
assert.equal(terrainMods.lookups, 0, 'unmodified terrain does not scan the chunk grid');

terrainMods.set('900,900', 5);
terrainMods.set('-40,6', 3);
terrainMods.set('-02,0', 10); // Not a key the grid lookup would generate.
terrainMods.set('-40,0', 2);
assert.equal(update(), true);
assert.equal(terrainMods.lookups, 0, 'sparse terrain does not scan the chunk grid');
assert.deepEqual(builds.at(-1), { minX: -41.6, maxX: -38.4, minZ: -1.6, maxZ: 7.6 });

terrainMods.set('-02,0', 11);
terrainMods.set('900,900', 7);
assert.equal(update(), false, 'noncanonical and remote keys do not invalidate the mesh');

for (let i = 0; i < 256; i++) terrainMods.set(`${900 + i},901`, 1);
assert.equal(update(), false, 'switching to the dense lookup preserves the snapshot order');
assert.equal(terrainMods.lookups, 45 ** 2, 'dense terrain only scans the local grid');
terrainMods.set('-40,0', 4);
assert.equal(update(), true, 'changing an existing edit invalidates only its neighborhood');
assert.deepEqual(builds.at(-1), { minX: -41.6, maxX: -38.4, minZ: -1.6, maxZ: 1.6 });

for (let i = 0; i < 256; i++) terrainMods.delete(`${900 + i},901`);
assert.equal(update(), false, 'switching back to the sparse lookup also preserves the snapshot');
terrainMods.delete('-40,6');
assert.equal(update(), true, 'removing an edit invalidates its old neighborhood');
assert.deepEqual(builds.at(-1), { minX: -41.6, maxX: -38.4, minZ: 4.4, maxZ: 7.6 });

console.log('PASS terrain refresh skips grid lookups on sparse maps without changing localized rebuilds');
