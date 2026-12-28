import type { Resources } from './en.js';
export const ar: Resources = {
  app: { adminTitle: 'IT EYES — الإدارة', trayTitle: 'IT EYES' },
  common: { language: 'اللغة', save: 'حفظ', cancel: 'إلغاء', back: 'رجوع', search: 'بحث', loading: 'جارٍ التحميل…', never: 'أبدًا', yes: 'نعم', no: 'لا', error: 'خطأ' },
  login: {
    title: 'تسجيل دخول المسؤول', username: 'اسم المستخدم', password: 'كلمة المرور', totp: 'رمز تطبيق المصادقة (أو رمز الاسترداد)',
    submit: 'تسجيل الدخول', failed: 'فشل تسجيل الدخول. تحقّق من بياناتك.', locked: 'الحساب مقفل. حاول مجددًا بعد {{until}}.',
    notConfigured: 'لم يتم إعداد هذا التطبيق بعد. ضع ملف المسؤول في: {{path}}',
  },
  nav: { dashboard: 'لوحة التحكم', pending: 'أجهزة جديدة', audit: 'سجل التدقيق', settings: 'الإعدادات', logout: 'تسجيل الخروج' },
  dashboard: {
    title: 'كل الأجهزة', filterAll: 'الكل', filterOnline: 'متصل', filterOffline: 'غير متصل', filterProblems: 'يحتاج إلى متابعة',
    colUser: 'المستخدم', colPc: 'اسم الجهاز', colIp: 'IP', colStatus: 'الحالة', colCpu: 'المعالج', colRam: 'الذاكرة', colDisk: 'مساحة القرص الحرة',
    colOs: 'ويندوز', colBoot: 'آخر تشغيل', colProblems: 'المشكلات', online: 'متصل', offline: 'غير متصل', empty: 'لا توجد أجهزة بعد.',
    summary: 'المجموع: {{total}} · متصل: {{online}} · أحمر: {{red}} · برتقالي: {{orange}}',
  },
  health: {
    offline: 'الجهاز غير متصل', diskLow: 'مساحة القرص {{p}} منخفضة', cpuHigh: 'استهلاك مرتفع للمعالج', ramHigh: 'استهلاك مرتفع للذاكرة', openProblems: 'مشكلات مفتوحة',
  },
  device: {
    history: 'آخر 7 أيام', cpu: 'المعالج %', ram: 'الذاكرة %', disk: 'أدنى مساحة حرة للقرص %', software: 'البرامج المثبتة',
    swName: 'الاسم', swVersion: 'الإصدار', swPublisher: 'الناشر', swInstalled: 'تاريخ التثبيت', enrolled: 'تاريخ التسجيل', lastSeen: 'آخر ظهور',
    revoke: 'إلغاء اعتماد هذا الجهاز', revokeConfirm: 'إلغاء اعتماد {{name}}؟ سيتم فصله ويجب تسجيله من جديد.', noData: 'لا توجد بيانات بعد.',
  },
  pending: {
    title: 'أجهزة بانتظار الموافقة', explain: 'وافق فقط على الأجهزة التي ثبّتها بنفسك. قارن البصمة بالبصمة الظاهرة على الجهاز.',
    approve: 'موافقة', reject: 'رفض', fingerprint: 'البصمة', requested: 'تاريخ الطلب', empty: 'لا توجد أجهزة بالانتظار.',
  },
  audit: { title: 'سجل التدقيق', time: 'الوقت', actor: 'من', action: 'الإجراء', target: 'الهدف', details: 'التفاصيل' },
  tray: {
    statusConnected: 'متصل بالدعم الفني', statusDisconnected: 'غير متصل بالدعم الفني', statusPending: 'بانتظار موافقة قسم المعلوماتية على هذا الجهاز',
    openPrivacy: 'ما الذي يجمعه IT EYES', quit: 'إغلاق',
  },
  privacy: {
    title: 'IT EYES على هذا الجهاز',
    intro: 'تستخدم شركتك IT EYES حتى يتمكّن فريق المعلوماتية من اكتشاف مشكلات الجهاز وإصلاحها بسرعة.',
    collectTitle: 'ما الذي يتم جمعه',
    collect1: 'حالة الجهاز: المعالج، الذاكرة، مساحة القرص، إصدار ويندوز، وقت التشغيل، عنوان الشبكة.',
    collect2: 'قائمة البرامج المثبتة.',
    collect3: 'تحذيرات ويندوز (مثل أخطاء القرص أو التحديثات).',
    collect4: 'الرسائل ولقطات الشاشة التي تختار إرسالها إلى قسم المعلوماتية.',
    notTitle: 'ما لا يتم جمعه أبدًا',
    not1: 'لا تسجيل لضغطات المفاتيح، ولا كاميرا، ولا ميكروفون، ولا تسجيل للشاشة.',
    screenTitle: 'من يمكنه رؤية شاشتك',
    screen1: 'مسؤول المعلوماتية فقط ({{admin}}).',
    screen2: 'سيظهر لك دائمًا شريط يحمل اسمه أثناء مشاهدته لشاشتك.',
    screen3: 'للتحكم في جهازك يجب أن يطلب إذنك أولًا. إذا لم يكن أحد أمام الجهاز، يظهر إشعار ويتم تسجيل السبب.',
    logTitle: 'كل شيء مسجَّل',
    log1: 'كل مشاهدة للشاشة وجلسة تحكم عن بُعد وأمر ونقل ملفات تُسجَّل في سجل التدقيق.',
    accept: 'فهمت',
  },
};
