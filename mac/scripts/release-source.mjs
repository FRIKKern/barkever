#!/usr/bin/env node
import {execFileSync, spawnSync} from 'node:child_process'
import {appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

export const TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$/
const CI = '.github/workflows/ci.yml'
const CI_BRANCHES = ['staging', 'main']

export function requiredChecks(rules) {
  const contexts = rules.filter((rule) => rule.type === 'required_status_checks').flatMap((rule) => rule.parameters?.required_status_checks ?? []).map((check) => check.context)
  return [...new Set(contexts)]
}

export function ciRun(runs, {repo, sha}) {
  const qualifying = runs.filter((run) => run.path === CI && run.event === 'push' && CI_BRANCHES.includes(run.head_branch) && run.head_sha === sha && run.repo === repo && run.status === 'completed')
  return qualifying.sort((a, b) => a.id - b.id).at(-1) ?? null
}

export function verifyRelease({tag, repo, git, api}) {
  if (!TAG.test(tag ?? '')) return {refusal: `tag input ${JSON.stringify(tag ?? '')} is not vX.Y.Z`}
  const sha = git.commitOf(tag)
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) return {refusal: `tag ${tag} does not exist`}
  if (!git.onMain(sha)) return {refusal: `tag ${tag} points to ${sha}, which is not on main`}
  const required = requiredChecks(api(`repos/${repo}/rules/branches/main`, '.[]'))
  if (!required.length) return {refusal: `main's ruleset names no required checks, so ${sha} cannot be shown green`}
  const runs = api(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=100`, '.workflow_runs[] | {id, path, event, head_branch, head_sha, status, conclusion, repo: .head_repository.full_name}')
  const run = ciRun(runs, {repo, sha})
  if (!run) return {refusal: `no completed ${CI} push run on ${CI_BRANCHES.join(' or ')} for ${sha}; a commit landed inside a batch never had its own ci run`}
  const jobs = api(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, '.jobs[] | {name, status, conclusion}')
  const red = required.find((name) => !jobs.some((job) => job.name === name && job.status === 'completed' && job.conclusion === 'success'))
  if (red) return {refusal: `required check ${red} not green in ${CI} run ${run.id} on ${sha}`}
  return {sha, run, required}
}

const localGit = {
  commitOf(tag) {
    const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], {encoding: 'utf8'})
    return result.status === 0 ? result.stdout.trim() : null
  },
  onMain(sha) {
    const result = spawnSync('git', ['merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main'])
    if (result.status === 0 || result.status === 1) return result.status === 0
    throw new Error('git could not compare the tag commit with origin/main')
  },
}

const ghApi = (path, jq) => execFileSync('gh', ['api', '--paginate', path, '--jq', jq], {encoding: 'utf8'}).split('\n').filter(Boolean).map((line) => JSON.parse(line))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tag = process.env.TAG
  let verdict
  try {
    verdict = verifyRelease({tag, repo: process.env.GITHUB_REPOSITORY, git: localGit, api: ghApi})
  } catch (error) {
    verdict = {refusal: `could not prove the tag commit is on main and green (${error.message.split('\n')[0]})`}
  }
  if (verdict.refusal) {
    console.log(`::error title=Release refused::${verdict.refusal}. Nothing was signed.`)
    process.exit(1)
  }
  console.log(`${tag} is ${verdict.sha}: on main, and ${CI} run ${verdict.run.id} is green on ${verdict.required.join(', ')}.`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${verdict.sha}\n`)
}
