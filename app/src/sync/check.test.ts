import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer, asked, signInElsewhere} from '../chaos/fake-remote.ts'
import {blockText, itemsOf, itemText} from '../lib/model.ts'
import {toNote} from '../lib/note-docs.ts'
import {onChange, type Change} from '../replica/bus.ts'
import type {Entry} from '../replica/db.ts'
import type {DocType, NoteDoc} from '../replica/note.ts'
import type {ServerDoc} from '../server/sync.ts'

const {check, refetch, PULL_BATCH} = await import('./check.ts')
const row = (_type: DocType, _id: string, _rev = 'r2') => ({_type, _id, _rev})
const idle = {mutate: async () => ({status: 200, docs: []}), manifest: async () => ({note: [], notebook: []})}

test('applying notebooks still notifies listeners when the note read fails', async (t) => {
  const d = newDevice('dev-me')
  use(d)
  const changes: Change[] = []
  t.after(onChange((c) => { changes.push(c) }))
  answer({...idle, docs: async (type) => {
    if (type === 'note') throw new Error('read failed')
    return [row('notebook', 'work')]
  }})
  await assert.rejects(refetch(new Map([['work', 'notebook'], ['n1', 'note']])), /read failed/)
  assert.equal(d.stores.notebooks.size, 1)
  assert.deepEqual(changes, [{kind: 'remote', ids: ['work']}])
})

test('a first sync of many notes pulls them in bounded batches, and every note lands', async () => {
  const d = newDevice('dev-me')
  use(d)
  const ids = Array.from({length: 2 * PULL_BATCH + 50}, (_, i) => `n${i}`)
  const asked: number[] = []
  answer({...idle, manifest: async () => ({note: ids.map((id) => ({id, rev: 'r2'})), notebook: []}), docs: async (type, want) => {
    asked.push(want.length)
    return want.map((id) => row(type as DocType, id))
  }})
  await check()
  assert.deepEqual(asked, [PULL_BATCH, PULL_BATCH, 50])
  assert.equal(d.stores.notes.size, ids.length)
})

test('a batch that times out keeps the batches before it, and the next check asks only for the rest', async (t) => {
  const d = newDevice('dev-me')
  use(d)
  const changes: Change[] = []
  t.after(onChange((c) => { changes.push(c) }))
  const ids = Array.from({length: 2 * PULL_BATCH}, (_, i) => `n${i}`)
  const manifest = async () => ({note: ids.map((id) => ({id, rev: 'r2'})), notebook: []})
  let calls = 0
  answer({...idle, manifest, docs: async (type, want) => {
    if (++calls === 2) throw new DOMException('The operation timed out.', 'TimeoutError')
    return want.map((id) => row(type as DocType, id))
  }})
  await assert.rejects(check(), /timed out/)
  assert.equal(d.stores.notes.size, PULL_BATCH)
  assert.deepEqual(changes, [{kind: 'remote', ids: ids.slice(0, PULL_BATCH)}])

  const asked: string[][] = []
  answer({...idle, manifest, docs: async (type, want) => {
    asked.push(want)
    return want.map((id) => row(type as DocType, id))
  }})
  await check()
  assert.deepEqual(asked, [ids.slice(PULL_BATCH)])
  assert.equal(d.stores.notes.size, ids.length)
})

test('a check visits both document types when their IDs match', async () => {
  const d = newDevice('dev-me')
  use(d)
  const requests: string[] = []
  answer({...idle, manifest: async () => ({note: [{id: 'shared', rev: 'r2'}], notebook: [{id: 'shared', rev: 'r2'}]}), docs: async (type, ids) => {
    requests.push(type)
    assert.deepEqual(ids, ['shared'])
    return [row(type as DocType, 'shared')]
  }})
  await check()
  assert.deepEqual(requests, ['notebook', 'note'])
  assert.ok(d.stores.notes.has('shared'))
  assert.ok(d.stores.notebooks.has('shared'))
})

