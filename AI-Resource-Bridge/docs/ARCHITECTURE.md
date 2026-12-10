# معمارية AI Resource Bridge

## المسار المستهدف

```text
User
 |
 v
Android App
 |
 +---- AI Provider Adapter (لم يُربط بعد)
 |          |
 |          v
 |      Tool Dispatcher
 |          |
 |          +---- Runtime Schemas
 |          |
 |          +---- Search Coordinator
 |          |          |
 |          |          +---- Source Adapters
 |          |                     |
 |          |                     +---- Offline Demo Source
 |          |                     +---- External Providers (لاحقاً)
 |          |
 |          +---- Inspect Pipeline (لاحقاً)
 |          |
 |          +---- Download Manager (لاحقاً)
 |                     |
 |                     +---- App Files + SQLite (لاحقاً)
 |
 +---- Safe URL Guard
            |
            v
       JS HTTP Orchestrator
            |
            v
       Native Android OkHttp
       Pinned DNS + TLS + one-hop requests
```

## ما يعمل حالياً

- **Runtime Schemas:** التحقق من مدخلات الأدوات ورفض القيم غير الصالحة.
- **Tool Dispatcher:** اختيار handler مسجل فقط، وعدم منح النموذج صلاحية الموافقة على التنزيل.
- **Search Coordinator:** تشغيل المصادر بالتوازي، حدود النتائج، إزالة التكرار، timeout، وإلغاء المصادر عند الحاجة.
- **Source Adapter:** تحويل نتائج المصادر إلى نموذج موحد مع provenance.
- **Offline Demo Source:** مصدر تجريبي ثابت لا يحتاج اتصالاً بالإنترنت.
- **Safe URL Guard:** التحقق من الوجهة وعناوين DNS وإعادة التحقق من التحويلات.
- **Native HTTP Transport:** تنفيذ GET/HEAD لقفزة واحدة، مع DNS pinning، تعطيل التحويلات التلقائية، TLS الافتراضي، حدود الحجم والوقت، والإلغاء.

## ما لم يُربط بعد

1. مزود ذكاء اصطناعي فعلي وتبادل Tool Calls.
2. محلل DNS فعلي يمد Safe URL Guard بكل عناوين A/AAAA.
3. مزودات بحث خارجية حقيقية.
4. فحص الموارد وقراءة metadata والملفات.
5. تنزيل الملفات إلى التخزين الخاص بالتطبيق والتحقق منها.
6. قاعدة بيانات SQLite وسجل العمليات.
7. واجهة موافقة المستخدم وإدارة المفاتيح والأذونات.

## قواعد معمارية

- النموذج يقرر ما الذي يبحث عنه، لكنه لا يملك صلاحية تجاوز سياسات التطبيق.
- صفحات الويب والبيانات الخارجية غير موثوقة ولا تُعامل كتعليمات.
- كل مرشح يحتفظ بمعرف ومصدر ورابط وحالة تحقق.
- لا يُنفذ أي تنزيل إلا لمورد معروف وبعد موافقة موثوقة من التطبيق.
- كل تحويل URL يمر عبر Safe URL Guard من جديد.
- طبقة Android الأصلية لا تتبع التحويلات تلقائياً ولا تستخدم DNS غير المثبت بعد التحقق.
- نجاح CI لا يعادل اختباراً على جهاز Android فعلي.
