import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react'
import {Icon} from './icons'
import {BrowserSignIn, type Browser} from './BrowserSignIn'

type Answer = {ok: true} | {ok: false; mfa: boolean; message: string; retry?: boolean}
type Send = (d: {data: {email: string; password: string; code?: string}}) => Promise<Answer>

/** The call itself failed: Barkever's own server did not answer. Same words as BrowserSignIn. */
export const LOST: Answer = {ok: false, mfa: false, retry: true, message: 'Barkever lost its own connection. Try again.'}

export const ENDED = 'Your sign-in has ended. Sign in again.'

export const UNSAVED = 'You have changes on this device that aren’t saved to Barkpark yet. Sign in with the same account to save them.'
export const UNSURE = 'Barkever couldn’t check whether this device has changes that aren’t saved to Barkpark yet. If it does, sign in with the same account to save them.'

const Brand = () => (
  <div className="brand">
    <Icon name="brand" />
    Barkever
  </div>
)

export function SignInCard({send, onIn, browser, ended, unsaved}: {send: Send; onIn: () => void; browser?: Browser; ended?: boolean; unsaved?: () => Promise<boolean | null>}) {
  const [ready, setReady] = useState(false)
  const note = ended ? ENDED : undefined
  const [withEmail, setWithEmail] = useState(!browser)
  const [left, setLeft] = useState<boolean | null>(false)

  useEffect(() => setReady(true), [])
  useEffect(() => {
    setLeft(false)
    if (!unsaved) return
    let here = true
    unsaved().then(
      (known) => here && setLeft(known),
      () => here && setLeft(null),
    )
    return () => {
      here = false
    }
  }, [ended, unsaved])

  const owed = left !== false && (
    <p className="sign-note" role="status" data-testid="sign-in-unsaved">
      {left ? UNSAVED : UNSURE}
    </p>
  )

  if (browser && !withEmail)
    return (
      <div className="sign-card">
        <Brand />
        <BrowserSignIn browser={browser} onIn={onIn} onEmail={() => setWithEmail(true)} ready={ready} note={note} owed={owed} />
      </div>
    )
  return <EmailSignIn send={send} onIn={onIn} ready={ready} note={note} owed={owed} onBack={browser && (() => setWithEmail(false))} />
}

function EmailSignIn({send, onIn, ready, note, owed, onBack}: {send: Send; onIn: () => void; ready: boolean; note?: string; owed?: ReactNode; onBack?: () => void}) {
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
      {note && !error && !busy && !mfa && (
        <p className="sign-note" role="status">
          {note}
        </p>
      )}
      {owed}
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
