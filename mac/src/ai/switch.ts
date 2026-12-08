import {readFileSync} from 'node:fs'
import {writeAiState} from './budget.ts'

export const AI_OFF = 'AI is off. Nothing leaves this Mac.'

export type AiSwitch = {on(): boolean; set(on: boolean): void}

export function aiSwitch(file: string): AiSwitch {
  let enabled = true
  const on = () => {
    try {
      enabled = JSON.parse(readFileSync(file, 'utf8'))?.on === true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') enabled = false
    }
    return enabled
  }
  on()
  return {
    on,
    set(next) {
      writeAiState(file, {on: next})
      enabled = next
    },
  }
}
