import {useEffect, useState, type ReactNode} from 'react'
import {flushSync} from 'react-dom'
import {hear, heardRegion} from './heard'
import {outOfRoom, type Made} from './made'

export type Making = 'note' | 'today'
type Failure = {what: Making; full: boolean; retry: () => void; from: Element | null; n?: number}

const WHAT: Record<Making, string> = {note: 'Couldn’t make a new note', today: 'Couldn’t open today’s note'}

export const failText = ({what, full}: {what: Making; full: boolean}) => (full ? `${WHAT[what]}: this device is out of storage. Free some space, then try again.` : `${WHAT[what]} on this device.`)

const focusable = (el: Element | null | undefined): el is HTMLElement => el instanceof HTMLElement && el.isConnected && el.checkVisibility()

export function useMaking(elsewhere: () => void): {made: (what: Making) => Made; notice: ReactNode} {
  const [fail, setFail] = useState<Failure>()
  useEffect(() => void heardRegion(), [])
  const made = (what: Making): Made => ({
    // A try that started before the failure on screen does not clear it: that failure is still true.
    done: (n) => setFail((f) => (f?.what === what && !(n !== undefined && f.n !== undefined && f.n > n) ? undefined : f)),
    fail: (e, retry, n) => {
      console.warn(`${what}: could not be made`, e)
      const full = outOfRoom(e)
      setFail((f) => ({what, full, retry, from: f?.from ?? document.activeElement, n}))
      hear(failText({what, full}))
    },
  })
  const dismiss = () => {
    const from = fail?.from
    flushSync(() => setFail(undefined))
    if (document.activeElement && document.activeElement !== document.body) return
    if (focusable(from)) from.focus()
    else elsewhere()
  }
  return {made, notice: fail && <MakeFailed fail={fail} onClose={dismiss} />}
}

function MakeFailed({fail, onClose}: {fail: Failure; onClose: () => void}) {
  return (
    <div className="make-failed" data-testid="make-failed" onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose())}>
      <span className="t">{failText(fail)}</span>
      <button className="btn" onClick={fail.retry} data-testid="make-retry">
        Try again
      </button>
      <button className="btn" onClick={onClose} data-testid="make-dismiss">
        Dismiss
      </button>
    </div>
  )
}
