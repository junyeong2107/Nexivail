import assert from 'node:assert/strict'
import test from 'node:test'

const source = new URL('../src/core/download-analyzer.mjs', import.meta.url)
const sample = {
  filename: 'C:\\fixtures\\notes.txt', mime: 'text/plain',
  url: 'https://example.com/download', finalUrl: 'https://example.com/download',
  danger: 'safe', state: 'complete'
}

test('AI model candidates depend on the terminal extension and add no risk on their own', async () => {
  const { analyzeDownload } = await import(source)
  for (const filename of ['model.gguf', 'model.GGML', 'model.Q4_K_M.GgUf',
    'model.v2-00001-of-00002.SaFeTeNsOrS', 'model.onnx']) {
    assert.deepEqual(analyzeDownload({ ...sample, filename, mime: 'application/octet-stream' }),
      { kind: 'model', chrome: 'safe', level: 'low', partial: false, signals: [] }, filename)
  }
  assert.equal(analyzeDownload({ ...sample, filename: 'model.bin' }).kind, 'other')
})

test('serialized files and uncertain checkpoints each report one deserialization caution', async () => {
  const { analyzeDownload } = await import(source)
  for (const [extension, kind] of [['pkl', 'serialized'], ['PICKLE', 'serialized'], ['pt', 'checkpoint'],
    ['PtH', 'checkpoint'], ['ckpt', 'checkpoint']]) {
    const mime = kind === 'checkpoint' ? 'application/zip' : 'application/octet-stream'
    assert.deepEqual(analyzeDownload({ ...sample, filename: 'weights.' + extension, mime }),
      { kind, chrome: 'safe', level: 'moderate', partial: false, signals: ['deserialization'] }, extension)
  }
  const mixed = analyzeDownload({ ...sample, filename: 'private-file.ckpt', mime: 'application/x-msdownload',
    finalUrl: 'http://192.0.2.1/private-url', danger: 'content' })
  assert.equal(mixed.chrome, 'content')
  assert.deepEqual(mixed.signals, ['deserialization', 'mimeMismatch', 'httpDownload',
    'downgrade', 'publicIpHost', 'crossSiteRedirect'])
  assert.doesNotMatch(JSON.stringify(mixed), /private-|application\/x-msdownload|192\.0\.2\.1/)
})

test('model extensions before an executable suffix are disguises without a model classification', async () => {
  const { analyzeDownload } = await import(source)
  for (const filename of ['model.gguf.exe', 'model.safetensors.scr', 'model.ckpt.bat', 'model.onnx.js',
    'model.pkl.cmd', 'model.gguf.lnk', 'model.GgUf.ExE. ', 'model\u202e.gguf.exe']) {
    const result = analyzeDownload({ ...sample, filename, mime: 'application/octet-stream' })
    assert.equal(result.level, 'high', filename)
    assert.ok(result.signals.includes('doubleExtension'), filename)
    assert.ok(!result.signals.includes('deserialization'), filename)
    assert.equal(result.signals.includes('bidiFilename'), filename.includes('\u202e'))
  }
  const mismatch = analyzeDownload({ ...sample, filename: 'weights.safetensors', mime: 'image/png' })
  assert.deepEqual(mismatch.signals, ['mimeMismatch'])
})

test('model MIME and filename boundaries preserve candidate and unknown metadata states', async () => {
  const { analyzeDownload } = await import(source)
  for (const filename of ['C:\\files\\Model.Q4_K_M.GgUf. ', '/tmp/v2-00001-of-00002.SAFETENSORS',
    '.'.repeat(4090) + 'x.gguf']) {
    const result = analyzeDownload({ ...sample, filename, mime: 'binary/octet-stream' })
    assert.equal(result.kind, 'model')
    assert.equal(result.partial, false)
    assert.deepEqual(result.signals, [])
  }
  for (const mime of [undefined, 'application/x-gguf', '!malformed MIME']) {
    const result = analyzeDownload({ ...sample, filename: 'model.gguf', mime })
    assert.equal(result.kind, 'model')
    assert.equal(result.partial, true)
    assert.equal(result.level, 'unavailable')
  }
  for (const filename of ['', '.'.repeat(4097), 'model-without-extension', 'models.gguf.tar']) {
    assert.notEqual(analyzeDownload({ ...sample, filename }).kind, 'model')
  }
  assert.deepEqual(analyzeDownload({ ...sample, filename: 'model.gguf', mime: 'text/plain' }).signals, ['mimeMismatch'])
  assert.deepEqual(analyzeDownload({ ...sample, filename: 'model.gguf.tar.exe',
    mime: 'application/x-msdownload' }).signals, ['executable', 'doubleExtension'])
})

