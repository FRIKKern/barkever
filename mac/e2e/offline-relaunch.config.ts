import {defineConfig} from '@playwright/test'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {assertBrowserAllowed} from '../../scripts/no-browser.mjs'

assertBrowserAllowed()
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1'

export default defineConfig({
  testMatch: 'offline-relaunch.spec.ts',
  globalSetup: './setup.ts',
  outputDir: join(tmpdir(), 'offline-relaunch-results'),
  reporter: 'list',
  workers: 1,
  timeout: 90_000,
  expect: {timeout: 20_000},
  use: {trace: 'off', screenshot: 'off', video: 'off'},
})
