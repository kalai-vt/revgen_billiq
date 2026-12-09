/** Display helpers for the Batch & Expiry module. Dates arrive as ISO calendar dates
 * ("2027-03-31") with no time zone, so they are formatted as local dates — never through
 * `new Date("2027-03-31")`, which reads them as UTC midnight and can show the day before. */

export function formatExpiryDate(iso: string | null | undefined): string {
  if (!iso) return 'No expiry';
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/** "in 12 days", "today", "3 days ago". */
export function describeDaysLeft(daysLeft: number | null | undefined): string {
  if (daysLeft === null || daysLeft === undefined) return '';
  if (daysLeft === 0) return 'today';
  if (daysLeft > 0) return `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
  const ago = -daysLeft;
  return `${ago} day${ago === 1 ? '' : 's'} ago`;
}
