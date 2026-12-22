const path = require('node:path')
const { execFileSync } = require('node:child_process')

const extensionRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(extensionRoot, '..')

function archiveSource(commit, destination) {
  // `ls-tree`가 비어 있으면 개편 이전 커밋의 src/를 사용한다.
  const options = { cwd: repoRoot, windowsHide: true }
  const source = execFileSync('git', ['ls-tree', commit, '--', 'extension/src'], options).length ? 'extension/src' : 'src'
  const archive = path.join(destination, 'source.tar')
  execFileSync('git', ['archive', '-o', archive, commit, source], options)
  execFileSync('tar.exe', ['-xf', archive, '-C', destination], { windowsHide: true })
  return path.join(destination, source)
}

module.exports = { extensionRoot, repoRoot, archiveSource }