test('a mismatched reply leaves a local note in place', async () => {
  const d = newDevice('dev-me')
  use(d)
  const note = row('note', 'n1', 'r1')
  d.stores.notes.set('n1', note)
  d.stores.rows.set('n1', {id: 'n1', rev: 'r1'})
  const replies: unknown[] = [
    [row('notebook', 'n1')], [row('note', 'n2')], [row('note', 'n1', '')],
    [{_id: 'n1', _type: 'note'}], [row('note', 'n1'), null],
    [row('note', 'n1'), row('note', 'drafts.n1')],
  ]
  for (const reply of replies) {
    answer({...idle, docs: async () => reply as ServerDoc[]})
    await assert.rejects(refetch(new Map([['n1', 'note']])), /document/)
    assert.equal(d.stores.notes.get('n1'), note)
    assert.equal(d.stores.notes.size, 1)
  }
})

test('an empty string refetch reply leaves the synced note and its revision in place', async () => {
  const d = newDevice('dev-me')
  use(d)
  const note = row('note', 'n1', 'r1')
  const revision = {id: 'n1', rev: 'r1'}
  d.stores.notes.set('n1', note)
  d.stores.rows.set('n1', revision)
  answer({...idle, docs: async () => '' as unknown as ServerDoc[]})

  await assert.rejects(check(), /document/)
  assert.deepEqual(d.stores.notes.get('n1'), note)
  assert.deepEqual(d.stores.rows.get('n1'), revision)
})

test('a malformed note is stored as malformed on its own, and the rest of the batch syncs', async (t) => {
  const copy = {_key: 'copy1', at: '2026-12-08T00:00:00Z', clash: ['title']}
  const malformed: Record<string, Partial<ServerDoc>> = {
    title: {title: 42},
    tags: {tags: ['harbor', 42]},
    notebook: {notebook: {_ref: 42}},
    links: {links: [null]},
    body: {body: []},
    blocks: {body: {blocks: 'harbor'}},
    block: {body: {blocks: [null]}},
    blockId: {body: {blocks: [{type: 'list', items: []}]}},
    inlineNaNTextValue: {body: {blocks: [{id: 'p1', type: 'paragraph', content: [{type: 'text', value: NaN}]}]}},
    inlineInfiniteTextValue: {body: {blocks: [{
      id: 'list1', type: 'list', items: [[{type: 'strong', children: [{type: 'text', value: Infinity}]}]],
    }]}},
    inlineBooleanTextValue: {body: {blocks: [{id: 'p1', type: 'paragraph', content: [{type: 'text', value: true}]}]}},
    inlineNumericWrapperValue: {body: {blocks: [{
      id: 'list1', type: 'list', items: [[{type: 'strong', value: 42, children: [{type: 'text', value: 42}]}]],
    }]}},
    listItem: {body: {blocks: [{id: 'list1', type: 'bulletList', items: [{text: 42}]}]}},
    encodedNonFiniteTextValue: {body: {blocks: [{
      id: 'list1', type: 'list', items: ['[{"type":"strong","children":[{"type":"text","value":-1e309}]}]'],
    }]}},
    encodedBooleanTextValue: {body: {blocks: [{
      id: 'list1', type: 'list', items: ['[{"type":"strong","children":[{"type":"text","value":true}]}]'],
    }]}},
    encodedNumericWrapperValue: {body: {blocks: [{
      id: 'list1', type: 'list', items: ['[{"type":"strong","value":42,"children":[{"type":"text","value":42}]}]'],
    }]}},
    nestedList: {body: {blocks: [{id: 'list1', type: 'list', items: [{children: [{type: 'list', items: [{text: 42}]}]}]}]}},
    listTask: {body: {blocks: [{id: 'list1', type: 'list', task: 'true', items: []}]}},
    updatedAt: {_updatedAt: 42},
    trashed: {trashed: 42},
    by: {by: 42},
    conflicts: {conflicts: {}},
    conflictKey: {conflicts: [{...copy, _key: 42}]},
    conflictTime: {conflicts: [{...copy, at: 42}]},
    conflictClash: {conflicts: [{...copy, clash: [42]}]},
    conflictTitle: {conflicts: [{...copy, title: 42}]},
    conflictBody: {conflicts: [{...copy, body: {blocks: [null]}}]},
  }

  for (const [name, bad] of Object.entries(malformed)) await t.test(name, async () => {
    const d = newDevice('dev-me')
    use(d)
    const at = '2026-12-10T00:00:00Z'
    const notes = ['omitted', 'good', 'bad'].map((id) => [id, {...row('note', id, 'r1'), title: id}] as const)
    d.stores.notes = new Map(notes)
    d.stores.rows = new Map(notes.map(([id]) => [id, {id, rev: 'r1'}]))
    d.stores.outbox.set('deleted', {id: 'deleted', base: null, delete: true, v: 2, at: 0, sent: [{_id: 'deleted', _type: 'note', title: 'Made offline'}]})
    const good = {...row('note', 'good'), _updatedAt: at, title: 'Updated'}
    const sent = {...row('note', 'bad'), _updatedAt: at, title: 'Bad', tags: ['harbor'], ...bad} as ServerDoc
    answer({...idle, docs: async (_type, ids) => {
      assert.deepEqual(ids, ['omitted', 'good', 'bad', 'deleted'])
      return [good, sent]
    }})

    await refetch([['omitted', 'note'], ['good', 'note'], ['bad', 'note'], ['deleted', 'note']])
    const [field] = Object.keys(bad)
    const {[field]: _, ...readable} = sent
    assert.deepEqual(d.stores.notes.get('good'), {...good, _gen: 1})
    assert.deepEqual(d.stores.notes.get('bad'), {...readable, _raw: {[field]: sent[field]}, _gen: 1})
    assert.deepEqual([...d.stores.rows.values()], [{id: 'good', rev: 'r2'}, {id: 'bad', rev: 'r2'}])
    assert.deepEqual([[...d.stores.notes.keys()], d.stores.outbox.size], [['good', 'bad'], 0])
  })
})

