# Security Authority Architecture Decision Brief (Consolidated)

- **النوع والحالة:** وثيقة قرار معماري موحَّدة غير معتمدة بعد (`Proposed — Ready for ADR-003 Finalization, Pending CTO Approval`).
- **تاريخ التجميع والتنقيح:** `2026-12-15` (`-08:00`) / `2026-12-16` (`UTC`) — مجمّعة ومصفّاة من: المسودة الأولية للقرار، والتصحيحات النهائية الأربعة، وتصحيح سلامة دورة حياة `PENDING`، والتصحيح النهائي لمعيار إثبات `PENDING → ABORTED`.
- **الحدود الملزمة:** لا تعدّل `ADR-001` أو `ADR-002` (`Approved & Closed`)، ولا تعني اعتماد `ADR-003` بعد (`ADR-003.md` ما تزال في `Revision 4 — Proposed`)، ولا تتضمن `SQL` أو `DDL` أو كوداً أو ادعاءً باختبارات غير منفذة.

---

## 1. الحقائق الموثقة مقابل الاستنتاجات والافتراضات

### أ. الحقائق الموثقة (`Verified Facts`)
1. تعتمد `schools_db` (`ADR-001` و`ADR-002` المغلقان) عزل السياق عبر `sec.ctx_bind(xid8)` و`sec_internal.tx_contexts`، مع `ENABLE + FORCE RLS`، ومنع `Custom GUC`، وسحب كامل `DML` عن `schools_app_runtime`، وتدوير/إبطال بصمات الجلسات عبر `session_digest_versions`.
2. تحظر `ADR-003 Revision 4` (`Proposed`) إجراء أي نداءات شبكية داخل معاملات `PostgreSQL` المفتوحة (`F6`)، وتقرر عدم كفاية فحص بدء التشغيل أو عداد `epoch` مخزن داخل قاعدة مستعادة لمنع الكتابة بعد `PITR` (`Section 9.1`).
3. تعالج `ADR-003 Revision 4` مصالحة `billing_mirror` مع `platform_ops_db` بعد `PITR`، لكنها لا تغطي بعد استعادة ومصالحة `iam.memberships` والأدوار وتكليفات المعلمين وحالة تأمين المستخدمين في `schools_db`.
4. في `PostgreSQL`، استعادة لقطة قرص (`VM/Volume Snapshot`) أو ترويج نسخة متماثلة غير متزامنة (`Async Failover`) قد لا تغير `timeline_id` أو قد تُفقد آخر ثوانٍ من المعاملات الملتزمة؛ كما أن غياب صف في `sec_internal.security_ledger_acks` أو بقاء `pg_system_identifier` أو تقدم `WAL LSN` لا يثبت عدم وقوع `COMMIT` سابق ثم محوه بـ `PITR`.

### ب. الاستنتاجات الهندسية (`Engineering Conclusions`)
1. تدوير `session_digest_versions` وحده يبطل الجلسات فقط ولا يمنع إحياء عضوية أو دور ملغى بعد `t0` إذا أعاد المستخدم تسجيل الدخول على القاعدة المستعادة.
2. لا يمكن بناء دليل تشفيري مستقل داخل `schools_db + Node.js` وحدهما يثبت `ROLLBACK` بصفة قاطعة (بسبب طبيعة `ACID` وحظر أسرار التوقيع ونداءات الشبكة داخل `PostgreSQL` في `ADR-001/003`).
3. يتطلب منع `Split-Brain` عند `Failover` الجمع بين عزل البنية التحتية (`Infrastructure Fencing`) للخادم القديم وحاجز الجيل الخارجي (`Epoch Write Permit`) وفحص الجيل داخل `schools_db`.

### ج. الافتراضات (`Assumptions`)
1. المنصة تُشغَّل من فريق هندسي صغير بتسعير ثابت (`30,000 IQD/month`)، لذا تُفضَّل البساطة التشغيلية وتجنب أنظمة الإجماع ذاتية الإدارة.
2. أولوية المنصة هي الفشل المغلق (`Fail-Closed`) ومنع إحياء الصلاحيات المسحوبة على حساب توقف مؤقت ومضبوط عند الأزمات.

---

## 2. مقارنة الخيارات الثلاثة (`Decision Matrix`)

