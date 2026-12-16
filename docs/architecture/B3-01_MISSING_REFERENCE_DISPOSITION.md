# B3-01_MISSING_REFERENCE_DISPOSITION: قرار حوكمة مقترح لمعالجة غياب الوثيقة المرجعية `B3-01 Revision 3`

- **المعرّف:** `B3-01_MISSING_REFERENCE_DISPOSITION`
- **حالة السجل المقترح:** **`Proposed — Pending CTO Approval`** *(سجل قرار مقترح للمراجعة والاعتماد؛ لم تُطبَّق بعد أي تعديلات على `ADR-003.md` أو `OPEN_SOURCE_REUSE_ASSESSMENT.md` أو أي وثيقة قائمة)*
- **البيان الرسمي لحالة الوثيقة الغائبة (`Status Statement`):**
  **`B3-01 historical approval acknowledged; original unavailable; content not independently auditable.`**
- **الوثيقة محل المعالجة:** `B3-01 Revision 3 — Platform Operations Requirements & Boundary Discovery`
- **مرجع التحقيق:** تقرير التحقيق `READ-ONLY` (`NOT FOUND — ORIGINAL UNAVAILABLE`)

---

## 1. التمييز بين الاعتماد التاريخي وقابلية التدقيق الحالية (`Historical Approval vs. Current Verifiability`)

1. الإقرار بالاعتماد التاريخي: وفق سجل سير العمل السابق للمشروع، عوملت وثيقة B3-01 Revision 3 بوصفها Approved & Closed ضمن مرحلة اكتشاف متطلبات وحدود عمليات المنصة (Batch 3)، بعد استكمال مراجعاتها. ويُحفظ هذا الاعتماد التاريخي دون الادعاء بإمكانية تدقيق محتوى الوثيقة كاملاً حالياً. وتُعد الإشارات الواردة في ADR-003 توثيقاً لهذا المرجع التاريخي، وليست دليلاً مستقلاً على محتوى الوثيقة الأصلي.
2. **تعذّر توفر النص الأصلي حالياً:** أظهر الفحص الشامل لكامل مساحة العمل (`/app/applet`)، ونظام الملفات المحيط، ومخرجات الجلسات المتاحة (`.aistudio`)، وكامل تاريخ مستودع GitHub العام (`https://github.com/ahmed7book7-create/-` بكافة فروعه وعملياته الثلاث `fed4b72`, `a9c287d`, `b266b64`)، والحساب العام للمالك، أن النص الأصلي لوثيقة `B3-01 Revision 3` **غير متاح حالياً (`NOT FOUND — ORIGINAL UNAVAILABLE`)**.
3. **أثر الغياب على قابلية التحقق والتدقيق:** نظراً لغياب النص الأصلي، **لا يمكن حالياً التحقق المستقل أو التدقيق** في كامل محتويات `B3-01 Revision 3`، ولا في تغطيتها الدقيقة للمتطلبات أو الحدود أو الاستثناءات.
4. **حظر إعادة البناء أو التلفيق:** يُحظر تماماً إعادة إنشاء `B3-01 Revision 3` من الذاكرة أو من الاستنتاجات غير المباشرة، ويُحظر الادعاء أو الإيحاء بأنها مستردة أو قابلة للتدقيق المستقل.
5. **حدود الإحالة البديلة لـ `PROJECT_BASELINE.md`:** لا يجوز تقديم `PROJECT_BASELINE.md` بوصفها **بديلاً كاملاً** عن `B3-01 Revision 3`؛ بل يقتصر استبدالها على **الادعاءات الفردية المحددة فقط** التي توثقها `PROJECT_BASELINE.md` صراحةً وبصورة قابلة للتحقق (مثل السعر الثابت `30,000 د.ع`، `0` مجاني، `7` أيام سماح، بوابات الدفع الـ `3` وآلة الـ `9` حالات، وفصل `schools_db` عن `platform_ops_db`، والاستقلال عن المنصة الأم المؤجلة).
6. **حفظ التتبع التاريخي (`Historical Traceability`):** عند تطبيق هذا القرار بعد موافقة `CTO`، يُحظر حذف الإشارات التاريخية إلى `B3-01` صمتاً حيثما تفسر الأساس التاريخي لدراسات أو مسودات سابقة؛ بل يُحتفظ بها موسومةً صراحةً بأنها **تحيل إلى وثيقة أصلية معتمدة تاريخياً لكنها غير متاحة حالياً وغير قابلة للتدقيق المستقل**.

