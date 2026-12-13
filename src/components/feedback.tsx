/** 操作結果のフィードバック（トースト）と、アプリ全体の状態バナー */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Bell, CloudOff, X } from 'lucide-react';
import { useNotifications } from '../state/notifications';
import { setBackgroundErrorHandler } from '../data/firestoreRepository';

interface Message {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

interface FeedbackValue {
  show(text: string, kind?: 'info' | 'error'): void;
}

const Ctx = createContext<FeedbackValue | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<Message | null>(null);
  const show = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setMsg({ id: Date.now(), text, kind });
  }, []);

  useEffect(() => {
    setBackgroundErrorHandler((e) => show(e.message, 'error'));
  }, [show]);

  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(null), msg.kind === 'error' ? 6000 : 2500);
    return () => window.clearTimeout(t);
  }, [msg]);

  const value = useMemo(() => ({ show }), [show]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {msg ? (
        <div className={`toast ${msg.kind === 'error' ? 'error' : ''}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
          <span>{msg.text}</span>
          <button type="button" aria-label="閉じる" onClick={() => setMsg(null)}>
            <X size={16} />
          </button>
        </div>
      ) : null}
    </Ctx.Provider>
  );
}

export function useFeedback(): FeedbackValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFeedback must be used within FeedbackProvider');
  return v;
}

/** アプリ内通知のトースト */
export function NotificationToast() {
  const { toast, dismissToast } = useNotifications();
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(dismissToast, 5000);
    return () => window.clearTimeout(t);
  }, [toast, dismissToast]);
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      <Bell size={18} aria-hidden />
      <div>
        <div style={{ fontWeight: 600 }}>{toast.title}</div>
        <div className="small" style={{ opacity: 0.85 }}>
          {toast.body}
        </div>
      </div>
      <button type="button" aria-label="閉じる" onClick={dismissToast}>
        <X size={16} />
      </button>
    </div>
  );
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="banner banner-warn" role="status" style={{ marginBottom: 12 }}>
      <CloudOff aria-hidden />
      <div>オフラインです。記録は端末に保存され、接続が戻ると同期されます。共有の設定変更はオンライン時のみ行えます。</div>
    </div>
  );
}
