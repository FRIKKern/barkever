import {useEffect, useRef, useState, type FormEvent} from 'react'
import {Icon} from './icons'
import {BrowserSignIn, type Browser} from './BrowserSignIn'

type Answer = {ok: true} | {ok: false; mfa: boolean; message: string; retry?: boolean}
type Send = (d: {data: {email: string; password: string; code?: string}}) => Promise<Answer>

/** The call itself failed: Barkever's own server did not answer. Same words as BrowserSignIn. */
export const LOST: Answer = {ok: false, mfa: false, retry: true, message: 'Barkever lost its own connection. Try again.'}

const Brand = () => (
  <div className="brand">
    <Icon name="brand" />
    Barkever
  </div>
)

export function SignInCard({send, onIn, browser}: {send: Send; onIn: () => void; browser?: Browser}) {
  const [ready, setReady] = useState(false)
  const [withEmail, setWithEmail] = useState(!browser)

  useEffect(() => setReady(true), [])

  if (browser && !withEmail)
    return (
      <div className="sign-card">
        <Brand />
        <BrowserSignIn browser={browser} onIn={onIn} onEmail={() => setWithEmail(true)} ready={ready} />
      </div>
    )
  return <EmailSignIn send={send} onIn={onIn} ready={ready} onBack={browser && (() => setWithEmail(false))} />
}

function EmailSignIn({send, onIn, ready, onBack}: {send: Send; onIn: () => void; ready: boolean; onBack?: () => void}) {
  const [busy, setBusy] = useState(false)
  const attempting = useRef(false)
  const [mfa, setMfa] = useState(false)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (attempting.current) return
    attempting.current = true
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    const res = await send({data: {email: String(form.get('email')), password, code: mfa ? String(form.get('code')) : undefined}}).catch(() => LOST)
    if (res.ok) return onIn()
    attempting.current = false
    setBusy(false)
    setError(res.message)
    if (res.retry) return
    setMfa(res.mfa)
    if (!res.mfa) setPassword('')
  }

  return (
    <form className="sign-card" method="post" onSubmit={submit}>
      <Brand />
      <h1>Sign in</h1>
      <p className="muted">With your Barkpark account.</p>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required autoFocus />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {mfa && (
        <label>
          Code
          <input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus />
        </label>
      )}
      {error && (
        <p className="sign-error" role="alert">
          {error}
        </p>
      )}
      <button className="sign-go" disabled={!ready} aria-disabled={busy || undefined}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {onBack && (
        <button type="button" className="sign-link" onClick={onBack}>
          Back
        </button>
      )}
    </form>
  )
}
