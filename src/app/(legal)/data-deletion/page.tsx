import type { Metadata } from "next";
import Link from "next/link";

import { COMPANY } from "@/lib/legal/company";

/**
 * Meta requires every app using Facebook Login to publish either a Data
 * Deletion Callback URL (a signed-request endpoint) or a Data Deletion
 * Instructions URL — a public page telling people how to get their data
 * removed. This is the instructions page.
 *
 * It must be reachable WITHOUT logging in: Meta's reviewer opens it cold, and
 * so does a person who has already removed the app and therefore cannot sign
 * in. It lives in the (legal) group, which is public.
 *
 * Everything below describes what `disconnectFacebook()` and account deletion
 * actually do today. The distinction in §3 — Facebook-derived credentials are
 * erased, but leads already imported become the business's own CRM records —
 * is the honest position and the one a reviewer will check against the privacy
 * policy, so it is stated plainly rather than glossed.
 */

export const metadata: Metadata = {
  title: "מחיקת נתונים | Label",
  description:
    "כיצד למחוק את הנתונים שנאספו דרך ההתחברות לפייסבוק, ואת חשבון Label כולו.",
};

const FB_APPS_URL = "https://www.facebook.com/settings?tab=applications";

export default function DataDeletionPage() {
  return (
    <>
      <h1>מחיקת נתונים</h1>
      <p className="legal-meta">עודכן לאחרונה: 18 באוגוסט 2026</p>

      <p>
        בעמוד זה מוסבר איזה מידע {COMPANY.legalName} מקבלת מפייסבוק, כיצד למחוק
        אותו, ומה קורה למידע שכבר נקלט למערכת. להסבר המלא על הטיפול במידע ראו את{" "}
        <Link href="/privacy">מדיניות הפרטיות</Link>.
      </p>

      <h2>1. איזה מידע אנחנו מקבלים מפייסבוק</h2>
      <p>
        כאשר אתם מחברים את חשבון הפייסבוק שלכם ל-Label, אנחנו מקבלים ושומרים:
      </p>
      <ul>
        <li>
          <strong>מזהה ושם המשתמש</strong> בפייסבוק, לצורך זיהוי החיבור בלבד.
        </li>
        <li>
          <strong>רשימת העמודים</strong> שאתם מנהלים, יחד עם אסימוני גישה
          (tokens) לעמודים שבחרתם לחבר.
        </li>
        <li>
          <strong>לידים מטפסי לידים</strong> — הפרטים שהממלא הזין בטופס (שם,
          טלפון, דוא&quot;ל וכל שדה אחר שהגדרתם), ומזהי הטופס והקמפיין.
        </li>
      </ul>
      <p>
        איננו קוראים פוסטים, תגובות, רשימות חברים או מודעות, ואיננו משתמשים
        במידע זה לשום מטרה מלבד הזרמת הלידים לחשבון שלכם.
      </p>

      <h2>2. איך למחוק — שלוש דרכים</h2>

      <h3>א. ניתוק החיבור מתוך המערכת (מיידי)</h3>
      <p>
        היכנסו ל-<strong>אינטגרציות</strong> ← <strong>Facebook</strong> ולחצו{" "}
        <strong>ניתוק</strong>. הפעולה מתבצעת מיד ובאופן מלא:
      </p>
      <ul>
        <li>ביטול המנוי של Label לטפסי הלידים בכל העמודים המחוברים;</li>
        <li>מחיקת אסימוני הגישה של המשתמש ושל כל העמודים;</li>
        <li>מחיקת רשומות העמודים שנשמרו אצלנו;</li>
        <li>הפסקת קליטת לידים חדשים מפייסבוק.</li>
      </ul>

      <h3>ב. הסרת האפליקציה מהגדרות פייסבוק</h3>
      <p>
        ניתן גם להסיר את Label ישירות מפייסבוק, בכתובת{" "}
        <a href={FB_APPS_URL} target="_blank" rel="noopener noreferrer">
          הגדרות ← אפליקציות ואתרים
        </a>
        . ההרשאות שלנו נשללות מיידית וקליטת הלידים נפסקת. כדי למחוק גם את
        הנתונים שכבר נשמרו אצלנו, בצעו בנוסף את סעיף א׳ או פנו אלינו לפי סעיף
        ג׳.
      </p>

      <h3>ג. בקשת מחיקה בדוא&quot;ל</h3>
      <p>
        שלחו הודעה לכתובת{" "}
        <a href={`mailto:${COMPANY.contactEmail}`}>{COMPANY.contactEmail}</a> עם
        הכותרת <strong>&quot;בקשת מחיקת נתונים&quot;</strong>, מהכתובת שאיתה
        נרשמתם. ציינו אם ברצונכם למחוק:
      </p>
      <ul>
        <li>
          <strong>רק את נתוני פייסבוק</strong> — החיבור, האסימונים והעמודים; או
        </li>
        <li>
          <strong>את החשבון כולו</strong> — לרבות כל אנשי הקשר, המסמכים
          וההתכתבויות שבמערכת.
        </li>
      </ul>
      <p>
        נטפל בבקשה <strong>תוך 30 יום</strong> ונשלח אישור בכתב עם השלמתה. אם
        נזדקק לאימות זהות נפנה אליכם לפני הביצוע.
      </p>

      <h2>3. מה נמחק ומה נשמר</h2>
      <p>
        חשוב שההבחנה הבאה תהיה ברורה, משום שהיא נוגעת לבעלות על המידע ולא רק
        לטכניקה:
      </p>
      <ul>
        <li>
          <strong>נתוני החיבור לפייסבוק</strong> — אסימוני גישה, רשימת עמודים
          ומזהה המשתמש — נמחקים לחלוטין בניתוק, ואינם ניתנים לשחזור.
        </li>
        <li>
          <strong>לידים שכבר נקלטו והפכו לאנשי קשר</strong> נשארים במערכת
          כרשומות CRM רגילות. מרגע קליטתם הם המידע העסקי{" "}
          <strong>שלכם</strong>, ואנחנו מחזיקים אותו עבורכם בלבד — מחיקה
          אוטומטית שלו הייתה מוחקת לקוחות מהמאגר שלכם בלי שביקשתם. ניתן למחוק
          אותם בכל עת ידנית ממסך אנשי הקשר, או לבקש מחיקה מלאה לפי סעיף ג׳.
        </li>
        <li>
          <strong>גיבויים</strong> — עותקים שנוצרו לפני המחיקה נמחקים במחזור
          הגיבוי הרגיל, לכל היותר תוך 30 יום נוספים.
        </li>
        <li>
          <strong>רשומות שחובה לשמור על פי דין</strong> (חשבוניות ומסמכי הנהלת
          חשבונות) נשמרות לתקופה הקבועה בחוק, ואינן כוללות מידע שהתקבל מפייסבוק.
        </li>
      </ul>

      <h2>4. יצירת קשר</h2>
      <p>
        לכל שאלה בנושא מחיקת נתונים או פרטיות:{" "}
        <a href={`mailto:${COMPANY.contactEmail}`}>{COMPANY.contactEmail}</a>.
      </p>

      {/* English mirror — Meta's reviewer opens this page cold and reads
          English. Same substance as above; not a summary. */}
      <section lang="en" dir="ltr" className="legal-en">
        <h2>Data Deletion Instructions (English)</h2>

        <p>
          This section restates the above in English. It applies to data
          obtained through Facebook Login and the Facebook Lead Ads integration.
        </p>

        <h3>What we receive from Facebook</h3>
        <ul>
          <li>Your Facebook user ID and name, used only to identify the connection.</li>
          <li>
            The list of Pages you manage, and access tokens for the Pages you
            chose to connect.
          </li>
          <li>
            Lead form submissions — the fields the person filled in, plus form
            and campaign identifiers.
          </li>
        </ul>
        <p>
          We do not read posts, comments, friend lists or ads, and we use this
          data solely to deliver leads into your own account.
        </p>

        <h3>How to delete it</h3>
        <ol>
          <li>
            <strong>In the app (immediate).</strong> Go to{" "}
            <strong>Integrations → Facebook</strong> and click{" "}
            <strong>Disconnect</strong>. This unsubscribes Label from lead forms
            on every connected Page, deletes all user and Page access tokens,
            deletes the stored Page records, and stops any further lead
            collection.
          </li>
          <li>
            <strong>From Facebook.</strong> Remove Label at{" "}
            <a href={FB_APPS_URL} target="_blank" rel="noopener noreferrer">
              Settings → Apps and Websites
            </a>
            . This revokes our permissions immediately. To also erase data
            already stored with us, additionally use step 1 or email us.
          </li>
          <li>
            <strong>By email.</strong> Write to{" "}
            <a href={`mailto:${COMPANY.contactEmail}`}>
              {COMPANY.contactEmail}
            </a>{" "}
            with the subject <strong>&quot;Data deletion request&quot;</strong>,
            from your registered address, stating whether you want only the
            Facebook data removed or the entire account. We complete requests{" "}
            <strong>within 30 days</strong> and confirm in writing.
          </li>
        </ol>

        <h3>What is deleted, and what is kept</h3>
        <ul>
          <li>
            <strong>Facebook connection data</strong> — access tokens, Page
            records and your Facebook user ID — is deleted entirely on
            disconnect and cannot be recovered.
          </li>
          <li>
            <strong>Leads already imported into your CRM</strong> remain as
            ordinary contact records. Once imported they are your business data,
            held by us on your behalf; deleting them automatically would remove
            customers from your database without you asking. You can delete them
            at any time from the Contacts screen, or request full deletion by
            email.
          </li>
          <li>
            <strong>Backups</strong> containing copies taken before deletion are
            purged on the normal backup cycle, within a further 30 days.
          </li>
          <li>
            <strong>Records we must retain by law</strong> (invoices and
            accounting documents) are kept for the statutory period and contain
            no data received from Facebook.
          </li>
        </ul>

        <p>
          Questions: <a href={`mailto:${COMPANY.contactEmail}`}>{COMPANY.contactEmail}</a>
        </p>
      </section>
    </>
  );
}
