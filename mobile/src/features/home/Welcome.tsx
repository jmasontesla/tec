import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText, Button, Card } from '@/components/ui';
import { APP_NAME, APP_TAGLINE } from '@/constants/app';
import { Spacing } from '@/constants/theme';
import { DEVICE_WORD } from '@/features/settings/thisDevice';

import { NumberedSteps, type Step } from './Steps';
import { TallyLogo } from './TallyLogo';

const STEPS: readonly Step[] = [
  { title: 'Add your team', detail: 'Scan the roster or type it in.' },
  { title: 'Check who’s on the field', detail: 'Tap the players who are in.' },
  { title: 'Tap once after every play', detail: `${APP_NAME} shows who still needs to get in.` },
];

export interface WelcomeProps {
  /** True while the sample team is being made: shows a spinner and holds the other buttons. */
  creatingSample: boolean;
  onCreateTeam: () => void;
  onTrySample: () => void;
  onScanCode: () => void;
}

/** What a coach sees before there are any teams: what the app does and three ways to begin. */
export function Welcome({ creatingSample, onCreateTeam, onTrySample, onScanCode }: WelcomeProps) {
  const { height } = useWindowDimensions();
  // "Create your team" has to be on screen without scrolling, also on a small phone: the logo
  // shrinks on a short screen and makes way altogether on a very short one (or a phone on its side).
  const logoSize = height < VERY_SHORT_SCREEN ? 0 : height < SHORT_SCREEN ? 56 : 88;
  return (
    <View style={[styles.wrap, height < SHORT_SCREEN && styles.wrapCompact]} testID="home-welcome">
      <View style={styles.hero}>
        {logoSize > 0 ? (
          <View style={styles.logo}>
            <TallyLogo size={logoSize} />
          </View>
        ) : null}
        <AppText variant="display" align="center" accessibilityRole="header">
          Welcome to {APP_NAME}
        </AppText>
        <AppText color="textSecondary" align="center">
          {APP_TAGLINE}
        </AppText>
      </View>

      <Card>
        <NumberedSteps steps={STEPS} />
      </Card>

      <View style={styles.actions}>
        <Button
          title="Create your team"
          icon="add-circle-outline"
          size="lg"
          fullWidth
          disabled={creatingSample}
          onPress={onCreateTeam}
          testID="home-new-team"
        />
        <Button
          title="Try it with a sample team"
          variant="secondary"
          icon="play-outline"
          fullWidth
          loading={creatingSample}
          onPress={onTrySample}
          accessibilityHint="Adds a made-up team with players and a finished game, so you can look around."
          testID="home-sample-team"
        />
        <Button
          title="I have a team code"
          variant="ghost"
          icon="qr-code-outline"
          fullWidth
          disabled={creatingSample}
          onPress={onScanCode}
          accessibilityHint="Copies a team from another coach’s phone."
          testID="home-scan-code"
        />
      </View>

      <AppText variant="caption" color="textSecondary" align="center">
        No account needed. Everything stays on this {DEVICE_WORD}.
      </AppText>
    </View>
  );
}

/** Window heights (points) below which the welcome is tightened up. An iPhone SE is 667 tall. */
const SHORT_SCREEN = 720;
const VERY_SHORT_SCREEN = 620;

const styles = StyleSheet.create({
  // Narrower than the full tablet column so the lines stay comfortable to read.
  wrap: { width: '100%', maxWidth: 480, alignSelf: 'center', gap: Spacing.xl, paddingVertical: Spacing.md },
  wrapCompact: { gap: Spacing.lg, paddingVertical: Spacing.xs },
  hero: { alignItems: 'center', gap: Spacing.sm },
  logo: { marginBottom: Spacing.sm },
  actions: { gap: Spacing.sm },
});
