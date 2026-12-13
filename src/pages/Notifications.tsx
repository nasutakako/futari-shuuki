import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, ChevronLeft } from 'lucide-react';
import { useNotifications } from '../state/notifications';
import { Button, PageHeader } from '../components/ui';
import { formatDateTimeJa } from '../lib/date';

export function NotificationsPage() {
  const { items, markAllRead, clear } = useNotifications();
  const navigate = useNavigate();

  useEffect(() => {
    // 表示したら既読にする
    const t = window.setTimeout(markAllRead, 600);
    return () => window.clearTimeout(t);
  }, [markAllRead]);

  return (
    <main className="page">
      <PageHeader
        title="お知らせ"
        right={
          <button type="button" className="icon-btn" aria-label="戻る" onClick={() => navigate(-1)}>
            <ChevronLeft aria-hidden />
          </button>
        }
      />
      {items.length === 0 ? (
        <div className="stack center muted" style={{ alignItems: 'center', padding: '40px 0' }}>
          <Bell size={32} aria-hidden />
          <span>お知らせはありません</span>
        </div>
      ) : (
        <div className="stack">
          <div className="list">
            {items.map((n) => (
              <div key={n.id} className="list-item" style={{ alignItems: 'flex-start' }}>
                <span className="grow">
                  <span style={{ fontWeight: n.read ? 400 : 600 }}>{n.title}</span>
                  <span className="desc">{n.body}</span>
                  <span className="desc faint">{formatDateTimeJa(n.at)}</span>
                </span>
              </div>
            ))}
          </div>
          <Button variant="ghost" small onClick={clear}>
            すべて削除
          </Button>
        </div>
      )}
    </main>
  );
}
