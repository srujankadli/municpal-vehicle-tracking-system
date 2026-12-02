/**
 * Frontend Billing Calendar & Period Utilities
 * 
 * Provides timezone-aware (Asia/Kolkata, UTC+05:30) billing period calculations
 * conforming to municipal monthly billing standards (YYYY-MM).
 */

export const MUNICIPAL_TIMEZONE = 'Asia/Kolkata';

export interface BillingPeriodDates {
  billingPeriod: string; // YYYY-MM e.g. '2026-10'
  periodStart: string;   // YYYY-MM-DD e.g. '2026-10-01'
  periodEnd: string;     // YYYY-MM-DD e.g. '2026-10-31'
  dueDate: string;       // YYYY-MM-DD e.g. '2026-11-15'
  periodLabel: string;   // e.g. 'October 2026'
  year: number;
  month: number;
}

/**
 * Returns current billing period (YYYY-MM) in Asia/Kolkata timezone
 */
export function getCurrentBillingPeriod(refDate: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: MUNICIPAL_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
    });
    return formatter.format(refDate);
  } catch {
    // Fallback if environment lacks Intl timezone support
    const year = refDate.getFullYear();
    const month = String(refDate.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }
}

/**
 * Validates YYYY-MM format
 */
export function isValidBillingPeriod(period: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
}

/**
 * Derives start date, end date, and due date for a monthly billing period
 */
export function getBillingPeriodDates(billingPeriod: string): BillingPeriodDates {
  if (!isValidBillingPeriod(billingPeriod)) {
    return {
      billingPeriod,
      periodStart: '',
      periodEnd: '',
      dueDate: '',
      periodLabel: billingPeriod,
      year: 2026,
      month: 10,
    };
  }

  const [yearStr, monthStr] = billingPeriod.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);

  const lastDay = new Date(year, month, 0).getDate();

  const periodStart = `${yearStr}-${monthStr}-01`;
  const periodEnd = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;

  const nextMonthYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const dueDate = `${nextMonthYear}-${String(nextMonth).padStart(2, '0')}-15`;

  const dateForLabel = new Date(year, month - 1, 1);
  const periodLabel = dateForLabel.toLocaleString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  return {
    billingPeriod,
    periodStart,
    periodEnd,
    dueDate,
    periodLabel,
    year,
    month,
  };
}

/**
 * Returns adjacent previous and next monthly billing periods
 */
export function getAdjacentBillingPeriods(billingPeriod: string): {
  previousPeriod: string;
  nextPeriod: string;
} {
  if (!isValidBillingPeriod(billingPeriod)) {
    return { previousPeriod: '', nextPeriod: '' };
  }

  const [yearStr, monthStr] = billingPeriod.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const previousPeriod = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextPeriod = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;

  return { previousPeriod, nextPeriod };
}

/**
 * Generates a list of recent billing periods (default last 12 months)
 */
export function getRecentBillingPeriods(count: number = 12, refDate: Date = new Date()): BillingPeriodDates[] {
  const currentPeriod = getCurrentBillingPeriod(refDate);
  const periods: BillingPeriodDates[] = [];
  let cur = currentPeriod;

  for (let i = 0; i < count; i++) {
    periods.push(getBillingPeriodDates(cur));
    cur = getAdjacentBillingPeriods(cur).previousPeriod;
  }

  return periods;
}
