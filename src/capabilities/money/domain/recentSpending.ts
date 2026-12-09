import type { MoneyTransaction } from '../data/moneySnapshot';
import { isPostedOutflow } from './transactionCounting';

type Row = Pick<MoneyTransaction, 'id' | 'accountId' | 'accountName' | 'categoryId' | 'categoryName' | 'amountCents' | 'date' | 'currencyCode' | 'direction' | 'pending' | 'moneyMeaning' | 'reviewState' | 'providerCategoryDetailed' | 'allocations'>;
export type RecentSpending = {
  amountCents: number; currency: string; monthly: boolean; start: string; end: string; accountCount: number;
  observation?: { category: string; amountCents: number; ids: string[]; accountName?: string };
};

export function recentSpending(rows: Row[], accountIds: string[], today: string): RecentSpending | null {
  const currentMonth = today.slice(0, 7) + '-01';
  const boundary = new Date(currentMonth + 'T12:00:00Z');
  boundary.setUTCMonth(boundary.getUTCMonth() - 3);
  const start = boundary.toISOString().slice(0, 10);
  const linked = new Set(accountIds);
  const seen = new Set<string>();
  const history = rows.filter(row => {
    if (!row.accountId || !linked.has(row.accountId) || row.pending || row.date > today || seen.has(row.id)
      || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return false;
    seen.add(row.id);
    return true;
  });
  const spending = history.filter(row => row.reviewState !== 'not_counted' && Number.isSafeInteger(row.amountCents)
    && row.amountCents > 0 && (isPostedOutflow(row) || (row.direction === 'inflow' && row.moneyMeaning === 'category_credit')));
  const recent = spending.filter(row => row.date >= start);
  const active = new Set(recent.map(row => row.accountId));
  const older = new Set(history.filter(row => row.date <= start).map(row => row.accountId));
  const newer = new Set(history.filter(row => row.date >= currentMonth).map(row => row.accountId));
  const period = recent.filter(row => row.date < currentMonth);
  const monthly = period.length > 0 && [...active].every(id => older.has(id) && newer.has(id));
  const included = monthly ? period : recent;
  if (!included.length || new Set(included.map(row => row.currencyCode)).size !== 1) return null;
  const net = (entries: Row[]) => entries.reduce((sum, row) => sum + (row.direction === 'outflow' ? row.amountCents : -row.amountCents), 0);
  const dates = included.map(row => row.date).sort();
  const result: RecentSpending = {
    amountCents: Math.round(net(included) / (monthly ? 3 : 1)), currency: included[0].currencyCode, monthly,
    start: monthly ? start : dates[0], end: monthly ? new Date(Date.parse(currentMonth + 'T00:00:00Z') - 86400000).toISOString().slice(0,10) : dates[dates.length - 1],
    accountCount: new Set(included.map(row => row.accountId)).size,
  };
  if (!monthly) return result;
  const categories = new Map<string, Row[]>();
  for (const row of included) {
    if (row.reviewState !== 'assigned') continue;
    const parts = row.allocations?.length ? row.allocations : [row];
    for (const part of parts) {
      if (!part.categoryId) continue;
      const group = categories.get(part.categoryId) ?? [];
      group.push({ ...row, categoryName: part.categoryName, amountCents: part.amountCents });
      categories.set(part.categoryId, group);
    }
  }
  const best = [...categories.values()].filter(group => net(group) > 0
    && new Set(group.filter(row => row.direction === 'outflow').map(row => row.date.slice(0,7))).size === 3)
    .sort((a,b) => net(b) - net(a) || a[0].categoryName.localeCompare(b[0].categoryName))[0];
  if (best) result.observation = {
    category: best[0].categoryName, amountCents: Math.round(net(best) / 3), ids: best.map(row => row.id),
    accountName: new Set(best.map(row => row.accountId)).size === 1 ? best[0].accountName : undefined,
  };
  return result;
}
