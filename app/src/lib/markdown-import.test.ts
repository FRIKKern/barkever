import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readImport, type Picked} from './markdown-import.ts'
import {decodeText, fromMarkdown, type Read} from './markdown-in.ts'
import {fileNames, toMarkdown} from './markdown-out.ts'
import {titleIn, type Block, type Inline, type Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const read = (fallback = 'F'): Read => {
  let n = 0
  return {fallback, id: () => `b${++n}`, resolve: () => undefined}
}
const note = (id: string, title: string, blocks: Block[] = [], tags: string[] = []): Note => ({id, title, notebook: 'nb', tags, blocks, links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const KB256 = 256 * 1024
const fill = (unit: string) => unit.repeat(Math.floor(KB256 / unit.length))
const file = (name: string, bytes: Uint8Array): Picked => ({name, size: bytes.length, bytes: async () => bytes})
const utf8 = (s: string) => new TextEncoder().encode(s)

test('256 KB of unclosed marks, brackets, ticks and links parses in linear time', () => {
  for (const unit of ['**a ', '*a ', '_a ', '~~a ', '[a ', '[[a ', '`a ', '<u>a ', '[a](b', '<a:b', '*a_ ', '**a *b ', '# a #', '![a](b']) {
    const src = fill(unit)
    const ms = Math.min(
      ...[1, 2, 3].map(() => {
        const t = performance.now()
        fromMarkdown(src, read())
        return performance.now() - t
      }),
    )
    assert.ok(ms < 500, `${JSON.stringify(unit)} took ${ms.toFixed(0)} ms`)
  }
})

test('marks still pair the way they read: nested, adjacent and mixed with unclosed ones', () => {
  const [p] = fromMarkdown('**a *b*** *c* **d _e_** **open *f*', read()).blocks
  assert.deepEqual(p.content, [
    {type: 'strong', children: [text('a '), {type: 'em', children: [text('b')]}]},
    text(' '),
    {type: 'em', children: [text('c')]},
    text(' '),
    {type: 'strong', children: [text('d '), {type: 'em', children: [text('e')]}]},
    text(' **open '),
    {type: 'em', children: [text('f')]},
  ])
})

test('only UTF-8 text without NUL is read: UTF-16, binary and bad bytes are not', () => {
  assert.equal(decodeText(utf8('﻿# Hi\nthere')), '# Hi\nthere')
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x23, 0x00])), null)
  assert.equal(decodeText(utf8('a\u0000b')), null)
  assert.equal(decodeText(new Uint8Array([0x61, 0xc3])), null)
})

test('an import reads each file once, skips what is not text or not valid, and links only to notes that will exist', async () => {
  let k = 0
  const deep = Array.from({length: 120}, (_, d) => `${'  '.repeat(d)}- level`).join('\n')
  const {ready, skip} = await readImport(
    [
      file('A.md', utf8('# Alpha\n\nSee [[Beta]], [[Old note]], [[Skipped]] and [[Nowhere]].')),
      file('Beta.md', utf8('Body')),
      file('Skipped.md', utf8(`# Skipped\n\n${deep}`)),
      file('wide.txt', new Uint8Array([0xff, 0xfe, 0x48, 0x00])),
      file('nul.md', utf8('a\u0000b')),
    ],
    [note('old', 'Old note')],
    () => `note-${++k}`,
  )
  assert.deepEqual(
    ready.map((r) => [r.id, r.title]),
    [
      ['note-1', 'Alpha'],
      ['note-2', 'Beta'],
    ],
  )
  assert.deepEqual(skip, [
    {name: 'Skipped.md', why: 'could not be read'},
    {name: 'wide.txt', why: 'not text'},
    {name: 'nul.md', why: 'not text'},
  ])
  const links = ready[0].blocks[0].content!.filter((x) => x.type === 'wikilink')
  assert.deepEqual(
    links.map((x) => [x.target, x.docId]),
    [
      ['Beta', 'note-2'],
      ['Old note', 'old'],
      ['Skipped', undefined],
      ['Nowhere', undefined],
    ],
  )
})

