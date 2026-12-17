#!/usr/bin/env node

const fs = require('fs')
const path = require('path')
const {createRequire} = require('module')

const rootDir = path.resolve(__dirname, '..')
const sourceDir = path.join(rootDir, 'vendor', 'idena.social-ui', 'dist')
const targetDir = path.join(rootDir, 'renderer', 'public', 'idena-social')

function copyRecursive(sourcePath, targetPath) {
  const stats = fs.statSync(sourcePath)

  if (stats.isDirectory()) {
    fs.mkdirSync(targetPath, {recursive: true})
    for (const entry of fs.readdirSync(sourcePath)) {
      copyRecursive(path.join(sourcePath, entry), path.join(targetPath, entry))
    }
    return
  }

  fs.mkdirSync(path.dirname(targetPath), {recursive: true})
  fs.copyFileSync(sourcePath, targetPath)
}

if (!fs.existsSync(sourceDir)) {
  console.error(
    `idena.social-ui build output not found at ${sourceDir}. Run npm run build --prefix vendor/idena.social-ui first.`
  )
  process.exit(1)
}

fs.rmSync(targetDir, {recursive: true, force: true})
copyRecursive(sourceDir, targetDir)

// Package the same pinned message format for main-process decryption. Keep the
// identity key out of the embedded browser and avoid a second crypto protocol.
const requireFromSocial = createRequire(
  path.join(sourceDir, '..', 'package.json')
)
const {buildSync} = requireFromSocial('esbuild')
buildSync({
  entryPoints: [path.join(rootDir, 'main', 'idena-social-v7-entry.js')],
  outfile: path.join(rootDir, 'main', 'idena-social-v7-bundle.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  legalComments: 'eof',
  banner: {
    js: '// Generated from pinned idena.social-ui v17.0.1; do not edit.',
  },
})

console.log(`Synced idena.social UI to ${targetDir}`)
