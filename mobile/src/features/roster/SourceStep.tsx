import { StyleSheet, View } from 'react-native';

import { AppText, Banner, Screen, type IconName } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { canReadRosterPhotos } from '@/lib/rosterScan';

import { OptionCard } from './OptionCard';

export type ImportSource = 'scan' | 'photo' | 'paste' | 'qr' | 'file';

export interface SourceStepProps {
  teamName: string;
  onChoose: (source: ImportSource) => void;
  onBack: () => void;
}

interface Option {
  source: ImportSource;
  icon: IconName;
  title: string;
  description: string;
  testID: string;
}

/** Offered only where the app can read the text in a photo (a real build, not Expo Go or the browser). */
const PHOTO_OPTIONS: readonly Option[] = [
  {
    source: 'scan',
    icon: 'camera',
    title: 'Scan a paper roster',
    description: 'Take a photo. MinPlay reads the names and numbers.',
    testID: 'import-scan',
  },
  {
    source: 'photo',
    icon: 'image',
    title: 'Choose a photo or screenshot',
    description: 'Use a picture of a roster that is already on this phone.',
    testID: 'import-photo',
  },
];

const OTHER_OPTIONS: readonly Option[] = [
  {
    source: 'paste',
    icon: 'clipboard',
    title: 'Paste or type a list',
    description: 'Copy a roster from an email, a message or a spreadsheet.',
    testID: 'import-paste',
  },
  {
    source: 'qr',
    icon: 'qr-code',
    title: "Scan another coach's team code",
    description: 'Copy the roster straight from their phone.',
    testID: 'import-qr',
  },
  {
    source: 'file',
    icon: 'document-text',
    title: 'Open a file',
    description: 'A team file from MinPlay, or a .csv / .txt list.',
    testID: 'import-file',
  },
];

/** First step of "Add players": choose where the roster comes from. */
export function SourceStep({ teamName, onChoose, onBack }: SourceStepProps) {
  const options = canReadRosterPhotos ? [...PHOTO_OPTIONS, ...OTHER_OPTIONS] : OTHER_OPTIONS;
  return (
    <Screen title="Add players" subtitle={teamName} onBack={onBack} testID="import-source">
      <AppText color="textSecondary" style={styles.intro}>
        How do you want to bring the roster in? You can check and fix every name before anything is saved.
      </AppText>

      <View style={styles.options}>
        {canReadRosterPhotos ? null : (
          <Banner
            tone="primary"
            icon="information-circle"
            title="Photo scanning is available in the installed app."
            message="Here you can paste a list, use a team code or open a file."
            testID="import-no-photos"
          />
        )}
        {options.map((option) => (
          <OptionCard
            key={option.source}
            icon={option.icon}
            title={option.title}
            description={option.description}
            onPress={() => onChoose(option.source)}
            testID={option.testID}
          />
        ))}
      </View>

      {canReadRosterPhotos ? (
        <Banner
          tone="neutral"
          icon="bulb-outline"
          title="For the best scan"
          message="Lay the page flat, use good light, and fill the frame."
          style={styles.tips}
          testID="import-tips"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { marginBottom: Spacing.lg },
  options: { gap: Spacing.md },
  tips: { marginTop: Spacing.lg },
});
