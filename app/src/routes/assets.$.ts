import {createFileRoute} from '@tanstack/react-router'
import {refusal} from '../server/cache-policy'

export const Route = createFileRoute('/assets/$')({
  server: {handlers: {GET: () => refusal('not found', 404)}},
})
