import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validate} from 'portable-doc/packages/validate/index.js'
import {fileNames, toMarkdown} from './markdown-out.ts'
import {fromMarkdown, sortFiles, type Read} from './markdown-in.ts'
import {titleIn, type Block, type Inline, type Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const wrap = (type: string, ...children: Inline[]): Inline => ({type, children})
const note = (id: string, title: string, blocks: Block[], tags: string[] = []): Note => ({id, title, notebook: 'nb', tags, blocks, links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})

const pier = note('pier', 'Pier walk', [])
const plan = note(
  'plan',
  'Boat plan',
  [
    {id: 'h', type: 'heading', level: 2, content: [text('Before we sail')]},
    {
      id: 'p',
      type: 'paragraph',
      content: [
        text('Buy '),
        wrap('strong', text('rope')),
        text(', '),
        wrap('em', text('chain '), wrap('strong', text('links'))),
        text(', '),
        {type: 'code', value: 'knot()'},
        text(', '),
        wrap('strikethrough', text('net')),
        text(', '),
        wrap('underline', text('buoy')),
        text(', '),
        {type: 'link', href: 'https://example.com/dock', children: [text('the dock')]} as Inline,
        text(' near '),
        {type: 'wikilink', target: 'Pier walk', docId: 'pier', children: [text('Pier walk')]},
        text('. 2 * 3 = 6, snake_case, [brackets] and a #hash.'),
      ],
    },
    {
      id: 'l',
      type: 'list',
      ordered: false,
      items: [
        {content: [text('Hull')]},
        {content: [text('Sails')], children: [{id: 'l2', type: 'list', ordered: true, start: 3, items: [{content: [text('Main')]}, {content: [wrap('em', text('Jib'))]}]}]},
      ],
    },
    {id: 't', type: 'list', ordered: false, task: true, items: [{content: [text('Check the engine')], checked: true}, {content: [text('Fill the tank')], checked: false, children: [{id: 't2', type: 'list', ordered: false, task: true, items: [{content: [text('Diesel')], checked: false}]}]}]},
    {id: 'c', type: 'code', lang: 'sh', value: 'echo "```"\nls -la'} as Block,
    {id: 'q', type: 'pullquote', content: [text('Fair winds')]},
    {id: 'n', type: 'list', ordered: true, items: [{content: [text('One')]}, {content: [text('Two')]}]},
    {id: 'h1', type: 'heading', level: 1, content: [text('# Not a title')]},
    {id: 'p2', type: 'paragraph', content: [text('- not a list, 1. not a number')]},
  ],
  ['boat', 'with space'],
)
const byId = new Map([pier, plan].map((n) => [n.id, n]))
const title = titleIn(byId)
const byTitle = (t: string) => [...byId.values()].find((n) => n.title.toLowerCase() === t.toLowerCase())?.id

const counter = () => {
  let n = 0
  return () => `b${++n}`
}
const read = (fallback = 'From file'): Read => ({fallback, id: counter(), resolve: byTitle})
const noIds = (x: unknown): unknown => (Array.isArray(x) ? x.map(noIds) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'id').map(([k, v]) => [k, noIds(v)])) : x)
const clean = (blocks: Block[]) => assert.deepEqual(validate({blocks}), {ok: true})

test('a note goes out as Markdown and comes back as the same body, title and tags', () => {
  const md = toMarkdown(plan, {title, notebook: 'Sea'})
  const back = fromMarkdown(md, read())
  assert.equal(back.title, 'Boat plan')
  assert.deepEqual(back.tags, ['boat', 'with space'])
  assert.deepEqual(noIds(back.blocks), noIds(plan.blocks))
  clean(back.blocks)
  const ids = JSON.stringify(back.blocks).match(/"id":"[^"]+"/g)!
  assert.equal(new Set(ids).size, 11)
})

