/**
 * 周期の段階ごとの一般的な傾向と、パートナー向けのヒント。
 * あくまで一般論であり、本人の実際の記録を優先して表示する。
 */
import type { Phase } from './cycle';
import type { DailyLog } from '../data/types';
import { SYMPTOMS, MOODS } from './symptoms';

export interface PhaseInfo {
  label: string;
  /** 一般的な傾向（断定しない表現） */
  tendency: string;
  /** パートナーへのヒント */
  hint: string;
}

export const PHASES: Record<Phase, PhaseInfo> = {
  menstrual: {
    label: '生理期',
    tendency: '腹痛やだるさ、眠気を感じやすい時期といわれます。',
    hint: '体を冷やさない工夫や、家事の分担などでさりげなく負担を減らせると助かるかもしれません。',
  },
  follicular: {
    label: '卵胞期',
    tendency: '体調が比較的安定しやすい時期といわれます。',
    hint: 'いつも通りで大丈夫。予定を一緒に立てるのにも向いている時期です。',
  },
  ovulatory: {
    label: '排卵期（推定）',
    tendency: '人によっては下腹部の違和感やむくみを感じることがあります。',
    hint: '体調の変化に気づいたら、無理に詮索せず声をかけてみましょう。',
  },
  luteal: {
    label: '黄体期',
    tendency: 'むくみや眠気、食欲の変化を感じる人もいる時期です。',
    hint: '疲れやすそうなときは、ゆっくり休める時間をつくってみましょう。',
  },
  premenstrual: {
    label: '生理前',
    tendency: '気分の浮き沈みや体のだるさを感じやすい人もいる時期です。',
    hint: '気分の変化は本人の意思とは関係ないことも。否定せず話を聞く姿勢が助けになります。',
  },
  late: {
    label: '予定日超過',
    tendency: '周期は体調やストレスなどで前後することがあります。',
    hint: '予定日はあくまで目安です。本人に焦りを感じさせないよう気をつけましょう。',
  },
  unknown: {
    label: '記録待ち',
    tendency: '生理開始日を記録すると、周期の目安が表示されます。',
    hint: '記録が増えるほど、周期の目安が分かりやすくなります。',
  },
};

/**
 * 実際の体調記録に基づくヒント。周期の一般論より優先して表示する。
 */
export function hintsFromLog(log: DailyLog | null | undefined): string[] {
  if (!log) return [];
  const hints: string[] = [];
  const s = log.symptoms ?? {};
  const strong = SYMPTOMS.filter((d) => (s[d.key] ?? 0) >= 2);
  const any = SYMPTOMS.filter((d) => (s[d.key] ?? 0) >= 1);

  if ((s.cramps ?? 0) >= 1 || (s.backache ?? 0) >= 1) {
    hints.push('痛みの記録があります。温かい飲み物やブランケットを用意するなど、体を温める気づかいが助けになるかもしれません。');
  }
  if ((s.headache ?? 0) >= 1) {
    hints.push('頭痛の記録があります。静かに過ごせる環境をつくってみましょう。');
  }
  if ((s.sleepy ?? 0) >= 1 || (s.fatigue ?? 0) >= 1) {
    hints.push('眠気やだるさの記録があります。予定を詰め込まず、休める時間をつくれると良さそうです。');
  }
  const moods = log.moods ?? [];
  const negative = MOODS.filter((m) => m.negative && moods.includes(m.key));
  if (negative.length) {
    hints.push('気分の変化が記録されています。アドバイスより、まずは話を聞く姿勢が助けになることが多いです。');
  }
  if (!hints.length && strong.length === 0 && any.length === 0 && moods.includes('good')) {
    hints.push('今日は「良い」気分の記録があります。');
  }
  return hints;
}
