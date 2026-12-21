# متن‌کاو آفلاین

اپ استخراج متن از PDF و تصویر با OCR محلی. بسته ویندوز با Electron ساخته می‌شود و Python یا سرویس خارجی لازم ندارد.

## اجرای سریع ویندوز

فایل `pdf-extractor-windows.zip` را دانلود و Extract کنید، سپس `pdf-extractor-win32-x64/pdf-extractor.exe` را باز کنید. ویندوز 10 یا 11 نسخه 64 بیتی لازم است. تمام کتابخانه‌ها و مدل‌های زبان داخل بسته هستند و هنگام کار اینترنت مصرف نمی‌شود.

## امکانات

- استخراج متن PDF و OCR برای PDFهای اسکن‌شده و تصاویر PNG/JPG/WebP
- مدل دقیق‌تر فارسی `tessdata_best` و مدل انگلیسی
- انتخاب محدوده صفحات، تنظیم کیفیت رندر و پیش‌پردازش تصویر
- ویرایش متن هر صفحه، کپی، دانلود TXT و خروجی ورد
- پردازش کاملاً محلی؛ هیچ فایل یا متنی به اینترنت فرستاده نمی‌شود

## تست

```bash
npm install
npm test
```

## ساخت بسته ویندوز

```bash
npm run build:win
```

خروجی `pdf-extractor-windows.zip` شامل پوشه قابل‌حمل `pdf-extractor-win32-x64` است. برای اجرا کافی است ZIP را Extract و `pdf-extractor.exe` را باز کنید.

## ساختار

- `app/`: فایل‌های runtime و منابع محلی PDF.js و Tesseract
- `app/desktop/`: فرآیند desktop و ذخیره امن فایل
- `tests/`: تست‌های رابط و منطق استخراج

## تولید دیکشنری فارسی/پشتو از PDF ناتو

فایل `translate-glossary.js` برای پردازش کامل PDFهای دو‌ستونه NATOTerm است. استخراج متن با PDF.js محلی همین پوشه انجام می‌شود و برای اجرای آن Node.js 18 یا جدیدتر لازم است.

### استخراج بدون فراخوانی API

```bash
node translate-glossary.js --pdf "/path/AAP-06 NATOTerm.pdf" --extract-only --output "/path/entries.json"
```

### تولید فایل ترجمه‌شده کامل

```bash
export MISTRAL_API_KEY="your-api-key"
node translate-glossary.js --pdf "/path/AAP-06 NATOTerm.pdf" --output "/path/nato_glossary_fa_ps.json" --start-id 810
```

`MISTRAL_MODEL` و `MISTRAL_API_URL` اختیاری هستند. خروجی یک آرایه JSON است و `id`ها از `810` به‌ترتیب افزایش می‌یابند. هر مدخل فیلدهای زیر را دارد:

- `word`: ترجمه فارسی اصطلاح
- `fa`: ترجمه فارسی تعریف
- `faMore`: معلومات اضافی فارسی
- `examples`: سه جمله فارسی
- `ps`: ترجمه پشتو تعریف
- `psMore`: معلومات اضافی پشتو
- `psExamples`: سه جمله پشتو

در حین اجرا یک checkpoint به نام `<output>.checkpoint.jsonl` ساخته می‌شود؛ اجرای مجدد همان فرمان از مدخل‌های باقی‌مانده ادامه می‌دهد. برای آزمایش می‌توان از `--limit` و برای تغییر اندازه دسته API از `--batch-size` استفاده کرد.

> این اسکریپت برای ترجمه متن PDF را به API می‌فرستد و ممکن است هزینه API داشته باشد. اپلیکیشن آفلاین موجود تحت تأثیر قرار نمی‌گیرد.
