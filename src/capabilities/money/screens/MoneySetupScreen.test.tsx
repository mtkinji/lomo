import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { renderWithProviders } from '../../../test/renderWithProviders';
import { resetAllStores } from '../../../test/storeFixtures';
import { useEntitlementsStore } from '../../../store/useEntitlementsStore';
import { usePaywallStore } from '../../../store/usePaywallStore';
import { useToastStore } from '../../../store/useToastStore';
import { useAppStore } from '../../../store/useAppStore';
import { KWILT_REFRESH_COMPLETION_MS, KwiltLoader } from '../../../ui/KwiltLoader';
import { buildMoneyOnboardingFollowThrough } from '../domain/moneyOnboardingFollowThrough';
import {
  buildMoneyOnboardingAssessment,
  buildMoneyOnboardingTargetGuidance,
  MONEY_ONBOARDING_DEMO_EVIDENCE,
} from '../domain/moneyOnboardingAssessment';
import {
  MONEY_ANALYSIS_LOGO_DWELL_MS,
  MONEY_ANALYSIS_SPIN_MS,
  MoneyLivingTargetSlider,
  MoneyAnalysisStatus,
  MoneyPlanBuildStatus,
  MoneyPlanningIntentScreen,
  MoneySetupExperience,
  MoneySetupIntroduction,
  MoneySetupStepInterstitial,
  MoneyTargetScreen,
} from './MoneySetupScreen';

const mockUseMoneyData = jest.fn();
const mockPrepareMoneyPlaidLink = jest.fn();
const mockCapture = jest.fn();
const mockReturnToRule = jest.fn((..._args: unknown[]) => false);
jest.mock('../../../features/screen-time/rule-builder/returnFromScreenTimeBudgetSetup', () => ({
  returnFromScreenTimeBudgetSetup: (...args: unknown[]) => mockReturnToRule(...args),
}));
jest.mock('../../../features/capability-onboarding/OnboardingShorelineBackdrop', () => ({ OnboardingShorelineBackdrop: () => null }));
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useIsFocused: () => true }));

jest.mock('../native/moneyPlaidLink', () => ({
  startMoneyPlaidLink: jest.fn(),
  prepareMoneyPlaidLink: (...args: unknown[]) => mockPrepareMoneyPlaidLink(...args),
}));
jest.mock('../data/MoneyDataContext', () => ({
  useMoneyData: () => mockUseMoneyData(),
}));
jest.mock('../../../navigation/CapabilityShellContext', () => ({
  useCapabilityShell: () => ({ openMenu: jest.fn() }),
}));
jest.mock('../../../services/analytics/useAnalytics', () => ({
  useAnalytics: () => ({ capture: mockCapture }),
}));

