/**
 * Replaceable persistence boundary for refresh credentials.
 * The desktop adapter uses Tauri + Windows DPAPI; a future web client should
 * use server-managed HttpOnly cookies and must not persist bearer tokens here.
 */
export function createSessionStore(adapter) {
  if (!adapter || typeof adapter.read !== 'function'
    || typeof adapter.write !== 'function' || typeof adapter.clear !== 'function') {
    throw new TypeError('Session store requires read/write/clear adapters');
  }
  return Object.freeze({
    read: () => adapter.read(),
    write: (token) => adapter.write(token),
    clear: () => adapter.clear(),
  });
}
