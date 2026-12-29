# محرك Node المرفق / Bundled Node Runtime

يستخدم التطبيق ملف `node-x86_64-pc-windows-msvc.exe` (Node 26 أو أحدث، لدعم `node:sqlite` المدمج) لتشغيل `src-core/cli.mjs` دون أي حزم npm إضافية.

- تم نسخ هذا الملف من تثبيت Node المحلي (`C:\Program Files\nodejs\node.exe`) في بيئة التطوير، دون تنزيل أي شيء من الإنترنت.
- عند البناء على جهاز آخر أو عند تحديث Node، انسخ `node.exe` من إصدار Node 26+ (x64) إلى هذا المسار بالاسم نفسه:
  `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe`
- يقرأ `tauri.conf.json` هذا الملف عبر `bundle.externalBin = ["binaries/node"]` ويضعه باسم `node.exe` بجوار ملف التطبيق في حزمة MSI/NSIS.
- أثناء `npm run tauri:dev` يمكن للتطبيق أيضاً استخدام `node` الموجود على `PATH` إن لم يكن الملف موجوداً هنا.

For packaging any other Windows target triple, rename the binary to `node-<TARGET_TRIPLE>.exe` (e.g. `rustc --print host-tuple`).
