/**
 * Plain-language problem texts. The title is what the employee sees in the notification,
 * the body is the FIRST chat message. Keep them short, calm and without jargon.
 */
export const PROBLEM_KINDS = [
  'disk_low', 'cpu_high', 'ram_high', 'smart', 'event_critical', 'service_stopped', 'update_failed',
  'av_off', 'firewall_off', 'network', 'offline', 'uptime', 'temperature', 'user_request',
] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

type Texts = Record<ProblemKind, { title: string; body: string; admin: string }>;

export const problemTexts: Record<'en' | 'fr' | 'ar', Texts> = {
  en: {
    disk_low: { title: 'Your disk is almost full', body: 'Your {{drive}} drive has only {{free}} free. This can make your PC slow or stop programs from saving files. IT has been told and will help you.', admin: 'Low disk space on {{drive}} ({{free}} free)' },
    cpu_high: { title: 'Your PC is working very hard', body: 'Your PC has been very busy for more than {{minutes}} minutes. It may feel slow. IT has been told and will look at it.', admin: 'High CPU for {{minutes}}+ min ({{value}}%)' },
    ram_high: { title: 'Your PC is low on memory', body: 'Your PC has been using almost all of its memory for more than {{minutes}} minutes. Closing programs you do not need can help. IT has been told.', admin: 'High memory use for {{minutes}}+ min ({{value}}%)' },
    smart: { title: 'Your disk may be failing', body: 'Windows reports that a disk in your PC may be failing. Please save your work often. IT has been told and will contact you.', admin: 'Disk health warning: {{disk}} ({{status}})' },
    event_critical: { title: 'Windows reported a serious error', body: 'Windows recorded a serious error on your PC. You do not need to do anything now. IT has been told and will check it.', admin: 'Critical Windows event: {{source}} ({{eventId}})' },
    service_stopped: { title: 'A Windows service has stopped', body: 'A part of Windows ("{{service}}") has stopped. Some things may not work. IT has been told and will fix it.', admin: 'Service stopped: {{service}}' },
    update_failed: { title: 'Windows updates are failing', body: 'Windows could not install some updates. IT has been told and will fix it. Please do not turn off your PC during updates.', admin: 'Windows Update failures ({{count}} in 7 days)' },
    av_off: { title: 'Virus protection is off', body: 'Virus protection is turned off on your PC. Please be careful with emails and downloads. IT has been told and will turn it back on.', admin: 'Antivirus disabled' },
    firewall_off: { title: 'The firewall is off', body: 'The Windows firewall is turned off on your PC. IT has been told and will turn it back on.', admin: 'Firewall disabled ({{profiles}})' },
    network: { title: 'Network problem', body: 'Your PC has trouble with the network ({{detail}}). Internet or shared folders may be slow or not work. IT has been told.', admin: 'Network problem: {{detail}}' },
    offline: { title: 'PC offline', body: 'This PC has not been connected for a long time.', admin: 'PC offline for {{hours}}+ hours' },
    uptime: { title: 'Please restart your PC', body: 'Your PC has not been restarted for {{days}} days. Restarting it at the end of the day helps it stay fast and install updates.', admin: 'Not restarted for {{days}} days' },
    temperature: { title: 'Your PC is too hot', body: 'Your PC is running very hot ({{value}} °C). Make sure its air vents are not blocked. IT has been told.', admin: 'High temperature ({{value}} °C)' },
    user_request: { title: 'Help request', body: '', admin: 'Help request from {{user}}' },
  },
  fr: {
    disk_low: { title: 'Votre disque est presque plein', body: 'Votre lecteur {{drive}} n’a plus que {{free}} de libre. Votre PC peut devenir lent ou ne plus enregistrer de fichiers. L’informatique est prévenue et va vous aider.', admin: 'Espace disque faible sur {{drive}} ({{free}} libres)' },
    cpu_high: { title: 'Votre PC travaille beaucoup', body: 'Votre PC est très occupé depuis plus de {{minutes}} minutes. Il peut sembler lent. L’informatique est prévenue et va regarder.', admin: 'CPU élevé depuis {{minutes}}+ min ({{value}} %)' },
    ram_high: { title: 'Votre PC manque de mémoire', body: 'Votre PC utilise presque toute sa mémoire depuis plus de {{minutes}} minutes. Fermer les programmes inutiles peut aider. L’informatique est prévenue.', admin: 'Mémoire très utilisée depuis {{minutes}}+ min ({{value}} %)' },
    smart: { title: 'Votre disque est peut-être en panne', body: 'Windows signale qu’un disque de votre PC est peut-être en train de tomber en panne. Enregistrez souvent votre travail. L’informatique est prévenue et va vous contacter.', admin: 'Alerte santé disque : {{disk}} ({{status}})' },
    event_critical: { title: 'Windows a signalé une erreur grave', body: 'Windows a enregistré une erreur grave sur votre PC. Vous n’avez rien à faire pour l’instant. L’informatique est prévenue et va vérifier.', admin: 'Événement Windows critique : {{source}} ({{eventId}})' },
    service_stopped: { title: 'Un service Windows s’est arrêté', body: 'Une partie de Windows (« {{service}} ») s’est arrêtée. Certaines choses peuvent ne pas fonctionner. L’informatique est prévenue et va corriger.', admin: 'Service arrêté : {{service}}' },
    update_failed: { title: 'Les mises à jour Windows échouent', body: 'Windows n’a pas pu installer certaines mises à jour. L’informatique est prévenue et va corriger. N’éteignez pas votre PC pendant les mises à jour.', admin: 'Échecs Windows Update ({{count}} en 7 jours)' },
    av_off: { title: 'La protection antivirus est désactivée', body: 'La protection antivirus est désactivée sur votre PC. Soyez prudent avec les e-mails et les téléchargements. L’informatique est prévenue et va la réactiver.', admin: 'Antivirus désactivé' },
    firewall_off: { title: 'Le pare-feu est désactivé', body: 'Le pare-feu Windows est désactivé sur votre PC. L’informatique est prévenue et va le réactiver.', admin: 'Pare-feu désactivé ({{profiles}})' },
    network: { title: 'Problème de réseau', body: 'Votre PC a un problème de réseau ({{detail}}). Internet ou les dossiers partagés peuvent être lents ou ne pas fonctionner. L’informatique est prévenue.', admin: 'Problème réseau : {{detail}}' },
    offline: { title: 'PC hors ligne', body: 'Ce PC n’est plus connecté depuis longtemps.', admin: 'PC hors ligne depuis {{hours}}+ heures' },
    uptime: { title: 'Merci de redémarrer votre PC', body: 'Votre PC n’a pas été redémarré depuis {{days}} jours. Le redémarrer en fin de journée l’aide à rester rapide et à installer les mises à jour.', admin: 'Pas redémarré depuis {{days}} jours' },
    temperature: { title: 'Votre PC chauffe trop', body: 'Votre PC est très chaud ({{value}} °C). Vérifiez que ses grilles d’aération ne sont pas bouchées. L’informatique est prévenue.', admin: 'Température élevée ({{value}} °C)' },
    user_request: { title: 'Demande d’aide', body: '', admin: 'Demande d’aide de {{user}}' },
  },
  ar: {
    disk_low: { title: 'القرص ممتلئ تقريبًا', body: 'لم يبقَ في القرص {{drive}} سوى {{free}} من المساحة الحرة. قد يصبح جهازك بطيئًا أو تتوقف البرامج عن حفظ الملفات. تم إبلاغ قسم المعلوماتية وسيساعدك.', admin: 'مساحة منخفضة على {{drive}} ({{free}} حرة)' },
    cpu_high: { title: 'جهازك يعمل بجهد كبير', body: 'جهازك مشغول جدًا منذ أكثر من {{minutes}} دقيقة وقد يبدو بطيئًا. تم إبلاغ قسم المعلوماتية وسيتحقق من الأمر.', admin: 'استهلاك مرتفع للمعالج منذ {{minutes}}+ دقيقة ({{value}}%)' },
    ram_high: { title: 'ذاكرة جهازك شبه ممتلئة', body: 'يستخدم جهازك كل ذاكرته تقريبًا منذ أكثر من {{minutes}} دقيقة. إغلاق البرامج غير الضرورية قد يساعد. تم إبلاغ قسم المعلوماتية.', admin: 'استهلاك مرتفع للذاكرة منذ {{minutes}}+ دقيقة ({{value}}%)' },
    smart: { title: 'قد يكون القرص معطلًا', body: 'يشير ويندوز إلى أن أحد أقراص جهازك قد يتعطل. احفظ عملك باستمرار. تم إبلاغ قسم المعلوماتية وسيتواصل معك.', admin: 'تحذير صحة القرص: {{disk}} ({{status}})' },
    event_critical: { title: 'سجّل ويندوز خطأً خطيرًا', body: 'سجّل ويندوز خطأً خطيرًا على جهازك. لا تحتاج إلى فعل شيء الآن. تم إبلاغ قسم المعلوماتية وسيتحقق منه.', admin: 'حدث ويندوز حرج: {{source}} ({{eventId}})' },
    service_stopped: { title: 'توقفت خدمة في ويندوز', body: 'توقف جزء من ويندوز («{{service}}»). قد لا تعمل بعض الأشياء. تم إبلاغ قسم المعلوماتية وسيصلح المشكلة.', admin: 'خدمة متوقفة: {{service}}' },
    update_failed: { title: 'فشل تثبيت تحديثات ويندوز', body: 'لم يتمكن ويندوز من تثبيت بعض التحديثات. تم إبلاغ قسم المعلوماتية وسيصلح الأمر. لا تُطفئ جهازك أثناء التحديثات.', admin: 'فشل تحديثات ويندوز ({{count}} خلال 7 أيام)' },
    av_off: { title: 'الحماية من الفيروسات متوقفة', body: 'الحماية من الفيروسات متوقفة على جهازك. كن حذرًا مع الرسائل والتنزيلات. تم إبلاغ قسم المعلوماتية وسيعيد تشغيلها.', admin: 'مضاد الفيروسات متوقف' },
    firewall_off: { title: 'جدار الحماية متوقف', body: 'جدار حماية ويندوز متوقف على جهازك. تم إبلاغ قسم المعلوماتية وسيعيد تشغيله.', admin: 'جدار الحماية متوقف ({{profiles}})' },
    network: { title: 'مشكلة في الشبكة', body: 'يواجه جهازك مشكلة في الشبكة ({{detail}}). قد يكون الإنترنت أو المجلدات المشتركة بطيئة أو لا تعمل. تم إبلاغ قسم المعلوماتية.', admin: 'مشكلة شبكة: {{detail}}' },
    offline: { title: 'الجهاز غير متصل', body: 'هذا الجهاز غير متصل منذ مدة طويلة.', admin: 'الجهاز غير متصل منذ {{hours}}+ ساعة' },
    uptime: { title: 'يرجى إعادة تشغيل جهازك', body: 'لم تتم إعادة تشغيل جهازك منذ {{days}} يومًا. إعادة تشغيله في نهاية اليوم تساعده على البقاء سريعًا وتثبيت التحديثات.', admin: 'لم تتم إعادة التشغيل منذ {{days}} يومًا' },
    temperature: { title: 'جهازك ساخن جدًا', body: 'حرارة جهازك مرتفعة جدًا ({{value}} °م). تأكد من أن فتحات التهوية غير مسدودة. تم إبلاغ قسم المعلوماتية.', admin: 'حرارة مرتفعة ({{value}} °م)' },
    user_request: { title: 'طلب مساعدة', body: '', admin: 'طلب مساعدة من {{user}}' },
  },
};

export function fillTemplate(t: string, params: Record<string, string | number>): string {
  return t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (params[k] === undefined ? '' : String(params[k])));
}

export function problemText(kind: ProblemKind, params: Record<string, string | number>, lang: string) {
  const l = (lang === 'fr' || lang === 'ar' ? lang : 'en') as 'en' | 'fr' | 'ar';
  const t = problemTexts[l][kind];
  return { title: fillTemplate(t.title, params), body: fillTemplate(t.body, params), admin: fillTemplate(problemTexts.en[kind].admin, params) };
}
