import { Notification, type NotificationConstructorOptions } from 'electron';

/**
 * Native notification integration.
 *
 * Shows Windows desktop notifications via Electron's Notification. Content is
 * minimized: sensitive message bodies stay in the app; notifications carry a
 * title and a short body only.
 */
export function showNotification(title: string, body: string): void {
  if (!Notification.isSupported()) return;

  const options: NotificationConstructorOptions = {
    title,
    body,
    silent: false,
  };
  const notification = new Notification(options);
  notification.on('click', () => {
    // Focus is handled by the window manager; no navigation to untrusted URLs.
    notification.close();
  });
  notification.show();
}

/** Whether the platform supports native notifications. */
export function notificationsSupported(): boolean {
  return Notification.isSupported();
}