test('refetch stores content and inline children that are not arrays as no inlines, keeps the raw body, and applies the rest of the batch', async () => {
  const d = newDevice('dev-me')
  use(d)
  const text = (value: string) => ({type: 'text', value})
  const at = '2026-12-10T00:00:00Z'
  const note = (blocks: unknown[]): ServerDoc => ({...row('note', 'odd'), _updatedAt: at, title: 'Odd shapes', body: {blocks}} as ServerDoc)
  const odd = note([
    {id: 's', type: 'paragraph', content: 'x'},
    {id: 'o', type: 'paragraph', text: 'Fallback', content: {a: 1}},
    {id: 'n', type: 'paragraph', content: 5},
    {id: 'm', type: 'paragraph', content: [text('Rope '), {type: 'strong', children: 'x'}, {type: 'wikilink', target: 'Pier', docId: 'nowhere', children: 5}, text('stays.')]},
    {id: 'l', type: 'list', task: true, items: [
      {content: 'x'},
      {content: [{type: 'em', children: {a: 1}}, text('Item line')]},
      '[{"type":"strong","children":"old"}]',
      '[{"type":"strong","children":[{"type":"text","value":42},{"type":"em","children":"old"}]}]',
      [{type: 'strong', children: [{type: 'text', value: 42}, {type: 'link', children: {legacy: 'keep'}}]}],
      {content: [text('Pier')], children: [{type: 'list', items: [[{type: 'strong', children: null}]]}]},
    ]},
  ])
  const good = {...row('note', 'good'), _updatedAt: at, title: 'Good'}
  answer({...idle, docs: async () => [good, odd]})

  await refetch([['good', 'note'], ['odd', 'note']])
  assert.deepEqual(d.stores.notes.get('good'), {...good, _gen: 1})
  assert.deepEqual(d.stores.notes.get('odd'), {...note([
    {id: 's', type: 'paragraph', content: []},
    {id: 'o', type: 'paragraph', text: 'Fallback', content: []},
    {id: 'n', type: 'paragraph', content: []},
    {id: 'm', type: 'paragraph', content: [text('Rope '), {type: 'strong', children: []}, {type: 'wikilink', target: 'Pier', docId: 'nowhere', children: []}, text('stays.')]},
    {id: 'l', type: 'list', task: true, items: [
      {content: 'x'},
      {content: [{type: 'em', children: []}, text('Item line')]},
      '[{"type":"strong","children":[]}]',
      '[{"type":"strong","children":[{"type":"text","value":42},{"type":"em","children":[]}]}]',
      [{type: 'strong', children: [{type: 'text', value: 42}, {type: 'link', children: []}]}],
      {content: [text('Pier')], children: [{type: 'list', items: [[{type: 'strong', children: []}]]}]},
    ]},
  ]), _raw: {body: odd.body}, _gen: 1})
  const shown = toNote(d.stores.notes.get('odd') as NoteDoc)
  assert.deepEqual(shown.unreadable, ['body'])
  assert.deepEqual(shown.blocks.slice(0, 4).map(blockText), ['', 'Fallback', '', 'Rope stays.'])
  assert.deepEqual(itemsOf(shown.blocks[4]).slice(0, 2).map((it) => itemText(it, () => undefined)), ['', 'Item line'])
})

