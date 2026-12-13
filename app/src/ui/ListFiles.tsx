import {useEffect, useRef, useState, type DragEvent, type MouseEvent} from 'react'
import {importLines, type Import} from './markdown-files'
import {Icon} from './icons'
import type {World} from './world'

export function ListFiles({w, nb, io}: {w: World; nb?: string; io: Import}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <span className="list-files">
      <input
        ref={input}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        multiple
        hidden
        onChange={(e) => (io.start([...(e.target.files ?? [])]), (e.target.value = ''))}
        data-testid="import-input"
      />
      <button className="icon-btn" onClick={() => input.current?.click()} title="Import Markdown…" aria-label="Import Markdown…" data-testid="import-markdown">
        <Icon name="upload" />
      </button>
      {nb && (
        <button className="icon-btn" onClick={() => io.exportNotebook(nb)} title="Export notebook" aria-label="Export notebook" data-testid="export-notebook">
          <Icon name="download" />
        </button>
      )}
    </span>
  )
}

const backTo = (testid: string) => (e: MouseEvent<HTMLButtonElement>) =>
  e.currentTarget.closest('section')?.querySelector<HTMLElement>(`[data-testid="${testid}"]`)?.focus()

export function ImportLine({io}: {io: Import}) {
  const {head, files} = importLines(io.state)
  const {exported, busy} = io.state
  return (
    <>
      <div className={head ? 'import-line' : undefined} data-testid={head ? 'import-line' : undefined}>
        <div className="import-say" role="status">
          {head && <span>{head}</span>}
          {files.length > 0 && (
            <ul>
              {files.map((line, i) => (
                <li key={i} data-testid="import-file">{line}</li>
              ))}
            </ul>
          )}
        </div>
        {head && !busy && (
          <button className="icon-btn" onClick={(e) => (backTo('import-markdown')(e), io.clear())} aria-label="Dismiss import message">
            ×
          </button>
        )}
      </div>
      <div className={exported ? 'import-line' : undefined} data-testid={exported ? 'export-line' : undefined}>
        <div className="import-say" role="status">{exported}</div>
        {exported && (
          <button className="icon-btn" onClick={(e) => (backTo('export-notebook')(e), io.clearExport())} aria-label="Dismiss export message">
            ×
          </button>
        )}
      </div>
    </>
  )
}

const carriesFiles = (e: DragEvent | globalThis.DragEvent) => !!e.dataTransfer?.types.includes('Files')

const stayHere = (e: globalThis.DragEvent) => {
  if (!carriesFiles(e) || e.defaultPrevented) return
  e.preventDefault()
  e.dataTransfer!.dropEffect = 'none'
}

export function useDropFiles(io: Import) {
  const [over, setOver] = useState(false)
  useEffect(() => {
    addEventListener('dragover', stayHere)
    addEventListener('drop', stayHere)
    return () => (removeEventListener('dragover', stayHere), removeEventListener('drop', stayHere))
  }, [])
  return {
    over,
    on: {
      onDragOver: (e: DragEvent) => carriesFiles(e) && (e.preventDefault(), setOver(true)),
      onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
      onDrop: (e: DragEvent) => {
        if (!carriesFiles(e)) return
        e.preventDefault()
        setOver(false)
        io.start([...e.dataTransfer.files])
      },
    },
  }
}
