"use server";

/** §27–§29 — announcement CRUD. Every mutation is logged per §34. */

import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/superadmin/access";
import { logAdminAction } from "@/lib/superadmin/audit";
import { normaliseCtaUrl } from "@/lib/superadmin/cta-url";
import {
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  updateAnnouncement,
  type AnnouncementInput,
} from "@/lib/superadmin/announcements";

/** A published announcement with no message would render an empty banner over
 *  every customer's dashboard, so the guard is here rather than only in the UI. */
function validate(input: AnnouncementInput): string | null {
  if (!input.internalName.trim()) return "יש להזין שם פנימי.";
  if (!input.message.trim()) return "יש להזין תוכן הודעה.";
  if (input.ctaText.trim() && !input.ctaUrl.trim()) {
    return "הוזן טקסט כפתור ללא קישור.";
  }
  // Reached when the link was dropped by `normaliseCtaUrl` — an unsupported
  // scheme. Reported rather than silently saved as a button that goes nowhere.
  if (input.ctaText.trim() && !normaliseCtaUrl(input.ctaUrl)) {
    return "הקישור אינו נתמך. יש להזין כתובת אתר, mailto או tel.";
  }
  if (input.startsAt && input.endsAt && input.startsAt > input.endsAt) {
    return "תאריך הסיום מוקדם מתאריך ההתחלה.";
  }
  if (input.audience === "by_plan" && input.audiencePlans.length === 0) {
    return "יש לבחור לפחות חבילה אחת.";
  }
  if (input.audience === "specific" && input.audienceTeamIds.length === 0) {
    return "יש לבחור לפחות חברה אחת.";
  }
  return null;
}

export async function saveAnnouncementAction(
  id: string | null,
  raw: AnnouncementInput,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const invalid = validate(raw);
  if (invalid) return { error: invalid };

  // Store the link in the form it will actually be used in, so the console's
  // table shows the real destination and the banner needs no repair at render.
  const input: AnnouncementInput = {
    ...raw,
    ctaUrl: normaliseCtaUrl(raw.ctaUrl),
  };

  if (id) {
    const before = await getAnnouncement(id);
    const res = await updateAnnouncement(id, input);
    if (res.error) return res;
    await logAdminAction({
      adminUserId: ctx.userId,
      adminEmail: ctx.email,
      // Publishing a draft is the consequential change, so it gets its own
      // action name rather than hiding inside a generic edit.
      action:
        before?.status !== "published" && input.status === "published"
          ? "publish_announcement"
          : "edit_announcement",
      objectType: "announcement",
      objectId: id,
      before: before
        ? {
            internalName: before.internalName,
            message: before.message,
            audience: before.audience,
            status: before.status,
          }
        : null,
      after: {
        internalName: input.internalName,
        message: input.message,
        audience: input.audience,
        status: input.status,
      },
    });
  } else {
    const res = await createAnnouncement(input, ctx.userId);
    if (res.error) return { error: res.error };
    await logAdminAction({
      adminUserId: ctx.userId,
      adminEmail: ctx.email,
      action: "create_announcement",
      objectType: "announcement",
      objectId: res.id ?? "",
      after: {
        internalName: input.internalName,
        message: input.message,
        audience: input.audience,
        status: input.status,
      },
    });
  }

  revalidatePath("/admin/announcements");
  return {};
}

export async function deleteAnnouncementAction(
  id: string,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const before = await getAnnouncement(id);
  const res = await deleteAnnouncement(id);
  if (res.error) return res;

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "delete_announcement",
    objectType: "announcement",
    objectId: id,
    before: before
      ? { internalName: before.internalName, message: before.message }
      : null,
  });

  revalidatePath("/admin/announcements");
  return {};
}
