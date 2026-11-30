import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/auth'

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  if (pathname.startsWith('/api/auth')) return NextResponse.next()

  // Vercel Cron 경로: 로그인 세션이 없다. 라우트가 Authorization: Bearer <CRON_SECRET> 으로 직접 막는다.
  if (pathname.startsWith('/api/cron/')) return NextResponse.next()

  // 임베드 경로: 로그인 대신 토큰(?key=)으로만 접근 허용 (노션 등 외부 iframe용)
  if (pathname.startsWith('/embed')) {
    const key = req.nextUrl.searchParams.get('key')
    if (key && key === process.env.EMBED_TOKEN) return NextResponse.next()
    return new NextResponse('Forbidden', { status: 403 })
  }

  const session = await auth()

  if (pathname === '/login') {
    if (session) return NextResponse.redirect(new URL('/', req.url))
    return NextResponse.next()
  }
  if (!session) return NextResponse.redirect(new URL('/login', req.url))
  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
