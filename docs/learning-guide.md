# دليل تعليمي: نظام إدارة الجيم (Gym Management System)

> **لمن هذا الدليل؟** لمطوّر يريد أن يفهم المشروع من الداخل: كيف يعمل، ولماذا بُني بهذه الطريقة، وما الأسئلة التي قد تُطرح عليه في مقابلة تقنية عنه.
> اللغة عربية بسيطة، والمصطلحات التقنية تبقى بالإنجليزية كما هي في الكود.
>
> **حالة الكود الموصوفة:** شجرة العمل (working tree) على الفرع `feat/phase-3-staff-class-ops` بتاريخ 2026-12-12.
> الأرقام الخاصة بعدد الاختبارات منقولة من [docs/handoff.md](handoff.md)، ولم يُعَد تشغيل الاختبارات أثناء كتابة هذا الدليل.

---

## فهرس المحتويات

1. [حالة التنفيذ: ما المُنجَز وما المُخطَّط](#1-حالة-التنفيذ-ما-المنجز-وما-المخطط)
2. [هدف المشروع والميزات التجارية](#2-هدف-المشروع-والميزات-التجارية)
3. [المعمارية وبنية المجلدات](#3-المعمارية-وبنية-المجلدات)
4. [التقنيات المستخدمة ولماذا](#4-التقنيات-المستخدمة-ولماذا)
5. [قاعدة البيانات والعلاقات](#5-قاعدة-البيانات-والعلاقات)
6. [المصادقة والصلاحيات والجلسات](#6-المصادقة-والصلاحيات-والجلسات)
7. [Server Actions و Route Handlers ودورة حياة الطلب](#7-server-actions-و-route-handlers-ودورة-حياة-الطلب)
8. [منطق الأعمال: العضويات والحجوزات والحضور وتسجيل الدخول للجيم](#8-منطق-الأعمال)
9. [Transactions و Concurrency و Row-Level Locking و Idempotency](#9-transactions-و-concurrency-و-row-level-locking-و-idempotency)
10. [ضوابط الأمان وسجل التدقيق (Audit Log)](#10-ضوابط-الأمان-وسجل-التدقيق)
11. [الاختبارات: Unit و Integration و Concurrency](#11-الاختبارات)
12. [Docker و Redis و PostgreSQL و CI/CD](#12-docker-و-redis-و-postgresql-و-cicd)
13. [قرارات التصميم والمقايضات والقيود المعروفة](#13-قرارات-التصميم-والمقايضات-والقيود-المعروفة)
14. [أسئلة مقابلات تقنية مع إجاباتها](#14-أسئلة-مقابلات-تقنية-مع-إجاباتها)
15. [ملحق: مقارنة سريعة مع ASP.NET Core](#15-ملحق-مقارنة-سريعة-مع-aspnet-core)

---

## 1. حالة التنفيذ: ما المنجز وما المخطط

المشروع بُني على مراحل (Phases)، وكل مرحلة على فرع مستقل. من المهم أن تعرف أين تقف كل ميزة قبل أن تتحدث عنها:

| الرمز | المعنى |
|---|---|
| ✅ | مُنفَّذ ومدموج في `main` (عبر Pull Request) |
| 🟡 | مُنفَّذ ومُختبَر في شجرة العمل على `feat/phase-3-staff-class-ops`، **لكنه غير مُلتزَم (uncommitted)** وغير مدموج |
| 🔜 | مُخطَّط له (Phase 4) أو مذكور كـ TODO، **غير موجود في الكود** |

| المرحلة | المحتوى | الحالة |
|---|---|---|
| Setup | pnpm، Docker Compose، Drizzle، ioredis، Zod env، Vitest، CI | ✅ |
| Phase 1 | المخطط الأساسي (users, memberships, gym_classes, bookings)، Argon2id، جلسات Redis، RBAC، منع IDOR، REST API | ✅ (PR #1) |
| Phase 2 | حجز متزامن آمن (row locks)، Idempotency keys، Rate limit، واجهة `/schedule` و `/bookings`، Security headers، Job لتنظيف المفاتيح | ✅ (PR #2) |
| Phase 3.0 | متابعات أمنية: Device cookie، `TRUSTED_PROXY_HOPS`، سباق تسجيل الدخول، Step-up لتغيير دور admin | ✅ (PR #3) |
| Phase 3a | دور `staff`، دليل الأعضاء، كلمات مرور مؤقتة، كتالوج الخطط، دورة حياة العضوية (بيع/تجديد/إيقاف/استئناف/إلغاء)، Audit log، `/account` | 🟡 |
| Phase 3b | تعديل/إلغاء الحصص، الحصص الأسبوعية المتكررة، واجهة المدرّب والحضور، Check-in عند المكتب، لوحة `/staff` | 🟡 |
| Phase 3 review fixes | `server/auth/revoke.ts`، migration `0004_integrity_checks`، حماية الحضور المسجّل، صفحات `error.tsx` | 🟡 |
| Phase 4 | الدفع (Payments)، قوائم الانتظار (Waitlists)، الإشعارات (Notifications)، منطقة زمنية قابلة للضبط | 🔜 |

> **ملاحظة مهمة:** قاعدة بيانات التطوير المحلية حسب `handoff.md` ما زالت عند migration `0001`، لذلك يجب تشغيل `pnpm db:migrate` قبل تجربة ميزات Phase 3.

---

## 2. هدف المشروع والميزات التجارية

### الفكرة باختصار

نظام لإدارة نادٍ رياضي (Gym) فيه أربعة أنواع من المستخدمين:

| الدور (Role) | من هو؟ | ماذا يفعل؟ |
|---|---|---|
| `member` | العضو | يتصفح جدول الحصص، يحجز ويلغي، يرى عضويته |
| `coach` | المدرّب | يرى حصصه وقائمة المسجلين (roster)، يسجّل الحضور |
| `staff` | موظف الاستقبال (Front desk) | ينشئ حسابات الأعضاء، يبيع/يجدد/يوقف العضويات، يسجّل دخول الأعضاء للجيم |
| `admin` | المدير | كل صلاحيات `staff` + إدارة الحصص والخطط والأدوار وسجل التدقيق |

### الميزات حسب الدور

**العضو (Member)** — ✅ مدموج:
- `/schedule`: جدول 7 أيام مع فلترة حسب نوع الحصة (`strength`, `hiit`, `yoga`, `cycle`) وعدّاد المقاعد.
- حجز حصة بنقرة واحدة، مع ضمان عدم الحجز المزدوج حتى لو ضغط مرتين أو انقطع الاتصال.
- `/bookings`: الحجوزات القادمة والسابقة مع إمكانية الإلغاء.
- `/classes/[id]`: تفاصيل الحصة.

**العضو (Member)** — 🟡 في شجرة العمل:
- `/account` و `/account/password`: الملف الشخصي وتغيير كلمة المرور.
- رسائل توضح سبب إلغاء الحجز (ألغاه العضو، الجيم ألغى الحصة، العضوية أُوقفت...).

**موظف الاستقبال (Staff)** — 🟡:
- `/staff`: لوحة ملخص (أعضاء نشطون، check-ins اليوم، حصص اليوم، عضويات تنتهي قريباً).
- `/staff/members`: بحث بالاسم/البريد/الهاتف مع keyset pagination.
- إنشاء حساب بكلمة مرور مؤقتة تُعرض **مرة واحدة فقط** (16 حرفاً، صالحة 72 ساعة، ويجب تغييرها عند أول دخول).
- بيع عضوية من خطة، تجديدها، إيقافها مؤقتاً (Pause) مع تحرير الحجوزات المستقبلية، استئنافها، إلغاؤها.
- `/staff/check-in`: حقل واحد + Enter لتسجيل دخول العضو للجيم، مع أسباب رفض واضحة (العضوية منتهية، موقوفة...).

**المدرّب (Coach)** — 🟡:
- `/coach`: حصصه من اليوم حتى 7 أيام قادمة، وتسجيل `Attended` / `No-show` (من 15 دقيقة قبل البداية حتى 24 ساعة بعد النهاية).

**المدير (Admin)** — جزئياً ✅ وجزئياً 🟡:
- ✅ REST: إنشاء حصة `POST /api/classes`، تغيير دور مستخدم `PATCH /api/admin/users/:id/role`.
- 🟡 `/staff/classes`: إنشاء حصة أو سلسلة أسبوعية (2–12 أسبوع)، تعديل، إلغاء مع سبب.
- 🟡 `/staff/plans`: إدارة خطط العضوية (أرشفة بدل الحذف).
- 🟡 `/staff/audit`: سجل التدقيق الكامل مع فلترة.
- 🟡 تعطيل/إعادة تفعيل الحسابات.

**غير موجود (🔜):** لا يوجد دفع إلكتروني (البيع يسجّل السعر فقط)، لا قائمة انتظار عند امتلاء الحصة، لا إشعارات بريد/SMS، لا استعادة كلمة مرور عبر البريد.

---

## 3. المعمارية وبنية المجلدات

### الصورة الكبيرة

المشروع تطبيق **Next.js واحد (monolith)** يحتوي الواجهة والخادم معاً. لا يوجد backend منفصل. الخادم يتحدث مع PostgreSQL (البيانات الدائمة) و Redis (الجلسات وحدود المعدّل والأقفال الموزعة).

```mermaid
flowchart TB
    subgraph Browser["المتصفح"]
        CC["Client Components<br/>BookButton, CheckInDesk, AttendanceToggle"]
    end

    subgraph Next["Next.js 16 Server (Node.js)"]
        direction TB
        RSC["Server Components (pages)<br/>requirePageUser / requirePageRole"]
        SA["Server Actions<br/>app/**/actions.ts"]
        RH["Route Handlers<br/>app/api/**/route.ts"]

        subgraph Boundary["طبقة الحدود (Boundary)"]
            B1["route() — server/http.ts"]
            B2["runBookingMutation — app/(member)/actions.ts"]
            B3["runStaffAction — server/ops-boundary.ts"]
        end

        subgraph Core["المنطق الأساسي"]
            AUTH["server/auth/*<br/>sessions, RBAC, rate limit"]
            DATA["server/data/*<br/>queries + business rules + transactions"]
        end

        JOBS["instrumentation.ts → server/jobs/*<br/>Background jobs (setInterval)"]
    end

    PG[("PostgreSQL 17<br/>البيانات الدائمة")]
    RD[("Redis 7<br/>sessions, rate limits, job locks")]

    CC -- "استدعاء Server Action" --> SA
    CC -- "fetch JSON" --> RH
    Browser -- "GET page" --> RSC
    SA --> B2 & B3
    RH --> B1
    B1 & B2 & B3 --> AUTH
    B1 & B2 & B3 --> DATA
    RSC --> AUTH & DATA
    DATA --> PG
    AUTH --> RD
    AUTH --> PG
    JOBS --> DATA
    JOBS --> RD
```

### القاعدة الذهبية للطبقات

1. **الواجهة (UI)** لا تقرر الصلاحيات أبداً؛ إخفاء زر ليس أماناً.
2. **الحدود (Boundary)** تفعل ثلاثة أشياء: تتحقق من المستخدم (`requireUser`/`requireRole`)، تطبّق Rate limit، وتحوّل الأخطاء إلى نتيجة آمنة للعميل.
3. **طبقة البيانات (`server/data/`)** تعيد فحص الصلاحية الدقيقة (`assertCanAny`)، تتحقق من المدخلات بـ Zod، وتقيّد كل استعلام بالمالك. **المستخدم القادم من الجلسة هو دائماً أول معامل**، ولا يُقبل `userId` من العميل أبداً.

هذا يشبه في ASP.NET Core: Controller رفيع + Service layer يحتوي المنطق + Repository/DbContext، لكن هنا الـ Service والـ Repository مدموجان في ملفات `server/data/*`.

### بنية المجلدات

```
my-app/
├── app/                      ← Next.js App Router: الصفحات و Server Actions و Route Handlers
│   ├── (member)/             ← Route group للعضو: schedule, bookings, classes/[id] + actions.ts
│   ├── (staff)/staff/        ← 🟡 الاستقبال والمدير: members, plans, classes, check-in, audit + actions.ts
│   ├── (coach)/coach/        ← 🟡 واجهة المدرب + actions.ts
│   ├── account/              ← 🟡 الحساب وتغيير كلمة المرور
│   ├── login/                ← صفحة الدخول + loginAction
│   └── api/                  ← REST Route Handlers (12 endpoint)
├── components/               ← React components (client و server)
│   ├── booking/  schedule/   ← واجهة العضو
│   ├── staff/  coach/        ← 🟡 واجهة الموظفين
│   └── account/
├── server/                   ← كود الخادم فقط (import "server-only")
│   ├── auth/                 ← الجلسات، كلمات المرور، الصلاحيات، rate limit، device cookie، revoke
│   ├── data/                 ← الوصول للبيانات + منطق الأعمال + المعاملات
│   ├── jobs/                 ← مهام الخلفية (purge, membership maintenance)
│   ├── http.ts               ← route() wrapper، CSRF، clientIp
│   ├── validation.ts         ← كل مخططات Zod للمدخلات
│   ├── errors.ts             ← AppError، safeErrorSummary
│   ├── rate-limit.ts         ← Redis fixed-window limiter
│   ├── concurrency.ts        ← semaphore داخل العملية
│   └── redis.ts              ← اتصال Redis + redisKey()
├── lib/                      ← وحدات "pure" مشتركة بين الخادم والعميل (أنواع النتائج، الوقت، الرسائل)
├── db/
│   ├── schema/               ← تعريف الجداول بـ Drizzle
│   ├── client.ts  index.ts   ← إنشاء الاتصال (pool)
│   └── seed.ts               ← بيانات تجريبية للتطوير
├── drizzle/                  ← ملفات migration المولّدة (SQL)
├── test/                     ← إعداد الاختبارات + integration tests
├── env.schema.ts  env.ts     ← التحقق من متغيرات البيئة
├── instrumentation.ts        ← يشغّل jobs عند بدء الخادم
├── security-headers.ts       ← CSP و HSTS وغيرها
├── docker-compose.yml        ← Postgres + Postgres-test + Redis محلياً
└── .github/workflows/ci.yml  ← CI على GitHub Actions
```

**لماذا `lib/` منفصل عن `server/`؟** لأن ملفات `lib/` "pure" (لا تستورد قاعدة بيانات ولا أسرار)، فيمكن استخدامها في Client Components. مثلاً [lib/booking-result.ts](../lib/booking-result.ts) يُعرّف نوع النتيجة الذي يرجعه الخادم ويقرؤه الزر في المتصفح.

**لماذا Route groups بأقواس `(member)`؟** الأقواس لا تظهر في الـ URL؛ هي فقط لتجميع صفحات تتشارك `layout.tsx`. فـ `app/(member)/schedule/page.tsx` يُخدَم على `/schedule`.

---

## 4. التقنيات المستخدمة ولماذا

| التقنية | الإصدار | لماذا اختيرت؟ | المقابل في ASP.NET Core |
|---|---|---|---|
| **Next.js (App Router)** | 16.5 | واجهة + خادم في مشروع واحد؛ Server Components تقرأ البيانات مباشرة بدون API؛ Server Actions بدل كتابة REST لكل نموذج | ASP.NET Core MVC / Razor Pages |
| **React** | 19.3 | `useTransition` و `useOptimistic` لواجهة سريعة الاستجابة | Blazor |
| **TypeScript (strict)** | 5 | أنواع ثابتة من قاعدة البيانات حتى الواجهة | C# |
| **PostgreSQL** | 17 | معاملات ACID، `SELECT ... FOR UPDATE`، partial unique indexes، CHECK constraints | SQL Server / Npgsql |
| **Drizzle ORM** | 0.45 | Query builder قريب من SQL، أنواع مستنتجة من المخطط، يدعم `.for("update")` و `onConflictDoNothing` | EF Core (لكن Drizzle أقرب لـ Dapper + LINQ) |
| **drizzle-kit** | 0.31 | توليد migrations من المخطط | `dotnet ef migrations add` |
| **postgres (postgres.js)** | 4.3 | Driver سريع مع connection pool | Npgsql |
| **Redis (ioredis)** | 7 / 6.1 | جلسات بانتهاء صلاحية تلقائي (TTL)، عدّادات ذرّية للـ rate limit، أقفال موزّعة للـ jobs | `IDistributedCache` + StackExchange.Redis |
| **Zod** | 4 | التحقق من كل مدخل خارجي مع استنتاج الأنواع | FluentValidation / DataAnnotations |
| **@node-rs/argon2** | 2.2 | Argon2id لتجزئة كلمات المرور (مُوصى به من OWASP) | `PasswordHasher` في Identity (PBKDF2) |
| **Tailwind CSS** | 4.3 | تنسيق سريع بدون ملفات CSS كبيرة | — |
| **Vitest** | 5 | Unit + UI (jsdom) + Integration في إعداد واحد | xUnit / NUnit |
| **Testing Library** | 16 | اختبار المكونات كما يراها المستخدم | bUnit |
| **pnpm** | 12.29 | أسرع، و lockfile صارم، والإصدار مثبّت في `packageManager` | NuGet |
| **Docker Compose** | — | تشغيل Postgres و Redis محلياً بأمر واحد | نفس الشيء |
| **GitHub Actions** | — | CI على كل Pull Request إلى `main` | Azure DevOps Pipelines |

### ملاحظة عن Next.js 16

ملف [CLAUDE.md](../CLAUDE.md) يذكر أن `middleware.ts` أصبح اسمه `proxy.ts` في Next 16. **المشروع حالياً لا يحتوي `proxy.ts` إطلاقاً**؛ كل فحوصات الأمان تتم داخل كل صفحة و Server Action و Route Handler. هذا مقصود: القاعدة في المشروع تقول إن `proxy.ts` وحده ليس كافياً للتفويض.

كذلك المشروع يفعّل `cacheComponents: true` (انظر [next.config.ts](../next.config.ts))، أي Partial Prerendering: الصفحة لها "قشرة" ثابتة، والأجزاء الديناميكية (التي تقرأ الجلسة) تُلَف بـ `<Suspense>`. لهذا ترى في [app/(member)/schedule/page.tsx](../app/%28member%29/schedule/page.tsx) أن المحتوى داخل `<Suspense fallback={<ScheduleSkeleton />}>`.

---

## 5. قاعدة البيانات والعلاقات

### الجداول

كل التعريفات في [db/schema/](../db/schema/). كل المفاتيح الأساسية `uuid`، وكل الأوقات `timestamptz` (انظر [db/schema/columns.ts](../db/schema/columns.ts)).

| الجدول | الغرض | أُضيف في |
|---|---|---|
| `users` | كل المستخدمين بكل الأدوار | 0000 (✅)، أعمدة `phone`, `deactivated_at`, `must_change_password` في 0002 (🟡) |
| `memberships` | عضوية مستخدم (فترة زمنية + حالة) | 0000 (✅)، أعمدة الإيقاف والسعر في 0002 (🟡) |
| `gym_classes` | الحصص | 0000 (✅)، `type`, `room` في 0001 (✅)، الإلغاء والسلسلة في 0003 (🟡) |
| `bookings` | حجز عضو لحصة | 0000 (✅)، `cancellation_source` 0002 و `attendance` 0003 (🟡) |
| `idempotency_keys` | مفاتيح منع التكرار والردود المحفوظة | 0001 (✅) |
| `membership_plans` | كتالوج الخطط | 0002 (🟡) |
| `audit_events` | سجل التدقيق | 0002 (🟡) |
| `check_ins` | دخول العضو للجيم | 0003 (🟡) |

### مخطط العلاقات (ERD)

```mermaid
erDiagram
    users ||--o{ memberships : "has (user_id, cascade)"
    users ||--o{ bookings : "books (user_id, cascade)"
    users ||--o{ gym_classes : "coaches (coach_id, restrict)"
    users ||--o{ idempotency_keys : "owns (cascade)"
    users ||--o{ check_ins : "checks in (user_id, cascade)"
    users |o--o{ check_ins : "desk (checked_in_by, set null)"
    users |o--o{ audit_events : "actor (actor_id, set null)"
    users |o--o{ memberships : "sold_by (set null)"
    users |o--o{ bookings : "attendance_marked_by (set null)"
    gym_classes ||--o{ bookings : "has (class_id, cascade)"
    membership_plans |o--o{ memberships : "plan_id (restrict)"

    users {
        uuid id PK
        text email "unique on lower(email)"
        text password_hash "Argon2id"
        text name
        user_role role "member|coach|staff|admin"
        text phone "E.164, optional"
        timestamptz deactivated_at
        boolean must_change_password
        timestamptz password_expires_at
    }
    memberships {
        uuid id PK
        uuid user_id FK
        text plan "name snapshot"
        membership_status status "active|paused|expired|cancelled"
        timestamptz starts_at
        timestamptz ends_at
        uuid plan_id FK
        int price_cents "price snapshot"
        timestamptz paused_at
        timestamptz resume_on
        timestamptz cancelled_at
        uuid sold_by FK
    }
    membership_plans {
        uuid id PK
        text code "unique, a-z0-9-"
        text name
        int duration_days "1..730"
        int price_cents
        char currency "USD default"
        boolean is_active "archive, never delete"
    }
    gym_classes {
        uuid id PK
        text title
        class_type type
        text room
        uuid coach_id FK
        timestamptz starts_at
        timestamptz ends_at
        int capacity "> 0"
        timestamptz cancelled_at
        text cancel_reason "max 200 chars"
        uuid series_id "weekly series"
    }
    bookings {
        uuid id PK
        uuid user_id FK
        uuid class_id FK
        booking_status status "booked|cancelled"
        timestamptz cancelled_at
        booking_cancellation_source cancellation_source
        attendance_status attendance "attended|no_show"
        timestamptz attendance_marked_at
        uuid attendance_marked_by FK
    }
    idempotency_keys {
        uuid id PK
        uuid user_id FK
        uuid key
        text scope "booking.create ..."
        text request_hash "sha256"
        int response_status
        jsonb response_body
    }
    audit_events {
        uuid id PK
        uuid actor_id FK
        text action "membership.sold ..."
        text target_type "user|plan|class|booking"
        uuid target_id "polymorphic, no FK"
        jsonb metadata "allowlisted"
    }
    check_ins {
        uuid id PK
        uuid user_id FK
        timestamptz checked_in_at
        uuid checked_in_by FK
    }
```

### قواعد سلامة البيانات داخل قاعدة البيانات نفسها

الفكرة هنا: **لا نثق بالتطبيق وحده**. حتى لو وُجد خطأ برمجي، قاعدة البيانات ترفض البيانات غير المنطقية. هذه أهم القيود:

**1. Partial unique index: حجز واحد نشط لكل عضو في كل حصة**

```ts
// db/schema/bookings.ts
uniqueIndex("bookings_user_class_booked_uniq").on(t.userId, t.classId).where(sql`${t.status} = 'booked'`),
```

لماذا "partial"؟ لأن العضو قد يحجز ثم يلغي ثم يحجز مجدداً. الصفوف الملغاة (`cancelled`) لا تدخل في الفهرس، فيمكن أن يوجد عدة صفوف ملغاة وصف واحد فقط `booked`.

**2. عضوية "حالية" واحدة فقط لكل مستخدم**

```ts
// db/schema/memberships.ts
uniqueIndex("memberships_one_current_per_user_uniq")
  .on(t.userId)
  .where(sql`${t.status} IN ('active', 'paused')`),
```

**3. CHECK constraints تربط الحقول بالحالة** (أغلبها من migration `0004_integrity_checks` 🟡):

```ts
// bookings: cancelled_at موجود إذا وفقط إذا كانت الحالة cancelled
check("bookings_cancelled_at_matches_status", sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)`),
// memberships: paused_at موجود إذا وفقط إذا كانت الحالة paused
check("memberships_paused_at_matches_status", sql`(${t.status} = 'paused') = (${t.pausedAt} IS NOT NULL)`),
// memberships: الخطة والسعر معاً أو لا شيء
check("memberships_plan_and_price_together", sql`(${t.planId} IS NULL) = (${t.priceCents} IS NULL)`),
// users: كلمة مرور مؤقتة يجب أن يكون لها تاريخ انتهاء
check("users_temporary_password_has_expiry", sql`${t.mustChangePassword} = (${t.passwordExpiresAt} IS NOT NULL)`),
```

لاحظ الحيلة `(A) = (B)` في SQL: تعني "A صحيح إذا وفقط إذا B صحيح" (biconditional).

**4. Expression index للبريد بدون حساسية لحالة الأحرف**

```ts
uniqueIndex("users_email_lower_uniq").on(sql`lower(${t.email})`),
```

فلا يمكن تسجيل `Alice@x.com` و `alice@x.com` كحسابين.

**5. سياسات الحذف (`onDelete`) مختارة بعناية**

| العلاقة | السياسة | السبب |
|---|---|---|
| `gym_classes.coach_id` | `restrict` | لا يمكن حذف مدرب لديه حصص |
| `memberships.plan_id` | `restrict` | الخطط لا تُحذف، تُؤرشف (`is_active = false`) |
| `bookings.user_id` | `cascade` | حذف المستخدم يحذف حجوزاته |
| `audit_events.actor_id` | `set null` | السجل يبقى حتى لو حُذف الفاعل |

### الـ Snapshot: لماذا نخزن اسم الخطة وسعرها في `memberships`؟

عند بيع عضوية، يُنسخ `plan` (الاسم) و `price_cents` من الخطة. لو عدّل المدير سعر الخطة لاحقاً، العضويات المباعة سابقاً لا تتغير. هذا نمط شائع في أنظمة الطلبات (Order line snapshot).

### Migrations

الملفات في [drizzle/](../drizzle/) مولّدة بالأمر `pnpm db:generate` ولا تُعدَّل يدوياً. القاعدة في المشروع: **لا تعدّل migration طُبّق سابقاً؛ أنشئ واحداً جديداً.**

| الملف | المحتوى | الحالة |
|---|---|---|
| `0000_core_schema.sql` | الجداول الأربعة الأساسية | ✅ |
| `0001_booking_idempotency.sql` | `idempotency_keys`، نوع الحصة والقاعة | ✅ |
| `0002_staff_memberships.sql` | دور staff، الخطط، audit، أعمدة العضوية | 🟡 |
| `0003_class_ops_attendance.sql` | check_ins، الحضور، إلغاء الحصص والسلاسل | 🟡 |
| `0004_integrity_checks.sql` | CHECK constraints إضافية | 🟡 (ملف untracked) |

---

## 6. المصادقة والصلاحيات والجلسات

### 6.1 لماذا جلسات في Redis وليس JWT؟

المشروع يستخدم **opaque session token** (رمز عشوائي لا يحمل معلومات) بدل JWT. السبب الأساسي: **الإبطال الفوري (Revocation)**. عند تغيير كلمة المرور أو الدور، نحذف الجلسات من Redis فتتوقف فوراً. مع JWT ستبقى صالحة حتى انتهاء صلاحيتها.

### 6.2 شكل الجلسة

- **الكوكي:** `__Host-session` يحمل رمزاً عشوائياً من 32 بايت (base64url = 43 حرفاً).
- **في Redis:** نخزن `sha256(token)` فقط وليس الرمز نفسه. لو تسرّبت نسخة من Redis، لا يمكن استخدام المفاتيح كجلسات.

```ts
// server/auth/tokens.ts
export function generateSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}
/** Only this hash is stored server-side; the raw token lives only in the cookie. */
export function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
```

مفاتيح Redis المستخدمة:

| المفتاح | المحتوى | TTL |
|---|---|---|
| `app:session:<sha256>` | `{ userId, role, createdAt, mustChangePassword?, expiresAt? }` | 7 أيام منزلقة (sliding) |
| `app:user-sessions:<userId>` | Set بكل جلسات المستخدم (لإبطالها كلها) | 30 يوماً |
| `app:login-device:<sha256>` | Device cookie | 90 يوماً |
| `app:ratelimit-*:<id>` | عدّادات | حسب النافذة |

**مدتان للجلسة** ([server/auth/cookie.ts](../server/auth/cookie.ts)):
- **Idle TTL = 7 أيام:** تتجدد مع كل طلب (`redis.expire` في `readSession`).
- **Absolute max = 30 يوماً:** حتى لو استخدمتها يومياً، تنتهي بعد 30 يوماً من إنشائها.

**خصائص الكوكي:**

```ts
export const sessionCookieOptions = {
  httpOnly: true,   // JavaScript لا يستطيع قراءتها (حماية من XSS)
  secure: true,     // HTTPS فقط
  sameSite: "lax",  // لا تُرسل مع POST قادم من موقع آخر
  path: "/",
} as const;
```

البادئة `__Host-` تجبر المتصفح على قبول الكوكي فقط إذا كانت `Secure` و `Path=/` وبدون `Domain`، فلا يمكن لنطاق فرعي أن يكتب فوقها.

### 6.3 تدفق تسجيل الدخول

الكود في [server/auth/service.ts:42](../server/auth/service.ts#L42).

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as loginAction / POST /api/auth/login
    participant L as login() service
    participant R as Redis
    participant P as PostgreSQL

    B->>A: email + password (+ __Host-device cookie)
    A->>L: login(input, clientIp, deviceToken)
    L->>L: loginSchema.parse (Zod strict)
    L->>R: isTrustedDevice? (device token → email hash)
    L->>R: INCR ratelimit IP+email (5/15min) و email (20/15min)
    alt تجاوز الحد
        L-->>A: 429 too_many_attempts + Retry-After
    end
    L->>P: SELECT user WHERE lower(email)=...
    L->>L: verifyPassword (Argon2) — حتى لو المستخدم غير موجود (dummy hash)
    alt خطأ أو حساب معطّل أو كلمة مؤقتة منتهية
        L-->>A: 401 invalid_credentials (رسالة واحدة لكل الحالات)
    end
    L->>R: DEL ratelimit IP+email
    L->>R: SET app:session:<hash> + SADD app:user-sessions:<id>
    L->>P: إعادة قراءة role/password_hash (كشف السباق)
    alt تغيّر شيء أثناء الدخول
        L->>R: deleteSession
        L-->>A: 401
    end
    L->>R: issueDeviceToken (تدوير)
    L-->>A: { token, user, deviceToken }
    A->>R: logout(الجلسة القديمة لهذا المتصفح)
    A-->>B: Set-Cookie __Host-session + __Host-device
```

**نقاط تستحق الشرح:**

1. **منع تعداد المستخدمين بالتوقيت (Timing-based user enumeration):** لو كان البريد غير موجود، الكود ما زال يشغّل Argon2 على "dummy hash"، فيستغرق نفس الوقت تقريباً:
   ```ts
   // Always run one Argon2 verification so unknown emails and wrong passwords take the same time.
   const valid = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), password);
   if (!user || !valid) throw invalidCredentials();
   ```

2. **Session fixation:** كل دخول ينشئ رمزاً جديداً، والجلسة القديمة في المتصفح تُحذف.

3. **سباق تسجيل الدخول (Login race)** ✅ (Phase 3.0): تخيّل أن المدير غيّر دور المستخدم بين قراءة بياناته وإنشاء الجلسة. الحل: بعد إنشاء الجلسة، نعيد قراءة الحقول الحساسة؛ إن تغيّرت نحذف الجلسة الجديدة. ولأن الجلسة أُضيفت للـ Set قبل إعادة القراءة، فأي "revoke-all" لاحق سيجدها ويحذفها.

### 6.4 Rate limiting لتسجيل الدخول و Device cookie

في [server/auth/rate-limit.ts](../server/auth/rate-limit.ts) حدّان:

| المفتاح | الحد | يحمي من |
|---|---|---|
| IP + email | 5 محاولات / 15 دقيقة | مهاجم واحد يجرّب كلمات مرور |
| email فقط | 20 محاولة / 15 دقيقة | مهاجم يغيّر IP في كل محاولة |

**المشكلة:** الحد الثاني يسمح لمهاجم بقفل حساب الضحية 15 دقيقة (Account lockout DoS).
**الحل ✅ (Phase 3.0):** Device cookie حسب توصية OWASP ([server/auth/device.ts](../server/auth/device.ts)). المتصفح الذي سجّل الدخول لهذا الحساب سابقاً يُعفى من حد البريد (لكن ليس من حد IP+email)، فالمستخدم الحقيقي يستطيع الدخول حتى لو ملأ المهاجم العدّاد.

```ts
const [pairAttempts, accountAttempts] = await Promise.all([hit(pairKey), trustedDevice ? 0 : hit(accountKey)]);
```

**IP العميل خلف Proxy:** دالة `clientIp` في [server/http.ts:76](../server/http.ts#L76) تأخذ العنصر رقم N من **اليمين** في `X-Forwarded-For` حسب `TRUSTED_PROXY_HOPS`. العناصر على اليسار يكتبها العميل نفسه ويمكن تزويرها.

### 6.5 التفويض (Authorization): RBAC بخريطة صلاحيات

ملف واحد هو "مصدر الحقيقة": [server/auth/permissions.ts](../server/auth/permissions.ts).

```ts
export const PERMISSIONS = {
  member: ["schedule:read:own", "booking:read:own", "booking:create:own", "booking:cancel:own",
           "membership:read:own", "account:password:own"],
  coach:  ["schedule:read:own", "roster:read:own", "attendance:mark:own", "account:password:own"],
  staff:  STAFF, // member:read:any, membership:manage, checkin:create, ...
  admin:  [...STAFF, "booking:read:any", "booking:cancel:any", "class:manage", "audit:read", ...],
} as const satisfies Record<Role, readonly string[]>;
```

**قواعد التسمية:** `:own` = صفوفك فقط، `:any` = صفوف الآخرين. صلاحيات المدير مكتوبة **صراحة** وليست "admin يستطيع كل شيء".

**التفويض يحدث على مستويين:**

```mermaid
flowchart LR
    A["طلب"] --> B{"requireUser / requireRole<br/>(الحدود)"}
    B -- "لا جلسة" --> E401["401"]
    B -- "دور غير مسموح" --> E403["403"]
    B -- "كلمة مؤقتة" --> E403b["403 password_change_required"]
    B --> C{"assertCanAny(role, permission)<br/>(طبقة البيانات)"}
    C -- "لا" --> E403c["403"]
    C --> D{"WHERE id = ? AND owner = user.id"}
    D -- "لا صف" --> E404["404 (وليس 403)"]
    D --> OK["200"]
```

### 6.6 منع IDOR

**IDOR (Insecure Direct Object Reference):** أن يغيّر المستخدم الـ ID في الرابط فيرى بيانات غيره. الحل: كل استعلام مقيّد بالمالك داخل `WHERE` نفسه.

```ts
// server/data/bookings.ts
function bookingScope(user: SessionUser, id: string, anyPermission: "booking:read:any" | "booking:cancel:any"): SQL {
  return can(user.role, anyPermission)
    ? eq(bookings.id, id)
    : (and(eq(bookings.id, id), eq(bookings.userId, user.id)) as SQL);
}
```

**لماذا 404 وليس 403؟** لأن 403 تعني "هذا الحجز موجود لكنه ليس لك"، وهذه معلومة تُسرّب. مع 404 لا يعرف المهاجم إن كان المعرّف موجوداً أصلاً. ولنفس السبب، الـ ID غير الصالح (ليس UUID) يرجع 404 وليس 400:

```ts
// server/validation.ts
export function parseIdOr404(value: unknown): string {
  const result = idSchema.safeParse(value);
  if (!result.success) throw notFound();
  return result.data;
}
```

**الموظفون** 🟡 لديهم نطاق خاص: `manageableRoles` — موظف الاستقبال يدير الأعضاء فقط، والمدير يدير الأعضاء والمدربين والموظفين **لكن ليس مديرين آخرين**. الدالة [findManageableAccount](../server/data/scope.ts#L24) تطبّق هذا في `WHERE`، وأي حساب خارج النطاق = 404.

### 6.7 الصفحات (Server Components)

الصفحات لا تستطيع إرجاع 401 بنفس الطريقة، لذلك هناك نسخة خاصة في [server/auth/page-guard.ts](../server/auth/page-guard.ts):

```ts
export async function requirePageUser({ allowPendingPasswordChange = false } = {}) {
  const user = await getSession();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !allowPendingPasswordChange) redirect("/account/password");
  return user;
}

export async function requirePageRole(...roles: Role[]) {
  const user = await requirePageUser();
  if (!roles.includes(user.role)) notFound();   // الصفحة "غير موجودة" لهذا الدور
  return user;
}
```

و `getSession` مغلّفة بـ React `cache`، فتُقرأ الجلسة من Redis **مرة واحدة لكل طلب** حتى لو استدعتها عدة مكونات. هذا يشبه خدمة `Scoped` في DI الخاص بـ ASP.NET Core. التعليق في الكود يوضح لماذا **لم** يُستخدم `use cache: private`: لأنه سيحتفظ بالمستخدم في المتصفح دقائق، فلا يطبَّق تسجيل الخروج فوراً.

### 6.8 كلمات المرور المؤقتة 🟡

عندما ينشئ موظف الاستقبال حساباً ([server/data/members.ts:221](../server/data/members.ts#L221)):

1. يُولّد 16 حرفاً من أبجدية 31 حرفاً بدون أحرف ملتبسة (لا `I`, `L`, `O`, `0`, `1`) ≈ 79 bit من العشوائية.
2. تُخزّن كـ Argon2 hash فقط، مع `must_change_password = true` و `password_expires_at = +72h`.
3. **تُعرض مرة واحدة فقط.** لو أعاد العميل الطلب بنفس idempotency key، يحصل على الحساب لكن بدون كلمة المرور (`redact`):

```ts
redact: (result) => (result.ok ? { ...result, data: { ...result.data, temporaryPassword: null, passwordRedacted: true } } : result),
```

4. الجلسة الناتجة عن كلمة مؤقتة مقيّدة: مدة خمول 15 دقيقة، ولا تستطيع فعل شيء إلا تغيير كلمة المرور. `requireUser()` يرفضها بـ `403 password_change_required` في كل مكان آخر.

### 6.9 إبطال الجلسات (Revocation) 🟡

المشكلة: الجلسات في Redis والبيانات في Postgres، ولا يمكن "commit" النظامين معاً. الحل في [server/auth/revoke.ts](../server/auth/revoke.ts) هو قاعدة من ثلاث خطوات:

```mermaid
flowchart TD
    A["1. فحص الرفض المتوقع أولاً<br/>(بريد مأخوذ؟ نفس الدور؟ مدرب لديه حصص؟)"] -->|مرفوض| X["رفض — لا أحد يُسجَّل خروجه"]
    A -->|مقبول| B["2. revokeAccess() قبل التغيير<br/>لو Redis معطّل: throw ولا شيء تغيّر"]
    B --> C["التغيير في Postgres + COMMIT"]
    C --> D["3. revokeAccessAfterCommit()<br/>لجلسات أُنشئت أثناء التغيير<br/>إعادة محاولة 100ms ثم 400ms ثم log — لا throw"]
```

وتفصيلة دقيقة: عند الإبطال يُستخدم `SREM` للمعرّفات المقروءة فقط وليس `DEL` للـ Set كله، حتى لا تضيع جلسة أضافها تسجيل دخول متزامن.

### 6.10 Step-up authentication

تغيير دور إلى/من `admin` ✅، أو إعادة إصدار كلمة مرور مدرب/موظف 🟡، يتطلب أن يعيد المدير كتابة **كلمة مروره هو** ([server/auth/step-up.ts](../server/auth/step-up.ts)). المحاولات محدودة بـ 5 / 15 دقيقة، حتى لا تصبح الجلسة المسروقة أداة لتخمين كلمة المرور.

---

## 7. Server Actions و Route Handlers ودورة حياة الطلب

### 7.1 ما الفرق؟

| | Server Action | Route Handler |
|---|---|---|
| الملف | `app/**/actions.ts` مع `"use server"` | `app/api/**/route.ts` |
| الاستدعاء | من React كدالة عادية: `await bookClassAction(input)` | HTTP: `fetch("/api/bookings", { method: "POST" })` |
| حماية CSRF | مدمجة في Next.js (فحص Origin) | يدوية: `assertSameOrigin` في `route()` |
| النتيجة | كائن JS (`BookingResult`, `OpsResult`) | JSON + HTTP status |
| الاستخدام هنا | كل الواجهة | REST API ✅ من Phase 1/2 (للعملاء الخارجيين والاختبار) |

قرار Phase 3: **الواجهة الجديدة تستخدم Server Actions فقط، بدون REST جديد.** لذلك عدد Route Handlers ثابت (12) بينما عدد Server Actions (25).

### 7.2 قائمة REST API ✅

| Method | Path | الدور |
|---|---|---|
| POST | `/api/auth/login` | عام |
| POST | `/api/auth/logout` | عام |
| POST | `/api/account/password` | أي مستخدم (حتى بكلمة مؤقتة) |
| GET / POST | `/api/bookings` | member |
| GET | `/api/bookings/:id` | member (own) / admin |
| POST | `/api/bookings/:id/cancel` | member (own) / admin |
| GET | `/api/memberships/me` | member |
| GET | `/api/memberships/:id` | own / staff / admin |
| POST | `/api/classes` | admin |
| GET | `/api/classes/:id/roster` | coach (own) / admin |
| PATCH | `/api/admin/users/:id/role` | admin |

### 7.3 الغلاف `route()` لكل Route Handler

[server/http.ts:46](../server/http.ts#L46) — يشبه Middleware + Exception Filter في ASP.NET Core:

```ts
export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      assertSameOrigin(req);        // CSRF
      return await handler(req, ctx);
    } catch (error) {
      unstable_rethrow(error);       // اترك أخطاء Next الداخلية (redirect, notFound) تمر
      return toErrorResponse(req, error);
    }
  };
}
```

و `toErrorResponse` يحوّل:
- `AppError` ← `{ error: code }` مع الـ status الخاص به.
- `ZodError` ← `400 { error: "invalid_request", fields: [...] }`.
- أي شيء آخر ← `500 internal_error`، ويُسجَّل **ملخص آمن فقط** (`safeErrorSummary`: اسم الخطأ + SQLSTATE + اسم القيد). السبب: رسائل Drizzle تحتوي الاستعلام وقيمه، وقد تشمل password hash أو بريداً.

مثال Route Handler كامل ([app/api/bookings/route.ts](../app/api/bookings/route.ts)):

```ts
export const POST = route(async (req) => {
  const user = await requireUser();                         // 1. من أنت؟
  const limited = await limitBookingMutation(user.id);      // 2. Rate limit (30/min)
  if (limited) return bookingResultResponse(limited);

  const idempotencyKey = idempotencyKeyFrom(req.headers);   // 3. Idempotency-Key header
  const { classId } = bookClassSchema.parse(await readJson(req)); // 4. Zod strict
  const result = await bookClass(user, { classId, idempotencyKey }); // 5. المنطق
  if (result.ok) revalidateBookingViews();                  // 6. تحديث الصفحات المخزنة
  return bookingResultResponse(result);                     // 7. JSON
});
```

### 7.4 حدود Server Actions

**للأعضاء** ✅ — [app/(member)/actions.ts](../app/%28member%29/actions.ts):

```ts
async function runBookingMutation(op: (user: SessionUser) => Promise<BookingResult>): Promise<BookingResult> {
  try {
    const user = await requireUser();
    const limited = await limitBookingMutation(user.id);
    if (limited) return limited;
    const result = await op(user);
    if (result.ok || result.code === "ALREADY_BOOKED" || result.code === "CLASS_FULL") revalidateBookingViews();
    return result;
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AppError && error.status === 401) return fail("UNAUTHENTICATED");
    if (error instanceof AppError && error.status === 403) return fail("FORBIDDEN");
    if (error instanceof ZodError) return fail("INVALID_REQUEST");
    console.error("booking action failed", safeErrorSummary(error));
    return fail("INTERNAL_ERROR");
  }
}
```

**للموظفين والمدربين** 🟡 — [server/ops-boundary.ts:45](../server/ops-boundary.ts#L45) `runStaffAction` بنفس الفكرة، مع خيارات (`roles`, `limit`, `revalidate`). ملف الـ actions نفسه رفيع جداً:

```ts
// app/(staff)/staff/actions.ts
export async function pauseMembershipAction(memberId: unknown, input: unknown) {
  return runStaffAction((user) => pauseMembership(user, memberId, input));
}
```

لاحظ أن المعاملات من نوع `unknown`: Server Action هي في الحقيقة endpoint عام يمكن لأي أحد استدعاؤه بأي بيانات، لذلك طبقة البيانات تعامل كل مدخل كغير موثوق وتمرّره على Zod.

### 7.5 Result pattern بدل الاستثناءات

بدل رمي استثناءات للأخطاء المتوقعة، الدوال ترجع نتيجة مكتوبة النوع ([lib/booking-result.ts](../lib/booking-result.ts)):

```ts
export type Success<T> = { ok: true; status: 200 | 201; data: T };
export type Failure = { ok: false; code: BookingCode; status: ...; retryAfter?: number };

export const BOOKING_CODE_STATUS = {
  ALREADY_BOOKED: 409, CLASS_FULL: 409, CLASS_STARTED: 409, CLASS_CANCELLED: 409,
  IDEMPOTENCY_MISMATCH: 422, RATE_LIMITED: 429, BUSY: 503, /* ... */
} as const;
```

**لماذا؟** (1) TypeScript يجبر الواجهة على التعامل مع كل حالة. (2) نتائج الرفض التجاري (مثل `CLASS_FULL`) يجب أن **تُحفظ مع idempotency key وتُعاد** كما هي، وهذا أسهل مع قيمة مُرجَعة منه مع استثناء. يشبه مكتبة `OneOf` أو `Result<T>` في .NET.

### 7.6 دورة حياة طلب حجز كاملة

```mermaid
sequenceDiagram
    autonumber
    participant U as BookButton (Client)
    participant SA as bookClassAction (Server Action)
    participant S as getSession (React cache)
    participant R as Redis
    participant D as bookClass (server/data)
    participant L as Limiter (in-process)
    participant P as PostgreSQL

    U->>U: keyRef ??= crypto.randomUUID()
    U->>SA: { classId, idempotencyKey }
    SA->>S: requireUser()
    S->>R: GET app:session:<sha256(cookie)> + EXPIRE
    SA->>R: INCR app:ratelimit-booking:<userId>
    SA->>D: bookClass(user, input)
    D->>D: can(role, "booking:create:own") + Zod parse
    D->>L: lockingTxLimiter.run() (max = pool/2)
    L->>P: BEGIN (READ COMMITTED)<br/>SET LOCAL lock_timeout 2s, statement_timeout 5s
    D->>P: INSERT idempotency_keys ON CONFLICT DO NOTHING
    D->>P: SELECT membership ... FOR SHARE
    D->>P: SELECT gym_class ... FOR UPDATE
    D->>P: SELECT existing booking / COUNT booked
    D->>P: SAVEPOINT → INSERT booking
    D->>P: UPDATE idempotency_keys SET response
    P-->>D: COMMIT
    D-->>SA: { ok: true, status: 201, data }
    SA->>SA: revalidatePath("/schedule", "/bookings", ...)
    SA-->>U: BookingResult
    U->>U: isTerminal → keyRef = null, عرض "Booked"
```

---

## 8. منطق الأعمال

### 8.1 الحجوزات ✅

الدالة [bookClass](../server/data/bookings.ts#L98). **ترتيب الفحوصات مهم** ويُحفظ ثابتاً حتى لا تتغير الردود:

1. هل الدور يملك `booking:create:own`؟ وإلا `FORBIDDEN`.
2. Zod: `classId` و `idempotencyKey` كلاهما UUID.
3. داخل المعاملة:
   - قراءة العضوية النشطة `FOR SHARE` (يجب أن تكون `active` و `starts_at <= now < ends_at`).
   - قفل صف الحصة `FOR UPDATE`.
   - حصة غير موجودة ← `NOT_FOUND`؛ لا عضوية ← `FORBIDDEN`.
   - الحصة ملغاة ← `CLASS_CANCELLED` 🟡؛ بدأت ← `CLASS_STARTED`.
   - محجوزة مسبقاً ← `ALREADY_BOOKED`.
   - `COUNT(booked) >= capacity` ← `CLASS_FULL`.
   - إدراج الحجز داخل **savepoint**.

**الإلغاء** [cancelMyBooking](../server/data/bookings.ts#L168):
- العضو يلغي حجزه فقط (غير ذلك 404)، وقبل بداية الحصة فقط (`CLASS_STARTED`). المدير (`booking:cancel:any`) يستطيع بعد البداية للتصحيح.
- إلغاء حجز ملغى أصلاً يرجع 200 بنفس الحجز (idempotent بطبيعته).
- 🟡 إذا سُجّل الحضور على الحجز ← `ATTENDANCE_RECORDED`: الحضور تاريخ لا يُمحى.
- `cancellation_source` = `member` أو `staff` حسب من ألغى.

### 8.2 دورة حياة العضوية 🟡

الكود في [server/data/membership-lifecycle.ts](../server/data/membership-lifecycle.ts).

```mermaid
stateDiagram-v2
    [*] --> active: sellMembership<br/>(من خطة، يبدأ اليوم أو حتى +30 يوماً)
    active --> active: renewMembership<br/>(ends_at += duration_days)
    active --> paused: pauseMembership<br/>(يحرر الحجوزات المستقبلية)
    paused --> paused: renewMembership
    paused --> active: resumeMembership (يدوي)<br/>أو autoResume (job كل ساعة)<br/>ends_at += مدة الإيقاف
    active --> expired: ends_at ≤ now<br/>(job أو expireStale)
    active --> cancelled: cancelMembership / deactivateMember<br/>(يحرر الحجوزات)
    paused --> cancelled: cancelMembership / deactivateMember
    expired --> [*]
    cancelled --> [*]
```

| العملية | Idempotent؟ | ماذا تفعل بالحجوزات؟ | Audit |
|---|---|---|---|
| `sellMembership` | نعم (key) | — | `membership.sold` |
| `renewMembership` | نعم (key) | — | `membership.renewed` |
| `pauseMembership` | طبيعياً لا (يرفض إن كانت موقوفة) | تُلغى بمصدر `membership_paused` | `membership.paused` |
| `resumeMembership` | نعم (نشطة = لا تغيير) | — | `membership.resumed` |
| `cancelMembership` | — | تُلغى بمصدر `membership_ended` | `membership.cancelled` |

**تفاصيل مهمة:**

- **`expireStale`:** قبل أي عملية، العضويات `active` التي انتهى تاريخها تُحوّل `expired` فوراً، لأن الـ job الذي يعمل كل ساعة ربما لم يعمل بعد.
- **حساب الاستئناف:** `ends_at += now − paused_at`. أي أن العضو لا يخسر الأيام التي كانت موقوفة.
- **`releaseFutureBookings`:** يلغي حجوزات الحصص التي لم تبدأ بعد، **باستثناء** التي سُجّل فيها الحضور، ويقفل صفوف الحصص بترتيب تصاعدي للـ ID (لتجنب deadlock، انظر القسم 9).
- **السعر من الكتالوج وليس من المدخلات:** `sellMembershipSchema` لا يحتوي حقل سعر أصلاً. المدخلات `planId`, `startsOn`, `idempotencyKey` فقط.
- **لا يوجد دفع (🔜):** "إلغاء العضوية" لا يعني استرداداً، كما يقول التعليق في الكود: `no refunds: there are no payments`.

### 8.3 الحضور (Attendance) 🟡

[markAttendance](../server/data/attendance.ts#L27):

- **من؟** المدرب لحصصه فقط (`attendance:mark:own`)، والمدير لأي حصة (`:any`). حصة مدرب آخر = 404.
- **متى؟** نافذة زمنية في [lib/attendance.ts](../lib/attendance.ts):
  ```ts
  export const ATTENDANCE_OPENS_BEFORE_MS = 15 * 60 * 1000;      // 15 دقيقة قبل البداية
  export const ATTENDANCE_CLOSES_AFTER_MS = 24 * 60 * 60 * 1000; // 24 ساعة بعد النهاية
  ```
- **القفل:** يقفل صف الحصة ثم صف الحجز، ويعيد فحص أن المدرب ما زال مدرب الحصة (قد تكون نُقلت لمدرب آخر بين الفحص والقفل).
- **التكرار:** إرسال نفس القيمة مرتين لا يغيّر شيئاً ولا يكتب في السجل (`changed: false`).
- **الواجهة:** [AttendanceToggle](../components/coach/attendance-toggle.tsx) تستخدم `useOptimistic`: الزر يتغير فوراً، وإن رفض الخادم يرجع لحالته وتظهر رسالة.

**الحضور تاريخ ثابت:** بعد تسجيل الحضور على أي حجز، لا يستطيع العضو إلغاءه، ولا يستطيع المدير إلغاء الحصة (`ATTENDANCE_RECORDED`)، ولا يحرره الإيقاف أو التعطيل.

### 8.4 Check-in عند المكتب 🟡

[checkIn](../server/data/check-ins.ts#L33) و [checkInByQuery](../server/data/check-ins.ts#L105):

```mermaid
flowchart TD
    Q["الموظف يكتب في حقل واحد + Enter"] --> S["بحث prefix في الاسم/البريد/الهاتف<br/>(أعضاء فقط، حتى 9 نتائج)"]
    S -->|0 نتائج| NM["no_match"]
    S -->|"تطابق تام لبريد أو هاتف واحد"| CI["checkIn(memberId)"]
    S -->|غير ذلك| CH["choose: قائمة للاختيار<br/>(حتى لا يُسجَّل الشخص الخطأ)"]
    CH -->|اختيار| CI
    CI --> L["قفل صف العضو FOR NO KEY UPDATE<br/>(مكتبان يمسحان نفس البطاقة)"]
    L --> R{"سبب رفض؟"}
    R -->|"deactivated / no_membership / paused /<br/>cancelled / expired / not_started"| DN["denied + audit checkin.denied"]
    R -->|لا| RP{"check-in خلال آخر ساعتين؟"}
    RP -->|نعم| REP["نفس السجل، repeated: true"]
    RP -->|لا| NEW["INSERT check_ins"]
    REP & NEW --> AU["audit checkin.succeeded"]
```

**ملاحظة تصميمية:** الرفض ليس خطأ؛ هو جواب طبيعي يُلتزَم (commit) مع سجل تدقيق. لذلك `checkIn` يرجع `{ status: "denied", reason }` بدل رمي استثناء.

### 8.5 عمليات الحصص (Admin) 🟡

[server/data/class-ops.ts](../server/data/class-ops.ts):

- **`updateClass`:** حصة مستقبلية غير ملغاة فقط. لا يمكن تقليل السعة تحت عدد الحجوزات الحالية (`CAPACITY_BELOW_BOOKED`)، والعدّ دقيق لأنه يتم تحت قفل صف الحصة.
- **`cancelClass`:** في معاملة واحدة تحت قفل الحصة: يلغي كل الحجوزات بمصدر `class_cancelled`، ثم يضع `cancelled_at` و `cancel_reason`. ولأن `bookClass` يعيد فحص `cancelled_at` تحت نفس القفل، لا يمكن لأي حجز أن يُلتزَم بعد الإلغاء.
- **`createClassSeries`:** 2–12 حصة أسبوعية بنفس `series_id` في معاملة واحدة. الخطوة بالضبط 7×24 ساعة (المنطقة الزمنية UTC حالياً).
- **حماية المدرب:** `lockActiveCoach` يقفل صف المدرب `FOR SHARE`، فلا تُسند حصة لمدرب يجري تعطيله أو تغيير دوره في نفس اللحظة.

### 8.6 مهام الخلفية (Background jobs)

| Job | التكرار | الحالة | ماذا يفعل |
|---|---|---|---|
| `idempotency-purge` | كل ساعة | ✅ | يحذف مفاتيح أقدم من 24 ساعة، بدفعات من 1000 |
| `membership-maintenance` | كل ساعة | 🟡 | يستأنف العضويات الموقوفة التي حان موعدها، ثم يُنهي المنتهية |

تُسجَّل في [instrumentation.ts](../instrumentation.ts) (يعمل مرة عند بدء الخادم، بعد 60 ثانية تأخير). عند وجود عدة نسخ من الخادم، قفل Redis `SET NX EX` يضمن أن كل job يعمل **مرة واحدة لكل نافذة** عبر كل النسخ:

```ts
// server/jobs/membership-maintenance.ts
const token = randomUUID();
if ((await redis.set(key, token, "EX", LOCK_TTL_SECONDS, "NX")) !== "OK") return { ran: false, changed: 0 };
```

وعند الفشل يُحرَّر القفل بسكربت Lua يتحقق أن القفل ما زال لنا (حتى لا نحذف قفل نسخة أخرى). المقابل في ASP.NET Core: `BackgroundService` + Hangfire/Quartz مع distributed lock.

---

## 9. Transactions و Concurrency و Row-Level Locking و Idempotency

هذا أهم قسم تقنياً في المشروع.

### 9.1 المشكلة: السباق على آخر مقعد

حصة سعتها 5، فيها 4 حجوزات. عشرة أعضاء يضغطون "Book" في نفس اللحظة. بدون حماية:

```
T1: SELECT COUNT(*) → 4     T2: SELECT COUNT(*) → 4
T1: 4 < 5 ✓ INSERT           T2: 4 < 5 ✓ INSERT
→ 6 حجوزات في حصة سعتها 5 ❌
```

هذا اسمه **Race condition** من نوع "check-then-act".

### 9.2 الحل: قفل صف الحصة (Pessimistic locking)

```ts
const [gymClass] = await tx
  .select({ id: gymClasses.id, startsAt: gymClasses.startsAt, capacity: gymClasses.capacity, cancelledAt: gymClasses.cancelledAt })
  .from(gymClasses)
  .where(eq(gymClasses.id, classId))
  .for("update");          // ← SELECT ... FOR UPDATE
```

`FOR UPDATE` يقفل الصف حتى نهاية المعاملة. المعاملة الثانية تنتظر عند هذا السطر حتى تنتهي الأولى. بعدها تقرأ العدد الجديد (5) وترجع `CLASS_FULL`.

**لماذا العدّ دقيق؟** لأن **كل** كاتب لحجوزات هذه الحصة (حجز، إلغاء، إلغاء حصة، إيقاف عضوية) يأخذ نفس القفل أولاً. فالعدد تحت القفل هو الحقيقة.

**لماذا READ COMMITTED وليس SERIALIZABLE؟** في READ COMMITTED، كل جملة SQL ترى آخر ما التُزِم. بعد أن ينتظر T2 القفل ويحصل عليه، جملة `COUNT` التالية ترى صف T1. SERIALIZABLE كانت ستعمل أيضاً لكنها ترمي أخطاء `40001 serialization_failure` تحتاج إعادة محاولة. القفل الصريح أوضح وأسهل في الاختبار.

**خط الدفاع الثاني:** الـ partial unique index. لو وُجد كاتب نسي القفل، قاعدة البيانات ترفض الحجز المكرر. والإدراج يتم داخل savepoint:

```ts
try {
  const row = await tx.transaction(async (sp) => {   // nested tx = SAVEPOINT
    const [inserted] = await sp.insert(bookings).values({ userId: user.id, classId }).returning(bookingColumns);
    return inserted;
  });
  return ok(toBookingDto(row), 201);
} catch (error) {
  if (isUniqueViolation(error, "bookings_user_class_booked_uniq")) return fail("ALREADY_BOOKED");
  throw error;
}
```

**لماذا savepoint؟** في Postgres، أي خطأ داخل معاملة يجعلها "aborted" ويرفض كل الأوامر بعدها. الـ savepoint يتراجع عن الإدراج فقط، فنستطيع بعدها حفظ نتيجة `ALREADY_BOOKED` مع idempotency key والالتزام.

### 9.3 أنواع الأقفال المستخدمة

| القفل | أين | لماذا هذا بالذات؟ |
|---|---|---|
| `FOR UPDATE` | صف `gym_classes` | قفل حصري: يمنع أي كاتب آخر لنفس الحصة |
| `FOR NO KEY UPDATE` | صف `users`، وصف `memberships` عند الكتابة | حصري لكن **لا يتعارض مع `FOR KEY SHARE`** الذي يأخذه Postgres تلقائياً عند إدراج صف يحمل Foreign key للمستخدم. لو استُخدم `FOR UPDATE` على `users` لتعطّلت إدراجات الحجوزات و audit لنفس المستخدم بلا داعٍ |
| `FOR SHARE` | العضوية في `bookClass`، والمدرب في إنشاء الحصة | قفل مشترك: عدة حجوزات تقرأ نفس العضوية معاً، لكن الإيقاف (الذي يأخذ `NO KEY UPDATE`) ينتظرها وتنتظره |
| `FOR UPDATE SKIP LOCKED` | jobs العضويات | الـ job يتخطى الصفوف المقفلة من موظف الاستقبال ويعالجها في الدورة التالية، فلا ينتظر ولا يدخل في deadlock |

### 9.4 ترتيب الأقفال العام (Global lock order) — لمنع Deadlock

**Deadlock** يحدث عندما T1 تقفل A وتنتظر B، و T2 تقفل B وتنتظر A. الحل الكلاسيكي: **كل المعاملات تقفل بنفس الترتيب.** الترتيب موثّق في [server/data/idempotent-tx.ts](../server/data/idempotent-tx.ts):

```mermaid
flowchart LR
    K["1. idempotency key<br/>(INSERT)"] --> U["2. users row<br/>FOR NO KEY UPDATE"]
    U --> M["3. memberships row<br/>NO KEY UPDATE (كاتب)<br/>SHARE (حجز)"]
    M --> C["4. gym_classes rows<br/>FOR UPDATE<br/>بترتيب id تصاعدي"]
    C --> B["5. bookings"]
```

> يجوز تخطي خطوة، لكن لا يجوز عكس الترتيب.

مثال: `releaseFutureBookings` يقفل عدة حصص، لذلك يرتبها `ORDER BY id ASC` قبل `FOR UPDATE`. لو قفلت معاملتان حصتين بترتيب مختلف لحدث deadlock.

**مثال على خطأ حقيقي اكتُشف وأُصلح** (موثّق في اختبار [pause-race](../test/integration/pause-race.int.test.ts)): كانت `bookClass` تقرأ العضوية **بدون قفل**. فحجز يمر بفحص العضوية، ثم يُوقف الموظف العضوية ويحرر الحجوزات، ثم يلتزم الحجز ← حجز "يتيم" لعضو موقوف. الإصلاح: قراءة العضوية `FOR SHARE` قبل قفل الحصة.

### 9.5 `withLockedTx`: المعاملة الموحدة

[server/data/idempotent-tx.ts:31](../server/data/idempotent-tx.ts#L31):

```ts
export async function withLockedTx<R>(label: string, work: (tx: Tx) => Promise<R>, busy: () => R): Promise<R> {
  try {
    const outcome = await lockingTxLimiter.run(() =>
      db.transaction(
        async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
          await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
          return work(tx);
        },
        { isolationLevel: "read committed" },
      ),
    );
    if (outcome === QUEUE_TIMEOUT || outcome === QUEUE_FULL) return busy();
    return outcome;
  } catch (error) {
    const code = pgErrorCode(error);
    if (code && TRANSIENT_PG_CODES.has(code)) return busy();   // 55P03, 57014, 40P01, 40001
    throw error;
  }
}
```

ثلاث طبقات حماية:

1. **`lock_timeout = 2s`:** لا تنتظر قفلاً أكثر من ثانيتين؛ ارجع `BUSY` بدل حجز اتصال طويلاً.
2. **`statement_timeout = 5s`:** لا جملة تأخذ أكثر من 5 ثوانٍ.
3. **Limiter داخل العملية** ([server/concurrency.ts](../server/concurrency.ts)): Semaphore يسمح لنصف الـ connection pool فقط بالمعاملات القافلة. لماذا؟ لو امتلأ الـ pool كله بمعاملات تنتظر قفل حصة "ساخنة"، صفحة `/schedule` البسيطة لن تجد اتصالاً. من ينتظر أكثر من ثانية في الطابور يحصل على `BUSY` (503 + `Retry-After: 1`).

المقابل في .NET: `SemaphoreSlim` مع `WaitAsync(timeout)`.

### 9.6 Idempotency: نفس الطلب مرتين = نتيجة واحدة

**المشكلة:** المستخدم ضغط "Book"، الخادم حجز، لكن الرد ضاع (انقطاع شبكة). المستخدم يضغط "Try again". هل نحجز مرتين؟ في حالة الحجز، الـ unique index يمنع ذلك. لكن في "بيع عضوية" أو "إنشاء حساب" قد يتكرر الأثر.

**الحل:** العميل يولّد UUID لكل **نيّة** (intent) ويرسله مع كل إعادة محاولة. الخادم يحفظ النتيجة مع المفتاح.

```mermaid
flowchart TD
    A["withIdempotentTx(user, scope, key, payload)"] --> H["hash = sha256(scope + canonicalJson(payload))"]
    H --> I["INSERT idempotency_keys (user, scope, key, hash)<br/>ON CONFLICT DO NOTHING RETURNING id"]
    I -->|"صف جديد"| W["claimed: نفّذ العمل"]
    I -->|"تعارض: معاملة أخرى تملك المفتاح<br/>(الـ INSERT ينتظر حتى تلتزم أو تتراجع)"| R["SELECT الصف المحفوظ"]
    R -->|"hash مختلف"| MM["IDEMPOTENCY_MISMATCH (422)"]
    R -->|"لا رد محفوظ بعد"| BZ["BUSY"]
    R -->|"hash مطابق"| RP["replay: أرجع الرد المحفوظ كما هو<br/>(بدون أي عمل)"]
    W --> WK["work(tx)"]
    WK -->|"نجاح أو رفض تجاري<br/>(CLASS_FULL, ...)"| ST["storeResult → COMMIT<br/>(المفتاح + الرد + التغيير معاً)"]
    WK -->|"خطأ غير متوقع / timeout / deadlock"| RB["ROLLBACK كامل (حتى المفتاح)<br/>→ العميل يعيد بنفس المفتاح"]
```

**نقاط دقيقة:**

- **المفتاح يُحجز داخل نفس المعاملة** التي تنفذ العمل. لذلك "حفظ المفتاح" و"الحجز" يلتزمان معاً أو يتراجعان معاً، ولا توجد حالة وسطى.
- **الانتظار على الـ unique index:** إذا أرسل المستخدم نفس المفتاح 10 مرات بالتوازي، الـ INSERT الثاني **ينتظر** حتى تلتزم الأولى، ثم يقرأ الرد المحفوظ. الاختبار "same user + same key ×10 in parallel: one booking row, ten identical responses" يثبت ذلك.
- **`canonicalJson`:** يرتب مفاتيح الكائن قبل التجزئة، فـ `{a:1,b:2}` و `{b:2,a:1}` يعطيان نفس الـ hash.
- **المفتاح مقيّد بالمستخدم والعملية** `(user_id, scope, key)`: نفس UUID من مستخدم آخر طلب مستقل.
- **الرفض التجاري يُحفظ:** `CLASS_FULL` يُعاد كما هو لو أعاد العميل بنفس المفتاح.
- **الأخطاء المؤقتة لا تُحفظ:** `BUSY` يعني "لم يحدث شيء، أعد المحاولة بنفس المفتاح".
- **التنظيف:** المفاتيح تُحذف بعد 24 ساعة.

**في الواجهة** ([components/booking/book-button.tsx](../components/booking/book-button.tsx)):

```ts
function book() {
  if (inFlight.current) return;            // النقرة المزدوجة لا ترسل شيئاً
  inFlight.current = true;
  keyRef.current ??= crypto.randomUUID();  // نفس المفتاح لكل إعادة محاولة
  // ...
  if (isTerminal(result)) keyRef.current = null;  // نتيجة نهائية → نيّة جديدة في المرة القادمة
}
```

و `isTerminal` في [lib/booking-result.ts](../lib/booking-result.ts) تعتبر `BUSY` و `RATE_LIMITED` و `INTERNAL_ERROR` غير نهائية (احتفظ بالمفتاح). وإذا رمى الطلب استثناءً (انقطاع شبكة)، الزر **لا يقول** "لم يُحجز"، بل يقول "لم نستطع التأكد... أعد التحميل" ويحتفظ بالمفتاح، فإعادة المحاولة تعيد الرد المحفوظ بدل حجز جديد.

**العمليات الـ idempotent حالياً:** `booking.create`, `booking.cancel` ✅، و `account.create`, `membership.sell`, `membership.renew` 🟡.

في REST، المفتاح يُرسل في الـ header `Idempotency-Key`. لو غاب، الخادم يولّد واحداً (الطلب ينفذ مرة، لكن لا يمكن إعادته).

### 9.7 ملخص: كيف تُضمن الصحة تحت التزامن؟

| الضمان | الآلية |
|---|---|
| لا حجز يتجاوز السعة | `FOR UPDATE` على الحصة + العدّ تحت القفل |
| لا حجز مزدوج | partial unique index + savepoint |
| لا تكرار للأثر عند الإعادة | idempotency key في نفس المعاملة |
| لا حجز بعد إيقاف العضوية | `FOR SHARE` على العضوية |
| لا حجز بعد إلغاء الحصة | فحص `cancelled_at` تحت قفل الحصة |
| لا deadlock | ترتيب أقفال عام + ترتيب تصاعدي للحصص + `SKIP LOCKED` في الـ jobs |
| لا استنزاف للـ pool | Limiter = pool/2 + `lock_timeout` + `statement_timeout` → `BUSY` |
| job واحد عبر عدة خوادم | Redis `SET NX EX` |

---

## 10. ضوابط الأمان وسجل التدقيق

### 10.1 قائمة الضوابط المطبّقة

| الضابط | أين | الحالة |
|---|---|---|
| RBAC على الخادم في كل نقطة دخول | `requireUser/requireRole` + `assertCanAny` | ✅ |
| منع IDOR (scope في WHERE + 404) | `server/data/*`، `findManageableAccount` | ✅ / 🟡 |
| Zod `.strict()` لكل مدخل (يرفض الحقول الزائدة مثل `userId`, `role`) | [server/validation.ts](../server/validation.ts) | ✅ |
| عدم نشر المدخلات في INSERT (no mass assignment) | أعمدة صريحة في كل insert/update | ✅ |
| Argon2id لكلمات المرور + dummy hash ضد timing | [server/auth/password.ts](../server/auth/password.ts) | ✅ |
| تخزين hash الرموز فقط في Redis | `hashToken` | ✅ |
| Cookies: `__Host-`, HttpOnly, Secure, SameSite | [server/auth/cookie.ts](../server/auth/cookie.ts) | ✅ |
| CSRF: فحص `Origin` و `Sec-Fetch-Site` في Route Handlers | `assertSameOrigin` | ✅ |
| Rate limiting (login, booking, staff, check-in, step-up) | Redis fixed window | ✅ / 🟡 |
| Security headers: CSP، HSTS، X-Frame-Options، nosniff، Referrer-Policy، COOP، Permissions-Policy | [security-headers.ts](../security-headers.ts) | ✅ |
| `poweredByHeader: false` | next.config.ts | ✅ |
| سجلات بدون بيانات حساسة (`safeErrorSummary`) | [server/errors.ts:43](../server/errors.ts#L43) | ✅ |
| `import "server-only"` يمنع استيراد كود الخادم في المتصفح | كل `server/**` | ✅ |
| متغيرات البيئة عبر `getEnv()` فقط، والأخطاء تذكر أسماء المفاتيح دون القيم | [env.ts](../env.ts) | ✅ |
| اختيار أعمدة صريحة؛ لا `password_hash` للعميل أبداً | كل `select({...})` | ✅ |
| مفاتيح Redis بمساحة أسماء `app:<domain>:<id>` و TTL دائماً | [server/redis.ts](../server/redis.ts) | ✅ |
| Step-up لعمليات المدير الحساسة | [server/auth/step-up.ts](../server/auth/step-up.ts) | ✅ / 🟡 |
| CHECK constraints في قاعدة البيانات | migration 0004 | 🟡 |

**مثال على مخطط Zod صارم:**

```ts
// server/validation.ts — العميل لا يستطيع تمرير userId أو price
export const bookClassInputSchema = z.strictObject({ classId: idSchema, idempotencyKey: idempotencyKeySchema });
export const sellMembershipSchema = z.strictObject({
  planId: idSchema,
  startsOn: dayWithin(0, 30),
  idempotencyKey: idempotencyKeySchema,
});
```

**مثال على `escapeLike`** ([server/data/members.ts:46](../server/data/members.ts#L46)): عند البحث بـ `LIKE`، الرموز `%` و `_` يجب أن تُعامل كحروف عادية، والنمط يُمرَّر دائماً كـ bind parameter وليس بدمج نصي:

```ts
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
```

**CSP بدون nonce:** [security-headers.ts](../security-headers.ts) يشرح أن `script-src` يحتوي `'unsafe-inline'` لأن Partial Prerendering يولّد قشرة ثابتة لا تستطيع حمل nonce يتغير مع كل طلب. هذه مقايضة واعية؛ باقي السياسة مقفلة على نفس الأصل (`'self'`) و `frame-ancestors 'none'`.

### 10.2 سجل التدقيق (Audit log) 🟡

[server/data/audit.ts](../server/data/audit.ts). المبادئ:

1. **في نفس المعاملة:** `recordAudit(tx, ...)` يُدرج داخل معاملة التغيير. إما أن يُلتزم التغيير والسجل معاً، أو لا شيء.
2. **Allowlist للـ metadata لكل action:** كل نوع حدث له مخطط Zod صارم يسمح فقط بالمعرّفات والرموز والتواريخ والأعداد. **لا كلمات مرور ولا بريد ولا نص حر** (الاستثناء الوحيد: سبب إلغاء الحصة ≤ 200 حرف).

```ts
export const AUDIT_METADATA = {
  "membership.sold": z.strictObject({ membershipId: id, planCode, startsOn: day, endsOn: day, priceCents: count.max(10_000_000) }),
  "password.reissued": empty,          // بدون كلمة المرور طبعاً
  "checkin.denied": z.strictObject({ reason: z.enum([...]) }),
  // ...
} as const;
```

3. **Metadata غير صالح = خطأ برمجي:** يرمي `Error` عادياً (يُسجَّل كخطأ داخلي) وليس `ZodError` (الذي كانت الواجهة ستعرضه كـ "تحقق من النموذج").
4. **Append-only بالاتفاق:** الكود يُدرج ويقرأ فقط. **لا يوجد** trigger في قاعدة البيانات يمنع UPDATE/DELETE، فهذه حماية على مستوى التطبيق فقط.
5. **القراءة:** المدير فقط (`audit:read`)، مع keyset pagination على `(created_at, id)`. المقارنة تتم في SQL لأن `Date` في JavaScript تقطع الدقة إلى ملّي ثانية، وPostgres يخزن ميكرو ثانية، فقد تضيع أحداث تتشارك نفس الملّي ثانية.

---

## 11. الاختبارات

### 11.1 ثلاثة مشاريع في Vitest

[vitest.config.mts](../vitest.config.mts) يعرّف ثلاثة "projects":

| المشروع | الملفات | البيئة | ماذا يختبر |
|---|---|---|---|
| `unit` | `*.test.ts` | node | دوال pure: الصلاحيات، Zod، rate limit logic، الوقت، limiter، headers |
| `ui` | `*.test.tsx` | jsdom | مكونات React مع Testing Library |
| `integration` | `*.int.test.ts` | node + Postgres حقيقي + Redis حقيقي | Route Handlers، Server Actions، طبقة البيانات، التزامن |

حسب `handoff.md`: **59 ملفاً، 579 اختباراً** في آخر تشغيل (26 ملف integration).

### 11.2 Unit tests

مثال على اختبار خريطة الصلاحيات ([server/auth/permissions.test.ts](../server/auth/permissions.test.ts)): يتأكد أن `member` يملك `:own` فقط، وأن `staff` لا يملك أي صلاحية خاصة بالمدير، وأن المدرب لا يستطيع الحجز. هذه اختبارات رخيصة وتلتقط أي تغيير غير مقصود في الصلاحيات.

**`server-only` في الاختبارات:** الحزمة ترمي خطأ خارج بيئة React Server، لذلك تُستبدل بملف فارغ عبر alias في Vitest ([test/stubs/server-only.ts](../test/stubs/server-only.ts)).

### 11.3 Integration tests مع قاعدة بيانات حقيقية

**لماذا ليس mocks؟** لأن أهم ما في المشروع (الأقفال، الفهارس الفريدة، CHECK constraints، سلوك READ COMMITTED) لا يمكن اختباره بـ mock. الاختبار يجب أن يتحدث مع Postgres حقيقي.

**الإعداد:**

- [test/integration/global-setup.ts](../test/integration/global-setup.ts): يطبّق كل الـ migrations مرة واحدة.
- [test/integration/setup.ts](../test/integration/setup.ts): قبل **كل** اختبار، `TRUNCATE` كل الجداول و `FLUSHDB` لـ Redis. ويعمل mock لـ `next/headers` (الكوكيز) و `next/cache` (`revalidatePath`) لأنها تحتاج سياق طلب Next.js.
- **حماية من الكارثة** ([test/integration/targets.ts](../test/integration/targets.ts)): الاختبارات ترفض العمل إلا إذا كانت قاعدة البيانات على `localhost` واسمها ينتهي بـ `_test`، و Redis على DB index ≥ 1. فلا يمكن أن يمسح أحد قاعدة إنتاج بالخطأ.
- `fileParallelism: false`: الملفات تعمل بالتتابع لأنها تتشارك قاعدة بيانات واحدة، و `DATABASE_POOL_MAX=20` حتى تعمل اختبارات التزامن بتوازٍ حقيقي.

**استدعاء Route Handler مباشرة في الاختبار:** لا حاجة لتشغيل خادم HTTP؛ الاختبار يستورد `POST` من `app/api/bookings/route.ts` ويمرر له `Request`. هذا يشبه `WebApplicationFactory` في ASP.NET Core لكن أخف.

**Boundary sweep** ([test/integration/boundary-sweep.int.test.ts](../test/integration/boundary-sweep.int.test.ts)): اختبار يكتشف **كل** Route Handler و Server Action تلقائياً بـ `import.meta.glob`، ويتأكد أن:
- بدون جلسة ← 401 / `UNAUTHENTICATED`.
- بجلسة كلمة مرور مؤقتة ← 403 `password_change_required`.
- موظف الاستقبال ← `FORBIDDEN` على عمليات المدير بالضبط.

والعدد متوقع بالضبط (`ROUTE_COUNT = 12`, `ACTION_COUNT = 25`)، فلو أضاف أحد endpoint جديداً ولم يُحدّث الاختبار، يفشل. هذه طريقة ذكية لضمان أن أي endpoint جديد لا يُنسى من فحوصات الأمان.

### 11.4 اختبارات التزامن (Concurrency tests)

[test/integration/booking-concurrency.int.test.ts](../test/integration/booking-concurrency.int.test.ts):

```ts
describe("race for the last seat (capacity 5, 4 booked, 10 contenders)", () => {
  it.each(Array.from({ length: 20 }, (_, i) => i + 1))(
    "iteration %i/20: exactly 1 winner, 9 CLASS_FULL, never overbooked",
    async () => {
      // ... 4 حجوزات قائمة، 10 متسابقين
      const results = await Promise.all(
        racers.map((u) => bookClass(asMember(u), { classId: lastSeat, idempotencyKey: newKey() })),
      );
      expect(winners).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.code === "CLASS_FULL")).toHaveLength(9);
      expect(await bookedCount(lastSeat)).toBe(5);
    },
  );
});
```

لماذا 20 تكراراً؟ لأن مشاكل التزامن احتمالية؛ قد تمر مرة وتفشل في الخامسة.

**أنواع أخرى من اختبارات التزامن:**

| الاختبار | الفكرة |
|---|---|
| `lock-order.int.test.ts` 🟡 | 200 عملية عشوائية مختلطة (حجز، إلغاء، إيقاف، استئناف، إلغاء حصة، تعديل) بـ RNG ببذرة ثابتة (قابل للإعادة) — لا deadlock والثوابت صحيحة |
| `pause-race.int.test.ts` 🟡 | **تداخل حتمي:** يوقف معاملة الحجز بعد الإدراج وقبل الـ commit (عبر mock لـ `storeResult`)، ثم يشغّل الإيقاف، ثم يطلق الحجز |
| `login-race.int.test.ts` ✅ | تغيير الدور/كلمة المرور أثناء تسجيل الدخول |
| `revoke-index-race.int.test.ts` 🟡 | جلسة تُنشأ أثناء revoke-all |
| `holdClassLock` helper | يمسك قفل الحصة في معاملة منفصلة لاختبار `BUSY` و timeouts |

### 11.5 Mutation checking

`handoff.md` يذكر أن الفريق "قتل الطفرات" (mutation-checked): يُزال سطر القفل `.for("update")` عمداً، ويُتأكد أن اختبار السباق **يفشل**. إن لم يفشل، فالاختبار لا يحمي شيئاً. هذا أسلوب مهم لإثبات أن الاختبار يختبر فعلاً ما يدّعيه.

### 11.6 UI tests

[components/booking/book-button.test.tsx](../components/booking/book-button.test.tsx) يعمل mock للـ Server Action ويختبر سيناريوهات مثل: انقطاع الشبكة ← الرسالة "لم نستطع التأكد" ← "Try again" ← **نفس المفتاح** (`new Set(sentKeys()).size === 1`).

### 11.7 تشغيل الاختبارات

```bash
pnpm db:up          # Postgres + Postgres-test + Redis
pnpm test           # كل المشاريع الثلاثة
pnpm verify         # lint + typecheck + test (نفس ما يشغّله CI)
```

---

## 12. Docker و Redis و PostgreSQL و CI/CD

### 12.1 Docker Compose (للتطوير المحلي فقط)

[docker-compose.yml](../docker-compose.yml) فيه ثلاث خدمات:

```mermaid
flowchart LR
    subgraph Host["جهاز المطوّر (127.0.0.1 فقط)"]
        APP["pnpm dev<br/>Next.js :3000"]
        T["pnpm test"]
    end
    subgraph Docker["Docker Compose"]
        PG["postgres:17-alpine<br/>:5432 — gym<br/>volume: pgdata"]
        PGT["postgres-test<br/>:5433 — gym_test<br/>tmpfs (يُمسح عند إعادة التشغيل)"]
        RD["redis:7-alpine<br/>:6379 — appendonly<br/>DB 0 للتطوير، DB 1 للاختبار"]
    end
    APP --> PG & RD
    T --> PGT & RD
```

**قرارات لاحظها:**
- المنافذ مربوطة على `127.0.0.1` فقط، فلا تُكشف على الشبكة.
- قاعدة الاختبار على `tmpfs` (في الذاكرة): سريعة، وتُمسح تلقائياً.
- `healthcheck` لكل خدمة، فـ `docker compose ps` يُظهر `healthy`.
- كلمات المرور في الملف للتطوير المحلي فقط، والقيم الحقيقية تأتي من `.env` (غير مُلتزَم في git).

> **غير موجود:** لا يوجد `Dockerfile` للتطبيق نفسه. Docker هنا لتشغيل البنية التحتية محلياً، وليس لنشر التطبيق.

### 12.2 PostgreSQL: ما المميزات المستخدمة؟

- **Partial unique indexes** (`WHERE status = 'booked'`).
- **Expression indexes** (`lower(email)`).
- **CHECK constraints** للثوابت المنطقية.
- **Row-level locks** بأنواعها الأربعة + `SKIP LOCKED`.
- **Savepoints** (المعاملات المتداخلة في Drizzle).
- **`ON CONFLICT DO NOTHING`** لحجز idempotency key.
- **`SET LOCAL`** لـ timeouts خاصة بكل معاملة.
- **Row-value comparison** للـ keyset pagination: `(lower(name), id) > (...)`.
- **`jsonb`** لردود idempotency و audit metadata.
- **`gen_random_uuid()`** للمفاتيح.

### 12.3 Redis: ماذا يُخزن فيه؟

| الاستخدام | الأوامر | لماذا Redis؟ |
|---|---|---|
| الجلسات | `SET EX`, `GET`, `EXPIRE`, `SADD`, `SMEMBERS`, `SREM` | TTL تلقائي، وسرعة قراءة مع كل طلب |
| Rate limits | `MULTI INCR + EXPIRE NX + TTL` | عدّادات ذرّية مشتركة بين كل نسخ الخادم |
| Device cookies | `SET EX`, `SADD` | نفس فكرة الجلسات |
| أقفال الـ jobs | `SET NX EX` + Lua للتحرير | قفل موزّع بسيط |

**Fixed window rate limiter** ([server/rate-limit.ts:13](../server/rate-limit.ts#L13)):

```ts
const results = await redis.multi().incr(key).expire(key, windowSeconds, "NX").ttl(key).exec();
```

`EXPIRE ... NX` يضع الـ TTL فقط إذا لم يكن موجوداً، فالنافذة تبدأ من أول طلب. الحدود الحالية:

| Bucket | الحد |
|---|---|
| login IP+email / email | 5 / 20 في 15 دقيقة |
| booking | 30 / دقيقة / مستخدم |
| staff | 60 / دقيقة / مستخدم 🟡 |
| checkin | 120 / دقيقة / مكتب 🟡 |
| stepup | 5 / 15 دقيقة / مستخدم |

### 12.4 CI على GitHub Actions ✅

[.github/workflows/ci.yml](../.github/workflows/ci.yml):

```mermaid
flowchart LR
    PR["Pull Request → main"] --> J["Job: Lint, typecheck, test<br/>ubuntu-latest, timeout 15min"]
    J --> S["Services: postgres:17 + redis:7<br/>مع healthchecks"]
    S --> C["checkout (SHA-pinned)"]
    C --> N["setup-node 24"]
    N --> P["pnpm/action-setup (الإصدار من packageManager)"]
    P --> I["pnpm install --frozen-lockfile"]
    I --> V["pnpm verify<br/>= lint + typecheck + test"]
```

**ممارسات أمان في CI:**
- `permissions: contents: read` (أقل صلاحية).
- كل Action مثبّت على **commit SHA** كامل وليس tag (حماية من supply-chain attack: لو اختُرق الـ tag لا يتأثر CI).
- `persist-credentials: false` عند checkout.
- `concurrency` يلغي التشغيلات القديمة لنفس الـ PR.
- `--frozen-lockfile`: يفشل إن لم يطابق lockfile ملف `package.json`.

**`typecheck` = `next typegen && tsc --noEmit`:** Next يولّد أنواع المسارات (مثل `PageProps<"/schedule">`) قبل تشغيل TypeScript، حتى تعمل في checkout نظيف.

> **غير موجود (CD):** لا يوجد نشر تلقائي (Continuous Deployment)، ولا `pnpm build` في CI، ولا بيئة staging. البناء يُتحقق منه يدوياً حسب `handoff.md`.

### 12.5 متغيرات البيئة

[env.schema.ts](../env.schema.ts) — مخطط Zod "pure" يمكن استيراده من drizzle-kit والاختبارات، و [env.ts](../env.ts) يغلفه بـ `server-only` ويخزّن النتيجة (lazy).

| المتغير | إلزامي؟ | الغرض |
|---|---|---|
| `NODE_ENV` | لا (development) | |
| `DATABASE_URL` | نعم | يجب أن يكون `postgres://` أو `postgresql://` |
| `REDIS_URL` | نعم | `redis://` أو `rediss://` |
| `DATABASE_POOL_MAX` | لا (10) | حجم الـ pool |
| `TRUSTED_PROXY_HOPS` | لا (1) | عدد الـ proxies الموثوقة أمام التطبيق |
| `DATABASE_URL_TEST`, `REDIS_URL_TEST` | للاختبارات | |

عند الخطأ، الرسالة تذكر **أسماء** المفاتيح الناقصة فقط، وليس القيم.

---

## 13. قرارات التصميم والمقايضات والقيود المعروفة

### 13.1 قرارات التصميم الرئيسية

| القرار | البديل | لماذا هذا؟ | الثمن |
|---|---|---|---|
| Opaque tokens في Redis | JWT | إبطال فوري | قراءة Redis مع كل طلب؛ Redis يصبح نقطة حرجة |
| Pessimistic locking (`FOR UPDATE`) | Optimistic (version column) أو SERIALIZABLE | السباق على آخر مقعد شائع؛ القفل يعطي نتيجة حتمية بلا إعادة محاولات | انتظار على الحصص "الساخنة" (مُخفَّف بالـ timeouts والـ limiter) |
| Idempotency في نفس معاملة العمل | جدول منفصل أو Redis | ذرّية كاملة: المفتاح والأثر يلتزمان معاً | صف إضافي لكل عملية (يُنظف بعد 24h) |
| Result types بدل exceptions | استثناءات | الرفض التجاري يجب أن يُحفظ ويُعاد | كود أطول قليلاً |
| 404 بدل 403 للموارد غير المملوكة | 403 | لا تسريب لوجود المورد | تصحيح الأخطاء أصعب قليلاً |
| Server Actions للواجهة الجديدة | REST لكل شيء | أقل كود، CSRF مدمج، أنواع مشتركة | لا API خارجي لميزات Phase 3 |
| Monolith واحد | Microservices | فريق صغير، معاملات بسيطة | التوسع أفقياً يحتاج انتباهاً (انظر القيود) |
| Archive بدل Delete للخطط | حذف | السجلات القديمة تشير إليها | الجدول يكبر |
| Snapshot لاسم وسعر الخطة | قراءة من الخطة | تعديل الخطة لا يغيّر الماضي | تكرار بيانات |
| Jobs داخل عملية Node | Cron خارجي/Queue | بسيط، بلا بنية إضافية | لا يعمل على serverless |
| 404 للصفحات خارج دور المستخدم | redirect أو 403 | "هذه الصفحة غير موجودة لك" | انظر القيود: HTTP 200 |

### 13.2 القيود المعروفة (Known limitations)

من الكود و `handoff.md`:

**حالة المشروع:**
- كل عمل Phase 3 **غير مُلتزَم** في git. قاعدة بيانات التطوير عند `0001`.
- [README.md](../README.md) ما زال القالب الافتراضي من `create-next-app` ويذكر `npm`، بينما المشروع يستخدم `pnpm` فقط.
- `CLAUDE.md` يذكر `proxy.ts`، لكن الملف غير موجود (وهذا لا يؤثر على الأمان لأن كل نقطة دخول تفحص بنفسها).

**المنطقة الزمنية:**
- `GYM_TIME_ZONE = "UTC"` ثابت ([lib/gym-time.ts](../lib/gym-time.ts)). خطوة السلسلة الأسبوعية 7×24 ساعة بالضبط، وهذا خطأ مع التوقيت الصيفي لو تغيرت المنطقة. (قابلية الضبط مُخطَّطة في Phase 4.)

**التوسع (Scaling):**
- الـ limiter الخاص بالمعاملات **لكل عملية** (per-process). مع N نسخة، الحد الكلي N × pool/2. يجب أن يكون `max_connections` في Postgres ≥ عدد النسخ × `DATABASE_POOL_MAX`.
- الـ jobs تعمل بـ `setInterval` داخل خادم Node. على بيئة serverless يجب استدعاؤها من cron خارجي.

**الأمان:**
- CSP يحتوي `script-src 'unsafe-inline'` (بسبب PPR).
- مع `TRUSTED_PROXY_HOPS=0` يُستخدم `X-Real-IP` الذي قد يزوّره عميل متصل مباشرة (حد البريد يبقى فعالاً).
- إبطال الجلسات بعد الـ commit قد يفشل بعد كل المحاولات، فتبقى جلسة أُنشئت أثناء التغيير حتى تنتهي مدة خمولها (يُسجَّل في الـ log).
- المدير يستطيع تغيير بريد مدرب/موظف بدون step-up (مقبول لأنه لا يوجد استعادة كلمة مرور عبر البريد).
- كل رفض check-in يكتب صف audit (محدود بـ 120/دقيقة لكل مكتب).
- مخططات `searchParams` تستخدم `z.object` (تُسقط المفاتيح المجهولة بدل رفضها) عن قصد، لأن الصفحة لا تستطيع الرد بـ 400.
- سجل التدقيق append-only على مستوى التطبيق فقط، بلا trigger في قاعدة البيانات.
- الوحدات الـ pure (`permissions`, `temp-password`, `errors`, `validation`) بدون `server-only` (لا أسرار فيها).

**الواجهة والتجربة:**
- الصفحات خارج دور المستخدم تعرض صفحة 404 لكن بـ HTTP status 200 (لأن المحتوى يُبث بعد قشرة PPR).
- السعر يُعرض بالدولار دائماً (لا snapshot للعملة في العضوية).
- لا توجد صفحة `/coach` للمدير رغم أنه يملك `attendance:mark:any` (الصفحة تطلب `requirePageRole("coach")` فقط).
- فشل `revalidatePath` بعد commit يُسجَّل ولا يُبلَّغ، فقد تبقى صفحة الموظف قديمة حتى التنقل التالي.

**الاختبارات:**
- `pause-race` ما زال يعتمد على `setTimeout(300)` للمزامنة.

**ميزات مخطط لها (🔜 Phase 4):** الدفع، قوائم الانتظار، الإشعارات، منطقة زمنية قابلة للضبط.

---

## 14. أسئلة مقابلات تقنية مع إجاباتها

### الأساسيات والمعمارية

**س1: صف معمارية المشروع في دقيقة.**
ج: تطبيق Next.js 16 واحد (monolith) بـ App Router. الصفحات Server Components تقرأ البيانات مباشرة. التعديلات عبر Server Actions (للواجهة) أو Route Handlers (REST). كل نقطة دخول تمر بطبقة حدود رفيعة (مصادقة + rate limit + تحويل الأخطاء)، ثم طبقة `server/data` التي تحتوي المنطق والاستعلامات والمعاملات. البيانات في PostgreSQL عبر Drizzle، والجلسات وحدود المعدل والأقفال الموزعة في Redis.

**س2: ما الفرق بين Server Action و Route Handler، ومتى تستخدم كلاً منهما؟**
ج: Server Action دالة تُستدعى من React وكأنها محلية، Next يحوّلها لطلب POST ويحميها من CSRF تلقائياً. Route Handler هو endpoint HTTP كلاسيكي. هنا Server Actions للواجهة، و REST للعملاء الخارجيين والتوافق مع Phase 1/2. في الحالتين يجب التحقق من المستخدم والمدخلات، لأن Server Action قابلة للاستدعاء من أي أحد.

**س3: لماذا معاملات Server Actions من نوع `unknown`؟**
ج: لأن Server Action endpoint عام في الحقيقة. أنواع TypeScript تختفي وقت التشغيل، والمهاجم يستطيع إرسال أي شيء. لذلك طبقة البيانات تمرر كل مدخل على Zod `.strict()`.

### قواعد البيانات والتزامن

**س4: كيف تمنع حجز أكثر من سعة الحصة عند الضغط المتزامن؟**
ج: داخل معاملة READ COMMITTED، أقفل صف الحصة بـ `SELECT ... FOR UPDATE`، ثم أعدّ الحجوزات تحت القفل. كل كاتب لحجوزات الحصة يأخذ نفس القفل، فالعدّ دقيق. والاختبار يشغّل 10 متسابقين على آخر مقعد 20 مرة ويتأكد من فائز واحد بالضبط.

**س5: لماذا لم تستخدم SERIALIZABLE؟**
ج: SERIALIZABLE تكتشف التعارض وترمي `40001`، وعليك إعادة المحاولة. القفل الصريح يجعل المعاملة الثانية تنتظر ثم تحصل على جواب حتمي (`CLASS_FULL`) بلا إعادة. كذلك أسهل في الفهم والاختبار. ومع ذلك، الكود يعامل `40001` كخطأ مؤقت (`BUSY`) احتياطاً.

**س6: ما فائدة الـ partial unique index إذا كان هناك قفل؟**
ج: دفاع في العمق (defense in depth). لو كتب أحد مستقبلاً مساراً ينسى القفل، قاعدة البيانات نفسها ترفض الحجز المكرر. والإدراج داخل savepoint حتى لا يُفسد خطأ القيد المعاملة كلها، فنحفظ `ALREADY_BOOKED` كرد idempotent.

**س7: ما الفرق بين `FOR UPDATE` و `FOR NO KEY UPDATE`، ولماذا استُخدم الثاني على `users`؟**
ج: كلاهما قفل حصري للكتابة، لكن `FOR UPDATE` يتعارض مع `FOR KEY SHARE`، وهو القفل الذي يأخذه Postgres تلقائياً على الصف الأب عند إدراج صف ابن يشير إليه بـ Foreign key. لو قفلنا المستخدم بـ `FOR UPDATE`، كل إدراج لحجز أو audit لهذا المستخدم سينتظر بلا داعٍ. `FOR NO KEY UPDATE` يكفي لأننا لا نغيّر المفتاح الأساسي.

**س8: كيف تتجنب Deadlocks؟**
ج: بترتيب أقفال عام موحد: idempotency key ← users ← memberships ← gym_classes (تصاعدياً بالـ id) ← bookings. كل المعاملات تتبعه. الـ jobs تستخدم `SKIP LOCKED` فلا تنتظر أصلاً. وهناك `lock_timeout = 2s` كشبكة أمان، واختبار ضغط بـ 200 عملية عشوائية مختلطة يتأكد من عدم حدوث deadlock.

**س9: ماذا يحدث لو أصبحت حصة "ساخنة" ومئات ينتظرون قفلها؟**
ج: ثلاث طبقات: (1) Limiter داخل العملية يسمح لنصف الـ pool فقط بالمعاملات القافلة، والباقي ينتظر ثانية ثم يأخذ `BUSY`. (2) `lock_timeout = 2s`. (3) `statement_timeout = 5s`. فلا يُستنزف الـ pool، وصفحات القراءة تبقى تعمل. العميل يرى `503` مع `Retry-After` ويعيد بنفس idempotency key.

**س10: ما مشكلة `pause-race` التي اكتُشفت؟**
ج: كانت `bookClass` تقرأ العضوية بدون قفل. حجز يمر بالفحص، ثم يوقف الموظف العضوية ويحرر الحجوزات، ثم يلتزم الحجز، فيبقى حجز لعضو موقوف. الإصلاح: `FOR SHARE` على العضوية قبل قفل الحصة. الإيقاف يأخذ `FOR NO KEY UPDATE` على نفس الصف، فأحدهما ينتظر الآخر، والاختبار يعيد إنتاج التداخل بشكل حتمي.

### Idempotency

**س11: اشرح تنفيذ الـ idempotency.**
ج: العميل يولّد UUID لكل نيّة. الخادم يُدرج `(user, scope, key, hash)` بـ `ON CONFLICT DO NOTHING` **داخل نفس معاملة العمل**. إذا نجح الإدراج ننفذ العمل ونحفظ الرد في نفس الصف ونلتزم. إذا تعارض، نقرأ الصف: hash مختلف ← 422، hash مطابق ← نعيد الرد المحفوظ. الأخطاء المؤقتة تتراجع بالكامل حتى المفتاح، فالإعادة بنفس المفتاح تعمل.

**س12: ماذا يحدث لو وصل طلبان بنفس المفتاح في نفس اللحظة؟**
ج: الإدراج الثاني يصطدم بالـ unique index وينتظر حتى تلتزم المعاملة الأولى أو تتراجع. إن التزمت، يقرأ ردها ويعيده. إن تراجعت، يحصل هو على المفتاح وينفذ. النتيجة: تنفيذ واحد.

**س13: لماذا لا تُخزَّن كلمة المرور المؤقتة في رد الـ idempotency؟**
ج: لأن الرد المحفوظ يبقى 24 ساعة في `jsonb`. دالة `redact` تستبدل كلمة المرور بـ `null` قبل التخزين. الطلب الأول فقط يحصل عليها؛ الإعادة ترجع الحساب بدونها، وإن ضاعت يُعاد إصدار كلمة جديدة.

**س14: كيف تتعامل الواجهة مع انقطاع الشبكة أثناء الحجز؟**
ج: لا تقول "لم يُحجز" لأنها لا تعرف. تعرض "لم نستطع التأكد"، تعمل `router.refresh()` لتجلب الحالة الحقيقية من الخادم، وتحتفظ بنفس المفتاح. لو ضغط "Try again"، الخادم يعيد الرد المحفوظ بدل حجز ثانٍ.

### الأمان

**س15: لماذا جلسات Redis وليس JWT؟**
ج: الإبطال الفوري. تغيير كلمة المرور أو الدور أو تعطيل الحساب يحذف كل جلسات المستخدم فوراً. مع JWT تحتاج قائمة سوداء، وهذا يعيدك لتخزين مركزي على أي حال.

**س16: كيف تحمي من User enumeration في تسجيل الدخول؟**
ج: (1) رسالة خطأ واحدة لكل الحالات (بريد خطأ، كلمة خطأ، حساب معطل، كلمة مؤقتة منتهية). (2) Argon2 يعمل دائماً حتى لو البريد غير موجود (dummy hash)، فالتوقيت متقارب.

**س17: ما هو IDOR وكيف تمنعه هنا؟**
ج: أن يغيّر المستخدم ID في الطلب فيصل لمورد غيره. الحل: الـ scope في `WHERE` نفسه (`id = ? AND user_id = session.id`)، والمستخدم من الجلسة دائماً وليس من المدخلات، والرد 404 وليس 403 حتى لا نؤكد وجود المورد. وللموظفين: `findManageableAccount` يقيّد بالأدوار المسموح لهم بإدارتها.

**س18: كيف تحمي Route Handlers من CSRF؟**
ج: الكوكي `SameSite=Lax` (لا يُرسل مع POST عبر المواقع)، إضافة لـ `assertSameOrigin`: يرفض `Sec-Fetch-Site: cross-site`، ويقارن `Origin` مع `Host`. المتصفحات ترسل هذه الـ headers والسكربتات لا تستطيع تزويرها. Server Actions محمية من Next نفسه.

**س19: ما مشكلة Rate limit لكل بريد، وكيف حُلّت؟**
ج: المهاجم يستطيع ملء العدّاد فيقفل حساب الضحية (DoS). الحل: Device cookie حسب OWASP. المتصفح الذي سجّل الدخول بنجاح سابقاً لهذا الحساب يُعفى من حد البريد، لكن ليس من حد IP+email. وهو ليس وسيلة مصادقة؛ كلمة المرور ما زالت مطلوبة.

**س20: لماذا لا تسجّل رسالة الخطأ الكاملة في الـ log؟**
ج: رسائل Drizzle تتضمن جملة SQL وقيمها، وقد تحتوي password hash أو بريداً. `safeErrorSummary` يسجّل اسم الخطأ و SQLSTATE واسم القيد فقط، وهذا يكفي للتشخيص.

**س21: لماذا تُبطَل الجلسات قبل التغيير وبعده؟**
ج: لأن Redis و Postgres لا يلتزمان معاً. قبل التغيير: لو Redis معطّل نرمي خطأ ولم يتغير شيء، فـ "حاول مرة أخرى" صحيحة. بعد الـ commit: لحذف أي جلسة أُنشئت أثناء التغيير، مع إعادة محاولة ثم log، دون رمي خطأ لأن التغيير حدث فعلاً.

### الاختبارات والعمليات

**س22: لماذا اختبارات Integration على قاعدة بيانات حقيقية بدل mocks؟**
ج: لأن الصحة هنا تعتمد على سلوك Postgres: الأقفال، الفهارس الجزئية، CHECK، READ COMMITTED. Mock لن يكشف سباقاً أبداً. وهناك حماية تمنع تشغيلها إلا على قاعدة محلية اسمها ينتهي بـ `_test`.

**س23: كيف تتأكد أن اختبار التزامن يختبر فعلاً شيئاً؟**
ج: Mutation testing: احذف القفل عمداً وتأكد أن الاختبار يفشل. وكرر اختبار السباق 20 مرة لأن الفشل احتمالي. واستخدم تداخلاً حتمياً (إيقاف معاملة في نقطة محددة) عندما تريد إعادة إنتاج سيناريو بعينه.

**س24: كيف تضمن ألا ينسى مطوّر فحص المصادقة في endpoint جديد؟**
ج: اختبار "boundary sweep" يكتشف كل `route.ts` و `actions.ts` تلقائياً ويتأكد أن كلاً منها يرفض المستخدم غير المسجّل وجلسة كلمة المرور المؤقتة. والعدد متوقع بالضبط، فإضافة endpoint تجبرك على تحديث الاختبار.

**س25: كيف تضمن أن الـ job لا يعمل مرتين مع عدة خوادم؟**
ج: قفل Redis `SET key token NX EX ttl` حيث الـ TTL أقل قليلاً من الفترة. أول خادم يأخذه يعمل، والباقون يتخطون. عند الفشل يُحرّر القفل بسكربت Lua يتحقق من الـ token. وداخل قاعدة البيانات `FOR UPDATE SKIP LOCKED` يمنع التعارض مع عمليات الموظفين.

**س26: ما الذي ستغيّره لو انتقلت إلى الإنتاج على عدة نسخ؟**
ج: (1) ضبط `TRUSTED_PROXY_HOPS` حسب البنية الفعلية. (2) `max_connections` ≥ النسخ × pool. (3) نقل الـ jobs لـ cron خارجي إن كانت serverless. (4) HTTPS إلزامي (HSTS و `upgrade-insecure-requests`). (5) Redis بتوفر عالٍ لأن تعطّله يوقف تسجيل الدخول. (6) إضافة `pnpm build` و CD للـ pipeline. (7) ربما trigger في Postgres يجعل `audit_events` append-only فعلياً.

---

## 15. ملحق: مقارنة سريعة مع ASP.NET Core

| المفهوم في هذا المشروع | المقابل في ASP.NET Core |
|---|---|
| Server Component page | Razor Page `OnGetAsync` / MVC Controller GET يرجع View |
| Server Action | Razor Page handler `OnPostAsync` / Controller POST مع `[ValidateAntiForgeryToken]` |
| Route Handler (`route.ts`) | Minimal API endpoint / `[ApiController]` |
| `route()` wrapper | Middleware + Exception filter + `ProblemDetails` |
| `requireUser()` / `requireRole()` | `[Authorize]` / `[Authorize(Roles = "admin")]` |
| `PERMISSIONS` + `assertCanAny` | Policy-based authorization (`AddPolicy` + `IAuthorizationRequirement`) |
| `bookingScope` (owner filter) | Resource-based authorization / EF Core Global Query Filter |
| Redis session + `__Host-session` cookie | Cookie authentication + `ITicketStore` على Redis |
| `getSession` مع React `cache` | خدمة `Scoped` في DI (مرة لكل طلب) |
| Zod `.strict()` | FluentValidation / DataAnnotations + رفض الحقول الزائدة |
| `getEnv()` + Zod | `IOptions<T>` + `ValidateOnStart()` |
| Drizzle schema + drizzle-kit | EF Core model + `dotnet ef migrations` |
| `db.transaction(..., { isolationLevel: "read committed" })` | `BeginTransactionAsync(IsolationLevel.ReadCommitted)` |
| `.for("update")` | `FromSql("SELECT ... FOR UPDATE")` (EF لا يدعمه مباشرة) أو `UPDLOCK` في SQL Server |
| nested `tx.transaction` (savepoint) | `transaction.CreateSavepointAsync()` |
| `createLimiter` | `SemaphoreSlim.WaitAsync(timeout)` |
| `consumeRateLimit` (Redis) | `Microsoft.AspNetCore.RateLimiting` (لكنه في الذاكرة؛ هنا موزّع) |
| `instrumentation.ts` + `scheduleRecurring` | `IHostedService` / `BackgroundService` أو Hangfire |
| `hashPassword` (Argon2id) | `PasswordHasher<TUser>` (PBKDF2) أو مكتبة Argon2 |
| `AppError` + Result types | Custom exceptions / `Result<T>` / OneOf |
| `security-headers.ts` | Middleware يضيف headers أو NWebsec |
| `import "server-only"` | لا مقابل مباشر؛ الفصل في .NET يكون بين مشاريع (projects) |
| Vitest + Postgres حقيقي | xUnit + Testcontainers + `WebApplicationFactory` |
| Testing Library (React) | bUnit (Blazor) |
| `revalidatePath` | Output caching invalidation (`IOutputCacheStore.EvictByTagAsync`) |

---

## مراجع داخل المشروع

- [CLAUDE.md](../CLAUDE.md): قواعد المشروع (الأمان، git، بوابات الجودة).
- [docs/handoff.md](handoff.md): سجل كل مرحلة، نتائج الاختبارات، قوائم الاختبار اليدوي، نتائج تدقيق الأمان.
- [.claude/skills/security-audit/SKILL.md](../.claude/skills/security-audit/SKILL.md): قائمة فحص الأمان قبل كل PR.

### ترتيب مقترح لقراءة الكود

1. [db/schema/](../db/schema/): افهم البيانات أولاً.
2. [server/auth/permissions.ts](../server/auth/permissions.ts) و [server/auth/session.ts](../server/auth/session.ts): من يستطيع ماذا.
3. [server/http.ts](../server/http.ts) و [app/api/bookings/route.ts](../app/api/bookings/route.ts): شكل الطلب.
4. [server/data/idempotent-tx.ts](../server/data/idempotent-tx.ts) و [server/data/idempotency.ts](../server/data/idempotency.ts): المعاملات.
5. [server/data/bookings.ts](../server/data/bookings.ts): أهم منطق في المشروع.
6. [test/integration/booking-concurrency.int.test.ts](../test/integration/booking-concurrency.int.test.ts): كيف يُثبت أنه يعمل.
7. [components/booking/book-button.tsx](../components/booking/book-button.tsx): كيف تستخدمه الواجهة.
8. [server/data/membership-lifecycle.ts](../server/data/membership-lifecycle.ts) و [server/data/members.ts](../server/data/members.ts): عمليات Phase 3.
