import {test} from 'node:test'
import assert from 'node:assert/strict'
import {keepScreenshotOnFailure, watched} from './failure-shot.ts'

function context(open = true) {
  const shots: (string | undefined)[] = []
  const page = {screenshot: async (o?: {path?: string}) => void shots.push(o?.path)}
  const fake = {pages: () => (open ? [page] : [])}
  return {shots, fake: fake as unknown as Parameters<typeof watched>[0]}
}

const ended = (status: 'passed' | 'failed' | 'timedOut', expectedStatus: 'passed' | 'failed' = 'passed') => ({status, expectedStatus, outputPath: (f: string) => `/out/${f}`})

test('a test that fails keeps one screenshot of its window, and no trace', async () => {
  for (const status of ['failed', 'timedOut'] as const) {
    const {shots, fake} = context()
    watched(fake)
    await keepScreenshotOnFailure(ended(status))
    assert.deepEqual(shots, ['/out/failure.png'])
  }
})

test('a test that ends as expected keeps nothing, also an expected failure', async () => {
  for (const [status, expected] of [['passed', 'passed'], ['failed', 'failed']] as const) {
    const {shots, fake} = context()
    watched(fake)
    await keepScreenshotOnFailure(ended(status, expected))
    assert.deepEqual(shots, [])
  }
})

test('a screenshot is kept once, and a closed window keeps nothing', async () => {
  const {shots, fake} = context()
  watched(fake)
  await keepScreenshotOnFailure(ended('failed'))
  await keepScreenshotOnFailure(ended('failed'))
  assert.deepEqual(shots, ['/out/failure.png'])
  const closed = context(false)
  watched(closed.fake)
  await keepScreenshotOnFailure(ended('failed'))
  assert.deepEqual(closed.shots, [])
})

function traced(stop: (o: {path?: string}) => Promise<void> = async () => {}) {
  const calls: unknown[] = []
  const {shots, fake} = context()
  const tracing = {start: async (o: unknown) => void calls.push(['start', o]), stop: async (o: {path?: string}) => (calls.push(['stop', o]), stop(o))}
  return {calls, shots, fake: {...fake, tracing} as unknown as Parameters<typeof watched>[0]}
}

test('with traces asked for, a failing test keeps its trace and screenshot, and a passing one keeps neither', async () => {
  const failing = traced()
  await watched(failing.fake, true)
  await keepScreenshotOnFailure(ended('timedOut'))
  assert.deepEqual(failing.calls, [['start', {screenshots: true, snapshots: true}], ['stop', {path: '/out/trace.zip'}]])
  assert.deepEqual(failing.shots, ['/out/failure.png'])
  const passing = traced(async () => {
    throw new Error('the window already closed')
  })
  await watched(passing.fake, true)
  await keepScreenshotOnFailure(ended('passed'))
  assert.deepEqual(passing.calls, [['start', {screenshots: true, snapshots: true}], ['stop', {}]])
  assert.deepEqual(passing.shots, [])
})

test('traces stay off unless BARKEVER_E2E_TRACE is 1', async () => {
  const was = process.env.BARKEVER_E2E_TRACE
  try {
    for (const value of [undefined, '0', 'true']) {
      if (value === undefined) delete process.env.BARKEVER_E2E_TRACE
      else process.env.BARKEVER_E2E_TRACE = value
      const {calls, fake} = traced()
      await watched(fake)
      await keepScreenshotOnFailure(ended('failed'))
      assert.deepEqual(calls, [], String(value))
    }
    process.env.BARKEVER_E2E_TRACE = '1'
    const {calls, fake} = traced()
    await watched(fake)
    await keepScreenshotOnFailure(ended('failed'))
    assert.equal(calls.length, 2)
  } finally {
    if (was === undefined) delete process.env.BARKEVER_E2E_TRACE
    else process.env.BARKEVER_E2E_TRACE = was
  }
})