describe('MoneySetupExperience entry resolution', () => {
  beforeEach(() => {
    resetAllStores();
    mockPrepareMoneyPlaidLink.mockReset();
    mockCapture.mockReset();
    mockReturnToRule.mockReset().mockReturnValue(false);
  });

  it.each([
    ['setup', 'Close Money setup'], ['automatic', 'Go back from Budget'],
  ] as const)('lets the app-limit detour return while Money is loading in %s mode', (mode, action) => {
    useAppStore.setState({ authIdentity: { userId: 'rule-owner' } });
    mockUseMoneyData.mockReturnValue({ error: null, reconcileConnectedActivity: jest.fn(), refresh: jest.fn(), snapshot: null, status: 'loading' });
    mockReturnToRule.mockReturnValue(true);
    const navigation = { replace: jest.fn() };
    const screen = renderWithProviders(<MoneySetupExperience mode={mode} navigation={navigation as never}
      requestedPlace="MoneySummary" source="empty-state" screenTimeBudgetSetupId="draft-return" />);
    fireEvent.press(screen.getByRole('button', { name: action }));
    expect(mockReturnToRule).toHaveBeenCalledWith('draft-return', 'rule-owner');
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(mockPrepareMoneyPlaidLink).not.toHaveBeenCalled();
  });

  it('keeps onboarding hidden while existing Money state is still loading', () => {
    mockUseMoneyData.mockReturnValue({
      error: null,
      reconcileConnectedActivity: jest.fn(),
      refresh: jest.fn(async () => undefined),
      snapshot: null,
      status: 'loading',
    });
    const navigation = { replace: jest.fn() };

    const screen = renderWithProviders(
      <MoneySetupExperience
        mode="automatic"
        navigation={navigation as never}
        requestedPlace="MoneySummary"
        source="capability-menu"
      />,
    );

    expect(screen.getByTestId('money-loading-preview')).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Know where you stand before you spend' })).toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('hands an automatic Budgets entry to the destination without a second stack transition', async () => {
    mockUseMoneyData.mockReturnValue({
      error: 'Money state unavailable',
      reconcileConnectedActivity: jest.fn(),
      refresh: jest.fn(async () => undefined),
      snapshot: null,
      status: 'error',
    });
    const navigation = { replace: jest.fn(), reset: jest.fn() };

    renderWithProviders(
      <MoneySetupExperience
        mode="automatic"
        navigation={navigation as never}
        requestedPlace="MoneySummary"
        source="capability-menu"
      />,
    );

    await waitFor(() => {
      expect(navigation.reset).toHaveBeenCalledWith({
        index: 0,
        routes: [{
          name: 'MoneySummary',
          params: { entryTransition: 'none' },
        }],
      });
    });
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('returns a completed upgrade to the preserved setup step without opening Plaid', () => {
    mockUseMoneyData.mockReturnValue({
      error: null,
      reconcileConnectedActivity: jest.fn(),
      refresh: jest.fn(async () => undefined),
      snapshot: null,
      status: 'loading',
    });
    useEntitlementsStore.setState({ isPro: true });
    usePaywallStore.setState({
      readyResumeIntent: {
        kind: 'money_connect_account',
        requestedAtMs: Date.now(),
      },
    });

    const screen = renderWithProviders(
      <MoneySetupExperience
        mode="automatic"
        navigation={{ replace: jest.fn() } as never}
        requestedPlace="MoneySummary"
        source="capability-menu"
      />,
    );

    expect(usePaywallStore.getState().readyResumeIntent).toBeNull();
    expect(useToastStore.getState().message).toBe(
      'Kwilt Pro is ready. Connect your account to continue.',
    );
    expect(mockCapture).toHaveBeenCalledWith('upgrade_intent_resumed', {
      kind: 'money_connect_account',
      source: 'money',
    });
    expect(mockPrepareMoneyPlaidLink).not.toHaveBeenCalled();
    screen.unmount();
    act(() => {
      resetAllStores();
    });
  });
});

describe('MoneySetupIntroduction', () => {
  it('reuses the shared illustrated Money door instead of the native setup card', () => {
    const onNotNow = jest.fn();
    const onStart = jest.fn();
    const screen = renderWithProviders(
      <MoneySetupIntroduction onNotNow={onNotNow} onStart={onStart} />,
    );

    expect(screen.getByRole('header', { name: 'Know where you stand before you spend' })).toBeTruthy();
    expect(screen.getByLabelText('Money brought into one clear monthly view')).toBeTruthy();
    expect(screen.queryByText('First-time setup')).toBeNull();
    expect(screen.queryByText('Money setup step 1 of 4')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Set up Money' }));
    expect(onStart).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole('button', { name: 'Leave Money setup for now' }));
    expect(onNotNow).toHaveBeenCalledTimes(1);
  });

  it('keeps setup steps inside the full-screen onboarding surface', () => {
    const screen = renderWithProviders(
      <MoneySetupStepInterstitial
        action={<Text>Continue setting up Money</Text>}
        currentStep={2}
        onNotNow={jest.fn()}
        title="Choose a monthly living target"
        visual={null}
      >
        <Text>Target guidance</Text>
      </MoneySetupStepInterstitial>,
    );

    expect(screen.getByTestId('capabilityOnboarding.step')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Choose a monthly living target' })).toBeTruthy();
    expect(screen.getByLabelText('Money setup step 2 of 4')).toBeTruthy();
    expect(screen.getByText('2 of 4')).toBeTruthy();
    expect(screen.queryByTestId('moneySetup.progressTrack')).toBeNull();
    expect(screen.queryByText('Money')).toBeNull();
    expect(screen.getByLabelText('Close Money setup')).toBeTruthy();
    expect(screen.getByTestId('capabilityOnboarding.step.actionDock')).toBeTruthy();
    expect(screen.getByText('Target guidance')).toBeTruthy();
    expect(screen.getByText('Continue setting up Money')).toBeTruthy();

    expect(StyleSheet.flatten(screen.getByTestId('capabilityOnboarding.step.titleSlot').props.style)).toMatchObject({
      minHeight: 112,
      justifyContent: 'center',
    });
    expect(StyleSheet.flatten(screen.getByRole('header').props.style)).toMatchObject({
      fontSize: 24,
      lineHeight: 28,
    });
    expect(StyleSheet.flatten(screen.getByTestId('capabilityOnboarding.step.illustrationSlot').props.style)).toMatchObject({
      alignItems: 'center',
      height: 232,
      justifyContent: 'center',
    });
    expect(StyleSheet.flatten(screen.getByTestId('capabilityOnboarding.step.decisionSlot').props.style)).toMatchObject({
      flexGrow: 1,
      justifyContent: 'center',
    });
    expect(StyleSheet.flatten(screen.getByTestId('capabilityOnboarding.step.decisionSlot').props.style).marginTop).toBeUndefined();
  });

  it('uses one adjustable 50 to 100 percent target instead of preset choices', () => {
    const onChange = jest.fn();
    const screen = renderWithProviders(
      <MoneyLivingTargetSlider onChange={onChange} recommendedValue={70} value={70} />,
    );

    const slider = screen.getByRole('adjustable', { name: 'Monthly living target' });
    expect(slider.props.accessibilityValue).toEqual({ min: 50, max: 100, now: 70, text: '70%' });
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.getByLabelText('70% recommended')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();

    fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(onChange).toHaveBeenCalledWith(75);
  });

  it('removes the step counter when budgets are ready', () => {
    const screen = renderWithProviders(
      <MoneySetupStepInterstitial title="Your budgets are ready" visual={null}>
        <Text>Continue to Budgets</Text>
      </MoneySetupStepInterstitial>,
    );

    expect(screen.queryByLabelText(/Money setup step/)).toBeNull();
    expect(screen.queryByText(/of 4/)).toBeNull();
  });
});

describe('MoneyAnalysisStatus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves the spinner back into the logo while keeping copy tied to the active work phase', () => {
    const screen = renderWithProviders(<MoneyAnalysisStatus phase="transfers" />);

    expect(screen.UNSAFE_getByType(KwiltLoader).props).toMatchObject({
      phase: 'idle',
      resolvedOpacity: 1,
      size: 64,
    });
    expect(screen.getByText('Separating transfers from everyday spending')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByText('Separating transfers from everyday spending').props.style)).toMatchObject({
      fontSize: 28,
      lineHeight: 34,
    });

    act(() => jest.advanceTimersByTime(MONEY_ANALYSIS_LOGO_DWELL_MS));
    expect(screen.UNSAFE_getByType(KwiltLoader).props.phase).toBe('loading');

    act(() => jest.advanceTimersByTime(MONEY_ANALYSIS_SPIN_MS));
    expect(screen.UNSAFE_getByType(KwiltLoader).props.phase).toBe('completing');
    expect(screen.getByText('Separating transfers from everyday spending')).toBeTruthy();

    act(() => jest.advanceTimersByTime(KWILT_REFRESH_COMPLETION_MS));
    expect(screen.UNSAFE_getByType(KwiltLoader).props.phase).toBe('idle');
    expect(screen.getByText('Separating transfers from everyday spending')).toBeTruthy();
  });

  it('truthfully names the durable follow-through being created after plan acceptance', () => {
    const followThrough = buildMoneyOnboardingFollowThrough({
      createdAtIso: '2026-08-21T18:00:00.000Z',
      evidenceScope: 'household',
      observedMonthlySpendingCents: 638_000,
      selectedPlanCents: 617_500,
    });
    const screen = renderWithProviders(<MoneyPlanBuildStatus followThrough={followThrough} phase="goal" />);

    expect(screen.getByText('Creating your goal to spend $205 less each month')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('header', { name: /Money setup/i })).toBeNull();
  });
});

