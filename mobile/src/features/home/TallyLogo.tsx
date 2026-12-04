import { View } from 'react-native';

import { Icon } from '@/components/ui';
import { useTheme } from '@/state/settings';

const MARKS = [0, 1, 2, 3];

/**
 * The app's mark - five tally strokes and a green tick - drawn with plain
 * views so that it follows the light / dark palette and needs no image file.
 */
export function TallyLogo({ size = 88 }: { size?: number }) {
  const { colors } = useTheme();
  const stroke = Math.round(size * 0.08);
  const markHeight = Math.round(size * 0.44);
  const slashWidth = Math.round(size * 0.66);
  const tick = Math.round(size * 0.34);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.24,
        backgroundColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <View style={{ flexDirection: 'row', gap: Math.round(size * 0.07) }}>
        {MARKS.map((mark) => (
          <View
            key={mark}
            style={{ width: stroke, height: markHeight, borderRadius: stroke / 2, backgroundColor: colors.onPrimary }}
          />
        ))}
      </View>
      {/* The fifth stroke, drawn across the other four. */}
      <View
        style={{
          position: 'absolute',
          left: (size - slashWidth) / 2,
          top: (size - stroke) / 2,
          width: slashWidth,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: colors.onPrimary,
          transform: [{ rotate: '-27deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: size * 0.07,
          bottom: size * 0.07,
          width: tick,
          height: tick,
          borderRadius: tick / 2,
          borderWidth: Math.max(2, Math.round(size * 0.03)),
          borderColor: colors.primary,
          backgroundColor: colors.success,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name="checkmark" size={Math.round(tick * 0.6)} color="onPrimary" />
      </View>
    </View>
  );
}
