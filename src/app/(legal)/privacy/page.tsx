import type { Metadata } from "next";
import Link from "next/link";

import { COMPANY } from "@/lib/legal/company";

export const metadata: Metadata = {
  title: "מדיניות פרטיות | Label",
  description:
    "מדיניות הפרטיות של Label — איזה מידע נאסף, לשם מה הוא משמש, עם מי הוא משותף, כמה זמן הוא נשמר ואילו זכויות עומדות לכם.",
};

export default function PrivacyPage() {
  return (
    <>
      <h1>מדיניות פרטיות</h1>
      <p className="legal-meta">עודכן לאחרונה: {COMPANY.lastUpdated.privacy}</p>

      <p>
        הפרטיות שלכם חשובה לנו, ומדיניות זו נכתבה כדי להסביר בשפה ברורה איזה
        מידע {COMPANY.legalName} אוספת, למה, עם מי הוא משותף ומה אתם יכולים
        לעשות בנוגע אליו. המדיניות חלה על האתר ועל המערכת בכתובת{" "}
        {COMPANY.siteLabel}.
      </p>

      <h2>1. שני סוגי מידע — והבחנה שחשוב להבין</h2>
      <p>
        בשירות שלנו יש שני סוגים שונים לחלוטין של מידע אישי, והיחס המשפטי אליהם
        שונה:
      </p>
      <ul>
        <li>
          <strong>המידע שלכם כלקוחות שלנו</strong> — פרטי ההרשמה, החיוב והשימוש
          שלכם. ביחס למידע זה <strong>אנחנו</strong> בעלי המאגר.
        </li>
        <li>
          <strong>המידע שאתם מזינים על הלקוחות שלכם</strong> — אנשי הקשר,
          המסמכים וההתכתבויות שאתם מנהלים במערכת. ביחס למידע זה{" "}
          <strong>אתם</strong> בעלי המאגר, ואנחנו משמשים כמחזיקים המעבדים אותו
          עבורכם ולפי הנחייתכם בלבד. אנחנו לא עושים בו שימוש עצמאי, לא מוכרים
          אותו ולא משתמשים בו כדי לפנות ללקוחותיכם.
        </li>
      </ul>

      <h2>2. איזה מידע אנחנו אוספים</h2>

      <h3>מידע שאתם מוסרים לנו</h3>
      <ul>
        <li>
          <strong>פרטי חשבון</strong> — כתובת דוא&quot;ל, שם, שם העסק ומספר
          טלפון.
        </li>
        <li>
          <strong>פרטי תשלום</strong> — סוג הכרטיס וארבע ספרות אחרונות בלבד.{" "}
          <strong>מספר הכרטיס המלא אינו נשמר אצלנו לעולם</strong> — הוא מוזן
          ישירות בסביבת חברת הסליקה, ואנחנו שומרים רק אסימון (token) המאפשר חיוב
          מחזורי.
        </li>
        <li>
          <strong>תוכן שאתם מזינים</strong> — אנשי קשר, לקוחות, משימות, מסמכים,
          הצעות מחיר ותפוצות.
        </li>
        <li>
          <strong>פניות תמיכה</strong> — תוכן הפנייה והתכתובת סביבה.
        </li>
      </ul>

      <h3>מידע שנאסף אוטומטית</h3>
      <ul>
        <li>
          <strong>נתוני שימוש ומכשיר</strong> — כתובת IP, סוג דפדפן ומערכת
          הפעלה, ומועדי כניסה.
        </li>
        <li>
          <strong>לוגים טכניים ודיווחי שגיאה</strong> — לצורך איתור תקלות
          ואבטחה.
        </li>
        <li>
          <strong>מידע שיווקי ופרסומי</strong> — כמפורט בסעיף 7.
        </li>
      </ul>

      <h3>מידע משירותים שאתם מחברים</h3>
      <p>
        אם תבחרו לחבר שירות חיצוני (יומן Google, Gmail, WhatsApp או פייסבוק),
        נקבל גישה למידע הדרוש לאותה פעולה בלבד, בהתאם להרשאה שאישרתם. ניתן לנתק
        כל חיבור בכל עת ממסך החיבורים במערכת. פירוט מלא לגבי שירותי Google —
        בסעיף 5.
      </p>

      <h2>3. למה אנחנו משתמשים במידע</h2>
      <ul>
        <li>כדי לספק את השירות, לתפעל אותו ולאפשר לכם להשתמש בו;</li>
        <li>כדי לנהל את החשבון, המנוי והחיובים ולהפיק מסמכי חיוב;</li>
        <li>כדי לתת תמיכה ולענות לפניות;</li>
        <li>כדי לשפר את השירות, לאבחן תקלות ולנתח שימוש בצורה מצרפית;</li>
        <li>כדי לשמור על אבטחת המידע ולמנוע שימוש לרעה והונאות;</li>
        <li>כדי לעמוד בחובות חוקיות, לרבות חובות שמירת מסמכים לצורכי מס;</li>
        <li>
          כדי לשלוח עדכונים שיווקיים — רק בהסכמתכם, ותמיד עם אפשרות הסרה.
        </li>
      </ul>

      <h2>4. עם מי אנחנו משתפים מידע</h2>
      <p>
        <strong>אנחנו לא מוכרים מידע אישי.</strong> אנחנו משתפים מידע רק עם
        ספקים שנדרשים לאספקת השירות, ובהיקף הנדרש לשם כך:
      </p>
      <ul>
        <li>
          <strong>תשתית ואחסון נתונים</strong> — ספקי ענן ובסיס נתונים המאחסנים
          את המערכת.
        </li>
        <li>
          <strong>סליקה ותשלומים</strong> — חברות הסליקה המעבדות את החיובים.
        </li>
        <li>
          <strong>שליחת דוא&quot;ל</strong> — ספק דיוור טרנזקציוני, לשליחת
          קודי התחברות והודעות מערכת.
        </li>
        <li>
          <strong>ניטור שגיאות</strong> — שירות המקבל דיווחי תקלה טכניים.
        </li>
        <li>
          <strong>שירותי בינה מלאכותית</strong> — כאשר אתם משתמשים בעוזר החכם,
          הטקסט הרלוונטי נשלח אל <strong>OpenAI</strong> (ממשק ה-API
          המסחרי) לצורך הפקת התשובה. על פי מדיניות OpenAI, נתונים הנשלחים
          דרך ה-API אינם משמשים לאימון המודלים שלה.{" "}
          <strong>
            מידע שמקורו בחשבון Google שלכם — אירועי יומן ומשימות שסונכרנו —
            אינו נשלח לשירותי בינה מלאכותית כלל.
          </strong>
        </li>
        <li>
          <strong>פרסום ומדידה</strong> — כמפורט בסעיף 7.
        </li>
        <li>
          <strong>רשויות</strong> — אם נידרש לכך על פי דין, צו שיפוטי או לשם
          הגנה על זכויותינו.
        </li>
      </ul>
      <p>
        חלק מהספקים פועלים מחוץ לישראל, ולכן ייתכן שמידע יועבר ויאוחסן בחו&quot;ל
        — לרבות במדינות שרמת ההגנה בהן שונה. אנו פועלים להתקשר עם ספקים המחויבים
        לרמת אבטחה והגנת פרטיות הולמת.
      </p>

      <h2>5. מידע משירותי Google (Google API Services)</h2>
      <p>
        אם בחרתם לחבר את חשבון Google שלכם, Label ניגשת למידע מסוים דרך ממשקי
        Google — ואך ורק כדי להפעיל את התכונות שביקשתם. החיבור הוא רשות, נעשה
        ביוזמתכם, וניתן לנתקו בכל רגע ממסך החיבורים במערכת.
      </p>
      <ul>
        <li>
          <strong>יומן Google</strong> — קריאה, יצירה, עדכון ומחיקה של אירועים,
          כדי לסנכרן פגישות בין המערכת ליומן שלכם בשני הכיוונים. אנחנו לא יוצרים
          ולא מוחקים יומנים, ולא משנים הרשאות שיתוף.
        </li>
        <li>
          <strong>Google Tasks</strong> — קריאה, יצירה, עדכון ומחיקה של משימות,
          לסנכרון רשימת המשימות.
        </li>
        <li>
          <strong>Gmail — שליחה בלבד</strong> — שליחת הודעות שאתם מנסחים
          ושולחים ביוזמתכם (הצעת מחיר, מסמך לחתימה, דיוור לאנשי קשר שבחרתם).
          <strong>
            אין לנו גישה לקרוא, לחפש, לשנות או למחוק הודעות בתיבה שלכם.
          </strong>
        </li>
        <li>
          <strong>כתובת הדוא&quot;ל של החשבון</strong> — כדי להציג לאיזה חשבון
          Google התחברתם ולשייך את החיבור לחשבון הנכון.
        </li>
      </ul>
      <p>
        המידע מ-Google משמש <strong>אך ורק</strong> להפעלת התכונות שלעיל. איננו
        מוכרים אותו, איננו עושים בו שימוש פרסומי, ואיננו משתמשים בו לאימון מודלים
        של בינה מלאכותית. ניתוק החיבור מוחק את האסימונים (tokens) השמורים ואת
        המידע שסונכרן מ-Google. ניתן גם לבטל את ההרשאה ישירות מהגדרות חשבון
        Google שלכם, בכתובת{" "}
        <a
          href="https://myaccount.google.com/permissions"
          target="_blank"
          rel="noopener noreferrer"
        >
          myaccount.google.com/permissions
        </a>
        .
      </p>
      {/* Google's verification review requires this commitment to appear in the
          privacy policy, and expects the canonical English wording + link. */}
      <div className="legal-note">
        <p>
          <strong>Limited Use — התחייבות לשימוש מוגבל.</strong> השימוש שלנו במידע
          שמתקבל מממשקי Google, וכן העברתו לכל יישום אחר, יעמדו בדרישות{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , לרבות דרישות ה-Limited Use.
        </p>
        <p lang="en" dir="ltr">
          Label&apos;s use and transfer to any other app of information received
          from Google APIs will adhere to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </div>

      {/*
        English mirror of §5, verbatim in Google's own vocabulary.
        The 2026-08-02 verification rejection flagged "your privacy policy does
        not state what/how/with whom..." even though the Hebrew section above
        says all of it — the reviewer reads English. Each heading below matches
        one checklist item, so a reviewer can tick them off without translating.
        Do not delete or reword loosely; it is doing compliance work.
      */}
      <section lang="en" dir="ltr" className="legal-en">
        <h2>5a. Google User Data (English)</h2>
        <p>
          This section restates the above in English for clarity, and applies
          specifically to data obtained through Google APIs.
        </p>

        <h3>What Google user data Label accesses</h3>
        <p>
          Label accesses the following, and only after you explicitly connect
          your Google account from Settings → Integrations:
        </p>
        <ul>
          <li>
            <strong>Google Calendar events</strong> — event titles, times,
            descriptions and attendees on the calendars you choose to sync
            (<code>calendar.events</code>).
          </li>
          <li>
            <strong>Your calendar list</strong> — the names and colours of your
            calendars, so you can choose which to sync
            (<code>calendar.calendarlist</code>).
          </li>
          <li>
            <strong>Google Tasks</strong> — task lists and tasks, including
            title, notes, due date and completion state (<code>tasks</code>).
          </li>
          <li>
            <strong>Gmail — sending only</strong> (<code>gmail.send</code>).
            Label <strong>cannot read, search, modify or delete</strong> any
            message in your mailbox. It can only send messages that you compose
            and send yourself.
          </li>
          <li>
            <strong>Your email address</strong> (<code>openid</code>,{" "}
            <code>email</code>) — to show which Google account is connected.
          </li>
        </ul>

        <h3>How Label uses Google user data</h3>
        <p>
          Google user data is used <strong>solely to provide and improve the
          user-facing features you connected it for</strong>:
        </p>
        <ul>
          <li>
            Two-way calendar sync — a meeting booked against a client in Label
            appears in your Google Calendar, and vice versa.
          </li>
          <li>
            Two-way task sync between Label tasks and Google Tasks.
          </li>
          <li>
            Sending email you compose in Label from your own Gmail address, so
            your client sees a familiar sender.
          </li>
          <li>Displaying which Google account is currently connected.</li>
        </ul>
        <p>
          <strong>
            Label does not use Google user data for advertising, marketing,
            profiling, credit assessment, lending, or any purpose other than
            providing and improving these features. Label does not use Google
            user data to develop, train or improve artificial-intelligence or
            machine-learning models. Label does not sell Google user data.
          </strong>
        </p>
        <p>
          Where this policy describes advertising, measurement or
          AI-assistant processing elsewhere, those activities{" "}
          <strong>never involve Google user data</strong>. They apply only to
          data you enter directly into Label or that is collected on our
          website.
        </p>
        <p>
          Concretely: Label&apos;s AI assistant is powered by{" "}
          <strong>OpenAI</strong> via its commercial API. Records synced from
          your Google account — Google Calendar events and Google Tasks — are
          excluded from every payload sent to OpenAI, including counts and
          other derived values. This exclusion is enforced in code at a single
          checkpoint that all AI requests pass through, and it applies whether
          the data is raw, aggregated or anonymised. Label holds the{" "}
          <code>gmail.send</code> scope only and therefore has no read access
          to any mailbox, so no Gmail content exists in Label to send anywhere.
        </p>

        <h3>Who Label shares Google user data with</h3>
        <p>
          <strong>Label does not share, transfer or disclose Google user data
          to any third party</strong>, except in these narrow cases:
        </p>
        <ul>
          <li>
            <strong>Our hosting and database provider</strong>, acting solely as
            our processor to store the data so the features above can operate.
            It does not use the data for any purpose of its own.
          </li>
          <li>
            <strong>When required by law</strong> — a binding legal request,
            court order, or to protect against fraud, abuse or a security
            threat.
          </li>
          <li>
            <strong>With your explicit direction</strong> — for example, when
            you press Send and Label transmits your message through Gmail.
          </li>
        </ul>
        <p>
          Google user data is <strong>never</strong> transferred to advertising
          networks, data brokers, analytics providers, or AI model providers.
        </p>

        <h3>How Label protects Google user data</h3>
        <ul>
          <li>
            <strong>Encryption in transit</strong> — all traffic uses HTTPS/TLS.
          </li>
          <li>
            <strong>Encryption at rest</strong> — stored data, including OAuth
            tokens, is encrypted on disk by our database provider.
          </li>
          <li>
            <strong>Tenant isolation</strong> — every record is scoped to your
            workspace and enforced at the database level with row-level security,
            so one customer cannot read another&apos;s data.
          </li>
          <li>
            <strong>Least-privilege access</strong> — OAuth tokens are held
            server-side only and are never exposed to the browser. Access is
            limited to the systems that operate the integration.
          </li>
          <li>
            <strong>Role-based access control</strong> within a workspace, so
            team members only see what their role permits.
          </li>
          <li>
            <strong>Minimum scopes</strong> — Label requests only the scopes
            listed above, and no broader Gmail or Calendar scopes.
          </li>
        </ul>

        <h3>Retention and deletion</h3>
        <p>
          Google user data is retained only while your Google account remains
          connected. Disconnecting the integration in Settings → Integrations
          deletes the stored OAuth tokens and the synced Google data. You may
          also revoke Label&apos;s access at any time at{" "}
          <a
            href="https://myaccount.google.com/permissions"
            target="_blank"
            rel="noopener noreferrer"
          >
            myaccount.google.com/permissions
          </a>
          . Deleting your Label account removes this data entirely, subject only
          to retention we are legally required to observe.
        </p>

        <h3>Limited Use</h3>
        <p>
          Label&apos;s use and transfer to any other app of information received
          from Google APIs will adhere to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </section>

      <h2>6. עוגיות (Cookies)</h2>
      <p>
        אנו עושים שימוש בעוגיות ובטכנולוגיות דומות לצורך:
      </p>
      <ul>
        <li>
          <strong>עוגיות הכרחיות</strong> — לשמירת מצב ההתחברות שלכם ולאבטחת
          השירות. בלעדיהן המערכת לא תפעל.
        </li>
        <li>
          <strong>עוגיות מדידה ופרסום</strong> — להבנת אופן השימוש באתר ולמדידת
          קמפיינים.
        </li>
      </ul>
      <p>
        ניתן לחסום או למחוק עוגיות דרך הגדרות הדפדפן, אך חסימת עוגיות הכרחיות
        תמנע התחברות לשירות.
      </p>

      <h2>7. כלי פרסום ומדידה</h2>
      <p>
        באתר שלנו פועלים כלי מדידה ופרסום של צדדים שלישיים, ובהם Google Tag
        Manager ו-Meta Pixel (פייסבוק). כלים אלה אוספים מידע על ביקורים ופעולות
        באתר, כדי לאפשר לנו למדוד את אפקטיביות הפרסום.
      </p>
      <p>
        כחלק ממדידת ההמרות, פרטי זיהוי כגון כתובת דוא&quot;ל או טלפון עשויים
        להיות מועברים לפייסבוק <strong>לאחר גיבוב חד-כיווני (Hashing)</strong> —
        כלומר בצורה שאינה ניתנת לשחזור לערך המקורי, ומשמשת להתאמה סטטיסטית בלבד.
      </p>
      <p>
        ניתן להגביל פרסום מותאם אישית דרך הגדרות הפרטיות של פייסבוק ושל Google,
        או באמצעות הגדרות הדפדפן.
      </p>

      <h2>8. כמה זמן נשמר המידע</h2>
      <ul>
        <li>
          <strong>מידע חשבון ותוכן</strong> — כל עוד החשבון פעיל, ולתקופה קצרה
          לאחר סגירתו כדי לאפשר שחזור בטעות.
        </li>
        <li>
          <strong>מסמכי חיוב וחשבוניות</strong> — לתקופה הנדרשת על פי דיני המס
          בישראל.
        </li>
        <li>
          <strong>לוגים טכניים</strong> — לתקופה מוגבלת הנדרשת לאבטחה ולאיתור
          תקלות.
        </li>
      </ul>
      <p>בתום התקופות הרלוונטיות המידע נמחק או עובר אנונימיזציה.</p>

      <h2>9. אבטחת מידע</h2>
      <p>
        אנו נוקטים אמצעי הגנה מקובלים, ובהם הצפנת תעבורה (HTTPS), הצפנת נתונים
        באחסון, הפרדת הרשאות בין סביבות עבודה של לקוחות שונים, בקרת גישה מבוססת
        תפקידים, וגיבויים שוטפים.
      </p>
      <p>
        עם זאת, אף מערכת אינה חסינה לחלוטין. אם יתרחש אירוע אבטחה המחייב זאת,
        נפעל בהתאם לדין ונעדכן את הנוגעים בדבר.
      </p>

      <h2>10. הזכויות שלכם</h2>
      <p>על פי חוק הגנת הפרטיות, התשמ&quot;א-1981, אתם זכאים:</p>
      <ul>
        <li>
          <strong>לעיין</strong> במידע שנשמר עליכם;
        </li>
        <li>
          <strong>לבקש תיקון</strong> של מידע שאינו נכון, שלם או מעודכן;
        </li>
        <li>
          <strong>לבקש מחיקה</strong> של מידע, בכפוף לחובות שמירה על פי דין;
        </li>
        <li>
          <strong>לבטל הסכמה</strong> לדיוור שיווקי בכל עת, ללא עלות.
        </li>
      </ul>
      <p>
        אם אתם נמצאים באזור הכלכלי האירופי, ייתכן שיעמדו לכם זכויות נוספות לפי
        ה-GDPR, ובכללן זכות לניידות המידע ולהגבלת עיבודו.
      </p>
      <p>
        לפנייה בעניין זכויותיכם:{" "}
        <a href={`mailto:${COMPANY.contactEmail}`}>{COMPANY.contactEmail}</a>.
        נשיב בתוך פרק זמן סביר. אם המידע שביחס אליו אתם פונים הוזן למערכת על ידי
        אחד מלקוחותינו, נפנה אתכם אליו — מכיוון שהוא, ולא אנחנו, בעל המאגר.
      </p>

      <h2>11. קטינים</h2>
      <p>
        השירות מיועד לשימוש עסקי ואינו מיועד לקטינים מתחת לגיל 18. איננו אוספים
        ביודעין מידע על קטינים.
      </p>

      <h2>12. שינויים במדיניות</h2>
      <p>
        אנו רשאים לעדכן מדיניות זו מעת לעת. על שינוי מהותי נודיע מראש בדוא&quot;ל
        או בהודעה בתוך השירות. תאריך העדכון האחרון מופיע בראש העמוד.
      </p>

      <h2>13. יצירת קשר</h2>
      <ul className="legal-contact">
        <li>
          <strong>{COMPANY.legalName}</strong>
        </li>
        <li>ח.פ / עוסק מורשה: {COMPANY.registrationNumber}</li>
        <li>כתובת: {COMPANY.address}</li>
        <li>
          דוא&quot;ל:{" "}
          <a href={`mailto:${COMPANY.contactEmail}`}>{COMPANY.contactEmail}</a>
        </li>
      </ul>
      <p>
        ראו גם את <Link href="/terms">תנאי השימוש</Link> ואת{" "}
        <Link href="/accessibility">הצהרת הנגישות</Link>.
      </p>
    </>
  );
}