test('an imported link finds its note whether the title or the link spells an accent composed or decomposed', async () => {
  let k = 0
  const {ready} = await readImport(
    [file('Links.md', utf8('# Links\n\n[[Café plan]], [[Re\u0301sume\u0301]] and [[Naïve]].')), file('Cafe\u0301 plan.md', utf8('Body'))],
    [note('cv', 'Résumé'), note('naive', 'Nai\u0308ve')],
    () => `note-${++k}`,
  )
  const links = ready[0].blocks[0].content!.filter((x) => x.type === 'wikilink')
  assert.deepEqual(
    links.map((x) => x.docId),
    ['note-2', 'cv', 'naive'],
  )
})

test('links typed with a straight apostrophe find titles typeset with a curly one, and the other way round', async () => {
  let k = 0
  const {ready} = await readImport(
    [file('Links.md', utf8("# Links\n\n[[Mum's birthday]] and [[Gran\u2019s garden]].")), file("Gran's garden.md", utf8('Body'))],
    [note('mum', 'Mum\u2019s birthday')],
    () => `note-${++k}`,
  )
  const links = ready[0].blocks[0].content!.filter((x) => x.type === 'wikilink')
  assert.deepEqual(
    links.map((x) => [x.target, x.docId]),
    [
      ["Mum's birthday", 'mum'],
      ['Gran\u2019s garden', 'note-2'],
    ],
  )
})

test('script and data link targets come in as plain words', () => {
  const [p, img] = fromMarkdown('[x](javascript:alert(1)) <javascript:alert(2)> [y](data:text/html,hi) [ok](https://example.com)\n\n![pic](javascript:alert(3))', read()).blocks
  assert.deepEqual(p.content, [text('x javascript:alert(2) y '), {type: 'link', href: 'https://example.com', children: [text('ok')]} as Inline])
  assert.deepEqual(img.content, [text('pic')])
})

test('parsing a link inside a label keeps the outer link cursor after its destination', () => {
  const [p] = fromMarkdown('Read [the [guide](data:text/plain,guide)](https://example.com/guide) next.', read()).blocks
  assert.deepEqual(p.content, [
    text('Read '),
    {type: 'link', href: 'https://example.com/guide', children: [text('the guide')]},
    text(' next.'),
  ])
})

test('round trips at the edges: tags with commas, image alt with a bracket, a heading ending in #, empty front matter, a bare # line', () => {
  const odd = note('o', 'Odd', [{id: 'h', type: 'heading', level: 2, content: [text('Notes #')]}, {id: 'i', type: 'image', src: 'https://example.com/a.png', alt: 'a]b'} as Block], ['a, b', 'c'])
  const back = fromMarkdown(toMarkdown(odd, {title: titleIn(new Map())}), read())
  assert.deepEqual(back.tags, ['a, b', 'c'])
  assert.deepEqual(back.blocks[0].content, [text('Notes #')])
  assert.equal((back.blocks[1] as {alt?: string}).alt, 'a]b')
  assert.deepEqual(fromMarkdown('---\n---\n# T\nWords', read()).blocks.map((b) => b.type), ['paragraph'])
  assert.equal(fromMarkdown('# \n\nWords', read('From name')).title, 'From name')
})

test('a run that can open and close skips a partner when their lengths add to a multiple of three', () => {
  const marks = (s: string) => fromMarkdown(s, read()).blocks[0].content
  assert.deepEqual(marks('**2*3=6**'), [{type: 'strong', children: [text('2*3=6')]}])
  assert.deepEqual(marks('*foo**bar*'), [{type: 'em', children: [text('foo**bar')]}])
  assert.deepEqual(marks('*foo**bar**baz*'), [{type: 'em', children: [text('foo'), {type: 'strong', children: [text('bar')]}, text('baz')]}])
  assert.deepEqual(marks('*foo**bar***'), [{type: 'em', children: [text('foo'), {type: 'strong', children: [text('bar')]}]}])
  assert.deepEqual(marks('foo***bar***baz'), [text('foo'), {type: 'em', children: [{type: 'strong', children: [text('bar')]}]}, text('baz')])
})