describe('Money planning decisions', () => {
  const assessment = buildMoneyOnboardingAssessment(MONEY_ONBOARDING_DEMO_EVIDENCE);

  it('opens supporting transactions independently of continuing to the budget editor', () => {
    const onContinue = jest.fn();
    const onInspect = jest.fn();
    const screen = renderWithProviders(<MoneyPlanningIntentScreen receipt={{
      amountCents: 638000, currency: 'USD', monthly: true, start: '2026-05-01', end: '2026-07-31', accountCount: 2,
      observation: { category: 'Groceries', amountCents: 82000, ids: ['a'] },
    }} onContinue={onContinue} onInspect={onInspect} onClose={jest.fn()} />);
    expect(screen.getByText('$6,380')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /See transactions/ }));
    expect(onInspect).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Set my budget'));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('shows one synchronized percent and dollar target with spending context', () => {
    const guidance = buildMoneyOnboardingTargetGuidance(assessment, 'complete', 'reduce');
    if (!guidance) throw new Error('Expected supported demo guidance.');
    const onChangeGoal = jest.fn();
    const screen = renderWithProviders(
      <MoneyTargetScreen
        assessment={assessment}
        busy={false}
        coverageConfidence="complete"
        guidance={guidance}
        message={null}
        onAccept={jest.fn()}
        onChangeGoal={onChangeGoal}
        onClose={jest.fn()}
        onLivingPercentChange={jest.fn()}
        planningIntent="reduce"
        selectedLivingPercent={65}
      />,
    );

    expect(screen.getByRole('header', { name: 'A realistic first step' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Save money' })).toBeTruthy();
    expect(screen.queryByText('Your choice: Spend less')).toBeNull();
    expect(screen.queryByText('KWILT’S RECOMMENDATION')).toBeNull();
    expect(screen.getByText('$6,175')).toBeTruthy();
    expect(screen.getByText('per month')).toBeTruthy();
    expect(screen.getByText('$205 less than your recent spending')).toBeTruthy();
    expect(screen.getByText('$4,780 committed · $1,395 flexible')).toBeTruthy();
    expect(screen.getByText('This creates your budget, a saving goal, and two to-dos.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Build a $6,175 plan' })).toBeTruthy();
    expect(screen.getByLabelText('Recent $6,380')).toBeTruthy();
    expect(screen.queryByText('65%')).toBeNull();
    expect(screen.queryByText('65% of $9,500 monthly income · $3,325 not budgeted')).toBeNull();
    expect(screen.getByRole('button', { name: 'How we got this' })).toBeTruthy();
    expect(screen.queryByText('Committed')).toBeNull();
    expect(screen.queryByText('Flexible')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Review recent spending' }));
    expect(onChangeGoal).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole('button', { name: 'How we got this' }));
    expect(screen.getByText('65% of $9,500 monthly income · $3,325 not budgeted')).toBeTruthy();
  });

  it('labels incomplete coverage as a starting point rather than a recommendation', () => {
    const guidance = buildMoneyOnboardingTargetGuidance(assessment, 'partial', 'recommend');
    if (!guidance) throw new Error('Expected supported demo guidance.');
    const screen = renderWithProviders(
      <MoneyTargetScreen
        assessment={assessment}
        busy={false}
        coverageConfidence="partial"
        guidance={guidance}
        message={null}
        onAccept={jest.fn()}
        onChangeGoal={jest.fn()}
        onClose={jest.fn()}
        onLivingPercentChange={jest.fn()}
        planningIntent="recommend"
        selectedLivingPercent={70}
      />,
    );

    expect(screen.getByText('$270 more than your recent spending in these accounts')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Suggested budget' })).toBeTruthy();
    expect(screen.queryByText('Your choice: Choose for me')).toBeNull();
    expect(screen.queryByText('KWILT’S RECOMMENDATION')).toBeNull();
    expect(screen.queryByLabelText(/recommended/)).toBeNull();
    expect(screen.queryByText(/turn this into a goal/i)).toBeNull();
  });

  it('stops calling the current value a suggested reduction after the user adjusts it', () => {
    const guidance = buildMoneyOnboardingTargetGuidance(assessment, 'complete', 'reduce');
    if (!guidance) throw new Error('Expected supported demo guidance.');
    const screen = renderWithProviders(
      <MoneyTargetScreen
        assessment={assessment}
        busy={false}
        coverageConfidence="complete"
        guidance={guidance}
        message={null}
        onAccept={jest.fn()}
        onChangeGoal={jest.fn()}
        onClose={jest.fn()}
        onLivingPercentChange={jest.fn()}
        planningIntent="reduce"
        selectedLivingPercent={70}
      />,
    );

    expect(screen.queryByText('Suggested reduction from recent spending')).toBeNull();
  });
});