test('a malformed notebook is stored without that field, and the notes in the same check still sync', async (t) => {
  const bad = {...row('notebook', 'bad'), _updatedAt: '2026-12-10T00:00:00Z', name: 'Bad'}
  const malformed: [string, ServerDoc[string]][] = [['name', 42], ['parent', {_ref: 42}], ['_updatedAt', 42]]
  for (const [field, value] of malformed) await t.test(field, async () => {
    const d = newDevice('dev-me')
    use(d)
    d.stores.notebooks = new Map([['omitted', {...row('notebook', 'omitted', 'r1'), name: 'omitted'}]])
    const reply = {...bad, [field]: value} as ServerDoc
    const note = {...row('note', 'n1'), title: 'Still here'}
    answer({...idle, docs: async (type) => (type === 'notebook' ? [reply] : [note])})

    await refetch([['omitted', 'notebook'], ['bad', 'notebook'], ['n1', 'note']])
    const {[field]: _, ...readable} = reply
    assert.deepEqual([...d.stores.notebooks], [['bad', {...readable, _raw: {[field]: value}}]])
    assert.equal((d.stores.notes.get('n1') as NoteDoc).title, 'Still here')
  })
})

test('refetch settles an omitted note and merges a queued edit with null remote links', async () => {
  const d = newDevice('dev-me')
  use(d)
  const base = {
    _id: 'queued', _type: 'note', _rev: 'r1', title: 'Before', tags: ['harbor'],
    links: [{_ref: 'old'}],
    body: {blocks: [{id: 'p1', type: 'paragraph', content: [{type: 'wikilink', docId: 'old'}]}]},
  } satisfies NoteDoc
  d.stores.notes.set('omitted', row('note', 'omitted', 'r1'))
  d.stores.notes.set('queued', {...base, title: 'Local edit'})
  d.stores.rows.set('omitted', {id: 'omitted', rev: 'r1'})
  d.stores.rows.set('queued', {id: 'queued', rev: 'r1'})
  d.stores.outbox.set('queued', {id: 'queued', base, v: 1, at: 0})
  answer({...idle, docs: async () => [{
    ...row('note', 'queued'), title: base.title, links: null, tags: null, conflicts: null,
    body: {blocks: [{id: 'p1', type: 'paragraph', content: [{type: 'wikilink', docId: 'new'}]}]},
  }]})

  await refetch([['omitted', 'note'], ['queued', 'note']])

  assert.equal(d.stores.notes.has('omitted'), false)
  assert.deepEqual([...d.stores.rows], [['queued', {id: 'queued', rev: 'r2'}]])
  const merged = toNote(d.stores.notes.get('queued') as NoteDoc)
  assert.deepEqual([merged.title, merged.links, merged.tags, merged.conflicts], ['Local edit', ['new'], [], []])
  assert.equal((d.stores.outbox.get('queued') as Entry).base?._rev, 'r2')
})

