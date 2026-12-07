import {PortableDoc} from '@portable-doc/react'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Window} from 'happy-dom'
import {join} from 'node:path'
import {MISSING, PACK_PATH, conform, counts, diffShapes, modeFromEnv, settle, shapeOf} from '../../scripts/pack-door.mjs'
import type {Block} from '../src/lib/model'
import {noteDocumentProps} from '../src/ui/note-document'

const PACK = join(PACK_PATH, 'goldens')
const REPORT = new URL('../../conformance/barkever-blocks.json', import.meta.url).pathname

function nodesOf(html: string): NodeList {
  const document = new Window().document
  document.body.innerHTML = html
  const wrapper = document.body.children.length === 1 ? document.body.firstElementChild : null
  return (wrapper?.classList.contains('blocks') ? wrapper.childNodes : document.body.childNodes) as unknown as NodeList
}

function judge(golden: {input: unknown; expectedHtml: string}) {
  const block = {...(golden.input as Block), id: 'conformance'}
  const html = renderToStaticMarkup(createElement(PortableDoc, noteDocumentProps([block])))
  const nodes = nodesOf(html)
  if (nodes.length === 1 && (nodes[0] as Element).classList?.contains('bp-unknown-block')) return MISSING
  return diffShapes(shapeOf(nodes), shapeOf(nodesOf(golden.expectedHtml)))
}

async function main() {
  try {
    const report = await conform({renderer: 'barkever-blocks', compare: 'dom', judge, pack: process.env.CONFORMANCE_PACK || PACK})
    const problems = settle(report, {...modeFromEnv(), path: REPORT})
    const result = counts(report)
    console.log(`barkever-blocks: ${result.pass} pass, ${result.fail} fail, ${result.missing} missing, ${result.unchecked} unchecked of ${report.rows.length}`)
    problems.forEach((problem: string) => console.error(problem))
    process.exitCode = problems.length ? 1 : 0
  } catch (error) {
    console.error(`barkever-blocks: ${error instanceof Error ? error.message : error}`)
    process.exitCode = 1
  }
}

void main()
