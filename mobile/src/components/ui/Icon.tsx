import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import type { StyleProp, TextStyle } from 'react-native';

import { useTheme } from '@/state/settings';

import type { ColorName } from './AppText';

/** Any icon name from the Ionicons set (https://ionic.io/ionicons). */
export type IconName = ComponentProps<typeof Ionicons>['name'];

export interface IconProps {
  name: IconName;
  size?: number;
  /** A palette colour name or any CSS colour. Default "text". */
  color?: ColorName | (string & {});
  style?: StyleProp<TextStyle>;
}

export function Icon({ name, size = 22, color = 'text', style }: IconProps) {
  const { colors } = useTheme();
  const resolved = (colors as unknown as Record<string, string>)[color] ?? color;
  return <Ionicons name={name} size={size} color={resolved} style={style} />;
}
