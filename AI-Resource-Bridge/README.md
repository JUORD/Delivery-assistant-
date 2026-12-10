# AI Resource Bridge

تطبيق Android محلي يربط نموذج ذكاء اصطناعي بالويب. النموذج يحدد المورد والمواصفات، بينما ينفذ الهاتف البحث والفحص والتنزيل محلياً ثم يعيد نتائج منظمة.

## الحالة الحالية

تم إنشاء غلاف التطبيق الأولي باستخدام Expo وReact Native وTypeScript. لا تزال وظائف الذكاء الاصطناعي والبحث والفحص والتنزيل غير منفذة.

## التقنية الأساسية

- Android + React Native + TypeScript
- Expo SDK 58.1.2
- React 19.3 وReact Native 0.88.2
- اختبارات تأسيسية باستخدام Node.js Test Runner
- لا توجد مفاتيح API أو أسرار ضمن المستودع

## الهيكل

```text
AI-Resource-Bridge/
  App.tsx
  app.json
  package.json
  tsconfig.json
  tests/
    project-smoke.test.mjs
  docs/
    PROJECT_PLAN.md
    ARCHITECTURE.md
    FOUNDATION_AUDIT.md
  src/
    ai/contracts.ts
    search/contracts.ts
    security/policy.ts
    types/resources.ts
```

## المتطلبات

- Node.js 22.13 أو أحدث
- npm
- Android Studio وAndroid SDK لبناء Android محلياً

## التشغيل

من داخل مجلد `AI-Resource-Bridge`:

```bash
npm install
npm run typecheck
npm test
npm run expo:check
npm start
```

لتشغيل نسخة Android native بعد إعداد بيئة Android:

```bash
npm run android
```

## الخطوة التالية

مخططات تحقق وقت التشغيل للأدوات الأربع موجودة الآن في `src/validation`، مع اختبارات قبول ورفض. الخطوة التالية هي ربطها بموزّع الأدوات قبل أي تنفيذ فعلي.

## الأمان

لا تضف مفاتيح API إلى ملفات المصدر أو Git. عند تنفيذ تكامل المزود، يجب استخدام تخزين أسرار محلي مناسب للمنصة، مع تنقيح السجلات وعدم إرسال بيانات الاعتماد إلى النموذج.
