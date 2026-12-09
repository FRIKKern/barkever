import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {latestResults, releaseRefusal, requiredChecks} from './release-source.mjs'

const sha = 'a'.repeat(40)
const required = ['scan', 'check', 'test-mac']
const green = {scan: 'success', check: 'success', 'test-mac': 'success'}

test('a tag on main with every required check green may sign', () => {
  assert.equal(releaseRefusal({sha, onMain: true, required, results: green}), null)
})

test('a tag commit that is not on main is refused, even when green', () => {
  assert.equal(releaseRefusal({sha, onMain: false, required, results: green}), `tag commit ${sha} is not on main`)
})

test('a red, running or missing required check is refused and named', () => {
  assert.equal(releaseRefusal({sha, onMain: true, required, results: {...green, check: 'failure'}}), `required check check not green on ${sha} (failure)`)
  assert.equal(releaseRefusal({sha, onMain: true, required, results: {...green, 'test-mac': 'in_progress'}}), `required check test-mac not green on ${sha} (in_progress)`)
  assert.equal(releaseRefusal({sha, onMain: true, required, results: {scan: 'success', check: 'success'}}), `required check test-mac not green on ${sha} (missing)`)
  assert.match(releaseRefusal({sha, onMain: true, required: [], results: green}), /no required checks/)
})

test('the latest run of a check wins, so a green rerun counts and a red rerun refuses', () => {
  const run = (id, name, conclusion) => ({id, name, status: 'completed', conclusion})
  assert.equal(latestResults([run(2, 'check', 'success'), run(1, 'check', 'failure')], []).check, 'success')
  assert.equal(latestResults([run(1, 'check', 'success'), run(2, 'check', 'failure')], []).check, 'failure')
  assert.equal(latestResults([{id: 3, name: 'scan', status: 'queued', conclusion: null}], []).scan, 'queued')
  assert.equal(latestResults([], [{context: 'scan', state: 'failure'}, {context: 'scan', state: 'success'}]).scan, 'failure')
})

test('required checks come from main\'s ruleset, else from every unconditional ci job', () => {
  const rules = [{type: 'deletion'}, {type: 'required_status_checks', parameters: {required_status_checks: [{context: 'scan'}, {context: 'check'}]}}]
  assert.deepEqual(requiredChecks(rules, null), ['scan', 'check'])
  const ci = {jobs: {scan: {}, build: {name: 'build app'}, e2e: {if: 'false'}}}
  assert.deepEqual(requiredChecks([{type: 'deletion'}], ci), ['scan', 'build app'])
})
