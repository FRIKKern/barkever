import {useEffect, useRef, useState, type ReactNode} from 'react'
import type {Why} from '../server/browser-sign-in'
import type {BrowserStep, Started} from '../server/session'

export type Browser = {
  start(): Promise<Started>
  poll(flow: string): Promise<BrowserStep>
  cancel(flow: string): Promise<BrowserStep>
  open(url: string): void
}

type Step =
  | {view: 'choose'; why?: Why; message?: string; accountPage?: string; busy?: boolean}
  | {view: 'waiting'; flow: string; code: string; url: string; every: number; offline: boolean}
  | {view: 'in'; email: string}

const SHOW_SIGNED_IN_MS = 1200
const LOCAL_SERVER_DOWN = {state: 'stopped', why: 'offline', message: 'Barkever lost its own connection. Try again.'} as const

export function BrowserSignIn({browser, onIn, onEmail, ready, note, owed}: {browser: Browser; onIn: () => void; onEmail: () => void; ready: boolean; note?: string; owed?: ReactNode}) {
  const [step, setStep] = useState<Step>({view: 'choose', message: note})
  const waitingFor = useRef<string | undefined>(undefined)
  const here = useRef(false)
  waitingFor.current = step.view === 'waiting' ? step.flow : undefined

  function show(next: BrowserStep | Started, current?: Extract<Step, {view: 'waiting'}>) {
    if (next.state === 'stopped') return setStep({view: 'choose', why: next.why, message: next.message, accountPage: next.accountPage})
    if (next.state === 'signed-in') return setStep({view: 'in', email: next.email})
    if (next.state === 'started') return setStep({view: 'waiting', flow: next.flow, code: next.code, url: next.url, every: next.every, offline: false})
    if (current) setStep({...current, every: next.every, offline: next.offline})
  }

  async function begin() {
    setStep({view: 'choose', busy: true})
    const started = await browser.start().catch(() => LOCAL_SERVER_DOWN)
    if (!here.current) {
      if (started.state === 'started') void browser.cancel(started.flow).catch(() => undefined)
      return
    }
    show(started)
    if (started.state === 'started') browser.open(started.url)
  }

  async function stop() {
    if (step.view !== 'waiting') return
    show(await browser.cancel(step.flow).catch(() => ({state: 'stopped', why: 'cancelled', message: 'Sign-in cancelled.'}) as const))
  }

  useEffect(() => {
    if (step.view !== 'waiting') return
    let live = true
    const timer = setTimeout(async () => {
      const next = await browser.poll(step.flow).catch(() => ({state: 'waiting', every: step.every, offline: true}) as const)
      if (live) show(next, step)
    }, step.every * 1000)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [step])

  useEffect(() => {
    if (step.view !== 'in') return
    const timer = setTimeout(onIn, SHOW_SIGNED_IN_MS)
    return () => clearTimeout(timer)
  }, [step])

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      if (waitingFor.current) void browser.cancel(waitingFor.current).catch(() => undefined)
    }
  }, [])

  if (step.view === 'in')
    return (
      <>
        <h1>Signed in</h1>
        <p className="sign-done" role="status">
          Signed in as <strong>{step.email}</strong>
        </p>
      </>
    )

  if (step.view === 'waiting')
    return (
      <>
        <h1>Approve in your browser</h1>
        <p className="muted">Barkpark opened in your browser. Check that it shows this code, then approve.</p>
        {owed}
        <output className="sign-code" aria-label="Your code">
          {step.code}
        </output>
        <p className="sign-wait" role="status">
          <span className="sign-spin" aria-hidden="true" />
          {step.offline ? 'Can’t reach Barkpark right now. Still trying…' : 'Waiting for you to approve…'}
        </p>
        <div className="sign-row">
          <button type="button" className="sign-link" onClick={() => browser.open(step.url)}>
            Open the browser again
          </button>
          <button type="button" className="sign-quiet" onClick={() => void stop()}>
            Cancel
          </button>
        </div>
      </>
    )

  const retry = step.why && step.why !== 'cancelled'
  const {accountPage} = step
  return (
    <>
      <h1>Sign in</h1>
      {!accountPage && <p className="muted">With your Barkpark account. Your browser opens so you can approve.</p>}
      {step.message && (
        <p className={retry ? 'sign-error' : 'sign-note'} role={retry ? 'alert' : 'status'}>
          {step.message}
        </p>
      )}
      {accountPage && <p className="sign-hint">To use another account, log out of Barkpark in your browser first. Then sign in again.</p>}
      {owed}
      <button type="button" className="sign-go" disabled={!ready || step.busy} onClick={() => void begin()}>
        {step.busy ? 'Opening your browser…' : accountPage ? 'Sign in again' : retry ? 'Try again' : 'Sign in with Barkpark'}
      </button>
      {accountPage && (
        <button type="button" className="sign-link" onClick={() => browser.open(accountPage)}>
          Open Barkpark in your browser
        </button>
      )}
      <button type="button" className="sign-link" disabled={!ready} onClick={onEmail}>
        Use email and password
      </button>
    </>
  )
}