test('a quote line runs on into the unmarked lines that follow it, until a blank line or a new block', () => {
  const blocks = (s: string) => fromMarkdown(s, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(blocks('> Wrapped quote\nthat keeps going\n\nAfter'), [
    ['pullquote', [text('Wrapped quote that keeps going')]],
    ['paragraph', [text('After')]],
  ])
  assert.deepEqual(blocks('> Quote\n>\n> More\nstill more'), [
    ['pullquote', [text('Quote')]],
    ['pullquote', [text('More still more')]],
  ])
  assert.deepEqual(blocks('> Quote\n- item'), [
    ['pullquote', [text('Quote')]],
    ['list', undefined],
  ])
  assert.deepEqual(blocks('> Quote\n---\n> Two\n## Head'), [
    ['pullquote', [text('Quote')]],
    ['divider', undefined],
    ['pullquote', [text('Two')]],
    ['heading', [text('Head')]],
  ])
})

test('an unmarked line after a quoted heading, rule, fence or empty item starts its own block, not part of the quote', () => {
  const blocks = (s: string) => fromMarkdown(s, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(blocks('> ## Heading\nOutside'), [
    ['pullquote', [text('## Heading')]],
    ['paragraph', [text('Outside')]],
  ])
  for (const quote of ['> ---', '> ***', '> Title\n> ===', '> ```', '> ```\n> code', '> -', '> > # Deep']) {
    const out = blocks(`${quote}\nOutside`)
    assert.deepEqual(out.at(-1), ['paragraph', [text('Outside')]], JSON.stringify(quote))
    assert.deepEqual(out.map(([type]) => type), ['pullquote', 'paragraph'], JSON.stringify(quote))
  }
  assert.deepEqual(blocks('> # Heading\n> words\nrun on'), [['pullquote', [text('# Heading words run on')]]])
  assert.deepEqual(blocks('> ~~~\n> code\n> ~~~\n> words\nrun on'), [['pullquote', [text('~~~ code ~~~ words run on')]]])
  assert.deepEqual(blocks('> - item\nrun on'), [['pullquote', [text('- item run on')]]])
})

test('an unmarked line after a list item that ends in a heading, rule or fence starts its own block after the list', () => {
  const shape = (s: string) => JSON.parse(JSON.stringify(fromMarkdown(s, read()).blocks, (k, v) => (k === 'id' ? undefined : v)))
  const after = {type: 'paragraph', content: [text('Outside')]}
  assert.deepEqual(shape('- a\n  ```\n  code\nOutside'), [
    {type: 'list', ordered: false, items: [{content: [text('a')], children: [{type: 'code', value: 'code'}]}]},
    after,
  ])
  assert.deepEqual(shape('- a\n  ## Heading\nOutside'), [
    {type: 'list', ordered: false, items: [{content: [text('a')], children: [{type: 'heading', level: 2, content: [text('Heading')]}]}]},
    after,
  ])
  for (const md of ['- # Heading\nOutside', '- a\n  ---\nOutside', '- a\n  > ## Quoted\nOutside', '-\nOutside']) {
    const out = shape(md)
    assert.deepEqual(out.map((b: Block) => b.type), ['list', 'paragraph'], JSON.stringify(md))
    assert.deepEqual(out[1], after, JSON.stringify(md))
  }
  assert.deepEqual(shape('- a\nrun on\n- [ ] b'), [{type: 'list', ordered: false, items: [{content: [text('a run on')]}]}, {type: 'list', ordered: false, task: true, items: [{content: [text('b')], checked: false}]}])
  assert.deepEqual(shape('- [ ] # todo\nrun on'), [{type: 'list', ordered: false, task: true, items: [{content: [text('# todo run on')], checked: false}]}])
})

test('nested quote and list markers, a quote marker inside a fence and indented code all end a quote or item before a lazy line', () => {
  const shape = (s: string) => JSON.parse(JSON.stringify(fromMarkdown(s, read()).blocks, (k, v) => (k === 'id' ? undefined : v)))
  const after = {type: 'paragraph', content: [text('Outside')]}
  for (const md of ['> - > ## Heading\nOutside', '- > - # Heading\nOutside', '> - > ---\nOutside', '>     code\nOutside', '> -      code\nOutside', '> > ~~~\n> > ~~~\n> >     code\nOutside']) {
    const out = shape(md)
    assert.deepEqual(out.at(-1), after, JSON.stringify(md))
    assert.equal(out.filter((b: Block) => b.type === 'paragraph').length, 1, JSON.stringify(md))
  }
  assert.deepEqual(shape('- a\n  ~~~\n  > ~~~\n  code\nOutside'), [
    {type: 'list', ordered: false, items: [{content: [text('a')], children: [{type: 'code', value: '> ~~~\ncode'}]}]},
    after,
  ])
  assert.deepEqual(shape('> ~~~\n> > ~~~\n> code\nOutside').map((b: Block) => b.type), ['pullquote', 'paragraph'])
  const run = (md: string) => shape(md).map((b: Block) => [b.type, b.content])
  assert.deepEqual(run('> > ~~~\n> > ~~~\n> > words\nrun on'), [['pullquote', [text('> ~~~ > ~~~ > words run on')]]])
  assert.deepEqual(run('> words\n>     more\nrun on'), [['pullquote', [text('words more run on')]]])
  assert.deepEqual(run('> - > words\nrun on'), [['pullquote', [text('- > words run on')]]])
  for (const unit of ['> - ', '- > ', '> 1. ', '> > ~~~\n']) {
    const src = fill(unit)
    const t = performance.now()
    fromMarkdown(src, read())
    assert.ok(performance.now() - t < 500, JSON.stringify(unit))
  }
})

test('a new list item in a quote starts fresh: its indented code ends the quote and it closes a fence from the item before', () => {
  const run = (md: string) => fromMarkdown(md, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(run('> - words\n> -     code\nOutside'), [
    ['pullquote', [text('- words -     code')]],
    ['paragraph', [text('Outside')]],
  ])
  assert.deepEqual(run('> - ~~~\n> - words\nrun on'), [['pullquote', [text('- ~~~ - words run on')]]])
  assert.deepEqual(run('> - ~~~\n>   code\n>   ~~~\n>   words\nrun on'), [['pullquote', [text('- ~~~ code ~~~ words run on')]]])
  assert.deepEqual(run('> words\n> 2.     more\nrun on'), [['pullquote', [text('words 2.     more run on')]]])
  for (const unit of ['> - ~~~\n', '> -     a\n']) {
    const src = fill(unit)
    const t = performance.now()
    fromMarkdown(src, read())
    assert.ok(performance.now() - t < 500, JSON.stringify(unit))
  }
})

test('a sibling item ends the item before, and a fence opened on its continuation line ends with it', () => {
  const run = (md: string) => fromMarkdown(md, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(run('> 1. words\n> 2.     code\nOutside'), [
    ['pullquote', [text('1. words 2.     code')]],
    ['paragraph', [text('Outside')]],
  ])
  assert.deepEqual(run('> - words\n>   ~~~\n> - words\nrun on'), [['pullquote', [text('- words ~~~ - words run on')]]])
  assert.deepEqual(run('> words\n> 2.     more\nrun on'), [['pullquote', [text('words 2.     more run on')]]])
  assert.deepEqual(run('> 1. words\n>    2. more\nrun on'), [['pullquote', [text('1. words 2. more run on')]]])
  assert.deepEqual(run('> - a\n>   - b\n>   ~~~\n> - c\nrun on'), [['pullquote', [text('- a - b ~~~ - c run on')]]])
  assert.deepEqual(run('> - a\nrun on\n>   ~~~\n> - b\nrun on'), [['pullquote', [text('- a run on ~~~ - b run on')]]])
  for (const unit of ['> - > - ', '> 1. a\n> 2.     b\n', '> - a\n>   ~~~\n']) {
    const src = fill(unit)
    const t = performance.now()
    fromMarkdown(src, read())
    assert.ok(performance.now() - t < 500, JSON.stringify(unit))
  }
  const deep = `${'> - '.repeat(20000)}a\n${'> '.repeat(20000)}b\n`
  const t = performance.now()
  fromMarkdown(deep, read())
  assert.ok(performance.now() - t < 500, 'deep nesting')
})

test('a fence, heading or rule at the content column of an item four or more columns in still ends a quote before a lazy line', () => {
  const run = (md: string) => fromMarkdown(md, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(run('> 10. words\n>     ~~~\nOutside'), [
    ['pullquote', [text('10. words ~~~')]],
    ['paragraph', [text('Outside')]],
  ])
  for (const md of ['> 10. words\n>     # Heading\nOutside', '> 10. words\n>     ---\nOutside', '> 100. words\n>      ```\nOutside']) {
    assert.deepEqual(run(md).at(-1), ['paragraph', [text('Outside')]], JSON.stringify(md))
  }
  assert.deepEqual(run('> 10. words\n>         more\nrun on'), [['pullquote', [text('10. words more run on')]]])
})

test('a quote nested in an item four or more columns in is found past that item\'s content column', () => {
  const run = (md: string) => fromMarkdown(md, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(run('> 10. > 10. words\n>     >     ~~~\nOutside'), [
    ['pullquote', [text('10. > 10. words >     ~~~')]],
    ['paragraph', [text('Outside')]],
  ])
  assert.deepEqual(run('> 10. > 10. words\n>     >         more\nrun on'), [['pullquote', [text('10. > 10. words >         more run on')]]])
  assert.deepEqual(run('> - > - words\n>   >   ~~~\nOutside').at(-1), ['paragraph', [text('Outside')]])
})

test('a fence in a quote nested in an item four or more columns in stays open past that item\'s content column', () => {
  const run = (md: string) => fromMarkdown(md, read()).blocks.map((b) => [b.type, b.content])
  assert.deepEqual(run('> 10. > 10. words\n>     >     ~~~\n>     >     code\nOutside'), [
    ['pullquote', [text('10. > 10. words >     ~~~ >     code')]],
    ['paragraph', [text('Outside')]],
  ])
  assert.deepEqual(run('> 10. > 10. words\n>     >     ~~~\n>     >     code\n>     >     ~~~\n>     >     after\nOutside'), [
    ['pullquote', [text('10. > 10. words >     ~~~ >     code >     ~~~ >     after Outside')]],
  ])
})

test('lazy lines under thousands of open items cost no more than their own length', () => {
  for (const src of [`${'> - '.repeat(20000)}a\n${'b\n'.repeat(20000)}`, `${'> - '.repeat(20000)}a\n${'> b\n'.repeat(20000)}`]) {
    const ms = Math.min(
      ...[1, 2, 3].map(() => {
        const t = performance.now()
        fromMarkdown(src, read())
        return performance.now() - t
      }),
    )
    assert.ok(ms < 200, `${JSON.stringify(src.slice(0, 8))} took ${ms.toFixed(0)} ms`)
  }
})

test('marks whose search floor was paired away still parse in linear time', () => {
  const ms = (n: number) => {
    const src = '_a '.repeat(n) + '**a*b** '.repeat(n)
    return Math.min(
      ...[1, 2, 3].map(() => {
        const t = performance.now()
        fromMarkdown(src, read())
        return performance.now() - t
      }),
    )
  }
  const n = Math.floor(KB256 / 11)
  const took = ms(n)
  assert.ok(took < 500, `${n} pairs took ${took.toFixed(0)} ms`)
  assert.deepEqual(fromMarkdown('_a **a*b**', read()).blocks[0].content, [text('_a '), {type: 'strong', children: [text('a*b')]}])
})

test('an image on its own line after a quote stays an image', () => {
  assert.deepEqual(
    fromMarkdown('> Quote\n![pic](photo.png)', read()).blocks.map((b) => b.type),
    ['pullquote', 'image'],
  )
})

// Export names untitled notes Untitled.md, Untitled 2.md, Untitled 3.md (fileNames in markdown-out.ts) and writes no
// title heading for them, so import reads every one of those names as no title, not only the first.
test('untitled notes exported together all come back untitled, not as Untitled 2 and Untitled 3', async () => {
  const notes = [note('u1', '', [{id: 'p', type: 'paragraph', content: [text('One')]}]), note('u2', ''), note('u3', '  ')]
  const names = fileNames(notes.map((n) => n.title))
  assert.deepEqual(names, ['Untitled.md', 'Untitled 2.md', 'Untitled 3.md'])
  let n = 0
  const files = notes.map((x, i) => file(names[i], utf8(toMarkdown(x, {title: titleIn(new Map())}))))
  const {ready, skip} = await readImport(files, [], () => `new-${++n}`)
  assert.deepEqual(skip, [])
  assert.deepEqual(ready.map((r) => r.title), ['', '', ''])
  const named = await readImport([file('Untitled 2 plan.md', utf8('Words')), file('Untitled2.md', utf8('Words'))], [], () => `new-${++n}`)
  assert.deepEqual(named.ready.map((r) => r.title), ['Untitled 2 plan', 'Untitled2'])
})