---

## 2. التصنيف الصارم لمستويات الثقة والتوثيق

| المستوى | التعريف الحوكمي | ما يندرج تحته فعلياً |
| :--- | :--- | :--- |
| **`Verified Decisions` (قرارات موثقة ومحققة حالياً)** | قرارات قائمة في وثائق `Approved & Closed` متاحة النص ويمكن تدقيقها مستقلاً اليوم. | `ADR-001.md`، `ADR-002.md`، و`PROJECT_BASELINE.md` (بما فيها الثوابت التجارية المقفلة، فصل `schools_db` و`platform_ops_db`، والاستقلال عن المنصة الأم المؤجلة). |
| **`Historically Approved / Currently Unauditable`** | مرجع أُقرّ تاريخياً في سير العمل لكن نصه الأصلي غائب ولا يمكن تدقيق تفاصيله. | `B3-01 Revision 3` *(B3-01 historical approval acknowledged; original unavailable; content not independently auditable)*. |
| **`Existing Documented Requirements` (فجوات/متطلبات موثقة قائمة)** | متطلبات وفجوات مفتوحة موثقة نصاً في مرجع متاح. | سجل الفجوات المفتوحة في `PROJECT_BASELINE.md` القسم `4` (الأسطر `56–72`) وبوابات `PG_TARGET_VALIDATION` و`M6`. |
| **`Unresolved Requirements` (متطلبات غير محسومة)** | تفاصيل اكتشاف متطلبات وحدود كانت تغطيها `B3-01` ولا يوجد لها نص قابل للتدقيق في `PROJECT_BASELINE.md` أو `ADR-001/002`. | البنود المدرجة في القسم (`4.أ`) أدناه — يُحظر افتراضها أو تسويتها صمتاً. |
| **`Proposed Decisions` (قرارات مقترحة غير معتمدة)** | حلول وبنى تصميمية مقترحة في مسودات لم يعتمدها `CTO` بعد — **والقرار المقترح ليس متطلباً معتمداً**. | مقترحات `ADR-003.md` (`Rev 4`) المدرجة في القسم (`4.ب`)، إضافةً إلى `SECURITY_AUTHORITY_DECISION_BRIEF.md`، `B3_OFFLINE_SYNC_PROTOCOL.md`، `WBS-DRAFT.md`، وهذه الوثيقة. |

---

## 3. جدول أثر المراجع والإجراء المقترح (`Reference-Impact & Proposed Disposition Table`)

> **ملاحظة منهجية:** كل إحالة في `OPEN_SOURCE_REUSE_ASSESSMENT.md` و`ADR-003.md` مقترح معالجتها هنا استناداً إلى الوثائق المتاحة التي تدعم **كل ادعاء فعلياً** دون استبدال آلي بـ `PROJECT_BASELINE.md`، مع حفظ الإشارات التاريخية لـ `B3-01` موسومةً بعدم التوفر. ولا توجد أي إشارات إلى `B3-01` في `ADR-001.md` أو `ADR-002.md` أو `PROJECT_BASELINE.md` أو `WBS-DRAFT.md` أو `SECURITY_AUTHORITY_DECISION_BRIEF.md` أو `B3_OFFLINE_SYNC_PROTOCOL.md` أو `OFFLINE_FIRST_FIT_REVIEW.md` أو النماذج القديمة.

