import {PortableDoc, type PortableDocProps} from '@portable-doc/react'
import {useRouter} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {Component, type MouseEvent} from 'react'
import {linkWords, type Block, type Inline, type Note, type Title} from '../lib/model'
import type {Search} from '../lib/scope'
import {noteDocumentProps} from './note-document'

const entities: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => entities[character])

type Props = {blocks: Block[]; s: Search; title: Title; blockAttributes?: PortableDocProps['blockAttributes']}

type ReplicaProps = Props & {version: Pick<Note, 'gen' | 'rev'>; beforeRemoteUpdate?: (blocks: Block[]) => (() => void) | undefined}

export class ReplicaNoteDocument extends Component<ReplicaProps, never, (() => void) | null> {
  getSnapshotBeforeUpdate(previous: ReplicaProps) {
    const {version, beforeRemoteUpdate} = this.props
    if (previous.version.gen === version.gen || previous.version.rev === version.rev) return null
    return beforeRemoteUpdate?.(previous.blocks) ?? null
  }

  componentDidUpdate(_previous: ReplicaProps, _state: never, afterRemoteUpdate: (() => void) | null) {
    afterRemoteUpdate?.()
  }

  render() {
    const {blocks, s, title, blockAttributes} = this.props
    return <NoteDocument blocks={blocks} s={s} title={title} blockAttributes={blockAttributes} />
  }
}

export function NoteDocument({blocks, s, title, blockAttributes}: Props) {
  const router = useRouter()
  const toNote = (n: string) => ({to: '/' as const, search: {...s, n}, ...opensNote})

  function wikilink(node: Record<string, unknown>, defaultHtml: string) {
    const id = typeof node.docId === 'string' ? node.docId : undefined
    const words = Array.isArray(node.children)
      ? escapeHtml(linkWords(node as Inline, title))
      : defaultHtml.slice(defaultHtml.indexOf('>') + 1, -'</span>'.length)
    if (!id || !title(id)) return `<span class="wl missing">${words}</span>`
    const href = router.history.createHref(router.buildLocation(toNote(id)).publicHref)
    return `<a class="wl" data-note-link="${escapeHtml(id)}" href="${escapeHtml(href)}">${words}</a>`
  }

  function follow(e: MouseEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const id = e.target instanceof Element && e.target.closest('a[data-note-link]')?.getAttribute('data-note-link')
    if (!id) return
    e.preventDefault()
    void router.navigate(toNote(id))
  }

  return <div onClick={follow}><PortableDoc {...noteDocumentProps(blocks, blockAttributes)} wikilink={wikilink} /></div>
}
