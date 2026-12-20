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
  /** 豆知識・用語（一般的な情報。診断ではない） */
  learn: LearnItem[];
}

export interface LearnItem {
  term: string;
  desc: string;
}

export const PHASES: Record<Phase, PhaseInfo> = {
  menstrual: {
    label: '生理期',
    tendency: '腹痛やだるさ、眠気を感じやすい時期といわれます。',
    hint: '体を冷やさない工夫や、家事の分担などでさりげなく負担を減らせると助かるかもしれません。',
    learn: [
      { term: '月経（げっけい）', desc: '子宮の内側の膜（子宮内膜）がはがれ、血液と一緒に体の外へ出ること。一般的に3〜7日続きます。' },
      { term: 'プロスタグランジン', desc: '子宮を縮めて経血を外に出す物質。多く出ると、腹痛や腰痛、頭痛の原因になるといわれます。' },
      { term: '月経困難症', desc: '日常生活に支障が出るほどの強い生理痛のこと。痛み止めが効きにくい・年々ひどくなる場合は、婦人科で相談できます。' },
      { term: '温めるとラクになる理由', desc: 'お腹や腰を温めると血流がよくなり、子宮の収縮による痛みがやわらぐことがあります。' },
    ],
  },
  follicular: {
    label: '卵胞期',
    tendency: '体調が比較的安定しやすい時期といわれます。',
    hint: 'いつも通りで大丈夫。予定を一緒に立てるのにも向いている時期です。',
    learn: [
      { term: 'エストロゲン（卵胞ホルモン）', desc: '生理のあとに増えていくホルモン。肌や髪の調子、気分を整える働きがあるといわれます。' },
      { term: '卵胞（らんぽう）', desc: '卵子を育てる小さな袋。この時期にひとつが大きく育ち、排卵に向かいます。' },
      { term: '周期の長さの違い', desc: '生理から排卵までの日数は人によって差があり、周期の長さの違いはおもにこの時期で生まれます。' },
    ],
  },
  ovulatory: {
    label: '排卵期（推定）',
    tendency: '人によっては下腹部の違和感やむくみを感じることがあります。',
    hint: '体調の変化に気づいたら、無理に詮索せず声をかけてみましょう。',
    learn: [
      { term: '排卵', desc: '育った卵子が卵巣から出ること。次の生理のおよそ14日前に起こるとされます。' },
      { term: '排卵痛', desc: '排卵のころに下腹部がチクチク・ズーンと痛むこと。多くは1〜2日でおさまります。' },
      { term: '基礎体温', desc: '朝起きてすぐ、体を動かす前に測る体温。排卵のあとは0.3〜0.5℃ほど上がる人が多いです。' },
    ],
  },
  luteal: {
    label: '黄体期',
    tendency: 'むくみや眠気、食欲の変化を感じる人もいる時期です。',
    hint: '疲れやすそうなときは、ゆっくり休める時間をつくってみましょう。',
    learn: [
      { term: 'プロゲステロン（黄体ホルモン）', desc: '排卵のあとに増えるホルモン。体温を上げ、むくみ・眠気・食欲の変化に関わるといわれます。' },
      { term: '黄体期', desc: '排卵から次の生理までの期間。長さは比較的一定で、14日前後とされます。' },
      { term: 'むくみやすい理由', desc: 'この時期は体が水分をため込みやすくなります。塩分を控えめにすると楽になることがあります。' },
    ],
  },
  premenstrual: {
    label: '生理前',
    tendency: '気分の浮き沈みや体のだるさを感じやすい人もいる時期です。',
    hint: '気分の変化は本人の意思とは関係ないことも。否定せず話を聞く姿勢が助けになります。',
    learn: [
      { term: 'PMS（月経前症候群）', desc: '生理の3〜10日前ごろから起こる心と体の不調。イライラ・落ち込み・頭痛・胸の張りなど。生理が始まるとおさまっていくのが特徴です。' },
      { term: 'PMSは「気のせい」ではない', desc: 'ホルモンの変化が関係すると考えられていて、本人の性格や気合いの問題ではありません。' },
      { term: 'PMDD（月経前不快気分障害）', desc: 'PMSの中でも、気分の落ち込みやイライラが特に強く、生活に支障が出るもの。婦人科や心療内科で相談できます。' },
      { term: '治療の選択肢', desc: 'PMSや生理痛には、低用量ピルや漢方薬などが使われることがあります。使うかどうかは医師と相談して決めます。' },
    ],
  },
  late: {
    label: '予定日超過',
    tendency: '周期は体調やストレスなどで前後することがあります。',
    hint: '予定日はあくまで目安です。本人に焦りを感じさせないよう気をつけましょう。',
    learn: [
      { term: '周期のゆらぎ', desc: '生理周期は25〜38日が一般的な範囲とされ、ストレス・睡眠不足・体重の変化などで数日ずれることはよくあります。' },
      { term: '無月経', desc: '3か月以上生理が来ない状態。続く場合は婦人科で相談できます。' },
    ],
  },
  unknown: {
    label: '記録待ち',
    tendency: '生理開始日を記録すると、周期の目安が表示されます。',
    hint: '記録が増えるほど、周期の目安が分かりやすくなります。',
    learn: [
      { term: '月経周期', desc: '生理が始まった日から、次の生理が始まる前日までの日数。一般的に25〜38日とされます。' },
    ],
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

/** 今日の豆知識（日ごとに順番に切り替える） */
export function learnOfDay(phase: Phase, cycleDay: number | null): LearnItem {
  const list = PHASES[phase].learn;
  return list[((cycleDay ?? 1) - 1 + list.length) % list.length];
}
