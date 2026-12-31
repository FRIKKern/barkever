import {defineConfig} from '@playwright/test'
import {j10Dataset} from './server.ts'
import {SECRET} from '../account.ts'
import {appServer, portFor, runName} from '../run.ts'
import {assertBrowserAllowed} from '../../../scripts/no-browser.mjs'

assertBrowserAllowed()
const PORT = await portFor('J10_PORT')
process.env.J10_DATASET ||= runName('j10')
const DATASET = j10Dataset()
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1'

export default defineConfig({
  testDir: '.',
  testMatch: 'j10.test.ts',
  globalSetup: './setup.ts',
  outputDir: `test-results/${DATASET}`,
  workers: 1,
  timeout: 300_000,
  reporter: [['list'], ['../cleanup.ts', {dataset: DATASET}]],
  use: {channel: 'chrome', baseURL: `http://localhost:${PORT}`, trace: 'off', screenshot: 'off', video: 'off'},
  webServer: appServer(DATASET, PORT, SECRET),
})
