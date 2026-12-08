#!/usr/bin/env node
import {execFileSync} from 'node:child_process'
import {cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {bundlePackages} from './bundle-imports.mjs'
import {installedClosure} from './installed.mjs'
import {sha256, verifyApp} from './signature.mjs'
import {developerIds, notarizeDmg, signing} from './signing.mjs'

if (process.platform !== 'darwin') {
  console.error('build.mjs builds the macOS app; run it on a Mac.')
  process.exit(2)
}

const MAC = fileURLToPath(new URL('..', import.meta.url))
const ROOT = join(MAC, '..')
const APP = join(ROOT, 'app')
const OUT = join(MAC, 'dist')
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const run = (cmd, args) => execFileSync(cmd, args, {cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit']})

const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== '--release')) throw new Error('Usage: node mac/scripts/build.mjs [--release]')
const ids = developerIds(execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {encoding: 'utf8'}))
const sign = signing(process.env, ids, {release: args[0] === '--release'})
console.log(sign.says)

run('pnpm', ['--filter', '@barkever/app', 'build'])
const mac = json(join(MAC, 'package.json'))
const work = mkdtempSync(join(MAC, 'node_modules/.barkever-build-'))
const output = join(work, 'dist')
let stage
try {
  stage = mkdtempSync(join(tmpdir(), 'barkever-stage-'))
  for (const part of ['client', 'server']) cpSync(join(APP, 'dist', part), join(stage, 'app/dist', part), {recursive: true})
  cpSync(join(MAC, 'src'), join(stage, 'mac/src'), {recursive: true, filter: (f) => !f.endsWith('.test.ts')})

  const roots = [...bundlePackages(join(APP, 'dist/server')).map((name) => [name, APP]), ...Object.keys(mac.dependencies).map((name) => [name, MAC])]
  const modules = installedClosure(roots)
  for (const [name, {dir}] of modules) cpSync(dir, join(stage, 'node_modules', name), {recursive: true, dereference: true})
  const dependencies = Object.fromEntries(roots.map(([name]) => [name, modules.get(name).version]))
  writeFileSync(join(stage, 'package.json'), JSON.stringify({name: 'barkever', productName: 'Barkever', version: mac.version, type: 'module', main: 'mac/src/main.ts', dependencies}, null, 2))

  const config = {
    appId: 'no.guerrilla.barkever',
    productName: 'Barkever',
    electronVersion: json(join(MAC, 'node_modules/electron/package.json')).version,
    npmRebuild: false,
    directories: {output},
    files: ['package.json', 'mac/src/**', 'app/dist/**'],
    artifactName: 'Barkever-${version}-${arch}.${ext}',
    ...sign.config,
    mac: {target: ['dmg'], category: 'public.app-category.productivity', ...sign.config.mac},
    dmg: {sign: false, writeUpdateInfo: !sign.notaryArgs},
  }
  const configFile = join(work, 'builder.json')
  writeFileSync(configFile, JSON.stringify(config, null, 2))
  run(join(MAC, 'node_modules/.bin/electron-builder'), ['--mac', `--${process.arch}`, '--publish', 'never', '--projectDir', stage, '--config', configFile])

  const built = join(process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Barkever.app')
  const dmg = `Barkever-${mac.version}-${process.arch}.dmg`
  const artifacts = [built, dmg]
  for (const name of artifacts) if (!existsSync(join(output, name))) throw new Error(`not built: ${name}`)
  const {identity} = sign.config.mac
  const app = join(output, built)
  verifyApp(app, identity)
  if (sign.notaryArgs) {
    notarizeDmg(join(output, dmg), identity, sign.notaryArgs)
    run('xcrun', ['stapler', 'staple', app])
    run('xcrun', ['stapler', 'validate', app])
    const name = `Barkever-${mac.version}-${process.arch}.zip`
    const archive = join(output, name)
    const manifest = `update-${process.arch}.json`
    run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive])
    writeFileSync(join(output, manifest), `${JSON.stringify({version: mac.version, url: `./${name}`, sha256: await sha256(archive)}, null, 2)}\n`)
    artifacts.push(name, manifest)
  }
  const signature = identity === '-' ? {identity, sha256: await sha256(join(output, dmg))} : {identity}
  writeFileSync(join(output, `${dmg}.signing.json`), `${JSON.stringify(signature)}\n`)
  rmSync(OUT, {recursive: true, force: true})
  renameSync(output, OUT)
  for (const name of artifacts) console.log(`Built ${join(OUT, name)}`)
} finally {
  if (stage) rmSync(stage, {recursive: true, force: true})
  rmSync(work, {recursive: true, force: true})
}
