import type {Note, Title} from '../lib/model'
import type {Search} from '../lib/scope'
import {NoteDocument} from './NoteDocument'

export function UnreadableNotice() {
  return (
    <div className="canvas-note" role="status" data-testid="unreadable">
      This note couldn’t be read.
      <br />
      It is kept unchanged on Barkpark.
    </div>
  )
}

export function UnreadableBody({note, s, title}: {note: Note; s: Search; title: Title}) {
  return (
    <div className="doc-body" data-testid="body">
      <UnreadableNotice />
      <NoteDocument blocks={note.blocks} s={s} title={title} />
    </div>
  )
}
