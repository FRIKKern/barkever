import {createServer, type ServerResponse} from 'node:http'
import {once} from 'node:events'
import {barkpark} from '../../src/chaos/server.ts'
import type {Frame} from '../../src/sync/stream.ts'

type Canvas = {script: string; styles: string[]}

export async function blindFixture() {
  const editor = 'https://guerrilla.barkpark.cloud'
  const fetchAsset = async (path: string) => {
    const response = await fetch(editor + path, {signal: AbortSignal.timeout(15_000)})
    if (!response.ok) throw new Error(`editor fixture ${path}: HTTP ${response.status}`)
    return response
  }
  const canvas = await (await fetchAsset('/v1/embed/canvas')).json() as Canvas
  const assets = new Map(await Promise.all([canvas.script, ...canvas.styles].map(async (path) => {
    const response = await fetchAsset(path)
    return [path, {bytes: Buffer.from(await response.arrayBuffer()), type: response.headers.get('content-type')!}] as const
  })))

  const streams = new Set<ServerResponse>()
  const send = (res: ServerResponse, f: Frame) => res.write(`id: ${f.eventId}\nevent: mutation\ndata: ${JSON.stringify(f)}\n\n`)
  const ref = (_ref: string) => ({_type: 'reference', _ref})
  const body = (value: string) => ({blocks: [{id: 'p1', type: 'paragraph', content: [{type: 'text', value}]}]})
  const reset = () => barkpark({_id: 'edited', _type: 'note', title: 'Base title', body: body('Base words'), notebook: ref('inbox'), tags: [], links: []}, (f) => streams.forEach((r) => send(r, f)))
  let state = reset()
  const notebooks = ['inbox', 'home', 'work'].map((_id) => ({_id, _type: 'notebook', _rev: 'r0', name: _id}))
  const other = {_id: 'other', _type: 'note', _rev: 'r0', title: 'Other note', notebook: ref('inbox')}
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, 'http://127.0.0.1')
      const p = url.pathname
      const reply = (value: object, status = 200) => {
        res.writeHead(status, {'content-type': 'application/json'})
        res.end(JSON.stringify(value))
      }
      const asset = assets.get(p)
      if (asset) {
        res.writeHead(200, {'content-type': asset.type})
        return res.end(asset.bytes)
      }
      if (p === '/v1/embed/canvas') return reply(canvas)
      if (p === '/v1/auth/me') return reply({user: {email: 'j10@example.invalid'}})
      if (p.includes('/v1/prefs/')) return reply({value: {v: 1, ids: []}})
      if (p.includes('/v1/data/query/')) {
        const ids = url.searchParams.get('filter[_id][in]')?.split(',')
        const documents = (p.endsWith('/note') ? [state.doc, other] : notebooks).filter((n) => !ids || ids.includes(n._id))
        return reply({result: {documents, hasMore: false, total: documents.length}})
      }
      if (p.includes('/v1/data/listen/')) {
        res.writeHead(200, {'content-type': 'text/event-stream', 'cache-control': 'no-cache'})
        res.write('event: welcome\ndata: {}\n\n')
        const since = req.headers['last-event-id']
        if (since) for (const f of state.events) if (f.eventId > Number(since)) send(res, f)
        streams.add(res)
        res.on('close', () => streams.delete(res))
        return
      }
      if (p.includes('/v1/data/mutate/')) {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk)
        const {mutations} = JSON.parse(Buffer.concat(chunks).toString())
        const result = state.mutate(mutations, 'app')
        return reply({results: result.docs.map((document) => ({document})), error: {code: result.error}}, result.status)
      }
      reply({error: {code: 'fixture_not_found'}}, 404)
    } catch (error) {
      console.error(error)
      res.destroy()
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const {port} = server.address() as {port: number}
  return {
    url: `http://127.0.0.1:${port}`,
    reset() {
      state = reset()
      return state
    },
    close() {
      for (const stream of streams) stream.end()
      server.closeAllConnections()
      return new Promise<void>((done) => server.close(() => done()))
    },
    body,
    ref,
  }
}
