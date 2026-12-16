# بروتوكول المزامنة والتغذية التغييرية دون اتصال (`B3 Offline Sync / Change Feed Protocol — Consolidated Revision 3`)

- **النوع والحالة:** مسودة تصميم هندسي مجمّعة (`Draft — NEEDS FURTHER DESIGN`) — مجمّعة ومصفّاة من المراجعة الأولى والمراجعة المستهدفة الثانية والمراجعة المستهدفة الثالثة (`Revision 3`).
- **المرجعيات والحدود:** ملتزم كلياً بـ `ADR-001` و`ADR-002` (`Approved & Closed`)، ويعامل `ADR-003.md` (`Revision 4`) بوصفه **`Proposed — Pending CTO Final Review`**. لا يتضمن `SQL` أو `DDL` أو كوداً أو تعديلاً على `ADR-001/002/003`، ولا يفترض نجاح اختبارات غير منفذة.
- **ملاحظة التنقيح:** أُزيلت من هذه النسخة المجمعة كافة المسودات المتقادمة من الجولتين 1 و2 (المؤشرات الخام غير الموقعة، اقتراح `ctx_bind_readonly`، ربط `committed_at` بمفتاح أساسي متعارض مع التقسيم، الرقم غير المختبر `500`، ادعاء `Hard Wipe` المطلق عند الانقطاع، والنداء الخارجي المتداخل مع معاملة DB).

---

## 1. ملخص القرارات التقنية الموحّدة (`Consolidated Decisions`)

| المحور | التصميم المقترح قيد المراجعة (`Proposed — Revision 3`) |
| :--- | :--- |
| **التوجه المعماري العام** | `xid8 + pg_snapshot_xmin + Epoch Authority` فوق `PostgreSQL + Node.js + Dexie/IndexedDB` (**`Proposed / Unproven`** — غير معتمد إنتاجياً حتى إثبات اختبارات `PG_TARGET_VALIDATION` و`M6`؛ ودون `PowerSync` أو قاعدة وسيطة أو `Logical Replication`). |
| **تسجيل الأحداث وترقيمها** | تسجيل ذري في المعاملة نفسها عبر `Trusted SECURITY DEFINER` بعد أقفال `ADR-002` وبوابة `Grace Boundary`، مع `tx_xid8 = pg_current_xact_id()` وترقيم داخلي `next_event_seq` داخل صف المعاملة في `sec_internal.tx_contexts` (يتراجع آلياً عند `ROLLBACK` و`SAVEPOINT`). |
| **أفق الرؤية (`Horizon`)** | حساب `safe_xmin = pg_snapshot_xmin(pg_current_snapshot())` في استعلام CTE واحد وتثبيته (`pinned_upper_xid8`) طوال صفحات دفعة `Pull` الواحدة؛ مع خطة قياس عنقودية لـ `xmin` دون تعديل `ADR-001`. |
| **تقسيم صفحات `Pull`** | منع تقسيم المعاملة الواحدة (`Transaction-Aligned Keyset Pagination`) مع سقف `max_tx_events` تُعاير قيمته فعلياً في `PG_TARGET_VALIDATION` و`M6` (دون رقم مفترض). |
| **الترتيب ومنع التراجع** | فصل ترتيب أحداث المعاملة `(tx_xid8, tx_event_seq)` عن ترتيب الرؤية وعن ترتيب الكيان **`row_version`**؛ وحارس رتيب في العميل (`incoming.row_version > local.row_version`) لمنع انقلاب ترتيب `COMMIT` مقارنةً بـ `xid8`. |
| **المؤشر وسريته وإعادة المحاولة** | **`AEAD-Encrypted Continuation Token` (`AES-256-GCM`)** بمفاتيح خارج DB (`active / decrypt_only / revoked`) + `request_id` مثبت محلياً قبل الإرسال + جدول `device_cursor_transitions` لإعادة تسليم `T3` بأمان عند ضياع الرد بعد قبول `T2`. |
| **هوية الجهاز (`Device Identity`)** | إثبات امتلاك تشفيري بمفتاح **`ECDSA P-256` غير قابل للاستخراج (`WebCrypto`)** مربوط في `user_sync_devices` (`FORCE RLS`)، مع دعم تعدد الأجهزة وعزل التبويبات (`navigator.locks` + `BroadcastChannel`) وإلغاء الجهاز المفقود. |
| **`Bootstrap` وتبعيات الكيانات** | التقاط `anchor_xid8 = pg_snapshot_xmin` قبل صفحة الأساس الأولى -> تنزيل Keyset بـ `READ COMMITTED` -> `Catch-up Pull` -> دمج ذري في `Dexie`؛ وحجب التوابع يتيمة الأب مؤقتاً في `deferred_dependents` مع `POST /sync/resolve-parents` عند الحاجة. |
| **النطاق والتغذية (`Scope Hydration`)** | جمع `scope_version` مع `live_effective_scope_digest` (`sec.baghdad_today()`) + `Co-Emitted Student Projection`؛ وبروتوكول `Scope Hydration` ذي 4 مراحل مع `completion_request_id` لإعادة المحاولة وإجهاض الدفعة عند تقلص النطاق. |
| **التعافي الأمني بعد `PITR`** | مسار `3-Phase Saga` متوافق مع `ADR-003 (F6)` مع السجل الأمني الخارجي (`External Security Ledger`) الذي يسجل كافة تحولات الصلاحية لطيّها حتمياً بـ `ledger_seq ASC` قبل ترقية `Epoch` (وفق ضوابط `SECURITY_AUTHORITY_DECISION_BRIEF.md`). |
| **حماية البيانات محلياً** | **الأجهزة المشتركة `Online-Only` افتراضياً.** ويُصنَّف **`Encrypted Offline Mode`** على الأجهزة المشتركة بوصفه **`Proposed`** *(غير معتمد إنتاجياً، ويتطلب قرار `CTO` وتحققاً عملياً)*: عند اعتماده مستقبلاً يُحفظ `Outbox` مشفراً بـ `DEK` (`PIN` شخصي + `user_id`) ولا يُمسح عند الإغلاق/الخمول منعاً للفقد الصامت، مع كشف تراجع الساعة ومهلة `Offline Lease` وحدودها الفيزيائية. |
| **التقسيم و`Idempotency`** | تقسيم `academic_change_feed` بـ **`PARTITION BY RANGE (tx_xid8)`** مع PK `(institution_id, tx_xid8, tx_event_seq)`؛ وتقسيم `sync_idempotency` بـ **`PARTITION BY HASH (institution_id)`** مع فحص التفويض الكامل (`ctx_bind` + `actor_membership_id` + النطاق) قبل أي `Idempotent Replay`. |

