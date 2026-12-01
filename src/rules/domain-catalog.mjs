// 보호 기준이 되는 공식 호스트 접미사다. 이름 일치만으로는 사칭 점수를 부여하지 않는다.
export const protectedBrands = [
  { name: 'Google', token: 'google', domains: ['google.com', 'google.co.kr', 'google.co.uk', 'google.co.jp', 'google.com.au'] },
  { name: 'Microsoft', token: 'microsoft', domains: ['microsoft.com'] },
  { name: 'PayPal', token: 'paypal', domains: ['paypal.com'] },
  { name: 'GitHub', token: 'github', domains: ['github.com'] },
  { name: 'KB Kookmin Bank', token: 'kbstar', domains: ['kbstar.com', 'kbstar.co.kr'] }
]

// 출처와 상업적 이용 조건을 확인한 데이터만 등록한다.
export const knownRiskDomains = []
