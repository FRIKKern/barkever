import {readFileSync, writeFileSync} from 'node:fs'

export type Bounds = {x: number; y: number; width: number; height: number}
type Place = Partial<Bounds> & {width: number; height: number}

export const DEFAULT_SIZE: Place = {width: 1280, height: 820}
export const MIN_SIZE = {minWidth: 640, minHeight: 480}

function read(file: string): Bounds | undefined {
  try {
    const {x, y, width, height} = JSON.parse(readFileSync(file, 'utf8'))
    return [x, y, width, height].every(Number.isInteger) ? {x, y, width, height} : undefined
  } catch {
    return undefined
  }
}

const overlaps = (a: Bounds, b: Bounds) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

export function savedBounds(file: string, workArea: (b: Bounds) => Bounds): Place {
  const b = read(file)
  if (!b || !overlaps(b, workArea(b))) return DEFAULT_SIZE
  return {...b, width: Math.max(b.width, MIN_SIZE.minWidth), height: Math.max(b.height, MIN_SIZE.minHeight)}
}

export const saveBounds = (file: string, b: Bounds) => writeFileSync(file, JSON.stringify(b))
