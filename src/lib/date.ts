/**
 * 日付ユーティリティ。
 * 生理記録は「その人の暦日」が重要なため、タイムゾーンに依存しない
 * 'YYYY-MM-DD' 文字列（ISODate）で扱い、差分計算は UTC 基準で行う。
 */
export type ISODate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string') return false;
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function toUTC(date: ISODate): number {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error('Invalid date format');
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fromUTC(ms: number): ISODate {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 端末のローカル日付での今日 */
export function today(now: Date = new Date()): ISODate {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromUTC(toUTC(date) + days * DAY_MS);
}

/** b - a の日数（a が b より前なら正） */
export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(b) - toUTC(a)) / DAY_MS);
}

export function compareDate(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isBetween(date: ISODate, start: ISODate, end: ISODate): boolean {
  return date >= start && date <= end;
}

export function weekday(date: ISODate): number {
  return new Date(toUTC(date)).getUTCDay();
}

export function parts(date: ISODate): { year: number; month: number; day: number } {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error('Invalid date format');
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function makeDate(year: number, month1: number, day: number): ISODate {
  return `${year}-${pad(month1)}-${pad(day)}`;
}

const WEEK_JA = ['日', '月', '火', '水', '木', '金', '土'];

export function formatJa(date: ISODate, withWeekday = true): string {
  const { month, day } = parts(date);
  return withWeekday ? `${month}月${day}日(${WEEK_JA[weekday(date)]})` : `${month}月${day}日`;
}

export function formatJaFull(date: ISODate): string {
  const { year, month, day } = parts(date);
  return `${year}年${month}月${day}日(${WEEK_JA[weekday(date)]})`;
}

export function formatDateTimeJa(ms: number | null | undefined): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const WEEKDAYS_JA = WEEK_JA;
