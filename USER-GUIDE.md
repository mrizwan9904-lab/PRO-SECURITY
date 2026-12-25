# PRO SECURITY — User Guide

**Developed by Muhammad Rizwan**
Extension version 2.6.1 · Android app version 3.3.18

Ye guide Roman Urdu mein hai taake har user asani se samajh sake.
PRO SECURITY ek password manager hai: aap ke tamam passwords ek
**encrypted vault** (band tijori) mein rehte hain, jo sirf aap ke
master password se khulti hai. Wahi vault Chrome extension aur Android
app dono mein chalti hai.

---

## 1. Install karna (Installation)

### Chrome Extension

1. Extension ki zip file download karke unzip (extract) karen.
2. Chrome mein `chrome://extensions` kholen.
3. Upar **Developer mode** on karen.
4. **Load unpacked** par click karke unzip wala folder chunen.
5. PRO SECURITY ka icon toolbar mein aa jayega. Pin kar len taake
   hamesha nazar aye.

Extension akeli poori chalti hai — kisi desktop app ki zaroorat nahi.

### Android App (APK)

1. `PRO-SECURITY.apk` download karke install karen. Android agar
   "unknown apps" ki ijazat mange to apne browser/files app ko allow karen.
2. App kholen aur vault banayen, ya Continue with Google se purana
   backup wapas layen.
3. **Settings → Autofill** mein ja kar PRO SECURITY ko **default
   autofill service** select karen. Is ke baghair login screens par
   chip nahi ayegi.

**Update karte waqt:** nayi APK purani app ke **upar** install karen.
Uninstall **mat** karen — uninstall karne se phone par mojood vault
delete ho sakti hai.

---

## 2. Vault banana (Create Your Vault)

1. Pehli dafa app/extension kholne par **Create vault** ayega.
2. Ek mazboot **master password** rakhen — kam az kam 8 characters,
   behtar hai lamba jumla (passphrase) rakhen jo sirf aap ko yaad ho.
3. Master password dobara likh kar confirm karen.

> **Bohat zaroori:** Master password kahin likh kar mehfooz jagah rakhen.
> Agar master password bhool gaya to vault **kabhi nahi khulegi** —
> developer bhi nahi khol sakta. Koi recovery nahi hai, yehi is ki
> security hai.

### PIN aur Fingerprint (Android)

- Vault banane ke baad **PIN** set kar sakte hain taake har dafa lamba
  master password na likhna pare. 6 digit ka PIN rakhen.
- **Fingerprint** on karen to app kholte hi fingerprint manga jayega.
  Fingerprint na lage to PIN, PIN ghalat ho to master password manga
  jayega.
- Password dekhne ya copy karne se pehle bhi fingerprint/PIN manga
  jata hai, taake koi aur aap ke phone se password na dekh sake.

PIN sirf asani ke liye hai — asal hifazat master password ki hai.
PIN kisi ko mat batayen aur PIN ki screen recording/screenshot mat len.

---

## 3. Continue with Google — Drive Backup

1. **Continue with Google** dabayen aur apna Google account chunen.
2. Agar Drive par pehle se aap ka encrypted backup hai to woh wapas
   aa jayega; master password daalne se vault khul jayegi.
3. Agar backup nahi hai to naya vault banega aur backup Drive par
   mehfooz ho jayega.

Yaad rakhen:

- Backup file ka naam `pro-security-vault-backup.json` hai aur ye aap
  ke Google Drive ke **private app folder** mein rehti hai — aam Drive
  files mein nazar nahi aati, sirf PRO SECURITY hi use dekh sakti hai.
- File ke andar sirf **encrypted** data hota hai. Google bhi aap ke
  passwords nahi parh sakta, developer bhi nahi.
- Backup sirf tab hota hai jab data change ho. Har waqt upload nahi hota.
- Agar Drive par kisi **doosre vault** ka backup ho to app use
  overwrite nahi karegi — pehle aap ko bataegi.

---

## 4. Password add / edit karna (Add & Edit Logins)

1. **+ Add** dabayen.
2. Website ka naam aur **Website URL** likhen (masalan
   `https://facebook.com`). URL sahi likhna zaroori hai — autofill
   chip isi se pehchanti hai ke ye credential kis site/app ka hai.
3. Username/email aur password likhen. Chahen to **Generate** se
   mazboot password bana len.
4. Save karen.

Edit karne ke liye item khol kar **Edit** dabayen. Delete kiya gaya
item pehle Trash mein jata hai, wahan se wapas (restore) bhi ho sakta hai.

**Search:** upar search box mein naam likhen, item foran mil jayega.

---

## 5. TOTP — Authenticator Codes

Jin accounts par two-factor authentication (2FA) hai, un ka secret key
ya QR code PRO SECURITY mein save kar sakte hain:

1. Item edit karen aur **TOTP** wale hisse mein secret key likhen ya
   Android par QR code scan karen.
2. Code har 30 second mein badalta hai. Code dekhne/copy karne se
   pehle fingerprint/PIN manga jayega, phir code dobara chhup jayega.
3. Login ke baad jab site **Authenticator code** mange to wahan sirf
   **"Verify to fill code"** wala option ayega — login wala nahi.

---

## 6. Secure Notes

Notes wale hisse mein khufiya maloomat (masalan recovery codes, PIN
hints jo asal PIN na hon) encrypted rakh sakte hain. Note ke andar
secret hissa masked (chhupa hua) rehta hai aur dekhne se pehle
verification mangi jati hai.

