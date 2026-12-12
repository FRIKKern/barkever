import {createFileRoute} from '@tanstack/react-router'
import {checkOfflineSession} from '../../server/session'

export const Route = createFileRoute('/api/offline-session')({
  server: {handlers: {GET: checkOfflineSession}},
})
