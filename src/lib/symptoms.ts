/** 記録項目の定義（UI と検証ロジックで共通利用） */

export const SYMPTOMS = [
  { key: 'cramps', label: '腹痛' },
  { key: 'headache', label: '頭痛' },
  { key: 'backache', label: '腰痛' },
  { key: 'sleepy', label: '眠気' },
  { key: 'fatigue', label: '倦怠感' },
] as const;
export type SymptomKey = (typeof SYMPTOMS)[number]['key'];
/** 0: なし 1: 軽い 2: つらい */
export type SymptomLevel = 0 | 1 | 2;
export const SYMPTOM_LEVEL_LABEL = ['なし', '軽い', 'つらい'] as const;

export const FLOWS = [
  { key: 'spotting', label: 'ごく少量' },
  { key: 'light', label: '少なめ' },
  { key: 'medium', label: '普通' },
  { key: 'heavy', label: '多め' },
] as const;
export type FlowKey = (typeof FLOWS)[number]['key'];

export const MOODS = [
  { key: 'good', label: '良い', negative: false },
  { key: 'calm', label: '穏やか', negative: false },
  { key: 'irritable', label: 'イライラ', negative: true },
  { key: 'down', label: '落ち込み', negative: true },
  { key: 'anxious', label: '不安', negative: true },
  { key: 'sensitive', label: '涙もろい', negative: true },
] as const;
export type MoodKey = (typeof MOODS)[number]['key'];
export const MAX_MOODS = 3;

export const APPETITES = [
  { key: 'low', label: '少ない' },
  { key: 'normal', label: '普通' },
  { key: 'high', label: '多い' },
] as const;
export type AppetiteKey = (typeof APPETITES)[number]['key'];

export const MEMO_MAX = 500;

export const SYMPTOM_KEYS = SYMPTOMS.map((s) => s.key) as SymptomKey[];
export const FLOW_KEYS = FLOWS.map((s) => s.key) as FlowKey[];
export const MOOD_KEYS = MOODS.map((s) => s.key) as MoodKey[];
export const APPETITE_KEYS = APPETITES.map((s) => s.key) as AppetiteKey[];

export function labelOf<T extends { key: string; label: string }>(list: readonly T[], key: string | null | undefined): string {
  return list.find((x) => x.key === key)?.label ?? '';
}
