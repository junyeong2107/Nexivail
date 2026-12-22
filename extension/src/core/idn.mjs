const DIGITS = 'abcdefghijklmnopqrstuvwxyz0123456789'
const MAX_BOOTSTRING_INTEGER = 0x7fffffff
const SCRIPT_TESTS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u]
const CONFUSABLES = {
  а: 'a', с: 'c', е: 'e', і: 'i', ј: 'j', о: 'o', р: 'p', ѕ: 's', х: 'x', у: 'y',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x'
}

function adaptBias(delta, size, first) {
  delta = Math.floor(delta / (first ? 700 : 2))
  delta += Math.floor(delta / size)
  let offset = 0
  while (delta > 455) {
    delta = Math.floor(delta / 35)
    offset += 36
  }
  return offset + Math.floor(36 * delta / (delta + 38))
}

export function decodeLabel(label) {
  if (!label.startsWith('xn--')) return label

  // RFC 3492의 삽입 순서를 따른다. URL 파서가 받아들인 DNS 라벨만 입력으로 사용한다.
  const encoded = label.slice(4)
  // DNS A-label의 길이와 문자 범위를 제한해 잘못된 접두사나 ASCII 전용 결과를 해석하지 않는다.
  if (label.length > 63 || !/^[a-z0-9-]*[a-z0-9]$/.test(encoded)) return label
  const delimiter = encoded.lastIndexOf('-')
  const points = [...encoded.slice(0, Math.max(0, delimiter))].map(letter => letter.charCodeAt(0))
  let cursor = delimiter + 1
  let value = 128
  let position = 0
  let bias = 72
  while (cursor < encoded.length) {
    const previous = position
    let weight = 1
    for (let step = 36; ; step += 36) {
      if (cursor >= encoded.length) return label
      const digit = DIGITS.indexOf(encoded[cursor++])
      if (digit < 0) return label
      if (digit > Math.floor((MAX_BOOTSTRING_INTEGER - position) / weight)) return label
      position += digit * weight
      const threshold = Math.max(1, Math.min(26, step - bias))
      if (digit < threshold) break
      if (weight > Math.floor(MAX_BOOTSTRING_INTEGER / (36 - threshold))) return label
      weight *= 36 - threshold
    }
    const size = points.length + 1
    bias = adaptBias(position - previous, size, previous === 0)
    value += Math.floor(position / size)
    if (value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return label
    position %= size
    points.splice(position++, 0, value)
  }
  return String.fromCodePoint(...points)
}

export function hasMixedLookalikeScripts(label) {
  if (/^[\x00-\x7f]+$/.test(label)) return false
  let found = false
  for (const pattern of SCRIPT_TESTS) {
    if (!pattern.test(label)) continue
    if (found) return true
    found = true
  }
  return false
}

export function unicodeSkeleton(label) {
  if (/^[a-z0-9]*$/.test(label)) return label
  return [...label.normalize('NFKC').toLowerCase()].map(char => CONFUSABLES[char] ?? char).join('')
}
