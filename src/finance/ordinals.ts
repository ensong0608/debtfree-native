/** Format a day-of-month integer (1..31) with its English ordinal suffix (e.g. 1st, 2nd, 3rd, 5th, 11th, 21st, 31st). */
export function formatDayOrdinal(day: number): string {
  const n = Math.trunc(day);
  const mod100 = Math.abs(n) % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (Math.abs(n) % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** Format a monthly recurring day as "1st of each month" (or fallback when unset). */
export function formatDueDayOfMonth(day: number | null | undefined, unsetLabel = 'Not set'): string {
  if (day == null || !Number.isInteger(day) || day < 1 || day > 31) return unsetLabel;
  return `${formatDayOrdinal(day)} of each month`;
}

/** Format a monthly due-date summary as "Due: 5th of each month" (or "Due date not set"). */
export function formatDueDateSummary(day: number | null | undefined, unsetLabel = 'Due date not set'): string {
  if (day == null || !Number.isInteger(day) || day < 1 || day > 31) return unsetLabel;
  return `Due: ${formatDayOrdinal(day)} of each month`;
}
