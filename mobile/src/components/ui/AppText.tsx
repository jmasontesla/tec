import { Text, type TextProps, type TextStyle } from 'react-native';

import { Typography, type Palette, type TextVariant } from '@/constants/theme';
import { useTheme } from '@/state/settings';

export type ColorName = keyof Palette;

export interface AppTextProps extends TextProps {
  /** Type scale step. Default "body". */
  variant?: TextVariant;
  /** A palette colour name ("textSecondary", "danger" ...) or any CSS colour. Default "text". */
  color?: ColorName | (string & {});
  align?: 'left' | 'center' | 'right';
  weight?: TextStyle['fontWeight'];
}

/** The app's text component. Always use this instead of React Native's <Text>. */
export function AppText({ variant = 'body', color = 'text', align, weight, style, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  const resolved = (colors as unknown as Record<string, string>)[color] ?? color;
  return (
    <Text
      maxFontSizeMultiplier={1.4}
      {...rest}
      style={[
        Typography[variant],
        { color: resolved },
        align ? { textAlign: align } : null,
        weight ? { fontWeight: weight } : null,
        style,
      ]}
    />
  );
}
