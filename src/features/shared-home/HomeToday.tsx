import { useCallback, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { createMealPlanningRepository } from '../../capabilities/meal-planning/data/mealPlanningRepository';
import { MealForToday } from './MealForToday';
import { navigateWhenReady } from '../../navigation/rootNavigationRef';
import { getSupabaseClient } from '../../services/backend/supabaseClient';
import { formatTimeLabel, toLocalDateKey } from '../../services/plan/planDates';
import { useAppStore } from '../../store/useAppStore';
import { colors, spacing } from '../../theme';
import { Icon } from '../../ui/Icon';
import { KwiltLoader } from '../../ui/KwiltLoader';
import { KwiltRefreshFrame, useKwiltRefresh } from '../../ui/KwiltRefresh';
import {
  Button,
  Heading,
  Text,
  ThreeColumnRow,
  VStack,
} from '../../ui/primitives';
import { getHouseholdSnapshot } from '../household/data/household';
import {
  loadTodayCart,
  selectTodayTasks,
  selectStarredTask,
  type TodayCartState,
} from './homeTodayModel';

// Mounted only for the current signed-in personal account, keyed by identity.
export function HomeToday({ userId }: { userId: string }) {
  const [source, setSource] = useState<TodayCartState>({ status: 'loading' });
  const [now, setNow] = useState(() => new Date());
  const [selectedMealId, setSelectedMealId] = useState<string | null>(null);
  const [visibleTasks, setVisibleTasks] = useState(3);
  const generation = useRef(0);
  const focused = useRef(false);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const current = () =>
      request === generation.current &&
      focused.current &&
      AppState.currentState === 'active' &&
      useAppStore.getState().authIdentity?.userId === userId;
    if (!current()) return;
    setNow(new Date());
    const result = await loadTodayCart(
      () => getHouseholdSnapshot(getSupabaseClient()),
      (id) => createMealPlanningRepository().getMealCart(id),
      current,
    );
    if (current()) setSource(result);
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void refresh();
      const sub = AppState.addEventListener('change', (state) => {
        ++generation.current;
        setSource({ status: 'loading' });
        if (state === 'active') void refresh();
      });
      // The date boundary also changes if Home stays open across midnight.
      const timer = setInterval(() => {
        const date = new Date();
        setNow((previous) =>
          toLocalDateKey(previous) === toLocalDateKey(date) ? previous : date,
        );
      }, 30_000);
      return () => {
        focused.current = false;
        ++generation.current;
        setSource({ status: 'loading' });
        sub.remove();
        clearInterval(timer);
      };
    }, [refresh]),
  );

  const activities = useAppStore((s) => s.activities);
  const goals = useAppStore((s) => s.goals);
  const hydrated = useAppStore((s) => s.domainHydrated);
  const taskSyncError = useAppStore((s) => s.domainSyncStatus === 'error');
  const day = toLocalDateKey(now);
  const tasks = useMemo(
    () => selectTodayTasks(activities, day),
    [activities, day],
  );
  const starred = useMemo(
    () => (!tasks.length ? selectStarredTask(activities, goals, now) : null),
    [tasks, activities, goals, now],
  );
  const displayed = starred
    ? [{ id: starred.id, title: starred.title, time: null }]
    : tasks;
  const refreshUi = useKwiltRefresh({ onRefresh: refresh });
  const openTodos = (quickAdd: boolean) =>
    navigateWhenReady('MainTabs', {
      screen: 'ActivitiesTab',
      params: { screen: 'ActivitiesList', params: { openQuickAdd: quickAdd } },
    });
  if (source.status === 'loading')
    return (
      <View style={styles.loading}>
        <KwiltLoader />
      </View>
    );
  if (source.status === 'restricted' || source.status === 'unavailable')
    return (
      <VStack space="sm" style={styles.content}>
        <Text>
          {source.status === 'restricted'
            ? 'Today is available on an adult personal account.'
            : 'Couldn’t load your day.'}
        </Text>
        {source.status === 'unavailable' ? (
          <Button variant="outline" style={styles.action} onPress={refresh}>
            Try again
          </Button>
        ) : null}
      </VStack>
    );
  return (
    <KwiltRefreshFrame
      refreshOverlay={refreshUi.refreshOverlay}
      refreshing={refreshUi.refreshing}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={refreshUi.refreshControl}
        onScroll={refreshUi.onScroll}
        scrollEventThrottle={refreshUi.scrollEventThrottle}
      >
        <Text variant="label" tone="secondary">
          {now.toLocaleDateString(undefined, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </Text>
        {source.status === 'ready' ? (
          <MealForToday
            cart={source.cart}
            selectedId={selectedMealId}
            onSelect={setSelectedMealId}
          />
        ) : (
          <VStack space="xs">
            <Text>Couldn’t load your meal plan.</Text>
            <Button variant="ghost" style={styles.action} onPress={refresh}>
              Retry meal plan
            </Button>
          </VStack>
        )}
        <VStack space="sm" style={styles.tasks}>
          <Heading variant="sm">
            {starred && hydrated
              ? 'From your starred to-dos'
              : 'Today’s to-dos'}
          </Heading>
          {!hydrated && !taskSyncError ? <KwiltLoader /> : null}
          {taskSyncError ? (
            <Text tone="secondary">
              {hydrated
                ? 'Showing saved to-dos.'
                : 'Couldn’t load your to-dos.'}
            </Text>
          ) : null}
          {hydrated && !displayed.length && !taskSyncError ? (
            <Text tone="secondary">Nothing scheduled or due today.</Text>
          ) : null}
          {hydrated &&
            displayed.slice(0, visibleTasks).map((task) => (
              <ThreeColumnRow
                key={task.id}
                style={styles.row}
                accessibilityLabel={
                  task.time
                    ? `${task.title}, ${formatTimeLabel(task.time)}`
                    : task.title
                }
                left={
                  <Icon
                    name={starred ? 'star' : task.time ? 'clock' : 'checklist'}
                    size={19}
                    color={colors.textSecondary}
                  />
                }
                right={
                  <Icon
                    name="chevronRight"
                    size={16}
                    color={colors.textSecondary}
                  />
                }
                onPress={() =>
                  navigateWhenReady('MainTabs', {
                    screen: 'ActivitiesTab',
                    params: {
                      screen: 'ActivityDetail',
                      params: { activityId: task.id, source: 'home' },
                    },
                  })
                }
              >
                <Text variant="body">{task.title}</Text>
                {task.time ? (
                  <Text tone="secondary">{formatTimeLabel(task.time)}</Text>
                ) : null}
              </ThreeColumnRow>
            ))}
          {hydrated && tasks.length > visibleTasks ? (
            <Button
              variant="ghost"
              style={styles.action}
              onPress={() => setVisibleTasks((n) => n + 10)}
            >
              Show more to-dos
            </Button>
          ) : null}
          <Button
            variant="outline"
            style={styles.action}
            onPress={() => openTodos(!taskSyncError)}
          >
            {taskSyncError ? 'Open to-dos' : 'Add a to-do'}
          </Button>
        </VStack>
      </ScrollView>
    </KwiltRefreshFrame>
  );
}

const styles = StyleSheet.create({
  loading: { padding: spacing.xl, alignItems: 'center' },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing['2xl'],
    gap: spacing.md,
  },
  action: { alignSelf: 'flex-start' },
  tasks: {
    marginTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
  },
  row: { minHeight: 48 },
});