| المحور | 1. Independent Security Authority (إجماع + تصاريح) | 2. Recovery-First Architecture (سجل خارجي + استعادة معزولة) | 3. Hybrid Architecture *(الموصى به)* (أرضية خارجية صغيرة + سجل منفصل) |
| :--- | :--- | :--- | :--- |
| **1. منع إحياء الصلاحيات بعد `PITR/Failover`** | قوي نظرياً عند ثبات الإجماع، لكنه يعاني ازدواج المرجعية. | جيد في `PITR` المخطط المعزول؛ يفشل عند استعادة Snapshot غير معزولة أو `Failover` مفاجئ لغياب سياج حي للعمال. | **حتمي في كل الحالات (`PITR`, `Failover`, `Snapshot`)** عبر سياج جيل ثنائي + سجل تحولات أمنية منفصل. |
| **2. نقطة إنفاذ القرارات** | منقسمة بين سلطة إجماع خارجية و`ctx_bind / FORCE RLS` في `schools_db`. | موحدة داخل `schools_db` بلا سياج خارجي مستمر. | **مفصولة بنظافة:** التفويض الدقيق في `schools_db` (`ADR-001/002`)؛ والأرضية الخارجية تفرض الجيل والتجميد فقط. |
| **3. `Split-Brain` و`Leader Fencing`** | يحمي السلطة نفسها؛ يحتاج عزلاً إضافياً لخادم PostgreSQL. | ضعيف عند `Failover` المفاجئ مع بقاء `Old Primary` والعمال القدامى. | **حاجز ثنائي الاتجاه** مع عزل إجباري للبنية التحتية لـ `Old Primary` قبل ترقية الجيل. |
| **4. التوافر عند انقطاع السلطة الخارجية** | توقف شامل عند فقدان النصاب (`Quorum`). | مرتفع للعمليات غير الأمنية، لكن بلا سياج حماية حي. | توقف الكتابات والعمليات الأمنية فقط عند تجاوز `T_permit` (`Fail-Closed`) دون تعقيد عنقود إجماع. |
| **5. أقصى نافذة تعرض أمنية** | `<= T_permit` (أو `0` مع اتصال متزامن مكلف). | غير محدودة عملياً للعمال القدامى أو الاستعادة غير المعزولة. | **`0`** للعمال القدامى أمام القاعدة المرقّاة؛ و`<= T_permit` محصورةً بعزل البنية التحتية. |
| **6. التعقيد التشغيلي لفريق صغير** | عالٍ جداً (عقد `Raft/etcd` + شهادات + مزامنة مرجعين). | منخفض تقنياً لكنه يعتمد على انضباط بشري خطر في الطوارئ. | **متوازن ومناسب لفريق صغير** (مكونان خفيفان معزولان عن نسخ القاعدتين). |
| **7. التوافق مع `ADR-001` و`ADR-002`** | ينازع ملكية `iam.memberships` و`session_digest_versions`. | متوافق لكنه يترك العمال القدامى بلا سياج. | **متوافق 100%** دون `Custom GUC` ودون تعديل `ADR-001/002` ودون HTTP داخل معاملات DB. |

---

## 3. المعمارية المعتمدة المقترحة: `Option 3 — Hybrid Architecture`

### 3.1 الأرضية الخارجية الصغيرة والسجل الإلحاقي المنفصل
1. **أرضية إنفاذ خارجية صغيرة (`Tiny External Enforcement Floor`):** معزولة عن النسخ الاحتياطي و`PITR` لكل من `schools_db` و`platform_ops_db`، وتحفظ فقط `(db_target, current_epoch, db_instance_fingerprint, latest_ledger_seq, latest_ledger_hash, freeze_state)`، وتُصدر `Epoch Write Permit` موقّعاً بـ `Ed25519` بعمر قصير `T_permit`. *(اختيار التقنية المدارة لهذه الأرضية يخضع لمقارنة موثقة قبل التنفيذ).*
2. **سجل أمني إلحاقي منفصل (`Append-Only / WORM Security Ledger`):** خالٍ من بيانات الطلاب والبريد وكلمات المرور وأسرار `HMAC`، ويرتبط ذيله بنقاط التفتيش في `Epoch Authority` عبر سلسلة تجزئة (`prev_hash`, `entry_hash`) لمنع الحذف أو التراجع.

