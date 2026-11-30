// PostgREST 1000행 상한을 넘는 표를 끝까지 읽는 공용 헬퍼(읽기만, 캐시 없음).
// 🔴 한 응답은 최대 1000행이라 페이지를 이어 받아야 한다(lib/pageData.ts 「전량 조회 헬퍼」 주석).
// 예전에는 페이지를 하나씩 차례로 받아, 1000행을 넘는 표(voc_review_analysis, ota_voc 등)는
// 왕복 시간이 페이지 수만큼 쌓였다. 여기서는 페이지를 WIDTH 개씩 동시에 요청해 왕복을 줄인다.
// 결과는 차례로 받을 때와 같다: 페이지 순서대로 잇고, 1000행이 안 되는 페이지에서 끝내며,
// 그 뒤 페이지(미리 요청한 빈 페이지)는 버린다. 정렬은 호출하는 쪽이 PK 로 확정해 넘긴다.
export const PAGE = 1000

type PageRes<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

export async function fetchPages<T>(
  build: (from: number, to: number) => PageRes<T>,
  opts: { width?: number; onError?: (message: string) => Error } = {},
): Promise<T[]> {
  const width = Math.max(1, opts.width ?? 2)
  const fail = opts.onError ?? ((m: string) => new Error(m))
  const out: T[] = []
  for (let from = 0; ; from += PAGE * width) {
    const batch = await Promise.all(
      Array.from({ length: width }, (_, i) => build(from + i * PAGE, from + i * PAGE + PAGE - 1)),
    )
    for (const { data, error } of batch) {
      if (error) throw fail(error.message)
      const rows = data ?? []
      out.push(...rows)
      if (rows.length < PAGE) return out
    }
  }
}