test('the Markdown reads like Markdown: front matter, title, marks, lists, tasks, links, code and quote', () => {
  const md = toMarkdown(plan, {title, notebook: 'Sea'})
  assert.equal(
    md,
    [
      '---',
      'tags: ["boat","with space"]',
      'notebook: "Sea"',
      '---',
      '',
      '# Boat plan',
      '',
      '## Before we sail',
      '',
      'Buy **rope**, *chain **links***, `knot()`, ~~net~~, <u>buoy</u>, [the dock](https://example.com/dock) near [[Pier walk]]. 2 \\* 3 = 6, snake\\_case, \\[brackets\\] and a #hash.',
      '',
      '- Hull',
      '- Sails',
      '',
      '  3. Main',
      '  4. *Jib*',
      '',
      '- [x] Check the engine',
      '- [ ] Fill the tank',
      '',
      '  - [ ] Diesel',
      '',
      '````sh',
      'echo "```"',
      'ls -la',
      '````',
      '',
      '> Fair winds',
      '',
      '1. One',
      '2. Two',
      '',
      '# \\# Not a title',
      '',
      '\\- not a list, 1. not a number',
      '',
    ].join('\n'),
  )
})

test('a renamed link target goes out under its current title, and words that differ keep them as an alias', () => {
  const renamed = note('r', 'Links', [
    {id: 'p', type: 'paragraph', content: [{type: 'wikilink', target: 'Pier', docId: 'pier', children: [text('Pier')]}, text(' and '), {type: 'wikilink', target: 'Pier walk', docId: 'pier', alias: 'the pier', children: [text('the pier')]}, text(' and '), {type: 'wikilink', target: 'Gone', children: [text('Gone')]}]},
  ])
  const md = toMarkdown(renamed, {title})
  assert.match(md, /\[\[Pier walk\]\] and \[\[Pier walk\|the pier\]\] and \[\[Gone\]\]/)
  const back = fromMarkdown(md, read())
  assert.deepEqual(back.blocks[0].content, [
    {type: 'wikilink', target: 'Pier walk', docId: 'pier', children: [text('Pier walk')]},
    text(' and '),
    {type: 'wikilink', target: 'Pier walk', docId: 'pier', alias: 'the pier', children: [text('the pier')]},
    text(' and '),
    {type: 'wikilink', target: 'Gone', children: [text('Gone')]},
  ])
})

test('shapes the editor also stores go out: text fields, bare string items, blockquote, deep headings, divider, image', () => {
  const odd = note('o', 'Odd', [
    {id: 'a', type: 'heading', level: 5, text: 'Deep'},
    {id: 'b', type: 'paragraph', text: 'Plain text field'},
    {id: 'c', type: 'list', items: ['bare', [text('array')]]},
    {id: 'd', type: 'blockquote', content: [text('Quoted')]},
    {id: 'e', type: 'divider'},
    {id: 'f', type: 'image', src: 'https://example.com/a.png', alt: 'A boat'} as Block,
    {id: 'g', type: 'paragraph', content: []},
    {id: 'h', type: 'paragraph', content: [text('line one\nline two')]},
  ])
  assert.equal(toMarkdown(odd, {title}), '# Odd\n\n##### Deep\n\nPlain text field\n\n- bare\n- array\n\n> Quoted\n\n---\n\n![A boat](https://example.com/a.png)\n\nline one\\\nline two\n')
  const back = fromMarkdown(toMarkdown(odd, {title}), read())
  assert.deepEqual(back.blocks.map((b) => [b.type, b.level]), [['heading', 3], ['paragraph', undefined], ['list', undefined], ['pullquote', undefined], ['divider', undefined], ['image', undefined], ['paragraph', undefined]])
  assert.deepEqual(back.blocks[6].content, [text('line one\nline two')])
  clean(back.blocks)
})

test('a line after a break that starts like a heading, list or number stays text in a paragraph, quote and list item', () => {
  const words = [text('Plan\n# not a heading\n- milk\n2. eggs')]
  const odd = note('o', 'Odd', [
    {id: 'p', type: 'paragraph', content: words},
    {id: 'q', type: 'blockquote', content: words},
    {id: 'l', type: 'list', items: [{content: words}]},
  ])
  const back = fromMarkdown(toMarkdown(odd, {title}), read())
  assert.deepEqual(back.blocks.map((b) => b.type), ['paragraph', 'pullquote', 'list'])
  assert.deepEqual(back.blocks[0].content, words)
  assert.deepEqual(back.blocks[1].content, words)
  assert.deepEqual(noIds(back.blocks[2].items), [{content: words}])
})

