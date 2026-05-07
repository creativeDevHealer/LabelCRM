import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Run on every request except:
     * - _next/static (build output)
     * - _next/image (optimized images)
     * - favicon, image/font assets
     */
    "/((?!_next/static|_next/image|favicon\\.ico|assets/|fonts/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot)$).*)",
  ],
};
