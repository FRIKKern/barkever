import {emptyPane} from '../lib/empty-pane'
import {useFirstSync} from '../lib/first-sync'
import {useReach} from '../lib/online'
import type {Search} from '../lib/scope'
import {Icon} from './icons'
import {useSingleKeys} from './local-prefs'
import type {World} from './world'

type Props = {w: World; s: Search; shown: number; onNew: (() => void) | null}

export function EmptyPane({w, s, shown, onNew}: Props) {
  const settled = useFirstSync()
  const reach = useReach()
  const [keys] = useSingleKeys()
  const pane = emptyPane({s, shelf: w.shelf, shown, trash: w.trash.length, canNew: !!onNew, settled, reach, keys})
  return (
    <main className="editor" aria-label="Note">
      <div className="empty-ed" data-testid="empty-pane">
        <p>{pane.line}</p>
        {pane.make && onNew && (
          <button className="btn empty-new" onClick={onNew} aria-keyshortcuts={keys ? 'N' : undefined} data-testid="empty-new">
            <Icon name="plus" />
            New note
            {keys && <kbd aria-hidden="true">N</kbd>}
          </button>
        )}
      </div>
    </main>
  )
}