---

## 2. تفاصيل العقود والتدفقات الأساسية (`Consolidated Protocol Details`)

### 2.1 المؤشر السري وإعادة المحاولة الآمنة (`AEAD + request_id`)
1. لا يقرأ العميل ولا يبني قيم `xid8` أو `pinned_upper_xid8`؛ يحتفظ فقط برمز `AEAD (AES-256-GCM)` مُنتج في `Node.js` (`key_id || Nonce || Ciphertext || Tag` مع `AAD` يربط `token_kind`, `key_id`, `device_id`)، مرفقاً بتوقيع إثبات ملكية الجهاز (`ECDSA P-256`).
2. قبل طلب حافة جديدة بالرمز `T2`، يخزن العميل في `Dexie` زوج `(active_token = T2, pending_request_id = R2)`.
3. في الخادم (`device_cursor_transitions`):
   - **أول وصول `(T2, R2)`:** يتحقق من `Epoch` و`Device PoP` و`sec.ctx_bind` و`AEAD`، يتقدم بحدود شريحة ثابتة `(from..upper <= safe_xmin)`، يسجل `(id(T2), R2, bounds, T3)` ويرفع `confirmed_xid8 = T2.pos`، ويعيد `T3`.
   - **إعادة المحاولة بعد ضياع رد `T3` بالزوج نفسه `(T2, R2)`:** لا يُرفض `T2`؛ يتحقق الخادم من استمرار تطابق `epoch` و`live_scope_digest` (وإلا إجهاض وتطهير)، ثم يعيد قراءة نفس الشريحة الثابتة وإرسال **نفس `T3`**.
   - **محاولة إعادة رمز أقدم (`< confirmed_xid8`) أو سباق تبويب بطلب `R_other != R2`:** تُرفض برمز `409 STALE_CURSOR_REPLAY_REJECTED` أو `409 CONCURRENT_CURSOR_USE`.

### 2.2 قياس أفق اللقطة `pg_snapshot_xmin` (`بدون تعديل ADR-001`)
- تفصل المعمارية أثر معاملة `Pull` القصيرة جداً (استعلام CTE مفهرس ينتهي بالـ `COMMIT` قبل إرسال HTTP، وقفل `institution_sync_locks FOR SHARE` غير المتعارض مع الكتابات الأكاديمية) عن الخطر الفعلي المتمثل في المعاملات الطويلة أو `IDLE IN TRANSACTION` أو `2PC` على مستوى العنقود.
- تُقاس مؤشرات `(xmin_lag_xid_distance, xmin_stall_duration, change_feed_visibility_delay, pull_db_tx_duration, tx_contexts_churn_and_autovacuum)` تجريبياً ضمن اختبارات الحمل `H1 / H2 / H3` في **`PG_TARGET_VALIDATION`** و**`M6`** مع فرض `max_prepared_transactions = 0` ومهل الجلسات الخاملة.

