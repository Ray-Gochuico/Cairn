const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function importDateError(cell: string, wrongShape = 'Use YYYY-MM-DD format.'): string | null {
  if (!ISO_DATE_RE.test(cell)) return wrongShape;
  const day = new Date(`${cell}T00:00:00Z`);
  const exists = !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === cell;
  return exists ? null : 'Not a valid calendar date';
}
