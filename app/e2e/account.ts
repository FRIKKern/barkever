import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import type {BrowserContextOptions} from '@playwright/test'
import {unseal} from '../src/server/seal.ts'
import {DATASET} from './fixtures-cleanup.ts'
import {e2eCredential} from './environment.ts'

export const ACCOUNT = {
  email: e2eCredential('BARKEVER_E2E_EMAIL'),
  password: e2eCredential('BARKEVER_E2E_PASSWORD'),
}

process.env.BARKEVER_SESSION_SECRET ??= randomBytes(32).toString('base64url')
export const SECRET = process.env.BARKEVER_SESSION_SECRET
export const SESSION_FILE = fileURLToPath(new URL(`.auth/${DATASET}.json`, import.meta.url))

type Kept = Exclude<BrowserContextOptions['storageState'], string | undefined>

export function anotherDevice(): Kept {
  const kept = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as Kept
  return {...kept, origins: kept.origins.map((o) => ({...o, localStorage: o.localStorage.filter((x) => !x.name.endsWith('-device'))}))}
}

export const sessionToken = (cookie: string) => unseal<{token: string}>(cookie, SECRET)?.token

export function userToken(): string {
  const {cookies} = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as {cookies: {name: string; value: string}[]}
  const token = sessionToken(cookies.find((c) => c.name === 'bk_session')?.value ?? '')
  if (!token) throw new Error('no signed-in session in e2e/.auth')
  return token
}
