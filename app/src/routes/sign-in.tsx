import {createFileRoute, redirect} from '@tanstack/react-router'
import {browserSignInOffered, cancelInBrowserFn, meQuery, pollInBrowserFn, signInEndedFn, signInFn, startInBrowserFn} from '../lib/session'
import {returnPath} from '../lib/return-path'
import {unsavedHere} from '../lib/unsaved-here'
import {SignInCard} from '../ui/SignInCard'
import type {Browser} from '../ui/BrowserSignIn'

const browser: Browser = {
  start: () => startInBrowserFn(),
  poll: (flow) => pollInBrowserFn({data: flow}),
  cancel: (flow) => cancelInBrowserFn({data: flow}),
  open: (url) => void window.open(url, '_blank', 'noopener'),
}

export const Route = createFileRoute('/sign-in')({
  validateSearch: (s: Record<string, unknown>) => ({redirect: returnPath(s.redirect)}),
  beforeLoad: async ({context, search}) => {
    if (await context.queryClient.ensureQueryData(meQuery)) throw redirect({href: search.redirect})
  },
  loader: async () => {
    const [offered, ended] = await Promise.all([browserSignInOffered(), signInEndedFn()])
    return {offered, ended}
  },
  head: () => ({meta: [{title: 'Sign in · Barkever'}]}),
  component: SignIn,
})

function SignIn() {
  const {redirect} = Route.useSearch()
  const {offered, ended} = Route.useLoaderData()
  return (
    <main className="sign-in">
      <SignInCard send={signInFn} onIn={() => location.assign(redirect)} browser={offered ? browser : undefined} ended={ended} unsaved={unsavedHere} />
    </main>
  )
}