test('a link stored under a draft id goes out under its note’s current title and comes back linked', () => {
  const drafted = note('d', 'Draft link', [{id: 'p', type: 'paragraph', content: [{type: 'wikilink', target: 'Pier', docId: 'drafts.pier', children: [text('Pier')]}]}])
  const md = toMarkdown(drafted, {title})
  assert.match(md, /^\[\[Pier walk\]\]$/m)
  assert.deepEqual(fromMarkdown(md, read()).blocks[0].content, [{type: 'wikilink', target: 'Pier walk', docId: 'pier', children: [text('Pier walk')]}])
})

test('a line after a break that underlines like a heading or starts indented stays text in a paragraph, quote and list item', () => {
  for (const words of ['Total\n===', 'Total\n==', 'Total\n--', 'Plan\n  # not a heading', 'Plan\n  - milk', 'Plan\n  ---', 'Plan\n   2. eggs', '  # not a heading either']) {
    const odd = note('o', 'Odd', [
      {id: 'p', type: 'paragraph', content: [text(words)]},
      {id: 'q', type: 'blockquote', content: [text(words)]},
      {id: 'l', type: 'list', items: [{content: [text(words)]}]},
    ])
    const kept = [text(words.replace(/^[ \t]+/gm, ''))]
    const back = fromMarkdown(toMarkdown(odd, {title}), read())
    assert.deepEqual(back.blocks.map((b) => b.type), ['paragraph', 'pullquote', 'list'], JSON.stringify(words))
    assert.deepEqual(back.blocks[0].content, kept, JSON.stringify(words))
    assert.deepEqual(back.blocks[1].content, kept, JSON.stringify(words))
    assert.deepEqual(noIds(back.blocks[2].items), [{content: kept}], JSON.stringify(words))
  }
})

test('an empty or untitled note goes out and comes back empty and untitled', () => {
  assert.equal(toMarkdown(note('e', '', []), {title}), '')
  const back = fromMarkdown('', read(''))
  assert.deepEqual(back, {title: '', tags: [], blocks: []})
  const untitled = fromMarkdown(toMarkdown(note('u', '', [{id: 'p', type: 'paragraph', content: [text('Just words')]}]), {title}), read(''))
  assert.equal(untitled.title, '')
  assert.deepEqual(noIds(untitled.blocks), [{type: 'paragraph', content: [text('Just words')]}])
})

test('a title ending in # or holding marks goes out escaped and comes back as typed', () => {
  assert.equal(toMarkdown(note('c', 'C#', []), {title}), '# C\\#\n')
  for (const t of ['C#', 'Plan #', '*draft*', '1. first']) assert.equal(fromMarkdown(toMarkdown(note('t', t, []), {title}), read()).title, t)
})

test('Windows line ends, no front matter and no heading: the file name is the title', () => {
  const back = fromMarkdown('Some words\r\nmore words\r\n\r\n* one\r\n* [X] two\r\n', read('Shopping'))
  assert.equal(back.title, 'Shopping')
  assert.deepEqual(back.tags, [])
  assert.deepEqual(noIds(back.blocks), [
    {type: 'paragraph', content: [text('Some words more words')]},
    {type: 'list', ordered: false, items: [{content: [text('one')]}]},
    {type: 'list', ordered: false, task: true, items: [{content: [text('two')], checked: true}]},
  ])
})

test('a first heading led by up to three spaces is still the title; four spaces make it code', () => {
  for (const lead of [' ', '  ', '   ']) {
    const back = fromMarkdown(`${lead}# Plan\n\nWords\n`, read())
    assert.equal(back.title, 'Plan', JSON.stringify(lead))
    assert.deepEqual(noIds(back.blocks), [{type: 'paragraph', content: [text('Words')]}])
  }
  assert.equal(fromMarkdown('\n  # Plan ##\n', read()).title, 'Plan')
  assert.equal(fromMarkdown('    # Plan\n', read()).title, 'From file')
  assert.equal(fromMarkdown(' ## Plan\n', read()).title, 'From file')
})