test('refetch applies a note with a blank title and a rich text body', async () => {
  const d = newDevice('dev-me')
  use(d)
  const at = '2026-12-08T00:00:00Z'
  const doc: ServerDoc = {
    ...row('note', 'n1'), _updatedAt: at, title: null, trashed: null, tags: ['harbor'], notebook: {_ref: 'work'},
    links: [{_ref: 'n2', _key: 'n2', _type: 'reference'}],
    body: {blocks: [
      {id: 'l1', type: 'list', task: true, items: [
        {checked: false, text: 'Lookout', children: [{id: 'l2', type: 'bulletList', items: ['North']}]},
      ]},
      {id: 'p1', type: 'paragraph', content: [{type: 'strong', children: [{type: 'text', value: 'Harbor'}]}]},
      {id: 'p2', type: 'paragraph', content: [{type: 'text', value: 42}]},
    ]},
    conflicts: [{_key: 'copy1', by: 'unsigned', at, notebook: null, clash: ['notebook']}],
  }
  answer({...idle, docs: async () => [doc]})

  await refetch([['n1', 'note']])
  assert.deepEqual(d.stores.notes.get('n1'), {...doc, _gen: 1})
  assert.deepEqual(d.stores.rows.get('n1'), {id: 'n1', rev: 'r2'})
})

test('refetch preserves the legacy list shapes the editor reads or skips', async () => {
  const d = newDevice('dev-me')
  use(d)
  const spellings = ['list', 'bulletList', 'bullet_list', 'bulleted-list', 'bulleted_list', 'ordered-list', 'numbered_list']
  const children: ServerDoc[string] = [
    null, 'old', [], 5,
    ...spellings.map((type) => ({type, items: ['Nested']})),
    {id: 'paragraph', type: 'paragraph', text: 'Fallback', content: 'old'},
    {id: 'unknown', type: 5, items: ['Kept']},
  ]
  const checklist: ServerDoc[string] = {
    id: 'checklist', type: 'list', task: true,
    items: [
      ...[null, {legacy: 'keep'}, 'old', 5].map((children) => ({text: 'Kept', children})),
      {text: 'Fallback', content: 'old', checked: 'yes', children},
      {content: [{type: 'strong', children: [{type: 'text', value: 'Bold'}]}, null, {type: 'text', value: 0}]},
      [null, {type: 'text', value: 'Inline item'}, {type: 'strong', children: [{type: 'text', value: -2.5}]}],
      'Plain item', null, 5, true,
      '[{"type":"strong","children":[{"type":"text","value":"Bold"}]}]',
      '[{"type":"strong","children":[{"type":"text","value":42}]}]',
      '[]', '[["draft"],{"type":"strong","children":"old"}]', '{"line":"Harbor"}',
      {text: '[{"type":"strong","children":"old"}]', checked: true},
    ],
  }
  const lists = ['old', {legacy: 'keep'}, 5, true, null, undefined].map((items, i): ServerDoc[string] => ({
    id: `list-${i}`, type: 'list', ordered: 'true', start: '5', ...(items === undefined ? {} : {items}),
  }))
  const doc: ServerDoc = {...row('note', 'n1'), _updatedAt: '2026-12-08T00:00:00Z', body: {blocks: [checklist, ...lists]}}
  answer({...idle, docs: async () => [doc]})

  await refetch([['n1', 'note']])
  assert.deepEqual(d.stores.notes.get('n1'), {...doc, _gen: 1})
})

