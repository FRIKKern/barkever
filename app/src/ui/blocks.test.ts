import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement, type ReactElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Block as PortableBlock} from '@portable-doc/react'
import type {Block, Note} from '../lib/model.ts'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import type {World} from './world.ts'

const unregister = register()
const {AiBar, AiBody} = await import('./AiEdit.tsx')
const {BodyCanvas} = await import('./BodyCanvas.tsx')
const {NoteDocument} = await import('./NoteDocument.tsx')
const {TrashedNote} = await import('./Trash.tsx')
await unregister()

const text = (value: string) => ({type: 'text', value})
const fixture: (Block & PortableBlock)[] = [
  {id: 'h', type: 'heading', level: 2, content: [text('Field guide')]},
  {id: 'h3', type: 'heading', level: 3, text: 'At the shore'},
  {id: 'list', type: 'list', ordered: true, start: 4, items: ['Fourth stop', {content: [text('Fifth stop')], children: [
    {id: 'nested', type: 'numbered_list', start: 2, items: [[text('Second marker')]]},
    {id: 'bullet', type: 'bulletList', items: [[text('Marker')]]},
    {id: 'hidden', type: 'paragraph', text: 'Outside the list grammar'},
  ]}]},
  {id: 'check', type: 'list', task: true, items: [{checked: true, text: 'Pack boots', children: [
    {id: 'subcheck', type: 'list', task: true, items: ['Pack socks']},
  ]}, [text('Bring water')]]},
  {id: 'code', type: 'code', lang: 'ts', value: 'const sample = "<tag>"\n  next()'},
  {id: 'table', type: 'table', head: [[text('Item')], [text('Count')]], rows: [[[text('Shells')], [text('3')]]]},
  {id: 'image', type: 'image', src: 'https://example.com/shore.png', alt: 'Rocky shore', width: 640, height: 360},
  {id: 'callout', type: 'callout', tone: 'warning', title: 'Tide', content: [text('Leave before dusk.')]},
  {id: 'video', type: 'video', src: 'https://example.com/waves.mp4', captions: [{lang: 'en', src: 'https://example.com/waves.vtt'}]},
  {id: 'divider', type: 'divider'},
  {id: 'quote', type: 'pullquote', text: 'Watch the waves.'},
]

const n = (blocks: Block[]): Note => ({id: 'note', title: 'A note', notebook: null, tags: [], blocks, links: [], updatedAt: '2026-01-02T00:00:00Z', rev: '', conflicts: [], gen: 0})
const target = {...n([]), id: 'target"&', title: 'Renamed <shore>'}
const lib = {notes: [target], notebooks: [], trash: []}
const world: World = {
  lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {shortcuts: [], recents: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}
const s = {nb: 'shore', view: 'trash'} as const
const linker = {
  title: world.links.title,
  pick: () => [],
  resolve: () => ({missing: true} as const),
  preview: () => ({title: '', excerpt: '', subtitle: ''}),
}

const review = {
  async start() {}, async decide() {}, async undo() {}, done() {}, accepted: false,
}

const screens = {
  'editor fallback': (blocks: Block[]) => createElement(BodyCanvas, {note: n(blocks), s, linker, handle: null, toTitle() {}}),
  'trashed note': (blocks: Block[]) => createElement(TrashedNote, {note: n(blocks), w: world, s, back: {to: {}, go() {}}}),
  'AI Edit review': (blocks: Block[]) => createElement(AiBody, {
    s, title: linker.title,
    edit: {
      run: {pre: [...blocks, {id: 'rewrite', type: 'paragraph', text: 'Original sentence.'}], instruction: 'Revise', items: [
        {block: 'rewrite', before: 'Original sentence.', after: 'Revised sentence.', status: 'pending'},
      ]},
      ...review,
    },
  }),
}

function render(element: ReactElement) {
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})
  const html = renderToStaticMarkup(createElement(RouterContextProvider, {router, children: element}))
  const {document} = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
  document.body.innerHTML = html
  return document
}

test('AI Edit offers undo after the first acceptance while other changes are still pending', () => {
  const pre = [{id: 'a', type: 'paragraph', text: 'First.'}, {id: 'b', type: 'paragraph', text: 'Second.'}]
  const changes = [{block: 'a', after: 'New first.'}, {block: 'b', after: 'New second.'}]
  const bar = (accepted: boolean) => render(createElement(AiBar, {w: world, s, edit: {
    ...review, accepted,
    run: {
      instruction: 'Revise', pre,
      reply: {changes, citations: [], provider: 'claude', model: 'fake-sonnet', tokens: 1, costUsd: null, read: 1},
      items: [
        {...changes[0], before: 'First.', status: accepted ? 'accepted' : 'pending'},
        {...changes[1], before: 'Second.', status: 'pending'},
      ],
    },
  }}))
  assert.equal(bar(false).querySelector('[data-testid="ai-undo"]'), null)
  const doc = bar(true)
  assert.equal(doc.querySelector('[data-testid="ai-undo"]')?.textContent, 'Undo AI Edit ⌘Z')
  assert.ok(doc.querySelector('[data-testid="ai-accept-all"]'))
  assert.ok(doc.querySelector('[data-testid="ai-reject-all"]'))
})

