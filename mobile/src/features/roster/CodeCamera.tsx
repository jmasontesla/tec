import { CameraView, useCameraPermissions, type BarcodeSettings } from 'expo-camera';
import { useIsFocused } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';

import { AppText, Button, Icon } from '@/components/ui';
import { DarkPalette, LightPalette, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/state/settings';

export interface CodeCameraProps {
  /** Ignore codes for now (a result is already on screen). */
  paused: boolean;
  /** Called with the text of every QR code the camera sees. */
  onCode: (data: string) => void;
  /** The camera could not be started at all. */
  onBroken: () => void;
}

/** One object for the life of the app, so the camera is not reconfigured on every render. */
const QR_ONLY: BarcodeSettings = { barcodeTypes: ['qr'] };

// The picture from a camera is unpredictable, so the frame around it and the
// guide drawn over it use fixed dark / light colours instead of the theme's.
const FRAME_BACKGROUND = DarkPalette.bg;
const GUIDE_COLOR = LightPalette.surface;

/**
 * The live camera for scanning a team code, including everything that has to
 * happen first: explaining why the camera is needed, asking for permission,
 * and saying what to do when permission has been refused.
 */
export function CodeCamera({ paused, onCode, onBroken }: CodeCameraProps) {
  const { colors } = useTheme();
  // Only one camera preview may run at a time, and it should not keep running
  // behind another screen - so it exists only while this screen is in front.
  const focused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [asking, setAsking] = useState(false);

  if (permission == null) {
    return (
      <View style={[styles.panel, { backgroundColor: colors.surfaceAlt }]} testID="scan-loading">
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!permission.granted) {
    const refused = permission.status === 'denied';
    const ask = async () => {
      if (asking) return;
      setAsking(true);
      try {
        await requestPermission();
      } catch {
        // Nothing to do: the screen keeps offering Settings and pasting the code.
      } finally {
        setAsking(false);
      }
    };
    return (
      <View style={[styles.panel, { backgroundColor: colors.surfaceAlt }]} testID="scan-permission">
        <Icon name={refused ? 'videocam-off-outline' : 'camera-outline'} size={40} color="primaryStrong" />
        <AppText variant="heading" align="center">
          {refused ? 'Camera access is off' : 'Scan with the camera'}
        </AppText>
        <AppText color="textSecondary" align="center">
          {refused
            ? Platform.OS === 'web'
              ? 'Allow the camera for this page in your browser, or paste the code instead.'
              : 'To scan a team code, turn on Camera for MinPlay in Settings. Or paste the code instead.'
            : "MinPlay uses the camera only to read the team code on the other coach's phone. Nothing is recorded."}
        </AppText>
        {permission.canAskAgain ? (
          <Button
            title="Allow camera"
            icon="camera"
            size="lg"
            onPress={() => void ask()}
            loading={asking}
            style={styles.panelButton}
            testID="scan-allow"
          />
        ) : null}
        {refused && Platform.OS !== 'web' ? (
          <Button
            title="Open Settings"
            icon="settings-outline"
            variant={permission.canAskAgain ? 'secondary' : 'primary'}
            size={permission.canAskAgain ? 'md' : 'lg'}
            onPress={() => {
              Linking.openSettings().catch(() => {});
            }}
            style={styles.panelButton}
            testID="scan-open-settings"
          />
        ) : null}
      </View>
    );
  }

  return (
    <>
      <View style={[styles.frame, { backgroundColor: FRAME_BACKGROUND }]} testID="scan-camera">
        {focused ? (
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={QR_ONLY}
            // Leaving the handler off is what switches scanning off.
            onBarcodeScanned={paused ? undefined : (scan) => onCode(scan.data)}
            onMountError={onBroken}
          />
        ) : null}
        {/* CameraView cannot have children, so the guide is a sibling laid over it. */}
        <View style={styles.overlay}>
          <View style={[styles.guide, { borderColor: GUIDE_COLOR }]} />
        </View>
      </View>
      {/* Only while the camera is really showing: "point at the code" under a panel that says
          the camera is off would send the coach looking for a picture that is not there. */}
      <View style={styles.hint} testID="scan-hint">
        <AppText variant="bodyStrong" align="center">
          Point at the team code on the other coach&apos;s phone
        </AppText>
        <AppText variant="caption" color="textSecondary" align="center">
          They open their team in MinPlay and tap the share button to show the code.
        </AppText>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  panel: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 440,
    minHeight: 240,
    borderRadius: Radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.xl,
  },
  panelButton: { alignSelf: 'stretch' },
  frame: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 440,
    aspectRatio: 1,
    borderRadius: Radius.xl,
    overflow: 'hidden',
  },
  camera: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    // Purely decorative: touches go through to the camera.
    pointerEvents: 'none',
  },
  guide: {
    width: '66%',
    aspectRatio: 1,
    borderWidth: 3,
    borderRadius: Radius.xl,
  },
  hint: { gap: Spacing.xs, paddingHorizontal: Spacing.md },
});
