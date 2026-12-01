# שלב 1 — מודל נתונים לכל עסק (תכנון, עוד לא מיושם)

> סטטוס: **טיוטה לתכנון**. שום דבר כאן לא רץ בפרודקשן. נכתב 2026-12-01.
> מטרה: שכל עסק יגדיר בעצמו עמדות, משמרות, שעות, ימי עבודה וחוקים — בלי שום
> דבר ספציפי ל-SOC בקוד. ה-SOC הקיים יהפוך לעסק רגיל עם ההגדרות שלו.

---

## 1. מה קשיח היום בקוד (מה צריך להחליף)

| מה                                                              | איפה                                                       | מופעים                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| 4 משמרות קבועות `morning / morning2 / afternoon / night` + שעות | `js/constants.js` `SHIFTS`                                 | בסיס לכל השאר                                          |
| שעות מיוחדות לחמישי לילה, שישי, שבת                             | `DAY_SHIFT_OVERRIDES`                                      | constants 4, data 13, views-main 5, views-secondary 36 |
| שישי-שבת = רק בוקר ולילה                                        | `getShiftsForDate()`                                       | 25 קריאות                                              |
| "בוקר ב׳" נחסם דרך "בוקר"                                       | `BLOCK_SHIFTS`, `RULES.blockedShift`                       | 10                                                     |
| id-ים קשיחים בחוקים ובשיבוץ                                     | `"morning"` / `"night"` / `"afternoon"` / `"morning2"`     | scheduler 60, actions 30, views 45, export 18          |
| סופ"ש = שישי+שבת                                                | `isWeekend`, `getDay() === 5/6`                            | ~35                                                    |
| כמויות ושעות                                                    | `businesses.shift_targets / weekend_targets / shift_hours` | JSON חופשי                                             |

**מסקנה:** אי אפשר "להחליף קבוע" — צריך מושגים חדשים שהקוד שואל עליהם
(סוג משמרת, קבוצת חסימה, ימי עבודה) במקום לשאול "האם זה `night`".

---

## 2. המושגים

| מושג                                        | מה זה                                                                   | דוגמה                              |
| ------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------- |
| **עסק**                                     | קיים (`businesses`). מקבל ימי עבודה, חוקים, אזור זמן.                   | "חברת שמירה X"                     |
| **עמדה** (`stations`)                       | יחידה עם לוח משלה. לכל עסק לפחות אחת ("כללי").                          | "שער ראשי", "סיור", "מוקד"         |
| **שם תצוגה לעמדה**                          | מה שעובדים רואים. השם האמיתי — רק למנהלים.                              | אמיתי: "כספת בנק", תצוגה: "עמדה B" |
| **סוג משמרת** (`shift_types`)               | שם, שעות, צבע, באילו ימים, כמה אנשים. שייך לעסק, ואופציונלית לעמדה.     | "בוקר 07:00–15:00, א׳–ה׳, 2 אנשים" |
| **סוג כללי** (`kind`)                       | `morning / day / evening / night` — לחוקי הוגנות ומנוחה, במקום id קשיח. | "בוקר ב׳" הוא `kind=morning`       |
| **קבוצת חסימה** (`block_group`)             | משמרות שעובד חוסם יחד.                                                  | "בוקר" + "בוקר ב׳" = קבוצה "בוקר"  |
| **חריגה ליום** (`shift_type_day_overrides`) | שעות/כמות אחרות ביום מסוים בשבוע.                                       | שישי: בוקר 07:30–19:30             |
| **ימי עבודה**                               | אילו ימים העסק פעיל בכלל.                                               | א׳–ה׳                              |
| **סופ"ש**                                   | אילו ימים נחשבים סופ"ש לחוקי הוגנות.                                    | שישי+שבת (ניתן לשינוי)             |
| **חוקים** (`rules`)                         | המספרים של העסק.                                                        | מנוחה ≥ 8 שעות, ≤ 6 ימים ברצף      |

