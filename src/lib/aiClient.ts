/**
 * AI 分析（接し方のヒント）のクライアント
 * - 送信サーバー（Cloudflare Workers）経由で取得。Anthropic の API キーはサーバー側のみ
 * - 記録内容はブラウザから直接送らない（サーバーが共有中の項目だけを読み出して分析）
 */
import { getFirebase, isPushConfigured, pushConfig } from '../config/firebase';
import { today } from './date';

export const aiConfigured = isPushConfigured;

export interface Advice {
  summary: string;
  tips: string[];
}
export type InsightResponse =
  | { status: 'ok'; audience: 'self' | 'partner'; date: string; advice: Advice }
  | { status: 'disabled' | 'unavailable' | 'nodata' | 'noshare' | 'error' };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const user = getFirebase().auth.currentUser;
  if (!user) throw new Error('ログインが必要です。');
  const token = await user.getIdToken();
  let res: Response;
  try {
    res = await fetch(`${pushConfig.apiUrl}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new AiError('通信エラー');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
    throw new AiError(`${res.status} ${body.detail ?? body.error ?? ''}`.trim());
  }
  return (await res.json()) as T;
}

/** 失敗時。code は原因の切り分け用（例: 500 firestore get 403） */
export class AiError extends Error {
  constructor(public code: string) {
    super(`AI分析サーバーに接続できませんでした（${code}）。時間をおいて再度お試しください。`);
  }
}

const cache = new Map<string, InsightResponse>();

export async function fetchInsight(uid: string): Promise<InsightResponse> {
  const key = `${uid}:${today()}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const r = await call<InsightResponse>('/ai/insight');
  if (r.status === 'ok' || r.status === 'disabled' || r.status === 'noshare') cache.set(key, r);
  return r;
}

export function clearInsightCache() {
  cache.clear();
}

export interface AiConsent {
  enabled: boolean;
  /** メモも AI に使う */
  memo: boolean;
  available: boolean;
}

export function getAiConsent(): Promise<AiConsent> {
  return call('/ai/consent');
}

export async function setAiConsent(enabled: boolean, memo = false): Promise<void> {
  await call('/ai/consent', { method: 'POST', body: JSON.stringify({ enabled, memo }) });
  clearInsightCache();
}