| # | المسار الدقيق والسطر | السياق الحالي | الإجراء المقترح *(بانتظار موافقة CTO)* | التبرير الدقيق والمراجع الداعمة الفعلية |
| :---: | :--- | :--- | :--- | :--- |
| **1** | `docs/architecture/ADR-003.md:6` | إدراج `B3-01 Revision 3` ضمن «المرجعيات المغلقة المعتمدة». | **`Preserve historical note + Mark original unavailable / Replace only individually verified claims with PROJECT_BASELINE.md`** | يُثبت الإقرار بالاعتماد التاريخي لـ `B3-01` مع النص الصريح أن أصلها غير متاح وغير قابل للتدقيق المستقل؛ وتُحصر الإحالة القابلة للتدقيق في الركائز التجارية وفصل القاعدتين إلى `PROJECT_BASELINE.md` فقط، دون تقديمها بديلاً كاملاً عن `B3-01`. |
| **2** | `docs/architecture/ADR-003.md:11` | *«واستكمال اكتشاف المتطلبات والحدود (`B3-01 Revision 3`)»*. | **`Mark referenced requirement scope as unresolved / unauditable pending explicit evidence` (مع حفظ السياق التاريخي)** | الإشارة التاريخية تبقى لتفسير منشأ المسودة، لكن يُوثَّق صراحةً أن اكتمال اكتشاف المتطلبات والحدود خارج ما نصّت عليه `PROJECT_BASELINE.md` غير قابل للتدقيق المستقل حالياً ويُعامل كـ `Unresolved` ما لم تُسترد الوثيقة أو تُقرّ متطلباتها صراحةً. |
| **3** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:15` | تعريف `[استنتاج هندسي]`: `ADR-001 وADR-002 وB3-01 وADR-003 وPROJECT_BASELINE`. | **`Preserve historical reference + Mark as unavailable original document`** | هذه الفقرة تشرح المنهجية والأساس التاريخي للدراسة البحثية؛ تُحفظ الإشارة إلى `B3-01` مع وسم صريح: *(مرجع تاريخي غير متاح الأصل وغير قابل للتدقيق المستقل حالياً)*. |
| **4** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:55` | المعيار 9: التلاقي/التعارض مع `ADR-001 وADR-002 وB3-01 وADR-003`. | **`Preserve historical reference + Mark as unavailable original document`** | يحفظ المعيار المنهجي الذي أُجريت الدراسة بموجبه تاريخياً مع بيان عدم توفر `B3-01` حالياً، وعدم جواز استنتاج قيود جديدة منها غير موثقة في المصادر المتاحة. |
| **5** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:87` | بند `Keycloak`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`ADR-001`, `ADR-002`, `ADR-003 [Proposed]`) + Remove non-supporting `B3-01` dependency / Preserve historical note if retained`** | الفقرتان `88–89` تحت العنوان تعتمدان فعلياً على `ADR-001` و`ADR-002` (`iam.users`, `ctx_bind`, `RLS`) و`ADR-003 [Proposed]` (الوحدة 8) فقط؛ لا تدعمهما `PROJECT_BASELINE.md` تفصيلاً فلا تُضاف هنا آلياً. |
| **6** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:104` | بند `Kill Bill`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`PROJECT_BASELINE.md [partial]`, `ADR-003 [Proposed]`) + Mark `B3-01` historical/unavailable`** | الادعاءات في `105–107` تستند جزئياً إلى `PROJECT_BASELINE.md` (الثابت `30,000 د.ع` وفصل `platform_ops_db` ووسائل الدفع الـ `3`)، وتستند بقيتها (`L1..L6`, `Outbox L6`, `PITR/Epoch`, `Four-Eyes`, `Append-Only Ledger`) إلى `ADR-003 [Proposed]` فقط. |
| **7** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:123` | بند `Lago`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`PROJECT_BASELINE.md [partial]`, `ADR-003 [Proposed]`) + Mark `B3-01` historical/unavailable`** | السطر `125` يجمع بين ثوابت `PROJECT_BASELINE.md` (نموذج `30,000 د.ع` و`9` حالات و`3` بوابات) ومقترحات `ADR-003 [Proposed]` (`Unapplied Duplicate Capture`, `Four-Eyes`, `Outbox/Epoch`). |
| **8** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:143` | بند `Temporal`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`ADR-003 [Proposed]`, `PROJECT_BASELINE.md [DB split only]`) + Mark `B3-01` historical/unavailable`** | الفقرات `144–146` تعتمد أساساً على `ADR-003 [Proposed]` (`event_seq`, `PITR/H1`, `Grace Boundary Sec 8.3`) وبصورة محصورة على فصل `schools_db/platform_ops_db` (`PROJECT_BASELINE.md:24-26`). |
| **9** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:161` | بند `Debezium`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting document (`ADR-003 [Proposed]`) + Mark `B3-01` historical/unavailable`** | الفقرتان `162–163` تستندان حصراً إلى `ADR-003 [Proposed]` (`F9` القسم `6` و`7.4`, و`Epoch/PITR` القسم `9.2`). لا تدعمهما `PROJECT_BASELINE.md` مباشرةً فلا تُقحم هنا. |
| **10** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:178` | بند `OpenEduCat`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`ADR-001`, `ADR-002`, `PROJECT_BASELINE.md [DB split only]`, `ADR-003 [Proposed]`)`** | العنوان يلخص `179–181`: `ADR-001` و`ADR-002` للعزل والفترات `[)` وملكية `iam.users` في `schools_db`، و`PROJECT_BASELINE.md` لفصل القاعدتين فقط، و`ADR-003 [Proposed]` لحدود `platform_ops_db`. |
| **11** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:180` | *«الدمج بين الأكاديمي والمالي (`ADR-003` و`B3-01`): ... يناقض فصل `schools_db` عن `platform_ops_db` وفصل `iam.users` عن `platform_ops_db`»*. | **`Replace individually supported DB-split claim with `PROJECT_BASELINE.md:24-26` + cite `ADR-001/002` & `ADR-003 [Proposed]` for `iam.users` boundary; keep `B3-01` historical note`** | تدعم `PROJECT_BASELINE.md` فصل `schools_db` عن `platform_ops_db` فقط؛ بينما تستند تفاصيل ملكية `iam.users` مقابل `platform_ops_db` إلى `ADR-001`/`ADR-002` و`ADR-003 [Proposed] (Sec 3.2)`. |
| **12** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:196` | بند `Gibbon`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`ADR-001`, `ADR-002`, `PROJECT_BASELINE.md`) + Mark `B3-01` historical/unavailable`** | المضمون في `197` يستند فعلياً إلى `ADR-001` و`ADR-002` و`PROJECT_BASELINE.md` (تعدد المدارس، `PostgreSQL`، `btree_gist`، وفصل القاعدتين). |
| **13** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:214` | بند `Frappe Education`: عنوان «التعارضات المحتملة مع `ADR-001`, `ADR-002`, `B3-01`, `ADR-003`». | **`Cite only actual supporting documents (`ADR-001`, `ADR-002`, `PROJECT_BASELINE.md [DB split only]`, `ADR-003 [Proposed]`)`** | متوافق مع مضمون `215–216` دون استبدال آلي لـ `B3-01`. |
| **14** | `docs/research/OPEN_SOURCE_REUSE_ASSESSMENT.md:216` | *«فصل النطاق المالي عن الأكاديمي (`ADR-003` و`B3-01`): ... يتعارض مع عزل `platform_ops_db` عن `schools_db`»*. | **`Replace individually supported DB-isolation claim with `PROJECT_BASELINE.md:24-26` + `ADR-003 [Proposed] (Sec 3.1)`; preserve `B3-01` historical note`** | ادعاء عزل `platform_ops_db` عن `schools_db` نفسه موثق تحديداً في `PROJECT_BASELINE.md (24–26)` ومفصّل في `ADR-003 [Proposed]`، بينما يُشار لـ `B3-01` كمرجع تاريخي غير متاح. |

