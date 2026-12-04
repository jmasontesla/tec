import * as Device from 'expo-device';
import { Platform } from 'react-native';

export type DeviceWord = 'phone' | 'tablet';

/**
 * What to call the thing the app is running on, for sentences such as
 * "Everything stays on this phone" - so that an iPad is not called a phone.
 * The browser preview always says "phone", like the phones it stands in for.
 */
export const DEVICE_WORD: DeviceWord =
  Platform.OS !== 'web' && Device.deviceType === Device.DeviceType.TABLET ? 'tablet' : 'phone';
