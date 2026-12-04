import { useRouter } from 'expo-router';

import { EmptyState, Screen } from '@/components/ui';

/** A dead-end link: say so plainly and offer the way back to the coach's teams. */
export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <Screen title="Not found" testID="not-found-screen">
      <EmptyState
        icon="compass-outline"
        title="That page isn’t here"
        message="The link may be old or mistyped. Your teams and games are safe."
        actionLabel="Go to my teams"
        onAction={() => router.replace('/')}
        actionTestID="not-found-home"
      />
    </Screen>
  );
}
