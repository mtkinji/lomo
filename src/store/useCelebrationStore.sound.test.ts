import { playCompletionFeedbackSound } from '../services/uiSounds';
import { useAppStore } from './useAppStore';
import {
  celebrateAllActivitiesDone,
  recordShowUpWithCelebration,
  useCelebrationStore,
} from './useCelebrationStore';

jest.mock('../services/uiSounds', () => ({
  playCompletionFeedbackSound: jest.fn(async () => undefined),
}));

jest.mock('../services/milestones', () => {
  const actual = jest.requireActual('../services/milestones');
  return {
    ...actual,
    recordShowUpStreakMilestone: jest.fn(async () => undefined),
  };
});

const playCompletionFeedbackSoundMock = playCompletionFeedbackSound as jest.Mock;

function setStreakState(input: { currentStreak: number; lastDate: string }) {
  useAppStore.setState({
    currentShowUpStreak: input.currentStreak,
    currentCoveredShowUpStreak: input.currentStreak,
    lastShowUpDate: input.lastDate,
    lastStreakDateKey: input.lastDate,
    streakUpdatedAtIso: `${input.lastDate}T18:00:00.000Z`,
    streakGrace: {
      freeDaysRemaining: 1,
      lastFreeResetWeek: null,
      shieldsAvailable: 0,
      lastShieldEarnedWeekKey: null,
      graceDaysUsed: 0,
    },
    streakBreakState: {
      brokenAtDateKey: null,
      brokenStreakLength: null,
      eligibleRepairUntilMs: null,
      repairedAtMs: null,
    },
  });
}

describe('completion celebration sound orchestration', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-08-10T18:00:00.000Z'));
    jest.clearAllMocks();
    useCelebrationStore.setState({
      activeCelebration: null,
      queue: [],
      deferred: [],
      shownIds: new Set(),
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('replaces an activity sound with one prominent cue on a special streak day', () => {
    setStreakState({ currentStreak: 2, lastDate: '2026-08-09' });

    recordShowUpWithCelebration({ baseSound: 'activity' });

    expect(playCompletionFeedbackSoundMock).toHaveBeenCalledTimes(1);
    expect(playCompletionFeedbackSoundMock).toHaveBeenCalledWith('tinyCrowdProminent');
  });

  it('uses the prominent cue once when all scheduled work finishes later the same day', () => {
    setStreakState({ currentStreak: 4, lastDate: '2026-08-10' });

    recordShowUpWithCelebration({
      baseSound: 'activity',
      allScheduledActivitiesDone: true,
    });

    expect(playCompletionFeedbackSoundMock).toHaveBeenCalledTimes(1);
    expect(playCompletionFeedbackSoundMock).toHaveBeenCalledWith('tinyCrowdProminent');
  });

  it('records the all-done celebration with the same stable daily id callers check', () => {
    celebrateAllActivitiesDone('2026-08-10');

    expect(useCelebrationStore.getState().activeCelebration?.id).toBe('all-done-2026-08-10');
    expect(useCelebrationStore.getState().hasBeenShown('all-done-2026-08-10')).toBe(true);
  });

  it('starts at day one without a repair celebration after a long absence', () => {
    setStreakState({ currentStreak: 143, lastDate: '2026-06-01' });

    recordShowUpWithCelebration({ baseSound: 'activity' });
    jest.advanceTimersByTime(500);

    expect(useAppStore.getState()).toMatchObject({
      lastShowUpDate: '2026-08-10',
      currentShowUpStreak: 1,
      currentCoveredShowUpStreak: 1,
      streakBreakState: { repairedAtMs: null },
    });
    expect(useCelebrationStore.getState().activeCelebration).toBeNull();
  });

  it('celebrates the returning action as the streak recovery', () => {
    setStreakState({ currentStreak: 10, lastDate: '2026-08-07' });
    useAppStore.setState({
      streakGrace: {
        freeDaysRemaining: 0,
        lastFreeResetWeek: '2026-W32',
        shieldsAvailable: 0,
        lastShieldEarnedWeekKey: null,
        graceDaysUsed: 0,
      },
    });

    recordShowUpWithCelebration({ baseSound: 'activity' });
    jest.advanceTimersByTime(500);

    expect(useCelebrationStore.getState().activeCelebration).toMatchObject({
      kind: 'streakRepaired',
      headline: '11 days and counting.',
      subheadline: 'You came back and made today count. Strong work.',
      ctaLabel: 'Continue',
    });
  });
});
