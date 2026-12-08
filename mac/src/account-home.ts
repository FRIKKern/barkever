import {userInfo} from 'node:os'

export function accountHome(home: string | undefined): string | undefined {
  if (home?.trim()) return home
  try {
    const {homedir} = userInfo()
    return homedir.trim() ? homedir : undefined
  } catch {
    return undefined
  }
}