---

## 3. סכמה מוצעת (SQL — לא הורץ)

```sql
-- 3.1 הגדרות ברמת העסק (עמודות חדשות, עם ברירות מחדל ניטרליות)
ALTER TABLE businesses
  ADD COLUMN work_days     smallint[] NOT NULL DEFAULT '{0,1,2,3,4}', -- א׳–ה׳
  ADD COLUMN weekend_days  smallint[] NOT NULL DEFAULT '{5,6}',
  ADD COLUMN timezone      text       NOT NULL DEFAULT 'Asia/Jerusalem',
  ADD COLUMN rules         jsonb      NOT NULL DEFAULT '{
      "min_rest_hours": 8,
      "max_consecutive_days": 6,
      "one_shift_per_day": true,
      "max_shifts_per_week": null
    }',
  ADD COLUMN config_version smallint  NOT NULL DEFAULT 1; -- 1 = קשיח (היום), 2 = מודל חדש

-- 3.2 עמדות
CREATE TABLE stations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name          text NOT NULL,          -- השם האמיתי (מנהלים)
  display_name  text,                   -- מה שעובדים רואים; null = name
  color         text,
  sort_order    smallint NOT NULL DEFAULT 0,
  active        boolean  NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- 3.3 סוגי משמרות
CREATE TABLE shift_types (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  station_id    uuid REFERENCES stations(id) ON DELETE CASCADE, -- null = כל העמדות
  key           text NOT NULL,          -- נשמר ב-assignments.shift (תאימות לאחור)
  label         text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('morning','day','evening','night')),
  block_group   text,                   -- null = key
  start_time    time NOT NULL,
  end_time      time NOT NULL,          -- end < start ⇒ חוצה חצות
  days          smallint[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}',
  headcount     smallint NOT NULL DEFAULT 1,
  color         text,
  sort_order    smallint NOT NULL DEFAULT 0,
  active        boolean  NOT NULL DEFAULT true,
  UNIQUE (business_id, station_id, key)
);

-- 3.4 חריגות לפי יום בשבוע (שעות/כמות/כיבוי)
CREATE TABLE shift_type_day_overrides (
  shift_type_id uuid NOT NULL REFERENCES shift_types(id) ON DELETE CASCADE,
  dow           smallint NOT NULL CHECK (dow BETWEEN 0 AND 6),
  start_time    time,
  end_time      time,
  headcount     smallint,
  PRIMARY KEY (shift_type_id, dow)
);

-- 3.5 שיבוץ לעמדה (nullable — עסק בלי עמדות ממשיך כרגיל)
ALTER TABLE assignments ADD COLUMN station_id uuid REFERENCES stations(id);

-- 3.6 באילו עמדות עובד מורשה לעבוד (ריק = כל העמדות). השיבוץ האוטומטי בוחר רק מהן.
CREATE TABLE employee_stations (
  profile_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  station_id  uuid NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, station_id)
);

-- 3.7 מנהלי עמדה
CREATE TABLE station_managers (
  station_id  uuid NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  profile_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (station_id, profile_id)
);
```

### RLS (באותו דפוס של היום)

- **קריאה:** `business_id = (SELECT get_my_business_id())` לכל הטבלאות.
- **כתיבה:** רק `(SELECT is_admin_aal2())` ואותו עסק.
- **שם עמדה אמיתי:** עובדים לא קוראים את `stations.name` — הם קוראים view
  `stations_public` שמחזיר `coalesce(display_name, name)` בלבד. מנהלים קוראים את הטבלה.
- **super admin:** בלי גישה לטבלאות האלה (כמו היום). רק ספירות דרך פונקציה.

---

## 4. ברירת מחדל לעסק חדש (ניטרלית, לא SOC)

