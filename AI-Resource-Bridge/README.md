# AI Resource Bridge

تطبيق Android محلي يربط نموذج ذكاء اصطناعي بالويب. النموذج يحدد المورد والمواصفات، بينما ينفذ الهاتف البحث والفحص والتنزيل محلياً ثم يعيد نتائج منظمة.

## الحالة الحالية
هذا هو الهيكل الأولي فقط: وثائق، أنواع بيانات، وعقود بين الوحدات. لم ينفذ بعد اتصال OpenAI أو التصفح أو التنزيل.

## التقنية المستهدفة
- Android + React Native + TypeScript
- Expo Development Build عند الحاجة
- OpenAI API عبر طبقة AIProvider قابلة للاستبدال
- API/HTTP أولاً، ثم WebView عند الضرورة
- SQLite للبيانات الوصفية، وتخزين التطبيق للملفات

## الهيكل
```text
docs/
  PROJECT_PLAN.md
  ARCHITECTURE.md
src/
  ai/contracts.ts
  search/contracts.ts
  security/policy.ts
  types/resources.ts
```

## الترتيب التالي
1. إنشاء تطبيق Expo وتشغيله.
2. إعداد مزود الذكاء الاصطناعي وتخزين المفتاح بأمان.
3. تنفيذ Tool Calling وTool Dispatcher.
4. إضافة موصل موارد أولي.
5. تنفيذ التحقق والتنزيل المحلي والاختبارات.
