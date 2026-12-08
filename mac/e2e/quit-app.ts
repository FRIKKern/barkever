import type {ChildProcess} from 'node:child_process'
import {once} from 'node:events'

type InspectorSocket = EventTarget & Pick<WebSocket, 'readyState' | 'send' | 'close'>

export async function quitApp(child: ChildProcess, socket: InspectorSocket) {
  const deadline = new AbortController()
  const {signal} = deadline
  const timer = setTimeout(() => deadline.abort(new DOMException('Electron shutdown timed out', 'TimeoutError')), 6_000).unref()
  try {
    try {
      const disconnected = [once(socket, 'close', {signal}), once(socket, 'error', {signal})]
      const [connection] = await Promise.race([once(socket, 'open', {signal}), ...disconnected])
      if (connection.type === 'open' && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({id: 1, method: 'Runtime.evaluate', params: {expression: "require('electron').app.quit()", includeCommandLineAPI: true}}))
        await Promise.race([once(socket, 'message', {signal}), ...disconnected])
      }
    } finally {
      socket.close()
    }
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit', {signal})
  } finally {
    clearTimeout(timer)
    deadline.abort()
  }
}
