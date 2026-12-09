import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {ciRun, requiredChecks, verifyRelease} from './release-source.mjs'

const repo = 'FRIKKern/barkever'
const sha = 'a'.repeat(40)
const tag = 'v1.2.3'
const required = ['scan', 'check', 'test-mac']
const rules = [{type: 'deletion'}, {type: 'required_status_checks', parameters: {required_status_checks: required.map((context) => ({context}))}}]
const ci = (patch = {}) => ({id: 7, path: '.github/workflows/ci.yml', event: 'push', head_branch: 'staging', head_sha: sha, status: 'completed', conclusion: 'success', repo, ...patch})
const job = (name, conclusion = 'success') => ({name, status: 'completed', conclusion})
const green = required.map((name) => job(name))
const git = (patch = {}) => ({commitOf: (name) => (name === tag ? sha : null), onMain: () => true, ...patch})

function world({runs = [ci()], jobs = {7: green}, statuses = [], checkRuns = []} = {}) {
  return (path) => {
    if (path === `repos/${repo}/rules/branches/main`) return rules
    if (path.startsWith(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}`)) return runs
    const id = /actions\/runs\/(\d+)\/jobs/.exec(path)?.[1]
    if (id) return jobs[id] ?? []
    if (path.includes('/statuses')) return statuses
    if (path.includes('/check-runs')) return checkRuns
    throw new Error(`unexpected ${path}`)
  }
}

const verify = (options = {}) => verifyRelease({tag, repo, git: git(options.git), api: world(options)})

test('a tag on main whose ci.yml push run is green passes and names the verified SHA', () => {
  const verdict = verify()
  assert.equal(verdict.refusal, undefined)
  assert.equal(verdict.sha, sha)
  assert.equal(verdict.run.id, 7)
  assert.equal(verify({runs: [ci({head_branch: 'main'})]}).sha, sha)
})

test('a check satisfied only by a commit status is refused; statuses are never read', () => {
  const statuses = [{context: 'check', state: 'success'}]
  const verdict = verify({jobs: {7: [job('scan'), job('test-mac')]}, statuses})
  assert.equal(verdict.refusal, `required check check not green in .github/workflows/ci.yml run 7 on ${sha}`)
})

test('a same-name check from another workflow is refused', () => {
  const release = ci({id: 9, path: '.github/workflows/release.yml'})
  assert.match(verify({runs: [release], jobs: {9: green}}).refusal, /no completed \.github\/workflows\/ci\.yml push run/)
  const checkRuns = [{id: 99, name: 'check', status: 'completed', conclusion: 'success'}]
  assert.match(verify({jobs: {7: [job('scan'), job('check', 'failure'), job('test-mac')]}, checkRuns}).refusal, /required check check not green/)
})

test('a commit inside a multi-commit land with no ci.yml run of its own is refused', () => {
  assert.match(verify({runs: []}).refusal, new RegExp(`no completed .* push run on staging or main for ${sha}`))
})

test('pull request, branch, fork, unfinished and other-SHA runs do not count', () => {
  for (const patch of [{event: 'pull_request'}, {event: 'workflow_dispatch'}, {head_branch: 'feature'}, {repo: 'someone/fork'}, {status: 'in_progress'}, {head_sha: 'b'.repeat(40)}]) {
    assert.equal(ciRun([ci(patch)], {repo, sha}), null, JSON.stringify(patch))
  }
  assert.equal(ciRun([ci({id: 3}), ci({id: 8})], {repo, sha}).id, 8)
})

test('the latest ci.yml run decides, so a red rerun after a green run refuses', () => {
  const verdict = verify({runs: [ci({id: 7}), ci({id: 8})], jobs: {7: green, 8: [job('scan'), job('check'), job('test-mac', 'failure')]}})
  assert.equal(verdict.refusal, `required check test-mac not green in .github/workflows/ci.yml run 8 on ${sha}`)
})

test('a tag off main, a missing tag, a malformed tag or no required checks is refused', () => {
  assert.equal(verify({git: {onMain: () => false}}).refusal, `tag ${tag} points to ${sha}, which is not on main`)
  assert.equal(verifyRelease({tag: 'v9.9.9', repo, git: git(), api: world()}).refusal, 'tag v9.9.9 does not exist')
  for (const bad of ['main', 'v1.2', 'v1.2.3;rm', '', undefined]) assert.match(verifyRelease({tag: bad, repo, git: git(), api: world()}).refusal, /is not vX\.Y\.Z/)
  assert.match(verifyRelease({tag, repo, git: git(), api: (path) => (path.endsWith('rules/branches/main') ? [{type: 'deletion'}] : world()(path))}).refusal, /names no required checks/)
  assert.deepEqual(requiredChecks(rules), required)
})
