import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { AiAssistLauncher } from '~/features/ai-assist/AiAssistLauncher';

const mockAccess = { role: 'owner', enabled: true };

jest.mock('~/lib/session', () => ({ useAuthStore: (select: (state: unknown) => unknown) => select({ user: { role: mockAccess.role } }) }));
jest.mock('@/features/settings/hooks/useFeatureFlags', () => ({ useFeatureFlags: () => ({ data: { ai_assistance: mockAccess.enabled } }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('~/features/ai-assist/AiAssistPanel', () => {
  const { Pressable, Text: PanelText } = jest.requireActual<typeof import('react-native')>('react-native');
  return { AiAssistPanel: ({ onClose }: { onClose: () => void }) =>
    <Pressable accessibilityRole="button" accessibilityLabel="Close BillIQ AI Assist" onPress={onClose}><PanelText>Assistant panel</PanelText></Pressable> };
});

beforeEach(() => { mockAccess.role = 'owner'; mockAccess.enabled = true; });

it('opens and closes an overlay while keeping the current Android screen mounted', async () => {
  await render(<AiAssistLauncher><Text>Order in progress</Text></AiAssistLauncher>);
  await fireEvent.press(screen.getByRole('button', { name: 'Open BillIQ AI Assist' }));
  expect(screen.getByText('Assistant panel')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Close BillIQ AI Assist' }));
  expect(screen.getByText('Order in progress')).toBeTruthy();
  expect(screen.queryByText('Assistant panel')).toBeNull();
});

it('hides the floating button if AI Assist is disabled', async () => {
  mockAccess.enabled = false;
  await render(<AiAssistLauncher><Text>Order in progress</Text></AiAssistLauncher>);
  expect(screen.queryByRole('button', { name: 'Open BillIQ AI Assist' })).toBeNull();
});