### 3.2 عزل البنية التحتية عند `Failover` (`Infrastructure Fencing`)
- انتهاء `T_permit` وحده لا يكفي لأن الاتصالات القائمة أو انقسام الشبكة قد تبقي `Old Primary` قابلاً للكتابة.
- يُحظر إصدار تصريح الجيل الجديد (`E+1`) على `New Primary` قبل توثيق شهادة عزل `Old Primary` من مستوى التحكم بالبنية التحتية (إيقاف تشغيل مؤكد `STONITH`، أو فصل قرص التخزين، أو حظر الشبكة على مستوى `Firewall/VPC` + تأكيد خفض/إنهاء PostgreSQL)، مقترنةً بتصريف تجمعات `PgBouncer` وتوجيه العنوان حصراً إلى `New Primary`.

### 3.3 التحقق من التصريح وربطه بـ `xid8` دون تعديل `ADR-001` (`One-Way Capability Proof`)
1. عند كل ترقية جيل (`E -> E+1`)، تولد `Epoch Authority` قيمة عشوائية مؤقتة **`epoch_proof_token`** (`256-bit CSPRNG`) تخص `(db_target, epoch, db_fingerprint)` وتُدخل فقط تجزئتها **`epoch_proof_sha256`** إلى جدول سياج مضاف لـ Batch 3 في `schools_db` (`sec_internal.epoch_fence_state`، محمي بـ `FORCE RLS` وممنوع كلياً عن `schools_app_runtime`).
2. يمرر `Node.js` قيمة `epoch_proof_token` فقط ضمن التصاريح الصالحة الحية. داخل معاملة `schools_db`:
   - تنفذ `sec.ctx_bind(...)` دون أي تعديل على `ADR-001` (تربط `pg_current_xact_id()` في `sec_internal.tx_contexts`).
   - تتحقق بوابة السياج المضافة لـ Batch 3 من وجود صف `tx_contexts` للمعاملة الحالية (`pg_current_xact_id()`)، ومن تطابق `db_target`، ومن `is_frozen = false`، ومن `permit_epoch = current_epoch`، ومن **`sha256(permit_epoch_proof_token) = epoch_proof_sha256`** (مع `log_parameter_max_length = 0`).
3. **أثر الحماية:** أي عملية `Node.js` قديمة (`epoch = E`) لا تمتلك `epoch_proof_token` الخاص بـ `E+1` وتعجز عن تمرير جيل مزور؛ وأي قاعدة مستعادة (`E`) تُرفض أمام تصريح `E+1`؛ والتجميد يضبط `is_frozen = true` ويصرف التجمعات.

### 3.4 اكتمال الحمولة الموثوقة لإعادة البناء بعد `PITR` (`Ledger Replay Payload`)
- يحمل السجل مغلفاً مشتركاً (`ledger_seq`, `institution_id`, `target_type`, `target_id`, `security_version`, `op_class [RESTRICT|GRANT]`, `tx_state`, `op_idempotency_key`, `actor_ref`, `correlation_id`, `occurred_at_utc`, `prev_hash`, `entry_hash`, توقيع السجل) مع لقطة حالة دنيا خالية من `PII` والأسرار:
  1. **`iam.memberships`:** `membership_id`, `institution_id`, `user_id`, `role`, `membership_status`, `status_effective_at_utc` *(المنح لمستخدم `user_id` لم يكن موجوداً عند `t0` يُحجر لإعادة الدعوة إدارياً بدل تخزين بيانات `iam.users` في السجل الخارجي)*.
  2. **`schools.teacher_section_assignments`:** `assignment_id`, `institution_id`, `academic_year_id`, `section_id`, `teacher_profile_id`, `assignment_type`, `effective_from`, `effective_to` (إلزامي لـ `substitute`), `assignment_status` *(مع التحقق المرجعي من وجود الكيانات الأب في `t0` أو العزل للمراجعة)*.
  3. **`iam.users` Security Posture:** `user_id` + راية `password_rotated_after_t0` لفرض إعادة تعيين كلمة المرور وإلغاء الجلسات دون تخزين أي تجزئة كلمة مرور.
  4. **`session_digest_versions` & `institutions`:** `digest_version_id` وحالتها (بلا سر `HMAC`)، وحالة المؤسسة (`active | suspended | archived`).
- تُطوى السجلات عند `PITR` ترتيبياً حسب `ledger_seq ASC` مع فحص تتابع `security_version`.

---

## 4. دورة حياة العمليات الأمنية ومعيار إثبات `PENDING → ABORTED`

