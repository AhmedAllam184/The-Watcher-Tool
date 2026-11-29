import * as Cesium from 'cesium';

/**
 * Camera presets for notable locations.
 * Startup opens on START_VIEW (Egypt), see flyToStartView.
 */
export const CAMERA_PRESETS = {
  austin: {
    destination: Cesium.Cartesian3.fromDegrees(-97.7431, 30.2672, 800),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-35),
      roll: 0.0,
    },
  },
  sf: {
    destination: Cesium.Cartesian3.fromDegrees(-122.4194, 37.7749, 1000),
    orientation: {
      heading: Cesium.Math.toRadians(30),
      pitch: Cesium.Math.toRadians(-30),
      roll: 0.0,
    },
  },
  nyc: {
    destination: Cesium.Cartesian3.fromDegrees(-73.9857, 40.7484, 1200),
    orientation: {
      heading: Cesium.Math.toRadians(-20),
      pitch: Cesium.Math.toRadians(-30),
      roll: 0.0,
    },
  },
};

/**
 * Fly the camera to a preset location with a smooth animation.
 */
export function flyToPreset(viewer, presetName, duration = 3.0) {
  const preset = CAMERA_PRESETS[presetName];
  if (!preset) return;

  viewer.camera.flyTo({
    destination: preset.destination,
    orientation: preset.orientation,
    duration,
    easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
  });
}

/**
 * Where the app opens when no share link is present. Straight-down framing
 * over the country at a flat-map scale; reuse this rather than restating it.
 */
export const START_VIEW = Object.freeze({
  name: 'Egypt',
  lat: 26.8,
  lon: 30.8,
  heightM: 2200000,
});

/**
 * Set the startup camera to START_VIEW: north-up and straight down, in one
 * step. There is no fly-in, so the first frame is already the flat map.
 * @returns {Function} Teardown; cancels any flight that may still be running.
 */
export function flyToStartView(viewer) {
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(
      START_VIEW.lon,
      START_VIEW.lat,
      START_VIEW.heightM,
    ),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-90),
      roll: 0.0,
    },
  });
  return () => {
    if (!viewer.isDestroyed()) viewer.camera.cancelFlight();
  };
}

/**
 * Animated return to START_VIEW (Egypt, straight down). This is the home reset:
 * the full-earth pull-out is `flyToGlobeView` in locations.js, kept for the
 * zoom_to_globe tool and the Environmental mission.
 * @param {Cesium.Viewer} viewer
 * @param {{duration?: number, onComplete?: Function, onCancel?: Function}} [options]
 * @returns {{latitude: number, longitude: number, heightM: number}}
 */
export function flyToHomeView(viewer, options = {}) {
  viewer.camera.cancelFlight();
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(
      START_VIEW.lon,
      START_VIEW.lat,
      START_VIEW.heightM,
    ),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-90),
      roll: 0.0,
    },
    duration: options.duration > 0 ? options.duration : 2.8,
    easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
    complete: options.onComplete,
    cancel: options.onCancel,
  });
  return {
    latitude: START_VIEW.lat,
    longitude: START_VIEW.lon,
    heightM: START_VIEW.heightM,
  };
}

/** Name of the window event that asks the map to fly to a point. */
export const FLY_TO_EVENT = 'watcher:fly-to';

/**
 * Listen for `watcher:fly-to` ({lat, lon, height?}, height in metres, default
 * 100 km) and fly the camera there, north-up and straight down. The startup
 * briefing uses it for "Show on map". Invalid points are ignored.
 * @param {Cesium.Viewer} viewer
 * @param {EventTarget} [target]
 * @returns {Function} Teardown that removes the listener.
 */
export function installFlyToListener(viewer, target = window) {
  let pinSource = null;
  let pinChip = null;

  const clearPins = () => {
    if (pinChip) {
      pinChip.remove();
      pinChip = null;
    }
    if (pinSource && !viewer.isDestroyed()) {
      pinSource.entities.removeAll();
      viewer.scene?.requestRender?.();
    }
  };

  const showPins = (points) => {
    if (viewer.isDestroyed()) return;
    if (!pinSource) {
      pinSource = new Cesium.CustomDataSource('briefing-pins');
      viewer.dataSources.add(pinSource);
    }
    pinSource.entities.removeAll();
    let count = 0;
    for (const pt of points) {
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lon)) continue;
      count += 1;
      pinSource.entities.add({
        name: String(pt.label || 'Briefing fire'),
        description: String(pt.detail || pt.label || ''),
        position: Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat),
        point: {
          pixelSize: 13,
          color: Cesium.Color.fromCssColorString('#ff5500'),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: pt.label
          ? {
              text: String(pt.label),
              font: '600 12px monospace',
              fillColor: Cesium.Color.WHITE,
              showBackground: true,
              backgroundColor: Cesium.Color.fromCssColorString(
                'rgba(8, 12, 20, 0.82)',
              ),
              pixelOffset: new Cesium.Cartesian2(0, -18),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            }
          : undefined,
      });
    }
    if (count > 0 && typeof document !== 'undefined' && document.body) {
      if (pinChip) pinChip.remove();
      pinChip = document.createElement('div');
      pinChip.id = 'briefing-pins-chip';
      pinChip.className = 'sb-pins-chip';
      const text = document.createElement('span');
      text.textContent = `Showing ${count} selected fire${count === 1 ? '' : 's'}`;
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'sb-pins-clear';
      clearBtn.textContent = 'Clear ×';
      clearBtn.setAttribute('aria-label', 'Clear selected fire pins');
      clearBtn.addEventListener('click', clearPins);
      pinChip.append(text, clearBtn);
      document.body.append(pinChip);
    }
    viewer.scene?.requestRender?.();
  };

  const onClearAllClick = (event) => {
    if (event.target?.closest?.('#clear-selected-layers')) clearPins();
  };
  if (typeof document !== 'undefined')
    document.addEventListener('click', onClearAllClick);

  const onFlyTo = (event) => {
    const { lat, lon, height, points } = event.detail ?? {};
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    if (viewer.isDestroyed()) return;
    if (Array.isArray(points) && points.length > 0) showPins(points);
    else clearPins();
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        lon,
        lat,
        Number.isFinite(height) && height > 0 ? height : 100_000,
      ),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-90),
        roll: 0,
      },
      duration: 2.5,
    });
  };
  target.addEventListener(FLY_TO_EVENT, onFlyTo);
  return () => {
    target.removeEventListener(FLY_TO_EVENT, onFlyTo);
    if (typeof document !== 'undefined')
      document.removeEventListener('click', onClearAllClick);
    clearPins();
    if (pinSource && !viewer.isDestroyed())
      viewer.dataSources.remove(pinSource, true);
    pinSource = null;
  };
}
