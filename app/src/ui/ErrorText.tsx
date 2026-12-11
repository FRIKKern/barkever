import {useState} from 'react'
import {errorParts} from '../lib/error-parts'

function Command({command}: {command: string}) {
  const [copied, setCopied] = useState(false)
  if (!/\s/.test(command)) return <code className="cmd">{command}</code>
  const copy = () => navigator.clipboard?.writeText(command).then(() => setCopied(true), () => {})
  return (
    <span className="cmd-line">
      <code className="cmd" data-testid="fix-command">{command}</code>
      <button type="button" className="btn sm" onClick={copy} aria-label={`Copy ${command}`} data-testid="fix-copy">
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  )
}

export function ErrorText({error}: {error: string}) {
  return <>{errorParts(error).map((p, i) => ('command' in p ? <Command key={i} command={p.command} /> : <span key={i}>{p.text}</span>))}</>
}
