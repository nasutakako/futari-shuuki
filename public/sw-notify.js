/* プッシュ通知の受信と、通知タップ時の処理
 * 通知本文は送信サーバー側でプライバシー設定に従って作成済み（プライバシーモードでは汎用文言のみ）。
 */
self.addEventListener('push', (event) => {
  let data = { title: 'ふたり周期', body: '新しいお知らせがあります', tag: 'futari' };
  try {
    if (event.data) {
      const d = event.data.json();
      if (typeof d.title === 'string' && typeof d.body === 'string') {
        data = { title: d.title.slice(0, 100), body: d.body.slice(0, 200), tag: typeof d.tag === 'string' ? d.tag.slice(0, 40) : 'futari' };
      }
    }
  } catch (e) {
    // 不正なペイロードは汎用文言で表示する
  }
  const base = self.registration.scope;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: base + 'icons/icon-192.png',
      badge: base + 'icons/badge-72.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(scope) && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(scope);
    }),
  );
});
