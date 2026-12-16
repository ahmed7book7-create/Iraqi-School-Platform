# تقييم التوافق المعماري للمقترح الخارجي (`Offline-First Architecture Fit Review — Mission 04`)

- **النوع والحالة:** دراسة فحص توافق معمارية مستقلة (`Review Draft — NEEDS FURTHER DESIGN`).
- **المرجعيات المفحوصة:** الكود الفعلي في المستودع (`/src/*`, `/index.html`, `/package.json`, `/vite.config.ts`, `/integration-hardening-poc/*`) مع الوثائق المرجعية (`ADR-001.md`, `ADR-002.md`, `ADR-003.md`, `PROJECT_BASELINE.md`, `WBS-DRAFT.md`).
- **الحكم:** **`NEEDS FURTHER DESIGN`** *(بُنيت على أساسها لاحقاً مسودة البروتوكول التفصيلية في `docs/architecture/B3_OFFLINE_SYNC_PROTOCOL.md`)*.

---

## 1. الواقع الفعلي للكود في المستودع (`Codebase Reality Check`)

1. الواجهة في `/src/*` تعمل كلياً محلياً بـ `React 19 + Vite 8 + TypeScript 7` وتخزن طلاباً مسطحين في `window.localStorage` (`school_mini_students_v1`) دون خادم أو تعدد مدارس.
2. لا توجد أي حزمة `Dexie` أو `IndexedDB`، ولا يوجد `Service Worker` أو `manifest` (`PWA`)، وتوجد رابطة خطوط خارجية (`Google Fonts`) في `index.html` تعيق التشغيل المقطوع.
3. ملفات `integration-hardening-poc/*` مصنفة `Legacy / Superseded` (`0%` رصيد إنتاجي) لاعتمادها `public` و`Custom GUC` و`DML` مباشر؛ ولم يُنفذ من `ADR-001` و`ADR-002` أي هجرة إنتاجية بعد.

---

## 2. الفجوات والتناقضات المرصودة في المقترح الخام (`Dexie + Local Outbox + Change Feed`)

| الرمز | التصنيف | الشدة | الخلاصة والتوجيه التصميمي |
| :--- | :--- | :---: | :--- |
| **OFF-01** | `Contradiction` | **Critical** | **حظر `REPEATABLE READ` في `Bootstrap` (`ADR-002` Sec 3.3):** ترفض `sec.ctx_bind` أي مستوى عزل غير `READ COMMITTED` (`Fail-Closed`)؛ العزل يحتم نمط `Anchor-Before-Scan + Catch-up Pull + row_version`. |
| **OFF-02** | `Contradiction` | **High** | **حضور المعلم لليوم الواحد (`sec.baghdad_today()` في `ADR-002`) و`Grace Boundary` (`ADR-003`):** أوامر `Outbox` المتأخرة لا تتجاوز ساعة الخادم أو انتهاء السماح وتستوجب سياسة حجر ومراجعة إدارية أو قرار CTO. |
| **OFF-03** | `Design Gap` | **Critical** | **غياب `PWA App Shell` وعزل `IndexedDB` على الأجهزة المشتركة:** يلزم `Service Worker` لإقلاع الواجهة محلياً وعزل/تشفير التخزين المحلي وحفظ `Outbox` دون فقد صامت. |
| **OFF-04** | `Design Gap` | **Critical** | **ارتباط المؤشر بـ `Epoch` و`PITR` وموثوقيته:** يلزم ربط المؤشر بالجيل (`epoch`, `timeline_gen`) عبر رموز مشفرة (`AEAD`) وعزل `Outbox` القديم عند اختلاف `Epoch`. |
| **OFF-05** | `Design Error` *(عند التبسيط)* | **High** | **خطر المؤشر بـ `updated_at` أو عداد قفل مركزي أو `LWW`:** يسقط الالتزامات المتأخرة أو يخنق ذروة الصباح أو يرجع بيانات أحدث لنسخة أقدم؛ عُولج تصميمياً كمقترح (`Proposed`) في `B3_OFFLINE_SYNC_PROTOCOL.md` بـ `xid8 + pg_snapshot_xmin + row_version` (بانتظار الحسم والاختبار). |
| **OFF-06** | `Design Gap` | **High** | **نطاق المعلم المتغير زمنياً (`teacher_section_assignments` والبديل):** يتطلب `FORCE RLS` + `live_effective_scope_digest` + `Scope Hydration` + `Orphan Student GC`. |
| **OFF-07** | `Improvement` | **Medium** | **تنسيق التبويبات المتعددة وسلاسل الأوامر:** استخدام `navigator.locks` و`BroadcastChannel` وإيقاف السلسلة عند فشل الأمر الأب في `Outbox`. |
