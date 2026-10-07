/**
 * Tutorial videos — "Video library _ Label.pdf" (client, 2026-10-08).
 *
 * The one list behind every "סרטון הדרכה" button (integration windows,
 * onboarding) and the "ספריית תוכן" page, so a new video is added once and
 * shows up everywhere. Client-safe.
 *
 * Only the YouTube video id is stored; the player URL is built in
 * `tutorialEmbedUrl`. The PDF's embed snippets carry a `?si=` share-tracking
 * parameter, which is deliberately dropped.
 */

export type TutorialTopic = "leads" | "communication" | "calendar";

export type TutorialVideo = {
  id: string;
  title: string;
  description: string;
  topic: TutorialTopic;
  youtubeId: string;
  /** Integration catalog ids whose window offers this video. */
  integrationIds: string[];
};

/** Library sections, in display order. */
export const TUTORIAL_TOPICS: { id: TutorialTopic; title: string }[] = [
  { id: "leads", title: "קליטת לידים" },
  { id: "communication", title: "תקשורת עם לקוחות" },
  { id: "calendar", title: "יומן וחשבון Google" },
];

export const TUTORIAL_VIDEOS: TutorialVideo[] = [
  {
    id: "website-webhook",
    title: "חיבור טופס מאתר או דף נחיתה",
    description: "יצירת כתובת Webhook, הדבקתה בטופס ושליחת ליד בדיקה.",
    topic: "leads",
    youtubeId: "QUa2sHlUXSA",
    integrationIds: ["lead-webhooks"],
  },
  {
    id: "meta-lead-forms",
    title: "חיבור טפסי לידים של Facebook ו-Instagram",
    description: "חיבור חשבון Meta ובחירת הדפים שהלידים שלהם ייכנסו ל-Label.",
    topic: "leads",
    youtubeId: "qKIC2nB-lHw",
    integrationIds: ["facebook-lead-forms"],
  },
  {
    id: "whatsapp",
    title: "חיבור וואטסאפ",
    description: "סריקת קוד ה-QR וניהול שיחות עם לקוחות מתוך המערכת.",
    topic: "communication",
    youtubeId: "8sWjkgIRCHM",
    integrationIds: ["whatsapp-waha"],
  },
  {
    id: "google",
    title: "חיבור חשבון Google",
    description: "סנכרון היומן והפגישות ושליחת תפוצות מייל מהכתובת שלך.",
    topic: "calendar",
    youtubeId: "h43rlsiigbw",
    integrationIds: ["google-calendar"],
  },
];

export function tutorialForIntegration(
  integrationId: string,
): TutorialVideo | undefined {
  return TUTORIAL_VIDEOS.find((v) => v.integrationIds.includes(integrationId));
}

/** youtube-nocookie: the same player, without YouTube cookies until play. */
export function tutorialEmbedUrl(video: TutorialVideo): string {
  return `https://www.youtube-nocookie.com/embed/${video.youtubeId}?rel=0`;
}