|           |                                                                                         |
| --------- | --------------------------------------------------------------------------------------- |
| עמדות     | אחת: "כללי"                                                                             |
| משמרות    | בוקר 07:00–15:00 (`morning`) · ערב 15:00–23:00 (`evening`) · לילה 23:00–07:00 (`night`) |
| כמות      | 1 לכל משמרת                                                                             |
| ימי עבודה | א׳–ה׳                                                                                   |
| חוקים     | מנוחה 8 שעות, משמרת אחת ביום, עד 6 ימים ברצף                                            |

**3 שאלות באשף הפתיחה** מעדכנות את ברירת המחדל:

| שאלה              | תשובה → תוצאה                                            |
| ----------------- | -------------------------------------------------------- |
| כמה משמרות ביום?  | 1 → "יום" 08:00–17:00 · 2 → בוקר+ערב · 3 → בוקר+ערב+לילה |
| עובדים בלילות?    | לא → מסיר `night`                                        |
| עובדים בשישי-שבת? | כן → `work_days` = כל השבוע                              |

---

## 5. מיפוי ה-SOC הקיים למודל החדש

ה-SOC מקבל `config_version = 2` רק אחרי שהשוואה מוכיחה שהכל זהה (סעיף 7).

| key         | label   | kind    | block_group | שעות בסיס   | ימים     | חריגות                                                 |
| ----------- | ------- | ------- | ----------- | ----------- | -------- | ------------------------------------------------------ |
| `morning`   | בוקר    | morning | morning     | 06:45–15:00 | כל השבוע | שישי 07:30–19:30 · שבת 07:10–19:10                     |
| `morning2`  | בוקר ב׳ | morning | **morning** | 08:45–17:00 | א׳–ה׳    | —                                                      |
| `afternoon` | צהריים  | evening | afternoon   | 14:45–23:00 | א׳–ה׳    | —                                                      |
| `night`     | לילה    | night   | night       | 22:45–07:00 | כל השבוע | חמישי 22:45–07:40 · שישי 19:20–07:20 · שבת 19:00–07:00 |

(השעות בפועל ייקראו מ-`businesses.shift_hours` של ה-SOC בזמן המיגרציה — הטבלה
למעלה היא מה שמוצג היום בסידור.) כמויות מ-`shift_targets` / `weekend_targets`.
`work_days` = כל השבוע, `weekend_days` = {5,6}. `assignments.shift` לא משתנה —
ה-key נשאר אותו key, כך שכל ההיסטוריה ממשיכה לעבוד.

---

## 6. איך הקוד עובר — בלי "ביג באנג"

**שכבת תאימות:** מודול חדש `js/shift-config.js` טוען את `shift_types` של העסק
ובונה ממנו בזיכרון **בדיוק את אותן צורות** שהקוד משתמש בהן היום:
`SHIFTS`, `getShiftsForDate()`, `BLOCK_SHIFTS`, `SHIFT_BY_ID`. ככה רוב הקוד לא
משתנה בשלב הראשון. עסק עם `config_version = 1` ממשיך לקבל את הקבועים של היום.

אחר כך מחליפים בהדרגה כל `=== "night"` ב-`kind === "night"`, כל
`=== "morning2" ? "morning"` ב-`block_group`, וכל `getDay() === 5 || 6`
ב-`weekend_days`. חוק המנוחה יחושב משעות אמיתיות (כבר קרוב לזה היום).

---

## 7. שלבי עבודה (כל אחד נבדק לפני הבא)

| #     | מה                                                       | איך בודקים                                                                                                  |
| ----- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 1a ✅ | טבלאות + RLS + seed של ה-SOC (`config_version` נשאר 1)   | בדיקות RLS בטרנזקציה מבוטלת, כמו בחסימות                                                                    |
| 1b ✅ | `shift-config.js` + מעבר ה-SOC ל-2                       | השוואה: אותו שבוע, אותם נתונים → `getShiftsForDate` זהה לכל יום, סידור/ייצוא זהים (Playwright על נתוני דמו) |
| 1c    | הסרת id-ים קשיחים מ-RULES / scheduler / actions / export | שיבוץ אוטומטי על נתוני אמת (קריאה בלבד) — אותה איכות חלוקה                                                  |
| 1d    | מסך הגדרות: משמרות, ימי עבודה, חוקים                     | עסק בדיקה עם 2 משמרות בלי סופ"ש                                                                             |
| 1e    | עמדות: גריד לפי עמדה, שם תצוגה, מנהלי עמדה               | עסק בדיקה "אבטחה" עם 3 עמדות                                                                                |
| 1f    | אשף פתיחת עסק (3 שאלות)                                  | פתיחת עסק חדש מאפס                                                                                          |

