import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useState } from 'react';

import { AppText, Card, ListRow, Section, useDialogs } from '@/components/ui';
import { APP_NAME, APP_TAGLINE, PRIVACY_POLICY_URL, SUPPORT_EMAIL } from '@/constants/app';

import { HowItWorksSheet } from './HowItWorksSheet';
import { PrivacySheet } from './PrivacySheet';

// Both are empty until the owner fills them in (src/constants/app.ts). Typed as plain strings so
// that the rows below compile either way.
const privacyPolicyUrl: string = PRIVACY_POLICY_URL.trim();
const supportEmail: string = SUPPORT_EMAIL.trim();

/** The store version on a phone; the version from app.json in the browser preview. */
const appVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '';

/** "About": how the app works, privacy, ways to get in touch, and the version. */
export function AboutSection() {
  const { alert } = useDialogs();
  const [open, setOpen] = useState<'how' | 'privacy' | null>(null);
  const close = () => setOpen(null);

  const openPrivacyPolicy = async () => {
    try {
      await Linking.openURL(privacyPolicyUrl);
    } catch {
      await alert('The page could not be opened', `You can read the privacy policy at ${privacyPolicyUrl}`);
    }
  };

  const contactSupport = async () => {
    try {
      await Linking.openURL(`mailto:${supportEmail}?subject=${encodeURIComponent(`${APP_NAME} help`)}`);
    } catch {
      // No mail app is set up: show the address so it can be typed in somewhere else.
      await alert('No email app found', `You can write to ${supportEmail}`);
    }
  };

  return (
    <>
      <Section title="About" footnote={`${APP_NAME}. ${APP_TAGLINE}`}>
        <Card flush>
          <ListRow
            title={`How ${APP_NAME} works`}
            subtitle="The whole app in five short steps"
            icon="help-circle-outline"
            onPress={() => setOpen('how')}
            divider
            testID="settings-how"
          />
          <ListRow
            title="Privacy"
            subtitle="No account, no ads, no tracking"
            icon="lock-closed-outline"
            onPress={() => setOpen('privacy')}
            divider
            testID="settings-privacy"
          />
          {privacyPolicyUrl ? (
            <ListRow
              title="Privacy policy"
              subtitle="Opens in your web browser"
              icon="document-text-outline"
              onPress={openPrivacyPolicy}
              divider
              testID="settings-privacy-policy"
            />
          ) : null}
          {supportEmail ? (
            <ListRow
              title="Contact support"
              subtitle={supportEmail}
              icon="mail-outline"
              onPress={contactSupport}
              divider
              testID="settings-support"
            />
          ) : null}
          <ListRow
            title="Version"
            icon="information-circle-outline"
            right={
              <AppText color="textSecondary" selectable>
                {appVersion || 'Unknown'}
              </AppText>
            }
            testID="settings-version"
          />
        </Card>
      </Section>

      {/* Outside the section so the (invisible) sheets take no part in its spacing. */}
      <HowItWorksSheet visible={open === 'how'} onClose={close} />
      <PrivacySheet visible={open === 'privacy'} onClose={close} />
    </>
  );
}
