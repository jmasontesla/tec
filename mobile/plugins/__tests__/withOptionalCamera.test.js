/* global describe, it, expect */
const { markCameraOptional } = require('../withOptionalCamera');

const names = (manifest) => manifest['uses-feature'].map((f) => `${f.$['android:name']}=${f.$['android:required']}`);

describe('withOptionalCamera', () => {
  it('adds both camera features as not required when the manifest has none', () => {
    const manifest = markCameraOptional({ $: {}, 'uses-permission': [{ $: { 'android:name': 'android.permission.CAMERA' } }] });
    expect(names(manifest)).toEqual(['android.hardware.camera=false', 'android.hardware.camera.autofocus=false']);
    // Nothing else in the manifest is touched.
    expect(manifest['uses-permission']).toHaveLength(1);
  });

  it('turns an existing "required" entry into "not required" instead of adding a second one', () => {
    const manifest = markCameraOptional({
      'uses-feature': [
        { $: { 'android:name': 'android.hardware.camera', 'android:required': 'true' } },
        { $: { 'android:name': 'android.hardware.touchscreen', 'android:required': 'true' } },
      ],
    });
    expect(names(manifest)).toEqual([
      'android.hardware.camera=false',
      'android.hardware.touchscreen=true',
      'android.hardware.camera.autofocus=false',
    ]);
  });

  it('gives the same result when it runs twice', () => {
    const once = markCameraOptional({});
    const twice = markCameraOptional(JSON.parse(JSON.stringify(once)));
    expect(names(twice)).toEqual(names(once));
  });
});
