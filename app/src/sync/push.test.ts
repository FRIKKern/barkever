import '../chaos/hooks.ts'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {baseFor, reconcile} from '../replica/merge.ts'
import {board} from '../lib/board.ts'
import {blockText, type Block} from '../lib/model.ts'
import {toNote} from '../lib/note-docs.ts'
import {shelve} from '../lib/notebooks.ts'
import type {NoteDoc} from '../replica/note.ts'
import type {Pushed, ServerDoc} from '../server/sync.ts'
import type {Entry} from '../replica/db.ts'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer, asked, signInElsewhere} from '../chaos/fake-remote.ts'

const {mutationFor, push, remember} = await import('./push.ts')
const {deleteNote, editTitle, tick} = await import('../replica/local.ts')

const AT = '2026-10-29T12:00:00.000Z'
const p = (id: string, text: string): Block => ({id, type: 'paragraph', content: [{type: 'text', value: text}]})
const note = (rev: string, title: string, blocks: Block[], by?: string): NoteDoc => ({_id: 'n1', _type: 'note', _rev: rev, title, tags: [], links: [], body: {blocks}, by})
const sent = (m: object | null) => JSON.stringify(m)

test('the device-only _typed list never reaches Barkpark, on create or on patch', () => {
  const typed = {...note('r1', 'Plan', []), _typed: ['3.abc.def']}
  const create = mutationFor({id: 'n1', base: null, v: 1, at: 0}, typed)
  const patch = mutationFor({id: 'n1', base: note('r1', 'Old', []), v: 1, at: 0}, typed)
  assert.ok(sent(create).includes('"Plan"') && sent(patch).includes('"Plan"'))
  for (const m of [create, patch]) assert.ok(!sent(m).includes('_typed'), sent(m))
})

test('retrying one unchanged note keeps the push that landed, so a block deleted after it stays deleted', () => {
  const s1 = note('r1', 'T', [p('a', 'one'), p('n', 'new')], 'dev-me')
  const s2 = note('r1', 'T', [p('a', 'one')], 'dev-me')
  let pushes = remember([], s1)
  for (let i = 0; i < 8; i++) pushes = remember(pushes, s2)
  assert.deepEqual(pushes, [s1, s2])
  const r3 = note('r3', 'T2', [p('a', 'one'), p('n', 'new')], 'B')
  assert.deepEqual(reconcile(baseFor(note('r1', 'T', [p('a', 'one')]), pushes, r3), s2, r3, AT, 'dev-me')?.body?.blocks.map(blockText), ['one'])
})