---

## 4. الفصل الصارم بين المتطلبات غير المحسومة وقرارات `ADR-003` المقترحة

> **مبدأ حاكم:** **القرار المقترح (`Proposed Decision`) ليس متطلباً معتمداً (`Approved Requirement`).** لا يجوز معاملة التصميم المعماري المقترح داخل `ADR-003.md (Revision 4)` على أنه يثبت متطلبات `B3-01` الغائبة أو يحل محلها تلقائياً.

### أ. متطلبات غير محسومة / غير قابلة للتدقيق بسبب غياب `B3-01` (`Unresolved / Unauditable Requirements`)
1. **اكتمال قائمة متطلبات وحدود `Batch 3`:** أي متطلب وظيفي أو تشغيلي أو رقابي أو حدودي قد يكون ورد في `B3-01 Revision 3` خارج ما ذُكر صراحةً في `PROJECT_BASELINE.md` يُعد غير قابل للتحقق ومجهول التغطية.
2. **المتطلبات القانونية والمحاسبية والضريبية العراقية الدقيقة:** ما إذا كانت `B3-01` قد اشترطت ترقيماً ضريبياً معيناً، أو شمولاً ضريبياً ضمن `30,000 د.ع`، أو متطلبات حفظ نظامية للدفاتر والفواتير.
3. **القيود التنظيمية والتشغيلية (`SLAs / RPO / RTO` ومتطلبات التدقيق المالي للمشغلين):** الحدود الزمنية المستهدفة للاستعادة، وحدود التفعيل اليدوي الاستثنائي أو حظره، والمدة القصوى للاحتفاظ بالمدارس المعلقة.
4. **معايير إثبات صلاحية التأسيس والتمثيل المدرسي (`Founder Authorization`):** المتطلبات الأعمال/التشغيلية التي تجيب عمّا يثبت حق تأسيس المدرسة أو تمثيلها قانونياً بعيداً عن الهوية الشخصية.
5. **المتطلبات الحقيقية لعمليات البوابات الثلاث (`Mastercard الرافدين`, `Visa`, `ZainCash`):** دعم `Void`, `Reversal`, `Full/Partial Refund`, `Disputes`، وضرورة حفظ آخر `4` أرقام للبطاقة من عدمه (يظل غير محسوم حتى ورود وثائق المزودين الرسمية واختبارات `Sandbox`).
6. **أي استثناءات حدودية تخص المنصة الأم المؤجلة:** غير ما قُرر صراحةً في `PROJECT_BASELINE.md` القسم `2`.

