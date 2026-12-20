import {app, autoUpdater, Menu} from 'electron'
import {appendFileSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import './model-test-network.cjs'
import {installMenu} from './menu.ts'
import {squirrelInstaller} from './update-install.ts'
import {createUpdater} from './updater.ts'

const {root, feed, target, stage} = JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'))
const record = (event) => appendFileSync(join(root, 'events.jsonl'), `${JSON.stringify(event)}\n`)

app.setPath('userData', join(root, 'profile'))
app.commandLine.appendSwitch('disable-background-networking')

void app.whenReady().then(async () => {
  const version = app.getVersion()
  record({version, pid: process.pid, executable: app.getPath('exe'), packaged: app.isPackaged})
  if (version === target) return app.quit()
  if (stage) {
    // Stage straight into Squirrel, skipping the app's version check, so only the plist guard decides.
    autoUpdater.on('error', (error) => record({error: error.message}))
    record(await squirrelInstaller(autoUpdater).stage(stage.archive, stage.version, stage.sha256, stage.size)
      .then(() => ({status: 'ready'}), (error) => ({status: 'error', reason: error.reason ?? error.message})))
    return app.quit()
  }

  autoUpdater.on('error', (error) => console.error(error))
  const open = () => { throw new Error('Unexpected window in the updater fixture') }
  const updates = createUpdater({
    platform: process.platform,
    packaged: app.isPackaged,
    signed: false,
    testMode: true,
    version,
    feed,
    feedOverride: feed,
    temp: root,
    installer: squirrelInstaller(autoUpdater),
    report: (state) => {
      record(state)
      installMenu(open, updates)
    },
  })
  const state = await updates.check()
  const restart = Menu.getApplicationMenu().items[0].submenu.items
    .find((item) => item.label === `Restart to Update to ${target}…` && item.enabled)
  if (state.status !== 'ready' || !restart) throw new Error(`Update was not ready: ${JSON.stringify(state)}`)
  restart.click()
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
