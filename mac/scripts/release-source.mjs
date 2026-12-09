#!/usr/bin/env node
import {execFileSync, spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

export function requiredChecks(rules, ciWorkflow) {
  const contexts = rules.filter((rule) => rule.type === 'required_status_checks').flatMap((rule) => rule.parameters?.required_status_checks ?? []).map((check) => check.context)
  if (contexts.length) return [...new Set(contexts)]
  return Object.entries(ciWorkflow?.jobs ?? {}).filter(([, job]) => !('if' in job)).map(([name, job]) => job.name ?? name)
}

export function latestResults(checkRuns, statuses) {
  const results = {}
  for (const {context, state} of statuses) results[context] ??= state
  for (const run of [...checkRuns].sort((a, b) => a.id - b.id)) results[run.name] = run.status === 'completed' ? run.conclusion : run.status
  return results
}

export function releaseRefusal({sha, onMain, required, results}) {
  if (!onMain) return `tag commit ${sha} is not on main`
  if (!required.length) return `main has no required checks to prove ${sha} green`
  const red = required.find((name) => results[name] !== 'success')
  return red ? `required check ${red} not green on ${sha} (${results[red] ?? 'missing'})` : null
}

const git = (args) => execFileSync('git', args, {encoding: 'utf8'}).trim()
const api = (path, jq) => execFileSync('gh', ['api', '--paginate', path, '--jq', jq], {encoding: 'utf8'}).split('\n').filter(Boolean).map((line) => JSON.parse(line))

function onMain(sha) {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main'])
  if (result.status === 0 || result.status === 1) return result.status === 0
  throw new Error('git could not compare the tag commit with origin/main')
}

async function ciWorkflow() {
  const {load} = await import('js-yaml')
  return load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const repo = process.env.GITHUB_REPOSITORY
    const sha = git(['rev-parse', '--verify', `${process.env.GITHUB_SHA}^{commit}`])
    const rules = api(`repos/${repo}/rules/branches/main`, '.[]')
    const required = requiredChecks(rules, rules.length ? null : await ciWorkflow())
    const results = latestResults(
      api(`repos/${repo}/commits/${sha}/check-runs?per_page=100`, '.check_runs[] | {id, name, status, conclusion}'),
      api(`repos/${repo}/commits/${sha}/statuses?per_page=100`, '.[] | {context, state}'),
    )
    const refusal = releaseRefusal({sha, onMain: onMain(sha), required, results})
    if (refusal) {
      console.log(`::error title=Release refused::${refusal}. Nothing was signed.`)
      process.exit(1)
    }
    console.log(`${sha} is on main and green on ${required.join(', ')}.`)
  } catch (error) {
    console.log(`::error title=Release refused::could not prove the tag commit is on main and green (${error.message.split('\n')[0]}). Nothing was signed.`)
    process.exit(1)
  }
}
