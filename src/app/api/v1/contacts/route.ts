import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { resolveContactUtm } from "@/lib/db/contact-types";
import {
  authenticateApiKey,
  apiBadRequest,
  apiUnauthorized,
} from "@/lib/api/auth";

export const dynamic = "force-dynamic";

/** GET /api/v1/contacts — list contacts for the API key owner. */
export async function GET(request: Request) {
  const auth = await authenticateApiKey(request);
  if (!auth) return apiUnauthorized();

  const admin = tryCreateAdminClient();
  if (!admin) {
    return Response.json({ error: "service unavailable" }, { status: 503 });
  }

  // Scope by the key's target team; legacy keys (no team_id) keep the
  // old per-user behaviour.
  let query = admin
    .from("contacts")
    .select("id, full_name, email, phone, status, type, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  query = auth.teamId
    ? query.eq("team_id", auth.teamId)
    : query.eq("user_id", auth.userId);
  const { data, error } = await query;

  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ contacts: data ?? [] });
}

/** POST /api/v1/contacts — create a contact. */
export async function POST(request: Request) {
  const auth = await authenticateApiKey(request);
  if (!auth) return apiUnauthorized();

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return apiBadRequest("invalid JSON body");
  }

  const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
  if (!fullName) return apiBadRequest("full_name is required");

  const admin = tryCreateAdminClient();
  if (!admin) {
    return Response.json({ error: "service unavailable" }, { status: 503 });
  }

  const { data, error } = await admin
    .from("contacts")
    .insert({
      user_id: auth.userId,
      team_id: auth.teamId,
      full_name: fullName,
      email: typeof body.email === "string" ? body.email.trim() : "",
      phone: typeof body.phone === "string" ? body.phone.trim() : "",
      status: "פעיל",
      type: typeof body.type === "string" ? body.type : "ליד",
      // Every contact carries its provenance. A caller may send its own UTM
      // block (an integration that knows the campaign); origin defaults only
      // fill what it leaves blank.
      utm: resolveContactUtm(
        "api",
        typeof body.utm === "object" ? (body.utm as Record<string, string>) : null,
      ),
    })
    .select("id, full_name, email, phone, status, type, created_at")
    .single();

  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ contact: data }, { status: 201 });
}
