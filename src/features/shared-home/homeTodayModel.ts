import {
  getPlanCandidateEligibility,
  getRecommendedPriorityActivities,
  type PlanPriorityActivity,
  type PlanPriorityGoal,
} from '@kwilt/plan-core';
import type {
  SharedMealCartCandidate,
  SharedMealCartProjection,
} from '../../capabilities/meal-planning/domain/sharedMealCart';
import type { Activity } from '../../domain/types';
import {
  parseLocalCalendarDate,
  toLocalDateKey,
} from '../../services/plan/planDates';
import type { HouseholdSnapshot } from '../household/data/household';

const mealOrder = { ready: 0, sent: 1, idea: 2 };

export function rankTodayMeals<
  T extends Pick<
    SharedMealCartCandidate,
    | 'id'
    | 'title'
    | 'position'
    | 'lifecycle'
    | 'requiresHardPassReview'
    | 'missingItemCount'
  >,
>(meals: readonly T[]): T[] {
  return meals
    .filter((meal) => !meal.requiresHardPassReview && meal.title.trim())
    .sort(
      (a, b) =>
        mealOrder[a.lifecycle] - mealOrder[b.lifecycle] ||
        (a.missingItemCount ?? Infinity) - (b.missingItemCount ?? Infinity) ||
        a.position - b.position,
    );
}

type DatedTask = Pick<
  Activity,
  'id' | 'title' | 'status' | 'scheduledAt' | 'scheduledDate'
>;
export function selectTodayTasks(tasks: readonly DatedTask[], day: string) {
  return tasks
    .flatMap((task) => {
      if (task.status !== 'planned' && task.status !== 'in_progress') return [];
      const scheduled = task.scheduledAt ? new Date(task.scheduledAt) : null;
      const time =
        scheduled && toLocalDateKey(scheduled) === day ? scheduled : null;
      const due =
        task.scheduledDate &&
        toLocalDateKey(parseLocalCalendarDate(task.scheduledDate)) === day;
      return time || due ? [{ id: task.id, title: task.title, time }] : [];
    })
    .sort(
      (a, b) =>
        (a.time?.getTime() ?? Infinity) - (b.time?.getTime() ?? Infinity),
    );
}

export function selectStarredTask(
  activities: readonly PlanPriorityActivity[],
  goals: readonly PlanPriorityGoal[],
  now: Date,
) {
  const day = toLocalDateKey(now);
  const starred = activities.filter(
    (activity) =>
      activity.priority === 1 &&
      (!activity.scheduledDate ||
        toLocalDateKey(parseLocalCalendarDate(activity.scheduledDate)) <=
          day) &&
      getPlanCandidateEligibility({ activity, now }).eligible,
  );
  return (
    getRecommendedPriorityActivities({
      activities: starred,
      goals,
      now,
      limit: 1,
    })[0]?.activity ?? null
  );
}

export type TodayCartState =
  | { status: 'loading' | 'restricted' | 'unavailable' | 'mealError' }
  | { status: 'ready'; cart: SharedMealCartProjection | null };

export async function loadTodayCart(
  readHousehold: () => Promise<HouseholdSnapshot>,
  readCart: (
    householdId: string | null,
  ) => Promise<SharedMealCartProjection | null>,
  isCurrent: () => boolean,
): Promise<TodayCartState> {
  let household: HouseholdSnapshot;
  try {
    household = await readHousehold();
  } catch {
    return { status: 'unavailable' };
  }
  const member = household.members.find(
    (person) => person.id === household.currentMembershipId,
  );
  if (!isCurrent() || (household.household && !member))
    return { status: 'unavailable' };
  if (member?.kind === 'dependent' || member?.role === 'child')
    return { status: 'restricted' };
  try {
    const householdId = household.household?.id ?? null;
    const cart = await readCart(householdId);
    if (cart?.viewer.role === 'child') return { status: 'restricted' };
    if (cart && cart.householdId !== householdId)
      return { status: 'unavailable' };
    return { status: 'ready', cart };
  } catch {
    return { status: 'mealError' };
  }
}