for (const [name, screen] of Object.entries(screens)) {
  test(`${name} renders the full PortableDoc fixture and handles empty and malformed content`, () => {
    const doc = render(screen(fixture))
    const content = (selector: string) => doc.querySelector(`.bp-paper-surface.blocks ${selector}`)?.textContent
    assert.equal(content('h2'), 'Field guide')
    assert.equal(content('h3'), 'At the shore')
    assert.equal(content('ol[start="4"] > li > span'), 'Fourth stop')
    assert.equal(content('ol[start="4"] > li > ol[start="2"] > li'), 'Second marker')
    assert.equal(content('ol > li > ul > li'), 'Marker')
    assert.equal(content('ul.tasks[data-bp-id="check"] > li.done > .li-t'), 'Pack boots')
    assert.equal(content('ul.tasks[data-bp-id="subcheck"] > li:not(.done) > .li-t'), 'Pack socks')
    assert.equal(content('ul.tasks[data-bp-id="check"] > li:not(.done) > .li-t'), 'Bring water')
    assert.equal(content('pre.bp-codeblock[data-lang="ts"]'), 'const sample = "<tag>"\n  next()')
    assert.equal(doc.querySelector('pre')?.style.whiteSpace, 'pre')
    assert.equal(content('table.bp-table thead th'), 'Item')
    assert.equal(content('table.bp-table tr td:nth-child(2)'), '3')
    assert.equal(content('.bp-callout--warning > strong'), 'Tide')
    assert.equal(content('.bp-callout--warning > span'), 'Leave before dusk.')
    const img = doc.querySelector('.blocks img')!
    assert.equal(img.getAttribute('src'), 'https://example.com/shore.png')
    assert.equal(img.getAttribute('alt'), 'Rocky shore')
    assert.equal(img.getAttribute('width'), '640')
    assert.equal(img.getAttribute('height'), '360')
    assert.equal(img.getAttribute('loading'), 'lazy')
    assert.equal(img.getAttribute('data-bp-lightboxable'), 'true')
    assert.equal(doc.querySelector('.blocks video[controls]')?.getAttribute('src'), 'https://example.com/waves.mp4')
    assert.equal(doc.querySelector('.blocks video track')?.getAttribute('srclang'), 'en')
    assert.equal(content('.bp-section-divider__mark'), '§')
    assert.equal(content('.bp-role-pullquote'), 'Watch the waves.')
    assert.doesNotMatch(doc.body.textContent, /Outside the list grammar/)
    assert.equal(doc.querySelectorAll('.bp-unknown-block').length, 0)
    if (name === 'AI Edit review') {
      assert.equal(doc.querySelector('[data-testid="ai-change"] ins')?.textContent?.trim(), 'Revised')
      assert.equal(doc.querySelector('.blocks [data-testid="ai-change"]'), null)
    }

    const empty = render(screen([]))
    assert.equal(empty.querySelector('.blocks')?.textContent ?? '', '')
    const malformed = [{id: 'bad', type: 'paragraph', content: [
      text('Still '), null, {type: 'strong', children: 'ignored'}, {type: 'wikilink', docId: 'missing', children: 5}, text('here.'),
    ]}, {id: 'empty', type: 'paragraph', content: {invalid: true}}] as unknown as Block[]
    assert.deepEqual([...render(screen(malformed)).querySelectorAll('.blocks p')].map((p) => p.textContent), ['Still here.', ''])
  })

  test(`${name} keeps in-app note links and their search scope`, () => {
    const blocks = [{id: 'links', type: 'paragraph', content: [
      {type: 'wikilink', docId: target.id, target: 'Old name', children: [text('Old name')]},
      {type: 'wikilink', docId: target.id, target: 'Old name', alias: 'Alias', children: [text('Alias')]},
      {type: 'wikilink', docId: 'missing', target: 'Missing', children: [text('Missing')]},
    ]}]
    const doc = render(screen(blocks))
    const live = [...doc.querySelectorAll('a.wl')]
    assert.deepEqual(live.map((a) => a.textContent), ['Renamed <shore>', 'Alias'])
    for (const a of live) {
      const search = new URL(a.getAttribute('href')!, 'https://example.com').searchParams
      assert.equal(search.get('n'), target.id)
      assert.equal(search.get('nb'), 'shore')
      assert.equal(search.get('view'), name === 'trashed note' ? null : 'trash')
      assert.equal(a.getAttribute('data-note-link'), target.id)
    }
    assert.equal(doc.querySelector('span.wl.missing')?.textContent, 'Missing')
    assert.equal(doc.querySelector('shore'), null)
  })
}

test('the renderer guards image sources, escapes document text, and sanitizes link nodes and link marks', () => {
  const blocked = [' javascript:alert(1)', 'data:image/png;base64,AAAA', '/\\example.com/x.png', '/\t/example.com/x.png', '/assets/x.png']
  const images = blocked.map((src, i) => ({id: `image-${i}`, type: 'image', src, alt: '" onerror="bad'}))
  const content = [
    {type: 'link', href: 'https://example.com/page', children: [text('Safe link')]},
    {type: 'link', href: 'java\tscript:alert(1)', children: [text('Unsafe link')]},
    {...text('Unsafe mark'), marks: [{type: 'link', href: 'data:text/html,unsafe'}]},
    text('<img src=x onerror=bad()>'),
  ]
  const doc = render(createElement(NoteDocument, {blocks: [...images, {id: 'links', type: 'paragraph', content},
    {id: 'legacy-code', type: 'code', code: 'Legacy code', lang: 7} as unknown as Block,
  ], s, title: linker.title}))
  assert.equal(doc.querySelectorAll('img').length, blocked.length)
  for (const img of doc.querySelectorAll('img')) {
    assert.equal(img.getAttribute('src'), null)
    assert.equal(img.getAttribute('alt'), '" onerror="bad')
  }
  assert.equal(doc.querySelector('[onerror]'), null)
  assert.deepEqual([...doc.querySelectorAll('.blocks a')].map((a) => a.getAttribute('href')), ['https://example.com/page', '#', '#'])
  assert.match(doc.querySelector('.blocks p')!.textContent, /<img src=x onerror=bad\(\)>/)
  assert.equal(doc.querySelector('pre:not([data-lang])')?.textContent, 'Legacy code')
})
