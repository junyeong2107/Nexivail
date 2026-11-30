const DIGITS = 'abcdefghijklmnopqrstuvwxyz0123456789'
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
      position += digit * weight
      if (!Number.isSafeInteger(position)) return label
      const threshold = Math.max(1, Math.min(26, step - bias))
      if (digit < threshold) break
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
  return SCRIPT_TESTS.filter(pattern => pattern.test(label)).length > 1
}

export function unicodeSkeleton(label) {
  return [...label.normalize('NFKC').toLowerCase()].map(char => CONFUSABLES[char] ?? char).join('')
}