test('front matter tags in every common spelling, and a heading that is not first stays in the body', () => {
  const tags = (fm: string) => fromMarkdown(`---\n${fm}\n---\nWords\n`, read()).tags
  assert.deepEqual(tags('tags: [a, "b c", #d]'), ['a', 'b c', 'd'])
  assert.deepEqual(tags('tags:\n  - a\n  - b'), ['a', 'b'])
  assert.deepEqual(tags('tags: a, b'), ['a', 'b'])
  assert.deepEqual(tags('title: x\ntags: solo'), ['solo'])
  const late = fromMarkdown('Intro\n\n# Later', read('Name'))
  assert.equal(late.title, 'Name')
  assert.deepEqual(late.blocks.map((b) => b.type), ['paragraph', 'heading'])
})

test('Markdown from other apps: tabs, four-space nesting, lazy lines, setext, numbered with ), tables and loose code', () => {
  const md = ['Title line', '===', '', '1) first', '\tthe rest', '2) second', '    - inner', '    lazy', '', '| a | b |', '|---|---|', '', '~~~', 'a < b', '~~~', 'Sub', '---', '***'].join('\n')
  const back = fromMarkdown(md, read())
  assert.deepEqual(noIds(back.blocks), [
    {type: 'heading', level: 1, content: [text('Title line')]},
    {type: 'list', ordered: true, items: [{content: [text('first the rest')]}, {content: [text('second')], children: [{type: 'list', ordered: false, items: [{content: [text('inner lazy')]}]}]}]},
    {type: 'paragraph', content: [text('| a | b |')]},
    {type: 'paragraph', content: [text('|---|---|')]},
    {type: 'code', value: 'a < b'},
    {type: 'heading', level: 2, content: [text('Sub')]},
    {type: 'divider'},
  ])
  clean(back.blocks)
})

test('inline Markdown that is not ours: underscores, autolinks, images in text, unclosed marks and escapes', () => {
  const [p] = fromMarkdown('__bold__ _it_ a_b_c <https://example.com> ![pic](https://example.com/p.png) **open \\*star\\* `` a`b ``', read()).blocks
  assert.deepEqual(p.content, [
    wrap('strong', text('bold')),
    text(' '),
    wrap('em', text('it')),
    text(' a_b_c '),
    {type: 'link', href: 'https://example.com', children: [text('https://example.com')]},
    text(' '),
    {type: 'link', href: 'https://example.com/p.png', children: [text('pic')]},
    text(' **open *star* '),
    {type: 'code', value: 'a`b'},
  ])
})

test('a bare web address in imported text becomes a link without the closing dot', () => {
  const [p] = fromMarkdown('see https://example.com.', read()).blocks
  assert.deepEqual(p.content, [text('see '), {type: 'link', href: 'https://example.com', children: [text('https://example.com')]}, text('.')])
})

test('a link to a note being imported in the same batch, or one that exists by another case, resolves', () => {
  const resolve = (t: string) => ({'pier walk': 'pier', 'new one': 'note-new'})[t.toLowerCase()]
  const [p] = fromMarkdown('[[PIER WALK]] [[New one]] [[Nowhere]]', {fallback: '', id: counter(), resolve}).blocks
  assert.deepEqual(p.content!.filter((x) => x.type === 'wikilink').map((x) => x.docId), ['pier', 'note-new', undefined])
})

test('files: Markdown and text are taken, big or other files are skipped with the reason', () => {
  const {take, skip} = sortFiles([
    {name: 'a.md', size: 10},
    {name: 'b.MARKDOWN', size: 10},
    {name: 'c.txt', size: 10},
    {name: 'd.pdf', size: 10},
    {name: 'e.md', size: 10_000_000},
  ])
  assert.deepEqual(take.map((f) => f.name), ['a.md', 'b.MARKDOWN', 'c.txt'])
  assert.deepEqual(skip, [
    {name: 'd.pdf', why: 'not Markdown'},
    {name: 'e.md', why: 'over 256 KB'},
  ])
})

test('notebook files get safe, unique names, unicode kept', () => {
  assert.deepEqual(fileNames(['Plan', 'plan', 'a/b: c?', '', '  ', 'Øl på brygga', '.hidden']), ['Plan.md', 'plan 2.md', 'a - b - c.md', 'Untitled.md', 'Untitled 2.md', 'Øl på brygga.md', 'hidden.md'])
})

