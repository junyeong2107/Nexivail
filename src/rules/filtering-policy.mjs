export const FILTER_RULESETS = { ads: 'nexivail_ads', trackers: 'nexivail_trackers' }
export const FILTER_DATA_COMMIT = '6f38cfc5a5b530ffbf8804a40df50804191e6390'
export const FILTER_EXCEPTION_ID = 2_000_000
export const FILTER_EXCEPTION_LIMIT = 50
export const FILTER_WEB = { urlFilter: '|http', domainType: 'thirdParty' }
export const FILTER_RESOURCE_TYPES = {
  ads: ['script', 'image', 'sub_frame', 'xmlhttprequest'],
  trackers: ['script', 'image', 'xmlhttprequest', 'ping']
}
export const FILTER_PRIORITIES = { block: 1, upstreamException: 2, siteException: 3 }
