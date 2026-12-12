import type { MoneyTransaction } from '../data/moneySnapshot';

// Sample statement rows for the local onboarding preview.
export const recentSpendingDemo = ['2026-04-30','2026-05-15','2026-06-15','2026-07-15','2026-08-01'].flatMap(date =>
  [['demo-checking','Total Checking','Groceries',82000], ['demo-card','Freedom Unlimited','',556000]].map(([id,name,category,cents]) => ({
    id: date + id, accountId: String(id), accountName: String(name), categoryId: category ? String(category) : null,
    categoryName: String(category), amountCents: Number(cents), date, currencyCode: 'USD', direction: 'outflow',
    merchantName: category ? 'Neighborhood Market' : 'Sample purchases', institutionName: 'Chase',
    pending: false, moneyMeaning: null, reviewState: category ? 'assigned' : 'needs_review',
  } satisfies MoneyTransaction)));
