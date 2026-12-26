import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { setSetting, insertSettingIgnore } from '@/lib/settings'
import { tehranInstant, tehranParts } from '@/lib/tz'

function newToken(): string {
  return randomBytes(10).toString('hex')
}

function daysAgo(n: number, hour = 17): Date {
  // دور ۷۵ (جاروبِ setHours) — ساعتِ دیوارِ تهران روی هر سروری (UTC یا تهران)
  const p = tehranParts(new Date())
  return tehranInstant(p.y, p.m, p.d - n, hour, 0, 0)
}

function daysFromNow(n: number, hour = 23): Date {
  const p = tehranParts(new Date())
  return tehranInstant(p.y, p.m, p.d + n, hour, 0, 0)
}

export async function seedIfEmpty(): Promise<boolean> {
  // دور ۳۲ (مرحلهٔ ۱۸ ممیزی) — claim اتمیک به‌جای check-then-act:
  // «خواندنِ seeded، بعد ساختن دیتا، بعد نوشتن seeded» بین دو درخواست/پروسهٔ
  // هم‌زمان مسابقه می‌ساخت و دیتای دمو دوبل می‌شد.
  // فاز ۲ (دور ۵۷) — درجِ claim با INSERT OR IGNORE بی‌سروصدا: قبلاً در هر
  // بوتِ روی دیتابیسِ ازقبل-seedشده create می‌زد، P2002 می‌گرفت و prisma:error
  // در لاگ چاپ می‌شد (لاگِ کثیفِ بوت). حالا: مسیرِ سریعِ «ردیف هست» بدون
  // خطا false می‌دهد؛ درجِ رقابتی هم اتمیک و بی‌سروصدا است.
  const won = await insertSettingIgnore('seeded', { v: 'claim', at: new Date().toISOString() })
  if (!won) return false // دیگری برد — seed قبلاً انجام شده یا در دستِ دیگری است
  try {
    return await buildSeedData()
  } catch (e) {
    // seed شکست خورد؟ claim را پس بده تا بوت بعدی دوباره بتواند
    await db.setting.delete({ where: { key: 'seeded' } }).catch(() => {})
    throw e
  }
}

