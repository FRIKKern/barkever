export type FixtureDoc = {_id: string; _type: string; [field: string]: unknown}
export type Post = (path: string, body: object, signal: AbortSignal) => Promise<Response>
export type Answer = {status: number; ok: boolean; text: string}
export type Send = (path: string, body: object) => Promise<Answer>
export type Clock = {now(): number; pause(ms: number): Promise<unknown>; deadline(ms: number): AbortSignal; say(line: string): void}
type Written = {results?: {document?: {_rev?: string}}[]}
type Review = {draftRevision?: string; review?: string}

export const SEED_CAP_MS = 3 * 60_000
export const IN_TEST_CAP_MS = 20_000
const REQUEST_CAP_MS = 60_000
const MOST_TRIES = 10
const STOPPED = 'Stopped: nothing in this batch was published. Drafts it already saved are still in Barkpark.'
const wall: Clock = {
  now: () => performance.now(),
  pause: (ms) => new Promise((done) => setTimeout(done, ms)),
  deadline: (ms) => AbortSignal.timeout(ms),
  say: console.log,
}
const inSeconds = (ms: number) => `${Math.ceil(ms / 1000)} s`

export function oneJob(post: Post, capMs: number, clock = wall): Send {
  const until = clock.now() + capMs
  const timeLeft = () => until - clock.now()
  const outOfTime = `the whole job may take ${inSeconds(capMs)}, and that time is up`
  const stop = (why: string) => new Error(`Seeding stopped: ${why}. ${STOPPED}`)

  async function once(path: string, body: object): Promise<Answer & {retryAfter: string | null}> {
    const limit = Math.min(REQUEST_CAP_MS, Math.floor(timeLeft()))
    if (limit < 1) throw stop(outOfTime)
    const signal = clock.deadline(limit)
    try {
      const res = await post(path, body, signal)
      return {status: res.status, ok: res.ok, text: await res.text(), retryAfter: res.headers.get('retry-after')}
    } catch (e) {
      if (!signal.aborted) throw e
      throw new Error(`Seeding stopped: Barkpark did not answer within ${inSeconds(limit)}. It may still have carried out the request, so the request is not sent again.`)
    }
  }

  return async (path, body) => {
    for (let tries = 1; ; tries++) {
      const {retryAfter, ...answer} = await once(path, body)
      if (answer.status !== 429) return answer
      if (!retryAfter || !/^[1-9]\d*$/.test(retryAfter)) throw stop('Barkpark takes no more writes right now (429) and did not say how many seconds to wait')
      if (tries === MOST_TRIES) throw stop(`Barkpark answered 429 to the same request ${tries} times`)
      const wait = Number(retryAfter) * 1000
      if (wait >= timeLeft()) throw stop(`Barkpark asks for ${retryAfter} s of waiting (429), but ${outOfTime.replace('that time is up', 'less than that is left')}`)
      clock.say(`Barkpark takes no more writes right now (429). Waiting ${retryAfter} s, then sending the same request again.`)
      await clock.pause(wait)
    }
  }
}

function refusal(res: Answer, what: string): Error {
  const text = res.text.slice(0, 300)
  if (res.status === 428) return new Error(`Barkpark wants a publish review before it publishes (428). ${STOPPED} ${text}`)
  if (res.status === 409 || res.status === 412) return new Error(`Someone else changed a document while it was being seeded (${res.status}). ${STOPPED} ${text}`)
  return new Error(`Barkpark ${what} ${res.status} ${text}`)
}

export async function writeAndPublish(send: Send, dataset: string, docs: FixtureDoc[]): Promise<void> {
  const mutate = async (mutations: object[]): Promise<Written> => {
    const res = await send(`/v1/data/mutate/${dataset}`, {mutations})
    if (!res.ok) throw refusal(res, 'mutate')
    return JSON.parse(res.text) as Written
  }
  const {results} = await mutate(docs.map((doc) => ({createOrReplace: doc})))
  const saved = docs.map((doc, i) => {
    const rev = results?.[i]?.document?._rev
    if (!rev) throw new Error(`Barkpark did not say which version of ${doc._id} it saved. ${STOPPED}`)
    return {doc, rev}
  })

  const publishes: object[] = []
  for (const [i, {doc: {_id: id, _type: type}, rev}] of saved.entries()) {
    const res = await send(`/v1/data/publish-review/${dataset}`, {id, type})
    const serverHasNoReviews = res.status === 404 && i === 0
    if (serverHasNoReviews) {
      publishes.push(...saved.flatMap(publishOnlyMyVersion))
      break
    }
    if (!res.ok) throw refusal(res, `publish review of ${id}`)
    const {draftRevision, review} = JSON.parse(res.text) as Review
    if (!review) throw new Error(`Barkpark sent no review of ${id}. ${STOPPED}`)
    if (draftRevision !== rev) throw new Error(`Someone else changed ${id} while it was being seeded. ${STOPPED}`)
    publishes.push({publish: {id, type, ifRevisionID: rev, publishApproval: {review, confirm: true}}})
  }
  await mutate(publishes)
}

function publishOnlyMyVersion({doc: {_id: id, _type: type}, rev}: {doc: FixtureDoc; rev: string}): object[] {
  return [{patch: {id, type, set: {}, ifRevisionID: rev}}, {publish: {id, type}}]
}
