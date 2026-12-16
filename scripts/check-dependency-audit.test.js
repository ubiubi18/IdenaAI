const {unexpectedFindings} = require('./check-dependency-audit')

const GLOB_NODE = 'node_modules/rimraf/node_modules/glob'
const GLOB_ADVISORY = 'https://github.com/advisories/GHSA-c6wh-w8c3-cv3g'

function report() {
  return {
    glob: {
      severity: 'moderate',
      nodes: [GLOB_NODE],
      via: [{name: 'glob', url: GLOB_ADVISORY}],
    },
    rimraf: {severity: 'moderate', via: ['glob']},
  }
}

const lock = {packages: {[GLOB_NODE]: {version: '7.2.3'}}}

test('accepts only the pinned legacy glob advisory and its dependents', () => {
  expect(unexpectedFindings(report(), lock)).toEqual([])
})

test('accepts affected packages with a cycle that traces back to glob', () => {
  const findings = report()
  findings['app-builder-lib'] = {
    severity: 'moderate',
    via: ['glob', 'dmg-builder'],
  }
  findings['dmg-builder'] = {
    severity: 'moderate',
    via: ['app-builder-lib'],
  }
  expect(unexpectedFindings(findings, lock)).toEqual([])
})

test('rejects new advisories even when they share the dependency chain', () => {
  const findings = report()
  findings.glob.via.push({name: 'glob', url: 'https://example.test/new'})
  expect(unexpectedFindings(findings, lock)).toEqual(['glob', 'rimraf'])
})

test('rejects a changed glob version and unrelated high findings', () => {
  const findings = report()
  findings.tar = {severity: 'high', via: [{name: 'tar', url: 'advisory'}]}
  expect(
    unexpectedFindings(findings, {
      packages: {[GLOB_NODE]: {version: '14.0.5'}},
    })
  ).toEqual(['glob', 'rimraf', 'tar'])
})
