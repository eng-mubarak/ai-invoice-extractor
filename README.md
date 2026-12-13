# فاتورة ضريبية ← Excel

موقع ساكن (static) بيشتغل كله في المتصفح: تختار صورة فاتورة ضريبية، يقراها بـ OCR عربي **على جهازك**، يطلّع الخانات، وينزّل ملف Excel. مفيش سيرفر، مفيش مفتاح، ومفيش صورة بتطلع من الجهاز.

بيطلّع: رقم الفاتورة، التاريخ، العملة، اسم البائع والمشتري، الرقم الضريبي للبائع والمشتري، الإجمالي قبل الضريبة، ضريبة القيمة المضافة، الإجمالي المستحق، والبنود. وبيتحقق إن **قبل الضريبة + الضريبة = الإجمالي** قبل ما ينزّل.

**شغال على:** https://eng-mubarak-invoice.surge.sh — افتحه من الموبايل وجرّب.

## شكل الشغل

<img src="media/2-extracted.png" width="260" alt="البيانات بعد القراءة">

فيديو قصير للشغل كله من الموبايل: [`media/demo.mp4`](media/demo.mp4)

نموذج الفاتورة المستخدم في الفيديو (بيانات غير حقيقية): [`media/sample-invoice.jpg`](media/sample-invoice.jpg)

## التشغيل

ملفات ساكنة. ارفع المجلد زي ما هو على GitHub Pages (أو أي هوستنج ساكن) وافتح الرابط من الموبايل — `index.html` في الجذر وكل المسارات نسبية، فمفيش أي إعداد.

لتجربته على جهازك:

```bash
python3 -m http.server 8000   # وبعدين افتح http://localhost:8000
```

أول مرة بس بينزّل موديل اللغة (عربي ~12.6 ميجا + إنجليزي ~4 ميجا) وبعدها المتصفح بيحفظه، فباقي المرات أسرع ومحتاجش نت.

## إزاي بيقرا

1. **tesseract.js** (wasm) بيشتغل جوه الصفحة على الصورة، بعد ما بتتصغّر لأقصى عرض 1600 بكسل.
2. **تلات مرور**: عربي+إنجليزي بتخطيط صفحة 4، عربي+إنجليزي بتخطيط 6، ومرور إنجليزي بس لأرقام زي `TAX-2026-0088` (الموديل العربي بيقراها `7810-2026-0088`). المرور الإنجليزي بيشتغل **بس** لو رقم الفاتورة أو التاريخ أو رقم ضريبي ناقص، عشان نوفر تنزيل موديل تاني.
3. **`lib/parse.js`** بيشتغل على إحداثيات الكلمات: بيدوّر على اللابل العربي وياخد القيمة اللي جنبه (شماله على نفس السطر، أو السطر اللي تحته في نفس العمود)، وبيقسّم الأعمدة اللي جنب بعض بفجوات الكلمات.
4. **تحقق حسابي**: لو الأرقام مش مطابقة بيدوّر على تلات قيم بتحقق `أ + ب = ج`. أي خانة مش مقروءة بتفضل فاضية وبتتكتب في الملاحظات — مفيش تخمين.
5. الواجهة بتوريك النص اللي اتقرا من الصورة عشان تشوف الأبلكيشن شاف إيه.

## الدقة الحقيقية (مقاسة في المتصفح)

`node scripts/accuracy.mjs` (محتاج Playwright) على ٦ فواتير **مش** الصورة النموذجية، بنفس نسخة المتصفح اللي بتشتغل في الصفحة:

| الخانة | صح |
|---|---|
| رقم الفاتورة | 6/6 |
| التاريخ | 6/6 |
| اسم البائع | 4/6 |
| اسم المشتري | 5/6 |
| الرقم الضريبي للبائع | 5/6 |
| الرقم الضريبي للمشتري | 5/6 |
| الإجمالي قبل الضريبة | 4/6 |
| الضريبة | 4/6 |
| الإجمالي | 5/6 |
| **إجمالي الخانات** | **44/54 (81%)** |