async function buildSeedData(): Promise<boolean> {
  const count = await db.student.count()
  if (count > 0) return false

  const sara = await db.student.create({
    data: {
      name: 'سارا احمدی',
      email: 'sara.ahmadi@example.com',
      level: 'A1.2',
      notes: 'برنامه یک‌شنبه‌ها ساعت ۱۷',
      token: newToken(),
    },
  })
  const amir = await db.student.create({
    data: {
      name: 'امیر رضایی',
      email: 'amir.rezaei@example.com',
      level: 'A2',
      notes: 'برای سفر اسپانیا می‌خواد یاد بگیره',
      token: newToken(),
    },
  })
  const negar = await db.student.create({
    data: {
      name: 'نگار کریمی',
      email: 'negar.karimi@example.com',
      level: 'B1',
      notes: 'محکم‌ترین شاگرد؛ روی مکالمه تمرکز داره',
      token: newToken(),
    },
  })
  const mohammad = await db.student.create({
    data: {
      name: 'محمد حسینی',
      email: 'mohammad.hosseini@example.com',
      level: 'A1.1',
      notes: 'کاملاً مبتدی، با آهنگ و بازی پیش می‌ریم',
      token: newToken(),
    },
  })

  // ————— جلسات —————
  const sessionData: { studentId: string; date: Date; durationMin: number; topics: string }[] = [
    // سارا — A1.2
    { studentId: sara.id, date: daysAgo(42), durationMin: 60, topics: 'آشنایی با آلفابت و تلفظ حروف j، g، ñ' },
    { studentId: sara.id, date: daysAgo(35), durationMin: 60, topics: 'سلام و معرفی خودم (saludos y presentaciones)' },
    { studentId: sara.id, date: daysAgo(28), durationMin: 60, topics: 'اعداد ۰ تا ۳۰ و رنگ‌ها (números y colores)' },
    { studentId: sara.id, date: daysAgo(21), durationMin: 60, topics: 'ضمایر شخصی و صرف فعل ser' },
    { studentId: sara.id, date: daysAgo(14), durationMin: 60, topics: 'صرف فعل‌های -ar در زمان حال (verbos -ar)' },
    { studentId: sara.id, date: daysAgo(6), durationMin: 60, topics: 'واژگان خانواده (la familia) و مالکیت' },
    // امیر — A2
    { studentId: amir.id, date: daysAgo(40), durationMin: 90, topics: 'مرور pretérito perfecto و نقشه راه دوره' },
    { studentId: amir.id, date: daysAgo(31), durationMin: 90, topics: 'مکالمه: در رستوران سفارش دادن (en el restaurante)' },
    { studentId: amir.id, date: daysAgo(24), durationMin: 90, topics: 'ضمایر مفعول مستقیم (complemento directo)' },
    { studentId: amir.id, date: daysAgo(13), durationMin: 90, topics: 'آینده: ساختار ir + a + مصدر' },
    { studentId: amir.id, date: daysAgo(5), durationMin: 90, topics: 'تمرین شنیداری: مکالمه در فرودگاه (en el aeropuerto)' },
    // نگار — B1
    { studentId: negar.id, date: daysAgo(38), durationMin: 90, topics: 'معرفی subjuntivo presente و کاربردهای اولیه' },
    { studentId: negar.id, date: daysAgo(27), durationMin: 90, topics: 'مکالمه آزاد: برنامه سفر به مادرید' },
    { studentId: negar.id, date: daysAgo(16), durationMin: 90, topics: 'واژگان محیط کار (el trabajo)' },
    { studentId: negar.id, date: daysAgo(3), durationMin: 90, topics: 'نوشتن: ایمیل رسمی به مدیر شرکت' },
    // محمد — A1.1
    { studentId: mohammad.id, date: daysAgo(25), durationMin: 60, topics: 'کلاس اول: سلام و خداحافظ (hola y adiós)' },
    { studentId: mohammad.id, date: daysAgo(12), durationMin: 60, topics: 'اسمی‌ها و تعارف: ¿Cómo te llamas?' },
    { studentId: mohammad.id, date: daysAgo(2), durationMin: 60, topics: 'اعداد ۱ تا ۱۰ و لحن جمله‌های پرسشی' },
  ]
  for (const s of sessionData) {
    await db.session.create({ data: s })
  }

  // ————— تکالیف —————
  // ۱) سارا — در انتظار تحویل (ارسال شده، مهلت گذشته)
  await db.task.create({
    data: {
      studentId: sara.id,
      title: 'تکالیف جلسه ششم — la familia',
      dueDate: daysFromNow(2),
      status: 'pending',
      sentAt: daysAgo(6, 19),
      sentVia: 'smtp',
      items: {
        create: [
          { text: '۲۰ جمله با فعل ser درباره اعضای خانواده‌ات بنویس', order: 0 },
          { text: 'فلش‌کارت‌های واژگان خانواده را دو بار مرور کن', order: 1 },
          { text: 'تمرین ۱ و ۲ صفحه ۴۸ کتاب را انجام بده', order: 2 },
        ],
      },
    },
  })

  // ۲) سارا — بررسی شده
  const saraOld = await db.task.create({
    data: {
      studentId: sara.id,
      title: 'تکالیف جلسه پنجم — فعل‌های -ar',
      dueDate: daysAgo(8),
      status: 'checked',
      sentAt: daysAgo(14, 19),
      sentVia: 'smtp',
      items: {
        create: [
          { text: 'فعل‌های hablar، estudiar و caminar را در حال صرف کن', order: 0, done: true, doneAt: daysAgo(9) },
          { text: '۱۰ جمله ساده با فعل‌های -ar درباره روزهای هفته‌ات بساز', order: 1, done: true, doneAt: daysAgo(9) },
        ],
      },
    },
  })
  await db.submission.create({
    data: {
      taskId: saraOld.id,
      driveLink: 'https://drive.google.com/drive/folders/1DemoSaraTarea5',
      note: 'جمله‌ها رو تو فایل ورد نوشتم.',
      quality: 5,
      feedback: 'خیلی خوب بود سارا! فقط به تلفظ h در hablar دقت کن.',
      submittedAt: daysAgo(9),
      checkedAt: daysAgo(8),
    },
  })

  // ۳) امیر — تحویل داده، منتظر بررسی
  const amirTask = await db.task.create({
    data: {
      studentId: amir.id,
      title: 'تکالیف جلسه پنجم — شنیداری و آینده',
      dueDate: daysFromNow(1),
      status: 'submitted',
      sentAt: daysAgo(5, 20),
      sentVia: 'smtp',
      items: {
        create: [
          { text: 'تمرین شنیداری فرودگاه را یک بار دیگر گوش بده', order: 0, done: true, doneAt: daysAgo(2) },
          { text: '۵ جمله با ir + a + مصدر درباره برنامه هفته‌ات بنویس', order: 1, done: true, doneAt: daysAgo(2) },
          { text: '۱۰ کلمه جدید از مکالمه رستوران یادداشت کن', order: 2, done: false },
        ],
      },
    },
  })
  await db.submission.create({
    data: {
      taskId: amirTask.id,
      driveLink: 'https://drive.google.com/drive/folders/1DemoAmirTarea5',
      note: 'سلام استاد، تمرین‌ها رو تو پوشه درایو گذاشتم. کلمه‌های رستوران رو هنوز کامل نکردم.',
      submittedAt: daysAgo(2),
    },
  })

  // ۴) امیر — بررسی شده
  const amirOld = await db.task.create({
    data: {
      studentId: amir.id,
      title: 'تکالیف جلسه چهارم — مفعول مستقیم',
      dueDate: daysAgo(11),
      status: 'checked',
      sentAt: daysAgo(13, 20),
      sentVia: 'smtp',
      items: {
        create: [
          { text: 'تمرین‌های lo، la، los، las را در جزوه انجام بده', order: 0, done: true, doneAt: daysAgo(10) },
          { text: '۵ جمله با ضمیر مفعول مستقیم بساز', order: 1, done: true, doneAt: daysAgo(10) },
        ],
      },
    },
  })
  await db.submission.create({
    data: {
      taskId: amirOld.id,
      driveLink: 'https://drive.google.com/drive/folders/1DemoAmirTarea4',
      quality: 4,
      feedback: 'جمله‌هایت خوب بود؛ جای ضمیر مفعول را قبل از فعل فراموش نکن.',
      submittedAt: daysAgo(10),
      checkedAt: daysAgo(9),
    },
  })

  // ۵) نگار — تحویل داده
  const negarTask = await db.task.create({
    data: {
      studentId: negar.id,
      title: 'تکالیف جلسه چهارم — ایمیل رسمی',
      dueDate: daysAgo(1),
      status: 'submitted',
      sentAt: daysAgo(3, 21),
      sentVia: 'smtp',
      items: {
        create: [
          { text: 'یک ایمیل رسمی درباره درخواست مرخصی بنویس (حدود ۱۵۰ کلمه)', order: 0, done: true, doneAt: daysAgo(1) },
          { text: 'واژگان el trabajo را با فلش‌کارت مرور کن', order: 1, done: true, doneAt: daysAgo(1) },
          { text: 'یک پاراگراف درباره شغل رویایی‌ات با دو جمله subjuntivo بنویس', order: 2, done: true, doneAt: daysAgo(1) },
        ],
      },
    },
  })
  await db.submission.create({
    data: {
      taskId: negarTask.id,
      driveLink: 'https://drive.google.com/drive/folders/1DemoNegarTarea4',
      note: 'ایمیل را نوشتم؛ لطفاً به ساختار و رسمی بودن لحنش هم نگاه کن.',
      submittedAt: daysAgo(1),
    },
  })

  // ۶) نگار — بررسی شده
  const negarOld = await db.task.create({
    data: {
      studentId: negar.id,
      title: 'تکالیف جلسه سوم — واژگان کاری',
      dueDate: daysAgo(9),
      status: 'checked',
      sentAt: daysAgo(16, 21),
      sentVia: 'smtp',
      items: {
        create: [
          { text: '۱۰ جمله با واژگان el trabajo بساز', order: 0, done: true, doneAt: daysAgo(10) },
        ],
      },
    },
  })
  await db.submission.create({
    data: {
      taskId: negarOld.id,
      driveLink: 'https://drive.google.com/drive/folders/1DemoNegarTarea3',
      quality: 5,
      feedback: 'عالی بود نگار جان، لحن جمله‌هات خیلی طبیعی شده.',
      submittedAt: daysAgo(10),
      checkedAt: daysAgo(9),
    },
  })

  // ۷) محمد — در انتظار (هنوز ارسال نشده)
  await db.task.create({
    data: {
      studentId: mohammad.id,
      title: 'تکالیف جلسه سوم — اعداد و تعارف',
      dueDate: daysFromNow(4),
      status: 'pending',
      items: {
        create: [
          { text: 'آهنگ اعداد را ۵ بار گوش بده و همراهش تکرار کن', order: 0 },
          { text: 'با ۵ نفر از اعضای خانواده‌ات ¿Cómo te llamas? را تمرین کن', order: 1 },
          { text: 'اعداد ۱ تا ۱۰ را ده بار بنویس', order: 2 },
        ],
      },
    },
  })

  await setSetting('teacherName', 'استاد سمیرا') // قابل تغییر در تنظیمات
  await setSetting('seeded', { v: 1 })
  return true
}
