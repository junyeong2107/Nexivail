// executeScript의 func로 복사되므로 외부 바인딩 없이 동작한다.
export function collectPrivacy() {
  const html = 'http://www.w3.org/1999/xhtml'
  const fields = /^(?:email|tel(?:-[a-z-]+)?|current-password|new-password|one-time-code|cc-(?:number|csc|exp|exp-month|exp-year))$/
  const destinationSchemes = { 'http:': 'http', 'https:': 'https' }
  const attr = (element, name) => Element.prototype.getAttribute.call(element, name)
  const forms = new Map()
  const limits = new Set()
  const areas = new Set()
  let controls = 0
  let overrides = 0
  let visited = 0
  let sensitive = false
  const walker = document.createTreeWalker(document, 1)
  let element
  // NodeList 전체를 만들지 않고 양식과 연결된 컨트롤만 한 번씩 본다.
  while ((element = walker.nextNode())) {
    if (++visited > 10_000) { limits.add('domLimit'); break }
    if (element.shadowRoot) areas.add('shadow')
    if (element.namespaceURI !== html) continue
    const name = element.localName
    if (name === 'iframe' || name === 'frame') areas.add('frames')
    if (name === 'object' || name === 'embed' || name.includes('-')) areas.add('embedded')
    if (name === 'form') {
      if (!forms.has(element)) {
        if (forms.size === 100) limits.add('formLimit')
        else forms.set(element, { password: false, sensitive: false, overrides: [] })
      }
      continue
    }
    if (name !== 'input' && name !== 'textarea' && name !== 'select' && name !== 'button') continue
    if (++controls > 1_000) { limits.add('controlLimit'); continue }
    // 첫 legend의 예외를 포함해 브라우저가 판단한 실제 비활성 상태를 사용한다.
    if (Element.prototype.matches.call(element, ':disabled')) continue
    const owner = element.form
    if (!forms.has(owner) && owner) {
      if (forms.size === 100) limits.add('formLimit')
      else forms.set(owner, { password: false, sensitive: false, overrides: [] })
    }
    const form = forms.get(owner)
    const type = element.type
    if ((name === 'input' || name === 'button') && (type === 'submit' || type === 'image')) {
      if (form && (Element.prototype.hasAttribute.call(element, 'formaction') ||
          Element.prototype.hasAttribute.call(element, 'formmethod'))) {
        // 속성 원문을 쌓지 않고 동기 검사 안에서 최대 200개 요소만 잠시 보관한다.
        if (overrides === 200) limits.add('submitLimit')
        else {
          form.overrides.push(element)
          overrides++
        }
      }
      continue
    }
    if (name === 'button' || (name === 'input' && type === 'hidden')) continue
    const autocomplete = attr(element, 'autocomplete') ?? ''
    if (autocomplete.length > 256) limits.add('attributeLimit')
    const password = name === 'input' && type === 'password'
    const protectedField = password || type === 'email' || type === 'tel' ||
      (autocomplete.length <= 256 && autocomplete.toLowerCase().split(/\s+/).some(token => fields.test(token)))
    sensitive ||= protectedField
    // 이름이 없어도 HTTP 입력 위험은 남지만 기본 양식의 전송 항목에는 포함되지 않는다.
    if (form && protectedField && attr(element, 'name')) {
      form.password ||= password
      form.sensitive ||= protectedField
    } else if (!form && protectedField) areas.add('unassociated')
  }

  const routes = new Map()
  const base = document.baseURI
  const href = location.href
  function add(action, declaredMethod, form) {
    if (action?.length > 4_096 || declaredMethod?.length > 32 ||
        (action ? base.length : href.length) > 4_096) {
      limits.add('attributeLimit')
      return
    }
    const method = declaredMethod?.toLowerCase()
    if (method === 'dialog') { limits.add('dialog'); return }
    let url
    try {
      // 빈 action은 base 요소와 관계없이 현재 문서를 대상으로 한다.
      url = action ? new URL(action, base) : new URL(href)
    } catch {
      limits.add('invalidTarget')
      return
    }
    const scheme = Object.hasOwn(destinationSchemes, url.protocol) && destinationSchemes[url.protocol]
    if (!scheme) { limits.add('unsupportedTarget'); return }
    const hostname = url.hostname.replace(/\.$/, '')
    if (!hostname || hostname.length > 253 ||
        !/^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[a-f0-9:.]+\])$/.test(hostname)) {
      limits.add('invalidTarget')
      return
    }
    const route = { scheme, hostname, sameOrigin: url.origin === location.origin,
      method: method === 'post' ? 'post' : 'get', sensitive: form.sensitive, password: form.password,
      userInfo: Boolean(url.username || url.password) }
    const key = JSON.stringify(route)
    if (routes.has(key)) return
    if (routes.size === 20) { limits.add('routeLimit'); return }
    routes.set(key, route)
  }
  for (const [form, meta] of forms) {
    const action = attr(form, 'action')
    const method = attr(form, 'method')
    add(action, method, meta)
    for (const override of meta.overrides) {
      add(attr(override, 'formaction') ?? action, attr(override, 'formmethod') ?? method, meta)
    }
  }
  return { forms: forms.size, sensitive, routes: [...routes.values()], limits: [...limits], areas: [...areas] }
}