test('sent holds the last 8 distinct pushes: a 9th distinct one drops the oldest, a repeat at the cap drops nothing', () => {
  const v = (i: number) => note('r1', `T${i}`, [p('a', String(i))], 'dev-me')
  let pushes: NoteDoc[] = []
  for (let i = 1; i <= 8; i++) pushes = remember(pushes, v(i))
  assert.deepEqual(remember(pushes, v(8)), pushes)
  assert.deepEqual(remember(pushes, v(1)), pushes)
  assert.deepEqual(remember(pushes, v(9)).map((x) => x.title), ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9'])
})

test('a note Barkpark refuses as too large to index keeps its text and its outbox entry, and a retry of the same text adds nothing to sent', async () => {
  const d = newDevice('dev-me')
  use(d)
  const big = note('r1', 'Storm', [p('a', 'every version kept')])
  d.stores.notes.set('n1', big)
  d.stores.outbox.set('n1', {id: 'n1', base: note('r1', 'Storm', [p('a', 'before')]), v: 1, at: 0})
  answer({mutate: async () => ({status: 422, docs: [], error: 'searchable_text_too_large'}), docs: async () => [], manifest: async () => ({note: [], notebook: []})})
  const wait = await push()
  const entry = d.stores.outbox.get('n1') as {failed: {n: number; why: string; retryAt: number}; sent?: NoteDoc[]}
  assert.deepEqual([entry.failed.n, entry.failed.why, entry.sent?.length], [1, '422 searchable_text_too_large', 1])
  assert.ok(wait! > 0)
  d.stores.outbox.set('n1', {...entry, failed: {...entry.failed, retryAt: 0}})
  await push()
  const again = d.stores.outbox.get('n1') as typeof entry
  assert.deepEqual([again.failed.n, again.sent?.length], [2, 1])
  assert.deepEqual((d.stores.notes.get('n1') as NoteDoc).body?.blocks.map(blockText), ['every version kept'])
})

test('a note deleted after a create whose reply was lost is deleted on Barkpark too, fenced on the rev it found there', async () => {
  const d = newDevice('dev-me')
  use(d)
  d.stores.notes.set('n1', {_id: 'n1', _type: 'note', title: 'Made offline', tags: [], links: [], body: {blocks: [p('a', 'secret plan')]}})
  d.stores.outbox.set('n1', {id: 'n1', base: null, v: 1, at: 0})
  const seen: unknown[] = []
  let stored: NoteDoc | undefined
  const remote = (mutate: (ms: unknown[]) => Promise<{status: number; docs: null[]}>) => answer({mutate, docs: async () => (stored ? [stored as never] : []), manifest: async () => ({note: [], notebook: []})})
  remote(async (ms) => {
    seen.push(...ms)
    stored = {...(ms[0] as {create: NoteDoc}).create, _rev: 'r1'}
    throw new Error('reply lost after Barkpark stored the create')
  })
  await assert.rejects(push())
  assert.ok(sent(seen).includes('"create"'))
  await deleteNote('n1')
  seen.length = 0
  remote(async (ms) => {
    seen.push(...ms)
    return {status: 200, docs: ms.map(() => null)}
  })
  await push()
  assert.ok(sent(seen).includes('"delete"') && sent(seen).includes('"ifRevisionID":"r1"'), `no fenced delete reached Barkpark: ${sent(seen)}`)
  assert.equal(d.stores.outbox.size, 0)
})

test('a field the note no longer has is unset at Barkpark, not left behind', () => {
  const base = {...note('r1', 'T', []), notebook: {_type: 'reference', _ref: 'nb1'}}
  const m = mutationFor({id: 'n1', base, v: 1, at: 0}, note('r1', 'T', [], 'dev-me')) as {patch: {set: object; unset?: string[]}}
  assert.deepEqual([m.patch.unset, 'notebook' in m.patch.set], [['notebook'], false])
  assert.ok(!('unset' in (mutationFor({id: 'n1', base, v: 1, at: 0}, {...base, title: 'U'}) as {patch: object}).patch))
  assert.equal(mutationFor({id: 'n1', base, v: 1, at: 0}, base), null)
})

test('after a push whose reply was lost, going back to the base value still pushes, so a push that landed cannot keep its value', () => {
  const base = note('r1', 'T0 B1', [])
  const lost = note('r1', 'A1', [], 'dev-me')
  const m = mutationFor({id: 'n1', base, v: 2, at: 0, sent: [lost]}, note('r1', 'T0 B1', [], 'dev-me')) as {patch: {set: {title?: string}; ifRevisionID: string}}
  assert.deepEqual([m.patch.set.title, m.patch.ifRevisionID], ['T0 B1', 'r1'])
})

test('two pushes whose replies were lost, the last one back to the base: the field still pushes, because the first may have landed', () => {
  const base = note('r1', 'T0 B1', [])
  const [first, back] = [note('r1', 'A1', [], 'dev-me'), note('r1', 'T0 B1', [], 'dev-me')]
  const m = mutationFor({id: 'n1', base, v: 3, at: 0, sent: [first, back]}, note('r1', 'T0 B1', [], 'dev-me')) as {patch: {set: {title?: string}}}
  assert.equal(m.patch.set.title, 'T0 B1')
})

function pending(ids: string[], typed: Block[] = []) {
  const d = newDevice('dev-me')
  use(d)
  for (const _id of ids) {
    const base = {...note('r1', 'Old', []), _id}
    d.stores.notes.set(_id, {...base, title: 'Queued', body: {blocks: typed}})
    d.stores.outbox.set(_id, {id: _id, base, v: 1, at: 0})
  }
  return d
}

const written = (_id: string, _rev = 'r2'): ServerDoc => ({_id, _rev, _type: 'note', title: 'Queued'})
const quiet = {docs: async () => [], manifest: async () => ({note: [], notebook: []})}

for (const stale of [false, true]) {
  test(stale ? 'a stale batch refetches and retries a legacy checklist tick and a healthy write' : 'a write reply acknowledges a legacy checklist tick and a healthy write together', async () => {
    const d = newDevice('dev-me')
    use(d)
    const item = {text: 'Check the tide', checked: false, children: {legacy: 'keep'}}
    const otherItems = [
      'Plain item', '[Draft checklist', '[null,{"type":"strong","children":"old"}]',
      ' [{"type":"strong","children":[{"type":"text","value":"Bold"}]},null]',
      ' [{"type":"strong","children":[{"type":"text","value":42}]}] ',
    ]
    const checklist = {id: 'l1', type: 'list', task: true, items: [item, ...otherItems]}
    const untouchedBody: ServerDoc['body'] = {blocks: [
      {id: 'p1', type: 'paragraph', content: [{type: 'text', value: 42}]},
      {id: 'l2', type: 'list', items: [[{type: 'strong', children: [{type: 'text', value: -2.5}]}]]},
    ]}
    const healthy = {...written('n1', 'r1'), title: 'Old', tags: [], links: [], body: untouchedBody}
    const legacy = {...written('n2', 'r1'), title: 'Checklist', tags: [], links: [], body: {blocks: [checklist]}}
    for (const doc of [healthy, legacy]) {
      d.stores.notes.set(doc._id, doc)
      d.stores.rows.set(doc._id, {id: doc._id, rev: doc._rev})
    }
    const {box} = board([toNote(legacy as unknown as NoteDoc)], shelve([]), () => undefined).columns[0].cards[0].tasks[0]
    await editTitle(healthy._id, healthy.title, 'Queued')
    await tick(legacy._id, box)
    const tickedBody = {blocks: [{...checklist, items: [{...item, checked: true}, ...otherItems]}]}

    const remote = stale ? [{...healthy, _rev: 'r2', tags: ['harbor']}, {...legacy, _rev: 'r2', title: 'Remote title'}] : [healthy, legacy]
    const rev = stale ? 'r3' : 'r2'
    const batches: string[][] = []
    let reads = 0
    answer({...quiet, docs: async (type, ids) => {
      assert.deepEqual([type, ids], ['note', ['n1', 'n2']])
      reads++
      return remote
    }, mutate: async (ms) => {
      const patches = ms.map((m) => (m as {patch: {id: string; ifRevisionID: string; set: Record<string, ServerDoc[string]>}}).patch)
      assert.deepEqual(patches.map((patch) => patch.id), ['n1', 'n2'])
      assert.equal(patches[0].set.title, 'Queued')
      assert.equal('body' in patches[0].set, false)
      assert.deepEqual(patches[1].set.body, tickedBody)
      batches.push(patches.map((patch) => patch.ifRevisionID))
      if (stale && batches.length === 1) return {status: 409, docs: []}
      return {status: 200, docs: remote.map((doc, i) => ({...doc, ...patches[i].set, _rev: rev}))}
    }})

    assert.equal(await push(), undefined)
    assert.equal(reads, stale ? 1 : 0)
    assert.deepEqual(batches, stale ? [['r1', 'r1'], ['r2', 'r2']] : [['r1', 'r1']])
    assert.equal(d.stores.outbox.size, 0)
    assert.deepEqual(d.stores.rows.get('n1'), {id: 'n1', rev})
    assert.deepEqual(d.stores.rows.get('n2'), {id: 'n2', rev})
    assert.deepEqual(toNote(d.stores.notes.get('n1') as NoteDoc).tags, remote[0].tags)
    assert.equal(toNote(d.stores.notes.get('n1') as NoteDoc).title, 'Queued')
    assert.deepEqual((d.stores.notes.get('n1') as NoteDoc).body, untouchedBody)
    assert.equal(toNote(d.stores.notes.get('n2') as NoteDoc).title, remote[1].title)
    assert.deepEqual((d.stores.notes.get('n2') as NoteDoc).body, tickedBody)
  })
}

test('an empty string refetch reply keeps the delete queued after an uncertain create', async () => {
  const d = newDevice('dev-me')
  use(d)
  const created: NoteDoc = {_id: 'n1', _type: 'note', title: 'Made offline'}
  const entry: Entry = {id: 'n1', base: null, v: 2, at: 0, delete: true, sent: [created]}
  d.stores.outbox.set('n1', entry)
  answer({...quiet, docs: async () => '' as unknown as ServerDoc[], mutate: async () => {
    throw new Error('unexpected mutation request')
  }})

  await assert.rejects(push(), /document/)
  assert.deepEqual(d.stores.outbox.get('n1'), entry)
  assert.equal(d.stores.notes.size, 0)
})

function malformedReplies(): [string, ServerDoc][] {
  const bad = (body: unknown) => ({...written('n2'), body} as ServerDoc)
  const replies: [string, ServerDoc][] = [
    ['numeric title', {...written('n2'), title: 42}],
    ['invalid blocks', bad({blocks: [null]})],
    ['unreadable checklist line', bad({blocks: [{id: 'l1', type: 'list', task: true, items: [{text: 42}]}]})],
    ['malformed checklist inline children', bad({blocks: [{id: 'l1', type: 'list', task: true, items: [{content: [{type: 'strong', children: 'old'}]}]}]})],
    ['malformed encoded checklist inline children', bad({blocks: [{id: 'l1', type: 'list', task: true, items: ['[{"type":"strong","children":"old"}]']}]})],
  ]
  const invalidDirectInlines: [string, unknown[]][] = [
    ['NaN text value', [{type: 'text', value: NaN}]],
    ['infinite text value', [{type: 'text', value: Infinity}]],
    ['boolean text value', [{type: 'text', value: true}]],
    ['numeric wrapper value', [{type: 'strong', value: 42, children: [{type: 'text', value: 42}]}]],
    ['malformed nested children', [{type: 'strong', children: [{type: 'text', value: 42}, {type: 'em', children: 'old'}]}]],
  ]
  for (const [name, content] of invalidDirectInlines) {
    replies.push(
      [`paragraph with ${name}`, bad({blocks: [{id: 'p1', type: 'paragraph', content}]})],
      [`inline-array list item with ${name}`, bad({blocks: [{id: 'l1', type: 'list', items: [content]}]})],
    )
  }
  const invalidEncodedItems = [
    ['non-finite encoded text value', '[{"type":"strong","children":[{"type":"text","value":1e309}]}]'],
    ['boolean encoded text value', '[{"type":"strong","children":[{"type":"text","value":true}]}]'],
    ['numeric encoded wrapper value', '[{"type":"strong","value":42,"children":[{"type":"text","value":42}]}]'],
    ['malformed nested encoded inline children', '[{"type":"strong","children":[{"type":"text","value":42},{"type":"em","children":"old"}]}]'],
  ]
  for (const [name, item] of invalidEncodedItems) replies.push([name, bad({blocks: [{id: 'l1', type: 'list', items: [item]}]})])
  return replies
}

test('a write reply that is wrong as a reply, or malformed in a field the push sent, acknowledges none of the batch', async (t) => {
  const replies: [string, unknown][] = [
    ['short', [written('n1')]],
    ['extra', [written('n1'), written('n2'), written('n3')]],
    ['missing docs', undefined],
    ['swapped', [written('n2'), written('n1')]],
    ['null patch', [written('n1'), null]],
    ['missing revision', [written('n1'), written('n2', '')]],
    ['wrong type', [written('n1'), {...written('n2'), _type: 'notebook'}]],
    ...malformedReplies().map(([name, doc]): [string, unknown] => [name, [written('n1'), doc]]),
  ]
  for (const [name, docs] of replies) {
    await t.test(name, async () => {
      const ids = ['n1', 'n2']
      const d = pending(ids, [p('p1', 'Typed here')])
      for (const id of ids) d.stores.rows.set(id, {id, rev: 'r1'})
      const notes = [...d.stores.notes]
      const rows = [...d.stores.rows]
      answer({...quiet, mutate: async () => ({status: 200, docs: docs as Pushed['docs']})})
      await assert.rejects(push(), /mutation reply/)
      assert.deepEqual([...d.stores.notes], notes)
      assert.deepEqual([...d.stores.rows], rows)
      for (const id of ids) {
        const entry = d.stores.outbox.get(id) as Entry
        assert.deepEqual([entry.base?._rev, entry.sent?.[0].title], ['r1', 'Queued'])
      }
      answer({...quiet, mutate: async () => ({status: 200, docs: [written('drafts.n1'), written('n2')]})})
      await push()
      assert.equal(d.stores.outbox.size, 0)
      assert.equal(d.stores.notes.size, 2)
    })
  }
})

test('a write reply malformed in a field the push did not send acknowledges the batch and keeps that raw value on its note', async (t) => {
  for (const [name, bad] of malformedReplies()) {
    await t.test(name, async () => {
      const d = newDevice('dev-me')
      use(d)
      for (const _id of ['n1', 'n2']) {
        const base = {...note('r1', 'Old', []), _id}
        d.stores.notes.set(_id, {...base, tags: ['dock']})
        d.stores.outbox.set(_id, {id: _id, base, v: 1, at: 0})
      }
      const sets: object[] = []
      answer({...quiet, mutate: async (ms) => {
        sets.push(...ms.map((m) => (m as {patch: {set: object}}).patch.set))
        return {status: 200, docs: [{...written('n1'), title: 'Old'}, {...bad, title: bad.title ?? 'Old'}] as Pushed['docs']}
      }})
      await push()
      assert.deepEqual(sets.map((set) => Object.keys(set).sort()), [['by', 'tags'], ['by', 'tags']])
      assert.equal(d.stores.outbox.size, 0)
      assert.equal((d.stores.notes.get('n1') as NoteDoc)._raw, undefined)
      const field = name === 'numeric title' ? 'title' : 'body'
      assert.deepEqual((d.stores.notes.get('n2') as NoteDoc)._raw, {[field]: bad[field]})
      assert.equal((d.stores.notes.get('n2') as NoteDoc)._rev, 'r2')
    })
  }
})

test('transient errors retry the batch without splitting it into individual requests', async () => {
  for (const status of [408, 429, 500, 503]) {
    const d = pending(['n1', 'n2'])
    const sizes: number[] = []
    answer({...quiet, mutate: async (ms) => {
      sizes.push(ms.length)
      return {status, docs: []}
    }})
    await assert.rejects(push(), new RegExp(String(status)))
    assert.deepEqual(sizes, [2])
    assert.ok([...d.stores.outbox.values()].every((e) => !(e as Entry).failed))
  }
})

test('a delete stays queued until the reply confirms it with null', async () => {
  const d = pending(['n1'])
  const entry = d.stores.outbox.get('n1') as Entry
  d.stores.outbox.set('n1', {...entry, delete: true})
  d.stores.notes.delete('n1')
  answer({...quiet, mutate: async () => ({status: 200, docs: [written('n1')]})})
  await assert.rejects(push(), /mutation reply/)
  assert.equal(d.stores.outbox.size, 1)
  assert.equal(d.stores.notes.size, 0)
  answer({...quiet, mutate: async () => ({status: 200, docs: [null]})})
  assert.equal(await push(), undefined)
  assert.equal(d.stores.outbox.size, 0)
})

test('edits arriving during every send get a wakeup when the round budget runs out', async () => {
  const d = pending(['n1'])
  let sends = 0
  answer({...quiet, mutate: async () => {
    const e = d.stores.outbox.get('n1') as Entry
    const local = d.stores.notes.get('n1') as NoteDoc
    sends++
    if (sends <= 5) {
      d.stores.outbox.set('n1', {...e, v: e.v + 1})
      d.stores.notes.set('n1', {...local, title: `Edit ${sends}`})
    }
    return {status: 200, docs: [{...written('n1', `new-${sends}`), title: local.title ?? ''}]}
  }})
  assert.equal(await push(), 0)
  assert.equal(sends, 5)
  assert.equal(d.stores.outbox.size, 1)
  assert.equal(await push(), undefined)
  assert.equal(sends, 6)
  assert.equal(d.stores.outbox.size, 0)
  assert.equal((d.stores.notes.get('n1') as NoteDoc).title, 'Edit 5')
})

test('a push after another account signed in sends nothing and keeps every queued change in this account', async () => {
  const d = pending(['n1', 'n2'])
  const notes = new Map(d.stores.notes)
  answer({...quiet, mutate: async () => assert.fail('pushed to another account')})
  signInElsewhere('chaos-bob')
  await assert.rejects(push(), /another account/)
  assert.deepEqual(asked, ['push refused'])
  assert.deepEqual([...d.stores.outbox.keys()], ['n1', 'n2'])
  assert.ok([...d.stores.outbox.values()].every((e) => !(e as Entry).failed))
  assert.deepEqual(d.stores.notes, notes)
  const {isClosed} = await import('../lib/local-copy.ts')
  assert.equal(isClosed(), true)
})
