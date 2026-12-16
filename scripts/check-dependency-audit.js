#!/usr/bin/env node

const {spawnSync} = require('child_process')
const path = require('path')
const lock = require('../package-lock.json')

const ROOT = path.join(__dirname, '..')
const LEGACY_GLOB_ADVISORY = 'https://github.com/advisories/GHSA-c6wh-w8c3-cv3g'
const BLOCKING_SEVERITIES = new Set(['moderate', 'high', 'critical'])

function acceptedLegacyGlobFindings(vulnerabilities, packageLock) {
  const accepted = new Set(
    Object.entries(vulnerabilities)
      .filter(
        ([name, finding]) =>
          finding.severity === 'moderate' &&
          Array.isArray(finding.via) &&
          finding.via.length > 0 &&
          finding.via.every(
            (cause) =>
              typeof cause === 'string' ||
              // The advisory describes src/ignore.ts in newer glob releases.
              // glob 7.2.3 uses common.js ignoreMap instead.
              (name === 'glob' &&
                cause.name === 'glob' &&
                cause.url === LEGACY_GLOB_ADVISORY &&
                Array.isArray(finding.nodes) &&
                finding.nodes.length > 0 &&
                finding.nodes.every(
                  (node) => packageLock.packages?.[node]?.version === '7.2.3'
                ))
          )
      )
      .map(([name]) => name)
  )

  // npm audit can report cycles between affected parent packages. Remove any
  // package with an unaccepted cause, then require a path back to legacy glob.
  let changed
  do {
    changed = false
    for (const name of accepted) {
      if (
        vulnerabilities[name].via.some(
          (cause) => typeof cause === 'string' && !accepted.has(cause)
        )
      ) {
        accepted.delete(name)
        changed = true
      }
    }
  } while (changed)

  function reachesGlob(name, visiting = new Set()) {
    if (name === 'glob') return true
    if (visiting.has(name)) return false
    visiting.add(name)
    const reaches = vulnerabilities[name].via.some(
      (cause) =>
        typeof cause === 'string' &&
        accepted.has(cause) &&
        reachesGlob(cause, visiting)
    )
    visiting.delete(name)
    return reaches
  }

  return new Set([...accepted].filter((name) => reachesGlob(name)))
}

function unexpectedFindings(vulnerabilities, packageLock) {
  const accepted = acceptedLegacyGlobFindings(vulnerabilities, packageLock)
  return Object.entries(vulnerabilities)
    .filter(
      ([name, finding]) =>
        BLOCKING_SEVERITIES.has(finding.severity) && !accepted.has(name)
    )
    .map(([name]) => name)
}

function main() {
  const result = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    [
      'audit',
      '--package-lock-only',
      '--ignore-scripts',
      '--audit-level=moderate',
      '--json',
    ],
    {cwd: ROOT, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024}
  )

  if (result.error) throw result.error
  let report
  try {
    report = JSON.parse(result.stdout)
  } catch {
    throw new Error(`npm audit did not return JSON: ${result.stderr.trim()}`)
  }
  if (
    ![0, 1].includes(result.status) ||
    report.error ||
    !report.vulnerabilities ||
    !report.metadata?.vulnerabilities
  ) {
    throw new Error(
      `npm audit failed: ${report.error?.message || result.stderr}`
    )
  }

  const unexpected = unexpectedFindings(report.vulnerabilities, lock)
  const acceptedCount = Object.values(report.vulnerabilities).filter(
    (finding) => BLOCKING_SEVERITIES.has(finding.severity)
  ).length
  const reportedCount = ['moderate', 'high', 'critical'].reduce(
    (total, severity) => total + report.metadata.vulnerabilities[severity],
    0
  )
  if (acceptedCount !== reportedCount) {
    throw new Error('npm audit vulnerability counts do not match its findings')
  }
  if (unexpected.length > 0) {
    throw new Error(
      `Unexpected moderate-or-higher npm audit findings: ${unexpected.join(
        ', '
      )}`
    )
  }

  console.log(
    `Application dependency audit passed (${acceptedCount} findings from the scoped glob@7.2.3 exception)`
  )
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    console.error(`[dependency-audit] ${error.message}`)
    process.exit(1)
  }
}

module.exports = {unexpectedFindings}
