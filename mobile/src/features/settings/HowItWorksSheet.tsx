import { Button, Sheet } from '@/components/ui';
import { APP_NAME } from '@/constants/app';
import { NumberedSteps, type Step } from '@/features/home/Steps';

// Kept short enough that all five steps fit on one screen of an ordinary phone without scrolling.
const STEPS: readonly Step[] = [
  {
    title: 'Set up your team',
    detail:
      'Pick your sport and the minimum every player must get. Add players by scanning a paper roster, pasting a ' +
      'list or typing them in.',
  },
  {
    title: 'Start a game',
    detail:
      'Mark anyone who isn’t there as absent. A player who is there but can’t play can be marked excused. ' +
      'Neither counts toward the minimum.',
  },
  {
    title: 'Check who’s on the field',
    detail: 'Tap the players who are in, or tap a saved lineup such as Offense to put a whole group in at once.',
  },
  {
    title: 'Tap once after every play',
    detail: 'Everyone on the field gets one more. Undo takes back a mistake.',
  },
  {
    title: 'See who still needs to get in',
    detail: `${APP_NAME} shows who is short of the minimum. After the game, share the report with your league.`,
  },
];

/** "How MinPlay works": the whole app in five plain steps. */
export function HowItWorksSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={`How ${APP_NAME} works`}
      testID="settings-how-sheet"
      footer={<Button title="Got it" onPress={onClose} fullWidth testID="settings-how-done" />}>
      <NumberedSteps steps={STEPS} />
    </Sheet>
  );
}