### 2.3 حصر مسارات `Local Outbox` والتفويض عند `Idempotent Replay`
- **مسموح في `Outbox`:** الحضور اليومي لـ `teacher` (`sec.baghdad_today()` والشعب المكلف بها)؛ والحضور (بما فيه تصحيح الماضي المدقّق) والطلاب والتسجيل والهيكل والتكليفات لـ `school_admin` عبر دوال `Trusted SECURITY DEFINER` مع `expected_row_version` و`causal_chain_id`.
- **متصل فقط (`Online-Only`):** دورة حياة السنة (`year_lifecycle_tickets`)، العضويات والجلسات، الأرشفة، الفوترة والدفع (`ADR-003`)، والاستيراد المتجاوز لـ `max_tx_events`. *(كافة الدوال الموثوقة في المسارين تسجل في `academic_change_feed` عند نجاحها)*.
- **شرط `Idempotent Replay`:** يقع حصراً **بعد** `Epoch Write Permit` و`sec.ctx_bind` ومطابقة `actor_membership_id` واستمرار صلاحية الدور/الشعبة (وليس قبلها)، مع عزل النتائج الكبيرة وإبقاء إقرار ACK مختصراً.

### 2.4 معالجة التبعيات والقبور و`Scope Hydration`
- **التبعيات (`deferred_dependents`):** أي سجل تابع يصل أبوه متأخراً عبر معاملات مختلفة (`xid8=101` قبل `xid8=105`) يُعزل عن `active_*` داخل `deferred_dependents` حتى وصول الأب عبر `Pull` أو استدعاء `POST /sync/resolve-parents` المقيد بـ `FORCE RLS`، فلا ترى الواجهة بيانات ناقصة أبداً.
- **إتمام `Scope Hydration` الآمن:** تخضع إضافة شعبة جديدة إلى 4 مراحل (`Hydration Anchor` -> `staging_hydration_*` -> `Scoped Catch-up` -> `POST /sync/hydrate/complete` مع `completion_request_id` في `device_hydrations` لإعادة تسليم `pull_cursor_token` المحدث عند ضياع الرد)، وإجهاض فوري وتطهير (`PURGE_SECTIONS` + `Orphan Student GC`) عند تقلص النطاق وسط أي دفعة.

---

## 3. القرارات المفتوحة التي ما زالت تحتاج اعتماد `CTO` (مانعة للانتقال إلى `ADR-004`)

1. **اعتماد النسخة النهائية من `ADR-003`** (شاملةً `Epoch Authority`، `Epoch Write Permit`، `Grace Boundary`، ومخرجات `SECURITY_AUTHORITY_DECISION_BRIEF.md`).
2. **حسم سياسة الأجهزة المشتركة:** الإبقاء على **الأجهزة المشتركة `Online-Only` افتراضياً** مقابل البت في **`Encrypted Offline Mode` (`Proposed`)** مع `PIN`، وقيم `T_idle` و`offline_lease_ttl`، وبناء طبقة `PWA / Service Worker` الغائبة عن المستودع.
3. **حسم تعارض حضور المعلم بعد منتصف الليل (`ADR-002` `sec.baghdad_today()`):** الإبقاء على العزل الإداري أم إصدار ملحق مقيد.
4. **الموافقة على التوسع الجدولي لـ `schools_db` وإدراجه في `PG_TARGET_VALIDATION / M6`:** إضافة `(academic_change_feed, sync_idempotency, user_sync_scopes, user_sync_devices, device_cursor_transitions, device_hydrations, sec_internal.security_ledger_acks, sec_internal.epoch_fence_state)` وعمود `row_version` و`next_event_seq`، ومعايرة `max_tx_events` و`R_feed` و`R_idem` والتحقق العملي من مسار `xid8 + pg_snapshot_xmin` (`Proposed / Unproven`).

---

## 4. الحالة النهائية للوثيقة
**`NEEDS FURTHER DESIGN`** *(التصميم مصفّى وفق `Revision 3` ويبقى **`Proposed`** بالكامل — بما فيه `xid8 + pg_snapshot_xmin` و`Encrypted Offline Mode` على الأجهزة المشتركة التي تظل `Online-Only` افتراضياً — ولا ينتقل إلى `ADR-004` أو الاعتماد قبل إغلاق `ADR-003` وحسم قرارات `CTO` واجتياز اختبارات `PG_TARGET_VALIDATION / M6`)*.
