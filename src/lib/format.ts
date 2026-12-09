const TIMEZONE = (import.meta.env?.VITE_DISPLAY_TIMEZONE as string | undefined) || 'Asia/Manila';

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '\u2014';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '\u2014';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function relativeExpiry(value: string | null | undefined): string {
  if (!value) return '\u2014';
  const ms = new Date(value).getTime() - Date.now();
  if (Number.isNaN(ms)) return '\u2014';
  if (ms <= 0) return 'Expired';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `${hours} hour${hours === 1 ? '' : 's'} left`;
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  return `${minutes} minute${minutes === 1 ? '' : 's'} left`;
}
