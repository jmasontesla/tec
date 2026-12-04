import type { ReactNode } from 'react';

import { Jersey, ListRow } from '@/components/ui';

export interface PlayerRowProps {
  number: string;
  name: string;
  /** Second line: a note, a status, a count ... */
  subtitle?: string;
  /** Trailing element (badge, checkbox, count ...). */
  right?: ReactNode;
  /** Fill the jersey with the brand colour (selected / on the field). */
  active?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  chevron?: boolean;
  disabled?: boolean;
  divider?: boolean;
  testID?: string;
}

/** One player in a list: jersey number, name and an optional trailing element. Place inside <Card flush>. */
export function PlayerRow({
  number,
  name,
  subtitle,
  right,
  active = false,
  onPress,
  onLongPress,
  chevron,
  disabled,
  divider,
  testID,
}: PlayerRowProps) {
  const spoken = number ? `Number ${number}, ${name || 'no name'}` : name || 'Unnamed player';
  return (
    <ListRow
      title={name || 'Unnamed player'}
      subtitle={subtitle}
      left={<Jersey number={number} active={active} />}
      right={right}
      onPress={onPress}
      onLongPress={onLongPress}
      chevron={chevron}
      disabled={disabled}
      divider={divider}
      accessibilityLabel={subtitle ? `${spoken}, ${subtitle}` : spoken}
      testID={testID}
    />
  );
}
