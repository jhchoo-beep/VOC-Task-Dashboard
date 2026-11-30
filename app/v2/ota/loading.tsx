// 탭을 누르면 서버 응답을 기다리지 않고 이 틀부터 보여 준다(components/v2/TabLoading.tsx).
import TabLoading from '@/components/v2/TabLoading'

export default function Loading() {
  return <TabLoading kind="console" />
}
