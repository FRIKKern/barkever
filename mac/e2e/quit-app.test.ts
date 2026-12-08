import assert from 'node:assert/strict'
import {ChildProcess} from 'node:child_process'
import {getEventListeners} from 'node:events'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {quitApp} from './quit-app.ts'

class Inspector extends EventTarget {
  readyState: WebSocket['readyState'] = WebSocket.CONNECTING
  sent: string[] = []
  closeCalls = 0

  open() {
    this.readyState = WebSocket.OPEN
    this.dispatchEvent(new Event('open'))
  }

  send(message: string) {
    this.sent.push(message)
  }

  close() {
    this.closeCalls++
    this.readyState = WebSocket.CLOSED
  }
}

for (const phase of ['handshake', 'quit reply']) {
  test(`an inspector error without close during the ${phase} reaches the child exit before the deadline`, async (t) => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const schedule = t.mock.method(globalThis, 'setTimeout')
    const cancel = t.mock.method(globalThis, 'clearTimeout')
    const rejections: unknown[] = []
    const onRejection = (error: unknown) => rejections.push(error)
    process.on('unhandledRejection', onRejection)

    const child = new ChildProcess()
    const socket = new Inspector()
    const quitting = quitApp(child, socket)
    const settled = quitting.catch(() => {})
    try {
      if (phase === 'quit reply') {
        socket.open()
        await setImmediate()
        assert.equal(socket.sent.length, 1)
        assert.match(socket.sent[0]!, /app\.quit\(\)/)
        assert.equal(getEventListeners(socket, 'message').length, 1)
      }

      socket.dispatchEvent(new Event('error'))
      await setImmediate()
      assert.equal(child.listenerCount('exit'), 1, 'waits for the child exit before the clock advances')
      assert.equal(socket.closeCalls, 1)
      if (phase === 'handshake') assert.deepEqual(socket.sent, [])

      child.emit('exit', 0, null)
      await quitting
      await setImmediate()
      assert.deepEqual(rejections, [])
      assert.deepEqual(child.eventNames(), [])
      for (const name of ['open', 'message', 'close', 'error']) {
        assert.deepEqual(getEventListeners(socket, name), [])
      }
      assert.equal(schedule.mock.callCount(), 1)
      assert.equal(schedule.mock.calls[0]?.arguments[1], 6_000)
      assert.equal(cancel.mock.callCount(), 1)
      assert.equal(cancel.mock.calls[0]?.arguments[0], schedule.mock.calls[0]?.result)
    } finally {
      t.mock.timers.tick(6_000)
      await settled
      process.off('unhandledRejection', onRejection)
    }
  })
}
