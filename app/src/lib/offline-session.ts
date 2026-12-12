export const offlineSession = {
  cookie: 'bk_offline_session',
  header: 'x-barkever-offline-session',
  probe: '/api/offline-session',
  localCopy: 'barkever-local-copy',
  cachePrefix: 'barkever-shell-',
} as const
