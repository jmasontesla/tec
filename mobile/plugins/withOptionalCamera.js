/**
 * Marks the camera as optional on Android.
 *
 * Asking for the camera permission makes Google Play assume the app cannot work
 * without a (rear, autofocus) camera, and Play then hides the app from devices
 * that lack one, such as some Chromebooks and low-cost tablets. Every camera
 * feature in MinPlay has another way (type or paste a roster, pick a photo,
 * open a file, paste a team code), so the camera is declared "not required".
 */
const { withAndroidManifest } = require('expo/config-plugins');

const OPTIONAL_FEATURES = ['android.hardware.camera', 'android.hardware.camera.autofocus'];

/** Adds (or corrects) the two camera entries in a parsed AndroidManifest. Returns the same object. */
function markCameraOptional(manifest) {
  const features = manifest['uses-feature'] ?? [];
  for (const name of OPTIONAL_FEATURES) {
    const existing = features.find((feature) => feature.$ && feature.$['android:name'] === name);
    if (existing) existing.$['android:required'] = 'false';
    else features.push({ $: { 'android:name': name, 'android:required': 'false' } });
  }
  manifest['uses-feature'] = features;
  return manifest;
}

module.exports = function withOptionalCamera(config) {
  return withAndroidManifest(config, (result) => {
    markCameraOptional(result.modResults.manifest);
    return result;
  });
};
module.exports.markCameraOptional = markCameraOptional;
