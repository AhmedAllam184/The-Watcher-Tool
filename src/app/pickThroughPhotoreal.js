/**
 * Google Photorealistic 3D Tiles are real geometry, so `scene.pick()` returns
 * the tile surface instead of an airport pin, base, flight or ship drawn on
 * it, and taps on the 3D map opened nothing. Every layer calls
 * `viewer.scene.pick()` itself, so the fix lives here, once: when the top pick
 * is a 3D tile, drill below it and return the first non-tile object, else the
 * tile pick unchanged (so empty-ground behaviour stays the same).
 */

/** How many objects under the tap to inspect when the top one is a tile. */
export const PICK_THROUGH_LIMIT = 6;

/**
 * @param {object|null|undefined} picked A `scene.pick()` / `drillPick()` result.
 * @param {object} Cesium The Cesium namespace.
 * @returns {boolean} true for a 3D Tiles feature or a tileset primitive.
 */
export function isTilePick(picked, Cesium) {
  if (!picked) return false;
  if (
    Cesium.Cesium3DTileFeature &&
    picked instanceof Cesium.Cesium3DTileFeature
  )
    return true;
  const primitive = picked.primitive;
  return Boolean(
    Cesium.Cesium3DTileset && primitive instanceof Cesium.Cesium3DTileset,
  );
}

/**
 * Wrap `scene.pick` so objects drawn on 3D tiles can be picked.
 * @param {object} scene A Cesium Scene.
 * @param {object} Cesium The Cesium namespace.
 * @returns {() => void} Restores the original `scene.pick`.
 */
export function installPickThroughPhotoreal(scene, Cesium) {
  const original = scene.pick;
  scene.pick = function pickThroughPhotoreal(windowPosition, width, height) {
    const top = original.call(this, windowPosition, width, height);
    if (!isTilePick(top, Cesium)) return top;
    let hits = [];
    try {
      hits =
        this.drillPick(windowPosition, PICK_THROUGH_LIMIT, width, height) || [];
    } catch {
      return top;
    }
    return hits.find((hit) => !isTilePick(hit, Cesium)) ?? top;
  };
  return () => {
    scene.pick = original;
  };
}