البنود اتقرت بعددها الصح في ٣ صور من ٦. الوقت في المتصفح: من ٧ لـ ١٥ ثانية للفاتورة (Chrome على لابتوب، من غير وقت تنزيل الموديل).

**اللي بيغلط، بيغلط فين:**
- `01-clean-classic`: اسم البائع اتقرا ناقص.
- `03-photo-tilted` (صورة مايلة + ظل + ضوضاء): الخانات الأساسية اتقرت لكن الإجماليات والبنود لأ.
- `04-photo-dim` (أغمق وأقل وضوحًا): أسماء البائع والمشتري والأرقام الضريبية والإجماليات مقروءتش.
- `06-photo-document` (الفاتورة المصوّرة بالكاميرا — اللي في الفيديو): كل الخانات التسعة والبنود التلاتة اتقروا صح.

**عن مجموعة الاختبار، بصراحة:** الفواتير الخمسة **صور مولّدة خصيصًا للمشروع** (٣ تخطيطات، واتنين منهم اتعمل فيهم ميل وظل وضوضاء وتصغير، وواحدة مصوّرة بالكاميرا على ورقة) — مش فواتير حقيقية من شركات. يعني ٨٢٪ دي **متفائلة** مقارنة بورقة مصوّرة بكاميرا موبايل في إضاءة وحشة. لو جرّبت فاتورة حقيقية وطلعت أقل، ده متوقع.

## حجم الصفحة

`vendor/` حوالي ٢١ ميجا (tesseract.js + الـ wasm + ملفات اللغة)، بتتنزّل أول مرة بس وبتتحفظ في المتصفح. الكود نفسه (HTML/CSS/JS) أقل من ٤٠ كيلو ومفيش أي مكتبة npm في وقت التشغيل.

## بنية المشروع

```
index.html          الصفحة (جذر الموقع، مسارات نسبية)
app.js              الواجهة: اختيار الصورة، العرض، تنزيل الـ xlsx
styles.css
lib/ocr.js          tesseract.js: المرور التلاتة + دمج النتايج
lib/parse.js        استخراج الخانات من إحداثيات الكلمات + التحقق الحسابي
lib/xlsx.js         كاتب Excel مكتوب من الصفر (zip + XML، من غير مكتبات)
vendor/             tesseract.js + wasm + ara/eng traineddata
test/invoices       صور الاختبار   |   test/truth   الحقيقة
scripts/accuracy.mjs  قياس الدقة (أدوات تطوير فقط)
```

---

# Tax invoice → Excel (English)

A static site that reads a photo of a Saudi (ZATCA) tax invoice **in the browser** with Tesseract OCR and exports the fields to Excel. No server, no API key, and the photo never leaves the device.

Open it from a phone at whatever URL you host it on — `index.html` sits at the root with relative paths, so GitHub Pages works with no configuration.

**How it reads:** tesseract.js (wasm) runs three passes (Arabic psm 4, Arabic psm 6, and an English-only pass for identifiers like `TAX-2026-0088`, which the Arabic model misreads as digits); `lib/parse.js` then works on word boxes — each Arabic label is matched, the value beside it is taken, side-by-side columns are split by word gaps, and the money is trusted only when subtotal + VAT = total. Missing fields come back empty and are listed; nothing is guessed. The model downloads once (~16 MB) and is cached by the browser.

**Measured in the browser** (`node scripts/accuracy.mjs`, 6 invoices that are not the bundled sample): 44/54 fields (81%) — invoice number 6/6, date 6/6, seller 4/6, buyer 5/6, both VAT numbers 5/6, subtotal and VAT 4/6, total 5/6, item rows correct in 4/6. The photographed sample invoice (06) reads all nine fields and all three item rows correctly. **Caveat:** those invoices are renders made for this project (two degraded to look like phone photos), not real customer invoices, so real-world scans can score lower.
