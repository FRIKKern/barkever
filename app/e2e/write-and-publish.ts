export type FixtureDoc = {_id: string; _type: string; [field: string]: unknown}
export type Post = (path: string, body: object) => Promise<Response>
export type Clock = {pause(ms: number): Promise<unknown>; say(line: string): void}
type Written = {results?: {document?: {_rev?: string}}[]}
type Review = {draftRevision?: string; review?: string}

const STOPPED = 'Stopped: nothing in this batch was published. Drafts it already saved are still in Barkpark.'
const LONGEST_WAIT_S = 120
const wall: Clock = {pause: (ms) => new Promise((done) => setTimeout(done, ms)), say: console.log}

export const patient = (post: Post, clock = wall): Post => async (path, body) => {
  for (let waited = 0; ; ) {
    const res = await post(path, body)
    const seconds = Number(res.headers.get('retry-after'))
    if (res.status !== 429 || !(seconds > 0) || waited + seconds > LONGEST_WAIT_S) return res
    await res.body?.cancel()
    clock.say(`Barkpark takes no more writes right now (429). Waiting ${seconds} s, then sending the same request again.`)
    await clock.pause(seconds * 1000)
    waited += seconds
  }
}

async function refusal(res: Response, what: string): Promise<Error> {
  const text = (await res.text()).slice(0, 300)
  if (res.status === 428) return new Error(`Barkpark wants a publish review before it publishes (428). ${STOPPED} ${text}`)
  if (res.status === 409 || res.status === 412) return new Error(`Someone else changed a document while it was being seeded (${res.status}). ${STOPPED} ${text}`)
  if (res.status === 429) return new Error(`Barkpark still takes no more writes (429), or did not say how long to wait. ${STOPPED} ${text}`)
  return new Error(`Barkpark ${what} ${res.status} ${text}`)
}

export async function writeAndPublish(impatient: Post, dataset: string, docs: FixtureDoc[], clock = wall): Promise<void> {
  const post = patient(impatient, clock)
  const mutate = async (mutations: object[]): Promise<Written> => {
    const res = await post(`/v1/data/mutate/${dataset}`, {mutations})
    if (!res.ok) throw await refusal(res, 'mutate')
    return (await res.json()) as Written
  }
  const {results} = await mutate(docs.map((doc) => ({createOrReplace: doc})))
  const saved = docs.map((doc, i) => {
    const rev = results?.[i]?.document?._rev
    if (!rev) throw new Error(`Barkpark did not say which version of ${doc._id} it saved. ${STOPPED}`)
    return {doc, rev}
  })

  const publishes: object[] = []
  for (const [i, {doc: {_id: id, _type: type}, rev}] of saved.entries()) {
    const res = await post(`/v1/data/publish-review/${dataset}`, {id, type})
    const serverHasNoReviews = res.status === 404 && i === 0
    if (serverHasNoReviews) {
      await res.body?.cancel()
      publishes.push(...saved.flatMap(publishOnlyMyVersion))
      break
    }
    if (!res.ok) throw await refusal(res, `publish review of ${id}`)
    const {draftRevision, review} = (await res.json()) as Review
    if (!review) throw new Error(`Barkpark sent no review of ${id}. ${STOPPED}`)
    if (draftRevision !== rev) throw new Error(`Someone else changed ${id} while it was being seeded. ${STOPPED}`)
    publishes.push({publish: {id, type, ifRevisionID: rev, publishApproval: {review, confirm: true}}})
  }
  await mutate(publishes)
}

function publishOnlyMyVersion({doc: {_id: id, _type: type, ...set}, rev}: {doc: FixtureDoc; rev: string}): object[] {
  return [{patch: {id, type, set, ifRevisionID: rev}}, {publish: {id, type}}]
}
