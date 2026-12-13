import type {Search} from '../lib/scope'
import {useCapture} from './capture'
import {useMaking} from './MakeFailed'
import type {Io} from './made'
import {useToday} from './today'
import type {World} from './world'

type Ways = {onToday: (id: string) => void; elsewhere: () => void}

// New note and Today, each reporting to the one failure notice. Shell shows `notice`; the wiring test renders this hook.
export function useMakers(w: World, s: Search, {onToday, elsewhere}: Ways, io?: Io) {
  const making = useMaking(elsewhere)
  return {
    capture: useCapture(w, s, making.made('note'), io),
    openToday: useToday(w, onToday, making.made('today'), io),
    notice: making.notice,
  }
}
