import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/ui';
import { LightPalette, MIN_TOUCH, Radius, Spacing, TEAM_COLORS } from '@/constants/theme';
import { tapFeedback } from '@/lib/haptics';
import { useTheme } from '@/state/settings';

import { colorName } from './teamDraft';

export interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
}

/** The team colour swatches. The selected one shows a check and a ring. */
export function ColorPicker({ value, onChange }: ColorPickerProps) {
  const { colors } = useTheme();
  const known = TEAM_COLORS.some((color) => sameColor(color, value));
  // A colour that came in with a shared team may not be one of ours: show it too, so something is always selected.
  const swatches: { color: string; label: string; testID: string }[] = [
    ...TEAM_COLORS.map((color, index) => ({ color, label: colorName(index), testID: `team-color-${index}` })),
    ...(known || !value ? [] : [{ color: value, label: 'Current color', testID: 'team-color-current' }]),
  ];

  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Team color">
      {swatches.map((swatch) => {
        const selected = sameColor(swatch.color, value);
        return (
          <Pressable
            key={swatch.testID}
            onPress={() => {
              if (selected) return;
              tapFeedback();
              onChange(swatch.color);
            }}
            accessibilityRole="radio"
            accessibilityLabel={swatch.label}
            accessibilityState={{ selected, checked: selected }}
            aria-checked={selected}
            testID={swatch.testID}
            style={({ pressed }) => [
              styles.swatch,
              { borderColor: selected ? colors.text : 'transparent', opacity: pressed ? 0.7 : 1 },
            ]}>
            {/* The hairline keeps dark colours visible on a dark background (and pale ones on a light one). */}
            <View style={[styles.fill, { backgroundColor: swatch.color, borderColor: colors.borderStrong }]}>
              {/* Team colours are picked to carry white text in both light and dark mode. */}
              {selected ? <Icon name="checkmark" size={20} color={LightPalette.onPrimary} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function sameColor(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

const RING = 3;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  swatch: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: Radius.pill,
    borderWidth: RING,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: {
    // Leaves a thin gap between the colour and the selection ring.
    width: MIN_TOUCH - 2 * RING - 6,
    height: MIN_TOUCH - 2 * RING - 6,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