test('download classifications use the final basename extension and bounded disguise indicators', async () => {
  const { analyzeDownload } = await import(source)
  const kinds = {
    executable: 'exe msi msix msp scr com cpl dll apk app dmg pkg deb rpm appimage',
    script: 'bat cmd ps1 psm1 vbs vbe js jse wsf wsh hta sh',
    shortcut: 'lnk url reg', macro: 'docm xlsm pptm dotm xlam', archive: 'iso img zip rar 7z tar gz'
  }
  for (const [kind, extensions] of Object.entries(kinds)) {
    for (const extension of extensions.split(' ')) {
      assert.equal(analyzeDownload({ ...sample, filename: `FILE.${extension.toUpperCase()}` }).kind, kind, extension)
    }
  }
  for (const name of ['invoice.pdf.exe', 'photo.jpg.scr', 'document.docx.js', 'receipt.png.bat', 'folder.zip.exe',
    'sample.pdf.exe. ', 'sample.pdf.exe  ']) {
    const result = analyzeDownload({ ...sample, filename: name })
    assert.equal(result.level, 'high', name)
    assert.ok(result.signals.includes('doubleExtension'), name)
  }
  for (const name of ['archive.tar.gz', 'application.setup.exe', 'C:\\fake.pdf\\plain.exe']) {
    assert.ok(!analyzeDownload({ ...sample, filename: name }).signals.includes('doubleExtension'), name)
  }
  assert.equal(analyzeDownload({ ...sample, filename: 'README' }).kind, 'other')
  assert.equal(analyzeDownload({ ...sample, filename: '.'.repeat(20000) + 'exe' }).kind, 'unknown')
})

test('invisible filename controls and strong MIME contradictions are visible without interpreting bytes', async () => {
  const { analyzeDownload } = await import(source)
  for (const bidi of ['\u061c', '\u200b', '\u200f', '\u202e', '\u2060', '\u2067', '\ufeff']) {
    assert.ok(analyzeDownload({ ...sample, filename: `unnamed${bidi}.pdf` }).signals.includes('bidiFilename'))
  }
  const mislabeled = analyzeDownload({ ...sample, filename: 'FILE.EXE', mime: 'Application/PDF; name=private' })
  assert.ok(mislabeled.signals.includes('mimeMismatch'))
  const binary = analyzeDownload({ ...sample, filename: 'FILE.EXE', mime: 'application/octet-stream' })
  assert.ok(!binary.signals.includes('mimeMismatch'))
  assert.equal(binary.partial, false)
  const unfamiliar = analyzeDownload({ ...sample, mime: 'application/vnd.example.private' })
  assert.equal(unfamiliar.partial, true)
  assert.equal(unfamiliar.level, 'unavailable')
  assert.ok(!unfamiliar.signals.includes('mimeMismatch'))
  assert.ok(analyzeDownload({ ...sample, filename: 'picture.jpg', mime: 'image/vnd.example.private' }).partial)
  assert.equal(analyzeDownload({ ...sample, filename: 'picture.jpg', mime: 'image/jpeg' }).partial, false)
  assert.ok(!analyzeDownload({ ...sample, filename: 'archive.tar.gz', mime: 'application/gzip' }).signals.includes('mimeMismatch'))
  assert.ok(!analyzeDownload({ ...sample, filename: 'setup.apk', mime: 'application/zip' }).signals.includes('mimeMismatch'))
})

test('active MIME remains a moderate local signal without an active filename extension', async () => {
  const { analyzeDownload } = await import(source)
  for (const [filename, mime, kind] of [
    ['fixture.unknown', 'application/x-msdownload', 'other'],
    ['fixture', 'text/javascript', 'other'],
    [undefined, 'application/x-ms-regedit', 'unknown'],
    ['fixture.docx', 'application/vnd.ms-word.document.macroenabled.12', 'document'],
    ['fixture.xlsx', 'application/vnd.ms-excel.sheet.macroenabled.12', 'document'],
    ['fixture.pptx', 'application/vnd.ms-powerpoint.presentation.macroenabled.12', 'document']
  ]) {
    const result = analyzeDownload({ ...sample, filename, mime })
    assert.equal(result.kind, kind)
    assert.equal(result.chrome, 'safe')
    assert.deepEqual(result.signals, ['activeMime'], mime)
    assert.equal(result.level, 'moderate', mime)
    assert.equal(result.partial, filename === undefined)
  }
  for (const mime of ['application/octet-stream', 'text/plain', 'application/pdf', 'application/msword']) {
    const result = analyzeDownload({ ...sample, filename: 'fixture.unknown', mime })
    assert.equal(result.level, 'low', mime)
    assert.deepEqual(result.signals, [], mime)
  }
  const mismatch = analyzeDownload({ ...sample, filename: 'fixture.pdf', mime: 'application/x-msdownload' })
  assert.deepEqual(mismatch.signals, ['mimeMismatch'])
  assert.equal(mismatch.level, 'moderate')
  const executable = analyzeDownload({ ...sample, filename: 'fixture.exe', mime: 'application/x-msdownload' })
  assert.deepEqual(executable.signals, ['executable'])
  assert.equal(executable.level, 'moderate')
})