test('notebook files never take a name Windows keeps for a device', () => {
  assert.deepEqual(fileNames(['CON', 'nul', 'Aux.notes', 'com1', 'LPT9 ', 'COM¹', 'conin$', 'Prn .txt']), ['_CON.md', '_nul.md', '_Aux.notes.md', '_com1.md', '_LPT9.md', '_COM¹.md', '_conin$.md', '_Prn .txt.md'])
  assert.deepEqual(fileNames(['Console', 'Nullable', 'Com10', 'auxiliary', 'Prn: list', 'CON', '_CON']), ['Console.md', 'Nullable.md', 'Com10.md', 'auxiliary.md', 'Prn - list.md', '_CON.md', '_CON 2.md'])
})

test('filename truncation keeps a whole supplementary character and names are unique under Unicode normalization', () => {
  const stem = 'a'.repeat(99)
  assert.deepEqual(fileNames([`${stem}🚤z`, 'Ébauche', 'E\u0301BAUCHE']), [`${stem}🚤.md`, 'Ébauche.md', 'E\u0301BAUCHE 2.md'])
  const long = '🚤'.repeat(100)
  assert.deepEqual(fileNames([long, long, 'A\u007fB', 'A\ud800B']), [`${'🚤'.repeat(62)}.md`, `${'🚤'.repeat(62)} 2.md`, 'A - B.md', 'A\ufffdB.md'])
})

test('inline code keeps significant padding and literal backticks on round-trip', () => {
  const content: Inline[] = [' x ', '  ', '`x', 'x`', ' x y', 'x y ', 'a`b'].flatMap((value) => [{type: 'code', value}, text(' / ')])
  content.pop()
  const n = note('code-spans', 'Code', [{id: 'p', type: 'paragraph', content}])
  const md = toMarkdown(n, {title})
  assert.equal(md, '# Code\n\n`  x  ` / `  ` / `` `x `` / `` x` `` / ` x y` / `x y ` / ``a`b``\n')
  assert.deepEqual(fromMarkdown(md, read()).blocks[0].content, content)
})

test('an empty list item keeps its nested list on Markdown round-trip', () => {
  const source = '- \n  - Child\n'
  const {blocks} = fromMarkdown(source, read(''))
  const md = toMarkdown(note('empty-parent', '', blocks), {title})
  assert.equal(md, source)
  assert.deepEqual(noIds(fromMarkdown(md, read('')).blocks), [
    {type: 'list', ordered: false, items: [{content: [], children: [
      {type: 'list', ordered: false, items: [{content: [text('Child')]}]},
    ]}]},
  ])
})

test('an empty list item keeps later child blocks separated in Markdown', () => {
  const source = '- \n  - Child\n\n  Details\n'
  const {blocks} = fromMarkdown(source, read(''))
  const md = toMarkdown(note('empty-parent', '', blocks), {title})
  assert.equal(md, source)
  assert.deepEqual(noIds(fromMarkdown(md, read('')).blocks), noIds(blocks))
})

test('nested paragraphs stay separate from each other and from their list item', () => {
  const n = note('details', 'Details', [{id: 'l', type: 'list', ordered: false, items: [
    {content: [text('Parent')], children: [
      {id: 'a', type: 'paragraph', content: [text('First paragraph')]},
      {id: 'b', type: 'paragraph', content: [text('Second paragraph')]},
    ]},
    {content: [text('Sibling')]},
  ]}])
  const {blocks} = fromMarkdown(toMarkdown(n, {title}), read())
  assert.deepEqual(noIds(blocks), noIds(n.blocks))
  clean(blocks)
})

test('a paragraph line that starts with | after a hard break stays in its paragraph on round-trip', () => {
  for (const value of ['Ports\n| 22 | 80 |', '| a\nb', '|']) {
    const n = note('pipes', 'Pipes', [{id: 'p', type: 'paragraph', content: [text(value)]}])
    const {blocks} = fromMarkdown(toMarkdown(n, {title}), read())
    assert.deepEqual(noIds(blocks), noIds(n.blocks), value)
    clean(blocks)
  }
})

