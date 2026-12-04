/**
 * The app's UI kit. Build every screen from these pieces so the whole app
 * shares one look, one set of tap-target sizes and one accessibility story.
 */
export { AppText, type AppTextProps, type ColorName } from './AppText';
export { Button, IconButton, type ButtonProps, type IconButtonProps } from './Button';
export {
  DialogProvider,
  useDialogs,
  type ChoiceOption,
  type ChooseOptions,
  type ConfirmOptions,
  type Dialogs,
  type PromptOptions,
  type ToastOptions,
} from './Dialogs';
export { Icon, type IconName, type IconProps } from './Icon';
export { Badge, Jersey, ProgressBar, TeamBadge, type BadgeProps } from './Indicators';
export {
  Chip,
  NumberStepper,
  SegmentedControl,
  SwitchRow,
  TextField,
  type ChipProps,
  type NumberStepperProps,
  type SegmentOption,
  type SegmentedControlProps,
  type TextFieldProps,
} from './Inputs';
export { Screen, type ScreenProps } from './Screen';
export { Sheet, type SheetProps } from './Sheet';
export {
  Banner,
  Card,
  Divider,
  EmptyState,
  ListRow,
  Section,
  type BannerProps,
  type CardProps,
  type EmptyStateProps,
  type ListRowProps,
  type SectionProps,
} from './Surfaces';
