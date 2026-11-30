// Scenarios for orca plugin check and orca plugin shot --scenario. The real worker runs on the
// same host, so the snapshot request is answered with a fixture.
import { defineCheck } from 'orca/testing'
import { empty, snapshot } from './fixtures'

const noWorkspace = { 'workspace.readContext': null, 'workspace.list': { workspaces: [], truncated: false } }

export default defineCheck({
  tower: { results: noWorkspace, requests: { 'monitor.snapshot': snapshot } },
  empty: { results: noWorkspace, requests: { 'monitor.snapshot': empty } }
})

