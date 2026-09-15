import { PipelinesView } from "@/components/dashboard/PipelinesView";
import { billingReadAllowed } from "@/lib/billing/access";
import {
  ensureDefaultPipeline,
  listPipelineItems,
  listPipelines,
} from "@/lib/db/pipelines";
import { getCurrentProfile } from "@/lib/db/profile";
import { listTeamMembers } from "@/lib/db/team";
import { hasFeature } from "@/lib/entitlements/server";
import { FeatureUpgradeState } from "@/components/dashboard/FeatureUpgradeState";

export default async function PipelinePage() {
  // Spec 8 §21 — one parallel round for what the board paints with. Every
  // team contact and every task used to be loaded here too, only for the
  // pickers and the drawer's @-mentions; those now load in the browser the
  // first time a picker, dialog or drawer needs them (lib/crm-lazy-lists).
  // The board itself shows each project's stored contact name.
  //
  // The reads are harmless without the feature (they're discarded below), so
  // they no longer wait for the feature check.
  const [projectsEnabled, canRead, listed, items, members, profile] =
    await Promise.all([
      hasFeature("projects"),
      billingReadAllowed(),
      listPipelines(),
      listPipelineItems(),
      listTeamMembers(),
      getCurrentProfile(),
    ]);

  // §8.3 — "If the user attempts to access/create a project, show an upgrade
  // state." Decided before anything is seeded: on בסיסי there is no board to
  // build, and `ensureDefaultPipeline` would refuse to create one anyway now
  // that createPipeline is feature-gated.
  if (!projectsEnabled) {
    return (
      <FeatureUpgradeState
        featureName="פרויקטים"
        description="ניהול פרויקטים זמין בחבילת צמיחה ומעלה. שדרגו כדי לנהל תהליכים, עסקאות ולידים בלוח קנבן מלא."
        requiredPlanId="growth"
        highlights={[
          "לוח קנבן עם שלבים שאתם מגדירים",
          "קישור פרויקטים לאנשי קשר, משימות ומסמכים",
          "עד 100 פרויקטים פעילים בחבילת צמיחה",
        ]}
      />
    );
  }

  // A team's first visit seeds its default board (only when it has none —
  // the common visit reuses the list read above instead of listing twice).
  let pipelines = listed;
  if (canRead && pipelines.length === 0) {
    const seeded = await ensureDefaultPipeline();
    if (seeded) pipelines = [seeded];
  }

  // The roster feeds the "מטפל" (responsible) picker. It is loaded separately
  // from contacts on purpose — the two lists answer different questions, and
  // conflating them is what made customers selectable as the people
  // responsible for a project.
  return (
    <PipelinesView
      initialPipelines={canRead ? pipelines : []}
      initialItems={canRead ? items : []}
      teamMembers={canRead ? members : []}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
