import { PipelinesView } from "@/components/dashboard/PipelinesView";
import { billingReadAllowed } from "@/lib/billing/access";
import {
  ensureDefaultPipeline,
  listPipelineItems,
  listPipelines,
} from "@/lib/db/pipelines";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";
import { listTeamMembers } from "@/lib/db/team";
import { hasFeature } from "@/lib/entitlements/server";
import { FeatureUpgradeState } from "@/components/dashboard/FeatureUpgradeState";

export default async function PipelinePage() {
  // §8.3 — "If the user attempts to access/create a project, show an upgrade
  // state." Checked before anything is fetched or seeded: on בסיסי there is no
  // board to build, and `ensureDefaultPipeline` would refuse to create one
  // anyway now that createPipeline is feature-gated.
  if (!(await hasFeature("projects"))) {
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

  const canRead = await billingReadAllowed();
  if (canRead) {
    await ensureDefaultPipeline();
  }

  // The roster feeds the "מטפל" (responsible) picker. It is loaded separately
  // from `contacts` on purpose — the two lists answer different questions, and
  // conflating them is what made customers selectable as the people
  // responsible for a project.
  const [pipelines, items, contacts, tasks, members, profile] = canRead
    ? await Promise.all([
        listPipelines(),
        listPipelineItems(),
        listContacts(),
        listTasks(),
        listTeamMembers(),
        getCurrentProfile(),
      ])
    : [[], [], [], [], [], await getCurrentProfile()];

  return (
    <PipelinesView
      initialPipelines={pipelines}
      initialItems={items}
      linkableContacts={contacts}
      teamMembers={members}
      tasks={tasks}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
