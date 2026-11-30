const HOST_SIGNALS_KEY = 'showHostSignals'

export function createSettingsStore(area) {
  return {
    async getHostSignals() {
      const result = await area.get(HOST_SIGNALS_KEY)
      const value = result[HOST_SIGNALS_KEY]
      // 누락되거나 형식이 다른 저장값에는 기본 설정을 적용한다.
      return typeof value === 'boolean' ? value : true
    },
    async setHostSignals(value) {
      if (typeof value !== 'boolean') throw new TypeError('showHostSignals must be a boolean')
      await area.set({ [HOST_SIGNALS_KEY]: value })
    }
  }
}