test('a check refetches a missing synced note and leaves a never-sent create queued', async () => {
  const d = newDevice('dev-me')
  use(d)
  d.stores.notes.set('n1', row('note', 'n1', 'r1'))
  d.stores.rows.set('n1', {id: 'n1', rev: 'r1'})
  d.stores.notes.set('n2', {_id: 'n2', _type: 'note', title: 'Queued'})
  d.stores.outbox.set('n2', {id: 'n2', base: null, v: 1, at: 0})
  const requested: string[] = []
  answer({...idle, docs: async (_type, ids) => {
    requested.push(...ids)
    return []
  }})
  await check()
  assert.deepEqual(requested, ['n1'])
  assert.equal(d.stores.notes.has('n1'), false)
  assert.ok(d.stores.notes.has('n2'))
  assert.ok(d.stores.outbox.has('n2'))
})

test('a fresh device syncs every note on its first check when one note holds a malformed field', async (t) => {
  const malformed: [string, Partial<ServerDoc>][] = [
    ['title', {title: 42}], ['tags', {tags: [42]}], ['notebook', {notebook: 'nb'}], ['body', {body: {blocks: 'x'}}],
    ['links', {links: 'n2'}], ['conflicts', {conflicts: [null]}], ['trashed', {trashed: true}], ['by', {by: {}}], ['_updatedAt', {_updatedAt: 0}],
  ]
  for (const [field, bad] of malformed) await t.test(field, async () => {
    const d = newDevice('dev-fresh')
    use(d)
    const notes: ServerDoc[] = ['a', 'b', 'c'].map((id) => ({...row('note', id), title: id.toUpperCase()}))
    notes[1] = {...notes[1], ...bad} as ServerDoc
    answer({...idle, manifest: async () => ({note: notes.map((n) => ({id: n._id, rev: n._rev})), notebook: []}), docs: async (type) => (type === 'note' ? notes : [])})

    await check()
    assert.deepEqual([...d.stores.rows.keys()], ['a', 'b', 'c'])
    assert.deepEqual([...d.stores.notes.values()].map((n) => Object.keys((n as NoteDoc)._raw ?? {})), [[], [field], []])
  })
})

test('a manifest answered for another account applies nothing and closes this account’s notes', async (t) => {
  const d = newDevice('dev-me')
  use(d)
  const {isClosed, onClose} = await import('../lib/local-copy.ts')
  const closed = t.mock.fn()
  t.after(onClose(closed))
  const asked: string[][] = []
  for (const replica of ['chaos-someone-else', null]) {
    answer({...idle, manifest: async () => ({replica, note: [{id: 'theirs', rev: 'r2'}], notebook: [{id: 'their-book', rev: 'r2'}]}), docs: async (type, want) => {
      asked.push(want)
      return want.map((id) => row(type as DocType, id))
    }})
    await assert.rejects(check(), /another account/)
  }
  assert.deepEqual(asked, [])
  assert.equal(d.stores.notes.size + d.stores.notebooks.size, 0)
  assert.equal(closed.mock.callCount(), 1)
  assert.equal(isClosed(), true)
})

test('a refetch after another account signed in reads and writes nothing', async () => {
  const d = newDevice('dev-me')
  use(d)
  answer({...idle, docs: async (type, want) => want.map((id) => row(type as DocType, id))})
  signInElsewhere('chaos-someone-else')
  await assert.rejects(refetch(new Map([['theirs', 'note'], ['their-book', 'notebook']])), /another account/)
  assert.deepEqual(asked, ['docs refused'])
  assert.equal(d.stores.notes.size + d.stores.notebooks.size, 0)
})
