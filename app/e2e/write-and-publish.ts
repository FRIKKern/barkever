export type FixtureDoc = {_id: string; _type: string; [field: string]: unknown}
type Post = (path: string, body: object) => Promise<Response>
type Written = {results?: {document?: {_rev?: string}}[]}
type Review = {draftRevision?: string; review?: string}

const STOPPED = 'Stopped: nothing in this batch was published. Drafts it already saved are still in Barkpark.'

async function refusal(res: Response, what: string): Promise<Error> {
  const text = (await res.text()).slice(0, 300)
  if (res.status === 428) return new Error(`Barkpark wants a publish review before it publishes (428). ${STOPPED} ${text}`)
  if (res.status === 409 || res.status === 412) return new Error(`Someone else changed a document while it was being seeded (${res.status}). ${STOPPED} ${text}`)
  return new Error(`Barkpark ${what} ${res.status} ${text}`)
}

export async function writeAndPublish(post: Post, dataset: string, docs: FixtureDoc[]): Promise<void> {
  const mutate = async (mutations: object[]): Promise<Written> => {
    const res = await post(`/v1/data/mutate/${dataset}`, {mutations})
    if (!res.ok) throw await refusal(res, 'mutate')
    return (await res.json()) as Written
  }
  const written = await mutate(docs.map((doc) => ({createOrReplace: doc})))

  const publishes: object[] = []
  for (const [i, {_id: id, _type: type}] of docs.entries()) {
    const res = await post(`/v1/data/publish-review/${dataset}`, {id, type})
    const serverHasNoReviews = res.status === 404 && i === 0
    if (serverHasNoReviews) {
      await res.body?.cancel()
      publishes.push(...docs.map((doc) => ({publish: {id: doc._id, type: doc._type}})))
      break
    }
    if (!res.ok) throw await refusal(res, `publish review of ${id}`)
    const {draftRevision, review} = (await res.json()) as Review
    const mine = written.results?.[i]?.document?._rev
    if (!mine || !review) throw new Error(`Barkpark did not say which version of ${id} it saved or reviewed. ${STOPPED}`)
    if (draftRevision !== mine) throw new Error(`Someone else changed ${id} while it was being seeded. ${STOPPED}`)
    publishes.push({publish: {id, type, ifRevisionID: mine, publishApproval: {review, confirm: true}}})
  }
  await mutate(publishes)
}