### ب. قرارات تصميمية مقترحة داخل `ADR-003.md (Rev 4)` (`Proposed ADR-003 Decisions — ليست متطلبات معتمدة`)
*(تنتظر قرار واعتماد `CTO` صراحةً؛ ولا يجوز الاحتجاج بها كمتطلبات مقفلة)*:
1. **تقسيم `platform_ops_db` إلى `11` وحدة منطقية** (بما فيها مصفوفة أدوار المشغلين `ops_super_admin`, `ops_billing_finance`, `ops_support_operator`, `ops_security_auditor` وآلية `Four-Eyes`).
2. **سلطة الأجيال الخارجية `Epoch Authority`، و`Epoch Write Permit`، ودورة نقاط التفتيش الخارجية `Pending/Committed/Ambiguous/Superseded`** (والمقارنة مع `SECURITY_AUTHORITY_DECISION_BRIEF.md`).
3. **آلية فحص مهلة السماح `Grace Boundary`** بعد الأقفال وقبل `DML` عبر `clock_timestamp()` وتفاصيل تلامس بوابات `schools_db` (`Open Decision 11`).
4. **مسار معالجة `Unapplied Duplicate Capture` و`Unapplied Bootstrap Capture`** ومعادلة `الرصيد المتبقي القابل للاسترداد` والمراحل الخمس المفصولة لـ `Outbox` (`F4`, `F6`, `F7`, `F9`).
5. **خيارات القرارات المفتوحة `1–12` في القسم `12` من `ADR-003.md`:** مثل تسمية الحالات الثماني الباقية في آلة الدفع التسع، وبداية السماح (`paid_period_end` أم `invoice_due_at`)، و`168 ساعة` مقابل الأيام التقويمية، وتراكم الفواتير أثناء `suspended`، وخيارات تفويض الدفع (أ/ب/ج).

---

## 5. المسار المقترح للاعتماد (`Next Steps Pending CTO Approval`)

1. إقرار `CTO` بالوضع الرسمي: **`B3-01 historical approval acknowledged; original unavailable; content not independently auditable.`**
2. اختيار أحد المسارين:
   - **المسار (أ):** تزويد المستودع بنسخة `B3-01 Revision 3` الأصلية إذا وُجدت لدى مصدر خارجي، ثم تدقيق تطابق `ADR-003` معها.
   - **المسار (ب):** اعتماد هذا التصرف التوثيقي (`B3-01_MISSING_REFERENCE_DISPOSITION.md`) وتطبيقه في `ADR-003 Revision 5` و`OPEN_SOURCE_REUSE_ASSESSMENT.md` وفق الجدول الدقيق أعلاه، مع حسم المتطلبات غير المحسومة وقرارات `ADR-003` المقترحة صراحةً من `CTO`.