### 4.1 الفصل المفاهيمي
- **انتهاء المهلة (`lease_expires_at_utc`):** ينقل حق المعالجة من العامل للمصالح فقط؛ **لا يثبت تراجع المعاملة**.
- **غياب `sec_internal.security_ledger_acks` أو بقاء `pg_system_identifier` أو تقدم `WAL LSN` عن `baseline_lsn` أو `Worker Negative Receipt` وحده:** **أدلة مرفوضة** ولا تثبت عدم وقوع `COMMIT` ثم محوه بـ `PITR`.

### 4.2 الحالات الأربع وقواعد الانتقال

| من | إلى | الشرط الإلزامي والحتمي |
| :--- | :--- | :--- |
| **`PENDING`** | **`COMMITTED`** | إثبات وجود `security_ledger_acks(ledger_seq)` في `schools_db` مع سلامة الجيل وعدم التجميد. |
| **`PENDING`** | **`ABORTED`** *(مقيّد)* | **لا يُسمح به إلا باجتماع الشروط الثلاثة معاً:** (1) عدم إرسال `COMMIT` (فشل صريح قبل `COMMIT`) مع غياب `acks` وبقاء `target.security_version` دون تغيير، (2) إثبات استحالة التزام جلسة التنفيذ لاحقاً (انتهاء جلسة PG الفعلية + عبور `clock_timestamp() >= lease_expires_at_utc + max_clock_skew_margin` أو ترقية `Epoch`)، و(3) **شاهد مستقل من مستوى التحكم بالبنية التحتية (`Control-Plane Audit Witness`)** يقطع بعدم حدوث `PITR` أو `Snapshot Restore` أو `Failover` خلال النافذة مع استقرار `Epoch Floor`. *(عند غياب شاهد `Control-Plane` المستقل يُغلق مسار `ABORTED` كلياً)*. |
| **`PENDING`** | **`AMBIGUOUS`** | **الحالة الآمنة الافتراضية** عند أي غموض حول `COMMIT`، أو تعطل العامل، أو انتهاء المهلة بلا إثبات قاطع، أو حدوث `PITR/Failover`. |
| **`AMBIGUOUS`** | **`COMMITTED`** | العثور على `security_ledger_acks(ledger_seq)` في `schools_db` على جيل موثق سليم. |
| **`AMBIGUOUS`** | **`COMMITTED_FAILSAFE`** *(فئة `RESTRICT` فقط)* | فرض التقييد احترازياً في `schools_db` لمنع بقاء أو عودة أي صلاحية مسحوبة. |
| **`AMBIGUOUS`** | **`RESOLVED_SUPERSEDED`** *(فئة `GRANT` فقط)* | منع التطبيق التلقائي نهائياً وإغلاق التذكرة بتحقق `Four-Eyes` بلا أثر (أي منح جديد يتطلب طلباً و`ledger_seq` جديدين). |

- **منع السباق والعمال القديمة (`Zombie Workers`):** المرحلة (1) تمنع أي حجز متعارض متزامن على `(institution_id, target_key)` (`409`)؛ والمرحلة (2) في `schools_db` تفحص بعد الأقفال **`clock_timestamp() < lease_expires_at_utc`** و`ledger_seq > last_applied_ledger_seq` و`active_epoch_fence`؛ والمرحلة (3) ترفض أي طلب متأخر بعد انتهاء المهلة أو مغادرة حالة `PENDING`.

---

## 5. ما يلزم إضافته لـ `ADR-003` والحكم النهائي

1. **التكامل مع `ADR-003 Revision 5` (لاحقاً بعد موافقة CTO):** إدراج `schools_db Security Ledger Reconciliation`، وشروط `Infrastructure Fencing Attestation` عند `Failover`، وفحص `epoch_proof_sha256` المرتبط بـ `tx_contexts`، وبروتوكول الحالات الأربع (`PENDING / COMMITTED / ABORTED / AMBIGUOUS`).
2. **معايرة التنفيذ والاختبار لاحقاً:** ضبط قيم `T_permit` و`lease_expires_at_utc` و`max_clock_skew_margin` واختيار التقنية المدارة للأرضية والسجل بمقارنة موثقة، وإجراء تجارب `Failover Fencing` و`Snapshot Restore` و`Zombie Worker`.
3. **الحكم النهائي لهذه الوثيقة:** **`READY FOR ADR-003 FINALIZATION`** *(مقيداً بمراجعة واعتماد `CTO` قبل تضمينه في مسودة `ADR-003 Revision 5`)*.
