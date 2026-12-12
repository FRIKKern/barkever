import {createFileRoute} from '@tanstack/react-router'
import {firstSyncQuery} from '../lib/first-sync'
import {libraryQuery, prefsQuery} from '../lib/library'
import {leaveNote, parseSearch} from '../lib/scope'
import {Shell} from '../ui/Shell'

export const Route = createFileRoute('/')({
  ssr: false,
  validateSearch: parseSearch,
  search: {middlewares: [leaveNote]},
  loader: ({context}) => Promise.all([context.queryClient.ensureQueryData(libraryQuery), context.queryClient.ensureQueryData(prefsQuery), context.queryClient.ensureQueryData(firstSyncQuery)]),
  component: Home,
})

function Home() {
  return <Shell s={Route.useSearch()} />
}
