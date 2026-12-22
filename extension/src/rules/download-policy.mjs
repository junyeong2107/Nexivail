const DOWNLOAD_EXTENSIONS = {
  executable: 'exe msi msix msp scr com cpl dll apk app dmg pkg deb rpm appimage',
  script: 'bat cmd ps1 psm1 vbs vbe js jse wsf wsh hta sh',
  shortcut: 'lnk url reg',
  macro: 'docm xlsm pptm dotm xlam',
  archive: 'iso img zip rar 7z tar gz',
  // 파일 확장자는 후보 유형 표시용이며 내부 저장 형식을 보증하지 않는다.
  model: 'gguf ggml safetensors onnx',
  serialized: 'pkl pickle',
  checkpoint: 'pt pth ckpt'
}
export const KINDS_BY_EXTENSION = new Map(Object.entries(DOWNLOAD_EXTENSIONS).flatMap(([kind, extensions]) =>
  extensions.split(' ').map(extension => [extension, kind])))

export const ACTIVE_DOWNLOAD_KINDS = new Set(['executable', 'script', 'shortcut', 'macro'])

// 표시 형식으로 널리 쓰이는 접미사만 위장 확장자의 근거로 사용한다.
const FILE_FORMATS = {
  pdf: ['pdf'], word: ['doc', 'docx', 'dot', 'dotx', 'docm', 'dotm'],
  spreadsheet: ['xls', 'xlsx', 'xlt', 'xltx', 'xlsm', 'xlam'],
  presentation: ['ppt', 'pptx', 'pps', 'ppsx', 'pptm'],
  text: ['txt', 'log', 'md', 'csv', 'tsv', 'rtf', 'json', 'xml', 'html', 'htm'],
  openDocument: ['odt', 'ods', 'odp'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tif', 'tiff', 'avif', 'heic'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
  video: ['mp4', 'm4v', 'avi', 'mov', 'wmv', 'mkv', 'webm']
}
export const FORMATS_BY_EXTENSION = new Map(Object.entries(FILE_FORMATS).flatMap(([format, extensions]) =>
  extensions.map(extension => [extension, format])))
export const DOCUMENT_FORMATS = new Set(['pdf', 'word', 'spreadsheet', 'presentation', 'text', 'openDocument'])

const MACRO_MIME_FORMATS = {
  word: ['application/vnd.ms-word.document.macroenabled.12', 'application/vnd.ms-word.template.macroenabled.12'],
  spreadsheet: ['application/vnd.ms-excel.sheet.macroenabled.12', 'application/vnd.ms-excel.addin.macroenabled.12'],
  presentation: ['application/vnd.ms-powerpoint.presentation.macroenabled.12']
}
export const MACRO_MIME_TYPES = new Set(Object.values(MACRO_MIME_FORMATS).flat())

const MIME_FORMATS = {
  executable: ['application/x-msdownload', 'application/x-msdos-program', 'application/x-msi',
    'application/x-dosexec', 'application/x-executable', 'application/x-sharedlib', 'application/x-mach-binary',
    'application/vnd.microsoft.portable-executable',
    'application/vnd.android.package-archive', 'application/x-apple-diskimage', 'application/x-debian-package',
    'application/x-rpm', 'application/x-apple-installer+xml', 'application/vnd.appimage'],
  script: ['application/javascript', 'text/javascript', 'application/x-javascript', 'application/x-powershell',
    'application/x-sh', 'application/x-shellscript', 'text/x-shellscript', 'application/vbscript', 'text/vbscript',
    'application/hta'],
  shortcut: ['application/x-ms-shortcut', 'application/internet-shortcut', 'application/x-ms-regedit'],
  archive: ['application/zip', 'application/x-zip-compressed', 'application/gzip', 'application/x-gzip',
    'application/x-tar', 'application/x-7z-compressed', 'application/vnd.rar', 'application/x-rar-compressed',
    'application/x-iso9660-image', 'application/x-raw-disk-image'],
  pdf: ['application/pdf'],
  word: ['application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
    ...MACRO_MIME_FORMATS.word],
  spreadsheet: ['application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
    ...MACRO_MIME_FORMATS.spreadsheet],
  presentation: ['application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
    ...MACRO_MIME_FORMATS.presentation],
  text: ['text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values', 'text/html',
    'text/xml', 'application/rtf', 'text/rtf', 'application/json', 'application/xml'],
  openDocument: ['application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
    'application/vnd.oasis.opendocument.presentation'],
  image: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/svg+xml', 'image/x-icon',
    'image/vnd.microsoft.icon', 'image/tiff', 'image/avif', 'image/heic', 'image/heif'],
  audio: ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/opus', 'audio/wav', 'audio/x-wav', 'audio/flac'],
  video: ['video/mp4', 'video/x-m4v', 'video/x-msvideo', 'video/quicktime', 'video/x-ms-wmv', 'video/x-matroska', 'video/webm']
}
export const FORMATS_BY_MIME = new Map(Object.entries(MIME_FORMATS).flatMap(([format, mimeTypes]) =>
  mimeTypes.map(mime => [mime, format])))

export const ZIP_CONTAINER_EXTENSIONS = new Set([
  'apk', 'msix', 'docx', 'dotx', 'docm', 'dotm', 'xlsx', 'xltx', 'xlsm', 'xlam',
  'pptx', 'ppsx', 'pptm', 'odt', 'ods', 'odp',
  // 일부 체크포인트는 ZIP 컨테이너를 사용한다. 역직렬화 주의는 별도로 표시한다.
  'pt', 'pth', 'ckpt'
])

// Chrome의 검사 결과는 별도 코드로 전달한다. 알 수 없는 새 상태를 안전으로 치환하지 않는다.
export const CHROME_DOWNLOAD_DANGER = new Map([
  ...['file', 'url', 'content', 'uncommon', 'host', 'unwanted', 'accepted', 'safe'].map(value => [value, value]),
  ['deepScannedSafe', 'safe'],
  ...['asyncScanning', 'asyncLocalPasswordScanning', 'promptForScanning', 'promptForLocalPasswordScanning']
    .map(value => [value, 'pending']),
  ...['passwordProtected', 'blockedTooLarge', 'sensitiveContentWarning', 'sensitiveContentBlock', 'deepScannedFailed',
    'deepScannedOpenedDangerous', 'accountCompromise', 'blockedScanFailed'].map(value => [value, 'warning'])
])
