import { onBeforeUnmount, onMounted, ref } from 'vue'
import { getScheduleTags } from '@shared/scheduleTags'

export function useScheduleTags(surface: 'pet' | 'panel' = 'panel') {
  const tags = ref(getScheduleTags())
  let unsubscribe: (() => void) | undefined
  async function reloadTags(): Promise<void> {
    try { tags.value = getScheduleTags((await window.api.settings.get()).scheduleTags) }
    catch { /* 临时读取失败时保留当前属性。 */ }
  }
  onMounted(() => {
    const subscribe = surface === 'pet' ? window.api.onBus : window.api.onPanelBus
    unsubscribe = subscribe((msg) => { if (msg.type === 'settingsChanged') void reloadTags() })
    void reloadTags()
  })
  onBeforeUnmount(() => unsubscribe?.())
  return { tags, reloadTags }
}
