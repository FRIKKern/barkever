import {listTestDatasets, requireProductionDenial, testDataFetch} from '../src/server/e2e-isolation.ts'
import {e2eCredential, e2eOrigin} from './environment.ts'

export const fixtureToken = () => e2eCredential('BARKEVER_E2E_BARKPARK_TOKEN')

export const verifyFixtureToken = () => requireProductionDenial(e2eOrigin(), fixtureToken())

export function bp(path: string, init: RequestInit = {}, token = fixtureToken()): Promise<Response> {
  return testDataFetch(e2eOrigin(), path, init, token)
}

export const listDatasets = () => listTestDatasets(e2eOrigin(), fixtureToken())