עסק בדיקה נפרד (לא ה-SOC) ישמש לכל הבדיקות של 1d–1f.

---

## 8. החלטות (רז, 2026-12-01)

- **פרסום:** סידור אחד לכל העסק בשבוע, מחולק לפי עמדות. לא פרסום נפרד לכל עמדה.
  ⇒ `schedules` נשאר שורה אחת לשבוע לעסק; העמדה יושבת על `assignments.station_id`.
- **עובדים:** עובד יכול לעבוד בכמה עמדות. המנהל מסמן מורשה-ל (`employee_stations`);
  ריק = כל העמדות.
- **חסימות:** ברמת העסק, כמו היום ("לא יכול שני לילה" חל על כל העמדות).
  ⇒ `availability_submissions.slots` לא משתנה.

## 9. סטטוס

- 2026-12-01: 1a הוחל. 1b נפרס (`e2427ca`), ה-SOC עבר ל-`config_version = 2`. השוואה v1↔v2: זהות מלאה בשעות לכל יום, בטקסט המסכים ובפלט השיבוץ האוטומטי. חזרה אחורה: `UPDATE businesses SET config_version = 1`.
- 2026-12-01: 1c נפרס. שיבוץ אוטומטי זהה ביט-לביט בין הקוד הישן לחדש על עותק נתוני אמת (5 seeds × 3 שבועות). נשאר ל-1d: המסכים עדיין מניחים שישי–שבת / צהריים (גריד, חסימות, הגדרות).
- 2026-12-01: 1d נפרס. עורך משמרות בהגדרות (v2), גריד רק בימי עבודה, חסימות/מכסות/משמרות קבועות/אנליטיקה לפי קבוצות המשמרות של העסק. נבדק על עסק דמו (2 משמרות, בלי סופ״ש) במוק — לא נוצר עסק בדיקה בפרודקשן.
- 2026-12-01: 1e (חלק א׳ — הרשאות) נפרס. מנהל ראשי = owner; לכל מנהל אחר הרשאות schedule / requests / employees / settings (NULL = הכל, כך שמנהלים קיימים לא הושפעו). תוקנו policies שלא בדקו business_id ו-biz_select שחשף את כל העסקים. הבא: 1e חלק ב׳ — עמדות (אופציונלי לעסק, הגבלת מנהל לעמדות אופציונלית).
- 2026-12-01: 1e חלק ב׳ — עמדות נפרס. אופציונלי לעסק; עמדה = קבוצת סוגי משמרות; שם תצוגה לעובדים; `profiles.station_ids` (איפה עובד עובד) ו-`profiles.manage_station_ids` (היקף מנהל, רק המנהל הראשי קובע) — מערכים ולא טבלאות קישור, כדי שלא יהיו DELETE. `employee_stations` / `station_managers` מ-1a לא בשימוש. RLS: `can_write_shift`.
- 2026-12-01: 1f — אשף פתיחת עסק נפרס (9 שלבים, presets לפי תחום). עסק חדש מתחיל ב-`config_version` 2 עם `rules` ריק; ה-SOC קיבל `rules` מפורש שמשמר את ההתנהגות (7 שעות מנוחה, משמרת אחת ביום, 5 בשבוע) ו-`onboarded_at`. המנוע קורא את החוקים דרך `minRestHours` / `oneShiftPerDay` / `defaultMaxShifts`.