test('a numbered list keeps every item when its numbers would leave the nine digits Markdown allows', () => {
  const items = [{content: [text('One')]}, {content: [text('Two')]}, {content: [text('Three')]}]
  for (const [start, back] of [[999_999_998, 999_999_998], [999_999_999, 999_999_999], [5_000_000_000, 999_999_999], [-2, 0]]) {
    const n = note('far', 'Far', [{id: 'l', type: 'list', ordered: true, start, items}])
    const md = toMarkdown(n, {title})
    assert.ok(md.split('\n').every((l) => !/^-?\d{10,}[.)]|^-\d/.test(l)), md)
    const {blocks} = fromMarkdown(md, read())
    assert.deepEqual(noIds(blocks), [{type: 'list', ordered: true, start: back, items}], String(start))
    clean(blocks)
  }
})

test('a heading that ends in # and then spaces or a line break keeps its # through export and import', () => {
  for (const tail of [' ', '\t', '  ', '\n']) {
    for (const words of ['Learn C#', 'Step #', 'Tags ##']) {
      const n = note('h', 'Hash', [{id: 'h', type: 'heading', level: 2, content: [text(words + tail)]}])
      const back = fromMarkdown(toMarkdown(n, {title}), read())
      assert.deepEqual(noIds(back.blocks), [{type: 'heading', level: 2, content: [text(words)]}], JSON.stringify(words + tail))
    }
  }
})

test('a link to a note whose title holds | [ ] or a backslash keeps its target and words through export and import', () => {
  for (const title of ['Q3 | Plans', '[Draft] Plan', 'Notes]] and more', 'C:\\temp\\', 'a\\|b']) {
    const target = note('target', title, [])
    const plain: Inline = {type: 'wikilink', target: title, docId: 'target', children: [text(title)]}
    const aliased: Inline = {type: 'wikilink', target: title, docId: 'target', alias: 'see [this] | that', children: [text('see [this] | that')]}
    const from = note('from', 'From', [{id: 'p', type: 'paragraph', content: [plain, text(' and '), aliased]}])
    const md = toMarkdown(from, {title: titleIn(new Map([['target', target]]))})
    const [p] = fromMarkdown(md, {fallback: '', id: counter(), resolve: (t) => (t === title ? 'target' : undefined)}).blocks
    assert.deepEqual(
      p.content,
      [
        {type: 'wikilink', target: title, docId: 'target', children: [text(title)]},
        text(' and '),
        {type: 'wikilink', target: title, docId: 'target', alias: 'see [this] | that', children: [text('see [this] | that')]},
      ],
      md,
    )
  }
})

test('a backslash inside [[…]] before anything but | [ ] or a backslash stays part of the title', () => {
  const [p] = fromMarkdown('[[C:\\temp]] [[a\\*b|c]]', {fallback: '', id: counter(), resolve: () => undefined}).blocks
  assert.deepEqual(p.content!.filter((x) => x.type === 'wikilink').map((x) => [x.target, x.alias]), [['C:\\temp', undefined], ['a\\*b', 'c']])
})

test('a title cut to the length limit never leaves a name Windows keeps for a device', () => {
  const spaced = (device: string, n: number) => `${device}${' '.repeat(n)}tail`
  assert.deepEqual(fileNames([spaced('AUX', 97), spaced('nul', 120), spaced('Com1', 96)]), ['_AUX.md', '_nul.md', '_Com1.md'])
  assert.deepEqual(fileNames([`LPT1${'\u3000'.repeat(90)}${'語'.repeat(5)}`]), ['_LPT1.md'])
  assert.deepEqual(fileNames([spaced('AUX', 95), `CON.${'🚤'.repeat(100)}`]), [`AUX${' '.repeat(95)}ta.md`, `_CON.${'🚤'.repeat(61)}.md`])
})

