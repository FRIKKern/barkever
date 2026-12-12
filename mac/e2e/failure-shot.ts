import type {BrowserContext, TestInfo} from '@playwright/test'

type Watched = Pick<BrowserContext, 'pages'> & Partial<Pick<BrowserContext, 'tracing'>>
type Ended = Pick<TestInfo, 'status' | 'expectedStatus' | 'outputPath'>

const tracing = () => process.env.BARKEVER_E2E_TRACE === '1'

let watching: {context: Watched; traced: boolean} | undefined

export async function watched(context: Watched, trace = tracing()) {
  const traced = trace && context.tracing !== undefined
  watching = {context, traced}
  if (traced) await context.tracing!.start({screenshots: true, snapshots: true})
}

export async function keepScreenshotOnFailure(info: Ended) {
  const kept = watching
  watching = undefined
  if (!kept) return
  const failed = info.status !== info.expectedStatus
  try {
    if (failed) await kept.context.pages()[0]?.screenshot({path: info.outputPath('failure.png')})
  } finally {
    if (kept.traced) await kept.context.tracing!.stop(failed ? {path: info.outputPath('trace.zip')} : {}).catch(() => {})
  }
}
