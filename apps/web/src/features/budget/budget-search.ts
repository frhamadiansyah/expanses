/** `?month=2026-10`, read only when it is a month, and `?tab=plan` for the Plan tab; anything else opens on Spending, this month. */
export const budgetSearch = (search: Record<string, unknown>): { month?: string; tab?: 'plan' } => ({
  ...(typeof search.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month) ? { month: search.month } : {}),
  ...(search.tab === 'plan' ? { tab: 'plan' as const } : {}),
});