---

## 7. Autofill Chip — Kab Aati Hai, Kab Nahi

Ye PRO SECURITY ka sab se ahem rule hai:

- Chip **sirf asal login screen** par aati hai, aur **sirf tab** jab
  us app/website ka credential aap ne save kiya ho.
- Chip par **"Verify to fill login"** likha hota hai. Us par tap karte
  hi fingerprint manga jayega, phir username/password khud bhar
  jayega. Screen change nahi hogi.
- **Payment, card, message (WhatsApp waghera) aur search fields par
  chip kabhi nahi aati.**
- Jis app ka credential save nahi, wahan chip nahi ayegi — ye kharabi
  nahi, security hai.

### Generate Password Chip

- Ye chip **sirf signup** ke **Set password / Repeat password** fields
  par aati hai.
- Login par, current password par aur **username field par kabhi nahi**
  aati, aur generate kiya password username mein kabhi nahi bharta.

### Save Prompt

Jab aap kisi site par naya username/password khud type karke login
karen ge to PRO SECURITY save karne ka poochegi. **Save** dabane se woh
credential vault mein mehfooz ho jayega aur agli dafa chip aayegi.

---

## 8. Settings

Settings mein ye cheezen milti hain:

- **Auto-lock:** kitni dair baad vault khud band ho jaye (default
  15 minute). Chhota time zyada mehfooz hai.
- **Clipboard auto-clear:** copy kiya password kuch seconds baad
  clipboard se khud saaf ho jata hai.
- **Autofill:** Android par default autofill service ki halat aur
  **Last autofill check** — chip na aye to ye line wajah batati hai.
- **Google backup:** connected account aur sync ki halat
  (Synced / Pending / Local).
- **Security Guard:** kamzor, dohraye gaye ya purane passwords ki
  nishandahi. Ye antivirus **nahi** hai — sirf vault ki sehat check hai.
- **Import / Export:** CSV import aur encrypted backup export/restore.
- **About:** version aur "Developed by Muhammad Rizwan".

---

## 9. Backup aur Restore

- **Google Drive backup** sab se asan hai (Section 3 dekhen).
- **Export** se encrypted backup file bana kar apne paas rakh sakte hain.
  Ye file bhi master password ke baghair nahi khulti.
- **Restore/Import** karte waqt purana vault pehle mehfooz kar liya jata
  hai, taake ghalti ho to wapas ja saken.
- Naya phone ya naya computer ho to: app/extension install karen,
  Continue with Google karen, master password daalen — sab wapas aa
  jayega.

---

## 10. Masla Hal Karna (Troubleshooting)

### Chip nahi aa rahi

1. Check karen ke us app/website ka credential vault mein **save** hai.
   Save nahi to chip nahi ayegi.
2. Android: Settings mein dekhen **"PRO SECURITY default autofill hai"**
   likha hai ya nahi. Nahi hai to PRO SECURITY ko default select karen.
3. App ek dafa unlock karen, phir login screen par username field tap
   karen.
4. Phir bhi na aye to Settings ki **Last autofill check** wali line
   parhen — us mein wajah likhi hoti hai (request aayi ya nahi, fields
   mile ya nahi, match hua ya nahi).
5. Credential ka Website URL check karen — ghalat URL par chip nahi
   ayegi.

### Google login nahi ho raha

1. Internet check karen aur **Retry** dabayen — error screen par wajah
   likhi ayegi.
2. Wahi Google account chunen jis par backup hai.
3. Agar "access blocked" aye to is ka matlab hai app abhi Google ki
   taraf se testing mein hai ya aap ka account test users mein nahi —
   developer se rabta karen.

### Master password bhool gaya

Afsos, vault nahi khul sakti — koi backdoor nahi hai. Agar Drive backup
hai to bhi master password chahiye hoga. Isi liye master password
mehfooz jagah likh kar rakhen.

### PIN bhool gaya

PIN ki jagah master password se unlock karen, phir Settings se naya
PIN set kar len.

### Extension mein button kaam nahi kar raha

Extension ko `chrome://extensions` se ek dafa **Reload** karen aur
page refresh karen. Vault ka data is se delete nahi hota.

---

## 11. Aam Sawal (FAQ)

**Kya developer mere passwords dekh sakta hai?**
Nahi. Vault aap ke device par encrypt hoti hai, master password kabhi
device se bahar nahi jata, aur koi PRO SECURITY server hai hi nahi.

**Kya ye muft hai?**
Han, PRO SECURITY muft istemal ke liye hai.

**Ek hi vault phone aur computer dono par chalegi?**
Han. Dono par Continue with Google karen — encrypted backup Drive se
sync ho jayega. Ek jagah change karen to doosri jagah backup se aa
jayega.

**WhatsApp ya payment field par chip kyun nahi aati?**
Jaan boojh kar band hai, taake password ghalat jagah na bhar jaye.

**Phone kho jaye to?**
Naye phone par app install karke Continue with Google aur master
password se vault wapas mil jayegi. Purane phone par vault encrypted
thi, master password ke baghair koi nahi khol sakta.

---

*PRO SECURITY — Developed by Muhammad Rizwan. Mazeed maloomat ke liye
[PRIVACY.md](PRIVACY.md), [OWNERSHIP.md](OWNERSHIP.md) aur
[SECURITY.md](SECURITY.md) dekhen.*
