import { fireEvent, render, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from '@/src/capabilities/games/navigation/gamesRouter';
import { GameShelfScreen } from './GameShelfScreen';

const mockOpenMenu = jest.fn();
let mockJoinDrawerProps: Record<string, unknown> | null = null;

jest.mock('@/src/navigation/CapabilityShellContext', () => ({
  useCapabilityShellOptional: () => ({ openMenu: mockOpenMenu }),
}));

jest.mock('@/src/capabilities/games/navigation/gamesRouter', () => ({
  router: { push: jest.fn() },
}));

jest.mock('@/src/capabilities/games/features/remote/JoinTableDrawer', () => ({
  JoinTableDrawer: (props: Record<string, unknown>) => {
    mockJoinDrawerProps = props;
    return null;
  },
}));

describe('GameShelfScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockJoinDrawerProps = null;
  });

  it('separates the 2.0 shelf from development playtest tables', () => {
    const screen = render(<GameShelfScreen />);
    [
      'Bank',
      'Farkle',
      'Common Thread',
      'Object Quest',
      'Story Relay',
      'Family Forecast',
      'Pass the Pattern',
      'Doodle Bridge',
      'Clue Circle',
      'Slanguage',
      'Stitch Five',
      'Game Timer',
      'Basic Dice Roller',
    ].forEach((title) => expect(screen.getByText(title)).toBeTruthy());
    expect(screen.getByText('Ready for the table')).toBeTruthy();
    expect(screen.getByText('Workshop')).toBeTruthy();
    expect(screen.getAllByText('5–10 min · lively').length).toBeGreaterThan(0);
    expect(screen.getByText('Oddball')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play Oddball' })).toBeTruthy();
  });

  it('opens the shared-phone Jeopardy table from Workshop', () => {
    const screen = render(<GameShelfScreen />);
    fireEvent.press(screen.getByRole('button', { name: /Play Jeopardy, 2 to 6 players/ }));
    expect(router.push).toHaveBeenCalledWith('/play/jeopardy');
  });

  it('shows only Jeopardy in the internal TestFlight Workshop', () => {
    const runtime = globalThis as typeof globalThis & { __DEV__: boolean };
    const dev = runtime.__DEV__;
    const previous = process.env.EXPO_PUBLIC_GAMES_WORKSHOP;
    try {
      runtime.__DEV__ = false;
      process.env.EXPO_PUBLIC_GAMES_WORKSHOP = 'jeopardy';
      const screen = render(<GameShelfScreen />);
      expect(screen.getByRole('button', { name: /Play Jeopardy,/ })).toBeTruthy();
      expect(screen.queryByText('Common Thread')).toBeNull();
    } finally {
      runtime.__DEV__ = dev;
      if (previous === undefined) delete process.env.EXPO_PUBLIC_GAMES_WORKSHOP;
      else process.env.EXPO_PUBLIC_GAMES_WORKSHOP = previous;
    }
  });

  it('opens Oddball from the featured recommendation', () => {
    const screen = render(<GameShelfScreen />);

    fireEvent.press(screen.getByRole('button', { name: 'Play Oddball' }));

    expect(router.push).toHaveBeenCalledWith('/play/same-page');
  });

  it('opens the one-minute game timer from Utilities', () => {
    const screen = render(<GameShelfScreen />);

    fireEvent.press(screen.getByRole('button', { name: 'Open 60-second Game Timer' }));

    expect(router.push).toHaveBeenCalledWith('/timer');
  });

  it('lets the inventory scroll through the bottom safe-area region', () => {
    const screen = render(<GameShelfScreen />);
    const safeArea = screen.UNSAFE_getByType(SafeAreaView);

    expect(safeArea.props.edges).toEqual(['top', 'left', 'right']);
    expect(StyleSheet.flatten(safeArea.props.style)?.paddingBottom).toBeUndefined();
  });

  it('keeps the Kwilt capability menu available from the shelf', () => {
    const screen = render(<GameShelfScreen />);
    expect(screen.getByTestId('page.header')).toBeTruthy();
    expect(screen.getByText('Games')).toBeTruthy();
    expect(screen.queryByLabelText('Open Kwilt account')).toBeNull();
    fireEvent.press(screen.getByTestId('nav.drawer.toggle'));
    expect(mockOpenMenu).toHaveBeenCalledTimes(1);
  });

  it('opens joining as a drawer over the shelf', () => {
    const screen = render(<GameShelfScreen />);
    expect(mockJoinDrawerProps?.visible).toBe(false);
    const joinButton = within(screen.getByTestId('page.header')).getByRole('button', { name: 'Find or join a nearby game' });
    expect(screen.getAllByRole('button', { name: 'Find or join a nearby game' })).toHaveLength(1);
    fireEvent.press(joinButton);
    expect(mockJoinDrawerProps?.visible).toBe(true);
  });
});