test('an untitled, untagged note that opens with a divider keeps the words before the next divider on round-trip', () => {
  const rule = (id: string): Block => ({id, type: 'divider'})
  const para = (id: string, s: string): Block => ({id, type: 'paragraph', content: [text(s)]})
  const cases: Block[][] = [
    [rule('a'), para('b', 'Todo: buy rope'), rule('c'), para('d', 'After')],
    [rule('a'), {id: 'b', type: 'list', ordered: false, items: [{content: [text('rope')]}]}, rule('c')],
    [rule('a'), {id: 'b', type: 'heading', level: 2, content: [text('Heading')]}, rule('c')],
    [rule('a'), rule('b'), para('c', 'Tail')],
    [rule('a')],
  ]
  for (const blocks of cases) {
    const md = toMarkdown(note('u', '', blocks), {title})
    const back = fromMarkdown(md, read(''))
    assert.equal(back.title, '')
    assert.deepEqual(back.tags, [])
    assert.deepEqual(noIds(back.blocks), noIds(blocks), md)
    assert.ok(md.startsWith('***\n'), md)
  }
})

test('a divider after front matter or a title still goes out as ---', () => {
  const blocks: Block[] = [{id: 'a', type: 'divider'}, {id: 'b', type: 'paragraph', content: [text('Todo: buy rope')]}]
  assert.equal(toMarkdown(note('t', 'Titled', blocks), {title}), '# Titled\n\n---\n\nTodo: buy rope\n')
  assert.equal(toMarkdown(note('g', '', blocks, ['x']), {title}), '---\ntags: ["x"]\n---\n\n---\n\nTodo: buy rope\n')
  for (const [n, nb] of [[note('t', 'Titled', blocks), undefined], [note('g', '', blocks, ['x']), undefined], [note('n', '', blocks), 'Sea']] as const) {
    const back = fromMarkdown(toMarkdown(n, {title, notebook: nb}), read(''))
    assert.equal(back.title, n.title)
    assert.deepEqual(back.tags, n.tags)
    assert.deepEqual(noIds(back.blocks), noIds(blocks))
  }
})

test('a mark whose words start or end with a line break keeps its mark, and a block never ends in a backslash', () => {
  const para = (...content: Inline[]): Block => ({id: 'p', type: 'paragraph', content})
  const cases: [Block, Inline[]][] = [
    [para(wrap('strong', text('rope\n')), text('chain')), [wrap('strong', text('rope')), text('\nchain')]],
    [para(text('Buy '), wrap('em', text('rope\n'))), [text('Buy '), wrap('em', text('rope'))]],
    [para(text('Buy'), wrap('strikethrough', text('\nrope'))), [text('Buy\n'), wrap('strikethrough', text('rope'))]],
    [para(text('Buy '), wrap('underline', text('rope \n')), text('now')), [text('Buy '), wrap('underline', text('rope')), text(' \nnow')]],
    [para(text('Rope\n')), [text('Rope')]],
    [para(text('Rope\\\n\n')), [text('Rope\\')]],
  ]
  for (const [block, content] of cases) {
    const md = toMarkdown(note('breaks', 'Breaks', [block]), {title})
    const {blocks} = fromMarkdown(md, read())
    assert.deepEqual(noIds(blocks), [{type: 'paragraph', content}], md)
    clean(blocks)
  }
  const items = {id: 'l', type: 'list', ordered: false, items: [{content: [text('Rope\n')]}, {content: [wrap('strong', text('Chain\n'))]}]} as Block
  const {blocks} = fromMarkdown(toMarkdown(note('breaks', 'Breaks', [items]), {title}), read())
  assert.deepEqual(noIds(blocks), [{type: 'list', ordered: false, items: [{content: [text('Rope')]}, {content: [wrap('strong', text('Chain'))]}]}])
})

test('inline code with a line break stays in its paragraph, the break read back as the space Markdown makes of it', () => {
  for (const [value, back] of [['x\n# y', 'x # y'], ['x\n- y', 'x - y'], ['x\n```', 'x ```'], ['x\n\ny', 'x  y'], ['x\r\n1. y', 'x 1. y'], ['\nx\n', ' x ']]) {
    const n = note('code', 'Code', [{id: 'p', type: 'paragraph', content: [text('Run '), {type: 'code', value}, text(' now')]}])
    const md = toMarkdown(n, {title})
    const {blocks} = fromMarkdown(md, read())
    assert.deepEqual(noIds(blocks), [{type: 'paragraph', content: [text('Run '), {type: 'code', value: back}, text(' now')]}], md)
    clean(blocks)
  }
})
