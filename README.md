# فاتورة ضريبية ← Excel

موقع ساكن (static) بيشتغل كله في المتصفح: تختار صورة فاتورة ضريبية، يقراها بـ OCR عربي **على جهازك**، يطلّع الخانات، وينزّل ملف Excel. مفيش سيرفر، مفيش مفتاح، ومفيش صورة بتطلع من الجهاز.

بيطلّع: رقم الفاتورة، التاريخ، العملة، اسم البائع والمشتري، الرقم الضريبي للبائع والمشتري، الإجمالي قبل الضريبة، ضريبة القيمة المضافة، الإجمالي المستحق، والبنود. وبيتحقق إن **قبل الضريبة + الضريبة = الإجمالي** قبل ما ينزّل.

**شغال على:** https://eng-mubarak-invoice.surge.sh — افتحه من الموبايل وجرّب.

## شكل الشغل

<img src="media/1-upload.png" width="240" alt="اختيار صورة الفاتورة"> <img src="media/2-extracted.png" width="240" alt="البيانات بعد القراءة"> <img src="media/3-downloaded.png" width="240" alt="بعد تنزيل Excel">

فيديو قصير للشغل كله من الموبايل: [`media/demo.mp4`](media/demo.mp4)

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

`node scripts/accuracy.mjs` (محتاج Playwright) على ٥ فواتير **مش** الصورة النموذجية، بنفس نسخة المتصفح اللي بتشتغل في الصفحة:

| الخانة | صح |
|---|---|
| رقم الفاتورة | 5/5 |
| التاريخ | 5/5 |
| اسم البائع | 3/5 |
| اسم المشتري | 4/5 |
| الرقم الضريبي للبائع | 4/5 |
| الرقم الضريبي للمشتري | 4/5 |
| الإجمالي قبل الضريبة | 4/5 |
| الضريبة | 4/5 |
| الإجمالي | 4/5 |
| **إجمالي الخانات** | **37/45 (82%)** |

البنود اتقرت بعددها الصح في ٣ صور من ٥. الوقت في المتصفح: من ٧ لـ ١٥ ثانية للفاتورة (Chrome على لابتوب، من غير وقت تنزيل الموديل).

**اللي بيغلط، بيغلط فين:**
- `01-clean-classic`: اسم البائع اتقرا ناقص.
- `03-photo-tilted` (صورة مايلة + ظل + ضوضاء): الخانات كلها اتقرت لكن البنود لأ.
- `04-photo-dim` (أغمق وأقل وضوحًا): أسماء البائع والمشتري والأرقام الضريبية والإجماليات مقروءتش.

**عن مجموعة الاختبار، بصراحة:** الفواتير الخمسة **صور مولّدة خصيصًا للمشروع** (٣ تخطيطات، واتنين منهم اتعمل فيهم ميل وظل وضوضاء وتصغير عشان يبقوا زي صورة موبايل) — مش فواتير حقيقية من شركات. يعني ٨٢٪ دي **متفائلة** مقارنة بورقة مصوّرة بكاميرا موبايل في إضاءة وحشة. لو جرّبت فاتورة حقيقية وطلعت أقل، ده متوقع.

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

**Measured in the browser** (`node scripts/accuracy.mjs`, 5 invoices that are not the bundled sample): 37/45 fields (82%) — invoice number 5/5, date 5/5, seller 3/5, buyer 4/5, both VAT numbers 4/5, subtotal/VAT/total 4/5, item rows correct in 3/5. **Caveat:** those invoices are renders made for this project (two degraded to look like phone photos), not real customer invoices, so real-world scans can score lower.
