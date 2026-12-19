import {defaultParseSearch} from '@tanstack/react-router'

const TEXT_KEYS = ['q', 'tag']

export function parseUrlSearch(raw: string): Record<string, unknown> {
  const parsed = defaultParseSearch(raw)
  const params = new URLSearchParams(raw)
  return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, TEXT_KEYS.includes(key) && typeof value !== 'string' ? params.get(key) : value]))
}
