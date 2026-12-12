import {createFileRoute} from '@tanstack/react-router'
import {listen} from '../../server/sync'

export const Route = createFileRoute('/api/listen')({
  server: {handlers: {GET: ({request}) => {
    const params = new URL(request.url).searchParams
    return listen(params.get('since'), params.get('replica'), request.signal)
  }}},
})
