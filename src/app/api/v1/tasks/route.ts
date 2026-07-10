import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  authenticateApiKey,
  apiBadRequest,
  apiUnauthorized,
} from "@/lib/api/auth";

export const dynamic = "force-dynamic";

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
    .from("tasks")
    .select("id, title, status, priority, due_date, assignee, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  query = auth.teamId
    ? query.eq("team_id", auth.teamId)
    : query.eq("user_id", auth.userId);
  const { data, error } = await query;

  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ tasks: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await authenticateApiKey(request);
  if (!auth) return apiUnauthorized();

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return apiBadRequest("invalid JSON body");
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return apiBadRequest("title is required");

  const admin = tryCreateAdminClient();
  if (!admin) {
    return Response.json({ error: "service unavailable" }, { status: 503 });
  }

  const { data, error } = await admin
    .from("tasks")
    .insert({
      user_id: auth.userId,
      team_id: auth.teamId,
      title,
      status: typeof body.status === "string" ? body.status : "חדש",
      priority: typeof body.priority === "string" ? body.priority : "רגיל",
      due_date: typeof body.due_date === "string" ? body.due_date : null,
      assignee: typeof body.assignee === "string" ? body.assignee : "",
    })
    .select("id, title, status, priority, due_date, assignee, created_at")
    .single();

  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ task: data }, { status: 201 });
}