test('URL heuristics recognize scheme, IP and PSL boundaries using metadata only', async () => {
  const { analyzeDownload } = await import(source)
  const sameSite = analyzeDownload({ ...sample, url: 'https://shop.example.co.uk/a', finalUrl: 'https://cdn.example.co.uk/b' })
  assert.deepEqual(sameSite.signals, ['originChanged'])
  assert.equal(sameSite.level, 'low')
  const privateSuffix = analyzeDownload({ ...sample, url: 'https://example.github.io/a', finalUrl: 'https://another.github.io/b' })
  assert.deepEqual(privateSuffix.signals, ['crossSiteRedirect'])
  assert.equal(privateSuffix.level, 'low')
  const downgraded = analyzeDownload({ ...sample, finalUrl: 'http://192.0.2.1/download' })
  for (const code of ['httpDownload', 'downgrade', 'publicIpHost']) assert.ok(downgraded.signals.includes(code))
  const upgraded = analyzeDownload({ ...sample, url: 'http://example.com/download' })
  assert.deepEqual(upgraded.signals, ['httpDownload', 'originChanged'])
  const local = analyzeDownload({ ...sample, url: 'https://[::ffff:127.0.0.1]/', finalUrl: 'https://[::ffff:127.0.0.1]/' })
  assert.deepEqual(local.signals, ['loopbackHost'])
  assert.equal(local.level, 'low')
})

test('Chrome-reported danger is separate and survives partial local analysis', async () => {
  const { analyzeDownload } = await import(source)
  for (const danger of ['file', 'url', 'content', 'host', 'unwanted', 'accepted']) {
    const result = analyzeDownload({ danger, state: 'in_progress' })
    assert.deepEqual(result, { kind: 'unknown', chrome: danger, level: 'unavailable', partial: true, signals: [] })
  }
  const browserWarning = analyzeDownload({ ...sample, filename: 'notes.pdf', mime: 'application/pdf', danger: 'content' })
  assert.deepEqual(browserWarning, { kind: 'document', chrome: 'content', level: 'low', partial: false, signals: [] })
  assert.equal(analyzeDownload({ ...sample, danger: 'uncommon' }).chrome, 'uncommon')
  assert.equal(analyzeDownload({ ...sample, danger: 'asyncScanning' }).chrome, 'pending')
  assert.equal(analyzeDownload({ ...sample, danger: 'sensitiveContentBlock' }).chrome, 'warning')
  const future = analyzeDownload({ ...sample, danger: 'future-private-token' })
  assert.equal(future.chrome, 'unknown')
  assert.equal(future.level, 'low')
  assert.ok(future.partial)
})

test('unsupported or oversized metadata is incomplete and telemetry output contains fixed codes only', async () => {
  const { analyzeDownload } = await import(source)
  const input = { ...sample, referrer: 'https://referrer-secret.test/', id: 1234, fileSize: 8675309,
    filename: 'C:\\path-secret\\filename-secret.pdf.exe', mime: 'application/pdf; private=mime-secret',
    url: 'https://user:pass@example.com/path-secret?query-secret#fragment-secret',
    finalUrl: 'https://example.com/' + 'url-secret'.repeat(5000) }
  const result = analyzeDownload(input)
  assert.deepEqual(Object.keys(result), ['kind', 'chrome', 'level', 'partial', 'signals'])
  assert.ok(result.partial)
  assert.equal(result.level, 'high')
  assert.ok(!/secret|user|pass|1234|8675309/.test(JSON.stringify(result)))
  assert.deepEqual(analyzeDownload(null), { kind: 'unknown', chrome: 'unknown', level: 'unavailable', partial: true, signals: [] })
  assert.ok(analyzeDownload({ ...sample, finalUrl: 'data:text/plain,private' }).partial)
  assert.ok(analyzeDownload({ ...sample, mime: 'a'.repeat(5000) }).partial)
})
