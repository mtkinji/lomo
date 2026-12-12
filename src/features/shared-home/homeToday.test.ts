import type { HouseholdSnapshot } from '../household/data/household';
import {
  loadTodayCart,
  rankTodayMeals,
  selectTodayTasks,
  selectStarredTask,
} from './homeTodayModel';
import type { SharedMealCartCandidate } from '../../capabilities/meal-planning/domain/sharedMealCart';

function candidate(
  id: string,
  lifecycle: SharedMealCartCandidate['lifecycle'],
  position: number,
) {
  return {
    id,
    title: id,
    lifecycle,
    position,
    requiresHardPassReview: false,
    missingItemCount: null,
  };
}

it('leads with a ready meal in plan order without promoting a disputed meal', () => {
  const rows = [
    candidate('idea', 'idea', 0),
    candidate('shop', 'sent', 1),
    candidate('beans', 'ready', 4),
    candidate('rice', 'ready', 3),
    { ...candidate('disputed', 'ready', 1), requiresHardPassReview: true },
  ];
  expect(rankTodayMeals(rows)[0]?.id).toBe('rice');
  expect(rankTodayMeals([rows[4]])).toEqual([]);
  expect(rows[0].id).toBe('idea');
});

it('includes open work due or scheduled locally today, with timed commitments first', () => {
  const day = '2026-12-12';
  const due = {
    id: 'due',
    title: 'Return book',
    status: 'planned' as const,
    scheduledDate: day,
  };
  const at = (hour: number) => new Date(2026, 11, 12, hour).toISOString();
  expect(
    selectTodayTasks(
      [
        due,
        { ...due, id: 'finished', status: 'done' },
        { ...due, id: 'skipped', status: 'skipped' },
        { ...due, id: 'tomorrow', scheduledDate: '2026-12-13' },
        { ...due, id: 'later', scheduledDate: undefined, scheduledAt: at(15) },
        { ...due, id: 'meeting', scheduledAt: at(9) },
      ],
      day,
    ).map((row) => row.id),
  ).toEqual(['meeting', 'later', 'due']);
});

it('never opens the meal cart after a cancelled household read or for an unverified or child member', async () => {
  const household = {
    household: { id: 'h' },
    currentMembershipId: 'm',
    members: [],
  } as unknown as HouseholdSnapshot;
  const readCart = jest.fn().mockResolvedValue(null);
  for (const members of [[], [{ id: 'm', role: 'child', kind: 'dependent' }]]) {
    await expect(
      loadTodayCart(
        async () => ({ ...household, members }) as HouseholdSnapshot,
        readCart,
        () => true,
      ),
    ).resolves.toMatchObject({
      status: members.length ? 'restricted' : 'unavailable',
    });
  }
  await loadTodayCart(
    async () => ({ ...household, household: null }),
    readCart,
    () => false,
  );
  expect(readCart).not.toHaveBeenCalled();
});

it('keeps an unavailable meal source distinct from a verified empty meal plan', async () => {
  const personal = async () =>
    ({ household: null, members: [] }) as unknown as HouseholdSnapshot;
  const failed = await loadTodayCart(
    personal,
    async () => {
      throw Error('offline');
    },
    () => true,
  );
  expect(failed.status).toBe('mealError');
  expect(
    await loadTodayCart(
      personal,
      async () => null,
      () => true,
    ),
  ).toEqual({ status: 'ready', cart: null });
});

it('resurfaces a starred to-do on a quiet day without pulling future or waiting work forward', () => {
  const now = new Date(2026, 11, 12, 13);
  const star = {
    id: 'star',
    goalId: null,
    title: 'Call the school',
    status: 'planned',
    priority: 1 as const,
  };
  const other = [
    { ...star, id: 'future', scheduledDate: '2026-12-13' },
    {
      ...star,
      id: 'booked',
      scheduledAt: new Date(2026, 11, 13, 9).toISOString(),
    },
    { ...star, id: 'done', status: 'done' },
    { ...star, id: 'waiting', priorityState: 'waiting' as const },
    { ...star, id: 'ordinary', priority: undefined },
  ];
  expect(selectStarredTask(other, [], now)).toBeNull();
  expect(selectStarredTask([...other, star], [], now)?.id).toBe('star');
});

it('lets the cook compare meals with the shortest known remaining shopping list first', () => {
  const unknown = candidate('unknown', 'sent', 0);
  const three = { ...candidate('three', 'sent', 1), missingItemCount: 3 };
  const one = { ...candidate('one', 'sent', 2), missingItemCount: 1 };
  expect(rankTodayMeals([unknown, three, one]).map((meal) => meal.id)).toEqual([
    'one',
    'three',
    'unknown',
  ]);
});
