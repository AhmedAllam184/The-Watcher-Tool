import test from 'node:test';
import assert from 'node:assert/strict';
import { installPickThroughPhotoreal, isTilePick } from './pickThroughPhotoreal.js';

class Cesium3DTileFeature {}
class Cesium3DTileset {}
const Cesium = { Cesium3DTileFeature, Cesium3DTileset };

function fakeScene(top, drilled) {
  const calls = { drill: 0 };
  return {
    calls,
    pick: () => top,
    drillPick(position, limit) {
      calls.drill += 1;
      assert.equal(limit, 6);
      return drilled;
    },
  };
}

test('a tap on 3D tiles returns the pin underneath', () => {
  const pin = { id: { id: 'airport-ASW' } };
  const scene = fakeScene(new Cesium3DTileFeature(), [new Cesium3DTileFeature(), pin]);
  installPickThroughPhotoreal(scene, Cesium);
  assert.equal(scene.pick({ x: 1, y: 2 }), pin);
});

test('tileset primitives count as tiles and empty ground keeps the tile pick', () => {
  const tile = { primitive: new Cesium3DTileset() };
  assert.equal(isTilePick(tile, Cesium), true);
  const scene = fakeScene(tile, [tile]);
  installPickThroughPhotoreal(scene, Cesium);
  assert.equal(scene.pick({ x: 0, y: 0 }), tile);
});

test('a non-tile pick is returned without drilling, and restore puts pick back', () => {
  const entity = { id: 'flight-1' };
  const scene = fakeScene(entity, []);
  const original = scene.pick;
  const restore = installPickThroughPhotoreal(scene, Cesium);
  assert.equal(scene.pick({ x: 0, y: 0 }), entity);
  assert.equal(scene.calls.drill, 0);
  restore();
  assert.equal(scene.pick, original);
});
