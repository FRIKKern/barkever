import {existsSync, readFileSync, realpathSync} from 'node:fs'
import {dirname, join} from 'node:path'

function locate(name, from, optional) {
  for (let dir = from; ; dir = dirname(dir)) {
    const found = join(dir, 'node_modules', name)
    if (existsSync(found)) return realpathSync(found)
    if (dir !== dirname(dir)) continue
    if (optional) return
    throw new Error(`${name} is not installed where ${from} looks for it`)
  }
}

export function installedClosure(roots) {
  const picked = new Map()
  const visit = (dependencies, parents) => {
    const added = []
    for (const [name, from, optional] of dependencies) {
      const dir = locate(name, from, optional)
      if (!dir) continue
      const paths = parents.map((parent) => join(parent, 'node_modules', name))
      const nearest = paths.find((path) => picked.has(path))
      if (nearest && picked.get(nearest) === dir) continue
      const [path] = paths
      if (nearest === path) throw new Error(`conflicting installs for ${name} at ${path}`)
      picked.set(path, dir)
      added.push([path, dir])
    }
    for (const [path, dir] of added) {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      const deps = Object.keys({...pkg.dependencies, ...pkg.peerDependencies})
      visit(deps.map((name) => [name, dir, !pkg.dependencies?.[name] && pkg.peerDependenciesMeta?.[name]?.optional]), [path, ...parents])
    }
  }
  visit(roots, [''])
  return picked
}
