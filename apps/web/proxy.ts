import { NextResponse } from "next/server";

export function proxy(request: Request) {
  if (new URL(request.url).pathname === "/api/inngest")
    return new NextResponse(null, { status: 404 });
  const response = NextResponse.next();
  response.headers.set("X-Request-Id", crypto.randomUUID());
  return response;
}

export const config = { matcher: ["/api/inngest", "/((?!api/|_next/).*)"] };
