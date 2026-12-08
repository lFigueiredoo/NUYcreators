import { rankingTimeZone } from '@/features/workspace/domain/ranking';

export const DAILY_UPLOAD_SOURCE = 'daily_web_upload';
export const DAILY_ROW_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

export type DailyActivity = {
  id: string;
  name: string;
  platform: string;
  format: string;
  points: number;
  dailyLimit: number;
  active: boolean;
  rules: string;
  submittedToday: number | null;
};

/** The business day used by both the limit check and moderation reports. */
export function brasiliaDate(value: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: rankingTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
}

export function dailyActivitySlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
}
