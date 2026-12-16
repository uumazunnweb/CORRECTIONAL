# YADDA ZA A SAKA BACKEND A RENDER (Custodial Centre Management System)

Wannan jagora yana bayani mataki-mataki. Karanta kowanne mataki a hankali, ka yi shi, sannan ka tafi na gaba.
Sunayen maɓallai da shafuka (kamar "New +") an bar su da Turanci, domin haka ake ganinsu a shafin Render.
Idan wani maɓalli ya ɗan bambanta a shafinka, nemi wanda ya fi kama da shi.

---

## ABUBUWAN DA KAKE BUKATA KAFIN FARA

1. Waya ko kwamfuta mai intanet.
2. Email da kake amfani da ita (don buɗe asusun GitHub da Render).
3. Katin banki (Render na buƙatar tsarin da aka biya, "Starter", domin "Persistent Disk" — in ba haka ba, za a rasa dukkan bayanai a duk lokacin da aka sake kunna app).
4. Wannan folda ɗin (backend) da aka cire daga zip.

---

## MATAKI NA 1 — SA CODE A GITHUB

1. Buɗe https://github.com sannan ka buɗe asusu ("Sign up") idan ba ka da shi.
2. A saman dama, danna alamar **+** sannan **New repository**.
3. A "Repository name" rubuta: `custodial-centre-ms`
4. Zaɓi **Private** (don kada kowa ya ga code ɗin).
5. Danna **Create repository**.
6. A shafin da ya buɗe, danna **uploading an existing file**.
7. Buɗe folda ɗin backend a wayarka/kwamfutarka. Zaɓi DUKKAN fayilolin da ke ciki (ba folda ɗin waje ba, sai abin da ke cikinsa): fayilolin `01-core-server.js` har zuwa `38-...js`, `package.json`, `render.yaml` da folda `public`. (Folda `data` da `uploads` ba sa cikin zip ɗin — tsarin zai ƙirƙira su da kansa a Disk.) **Kada ka ɗora folda `node_modules`** (ba ta cikin zip ɗin).
8. Jawo su (drag) zuwa shafin GitHub. Jira su gama ɗorawa.
9. A ƙasa danna **Commit changes**.

---

## MATAKI NA 2 — BUɗE ASUSUN RENDER

1. Buɗe https://render.com sannan danna **Get Started**.
2. Zaɓi **GitHub** don shiga da asusun GitHub ɗinka. Danna **Authorize Render**.

---

## MATAKI NA 3 — ƘIRƘIRI WEB SERVICE

1. A shafin Render danna **New +** (saman dama) sannan **Web Service**.
2. Zaɓi **Build and deploy from a Git repository** sannan **Next**.
3. A jerin repositories, nemi `custodial-centre-ms` sannan danna **Connect**.
   (Idan ba ka ganinsa ba, danna **Configure account** ka ba Render damar ganin wannan repository.)
4. Cika filayen kamar haka:
   - **Name:** `custodial-centre-ms` (wannan ne zai zama sashe na adireshinka: `https://custodial-centre-ms.onrender.com`)
   - **Region:** zaɓi wanda ya fi kusa da kai.
   - **Branch:** `main`
   - **Runtime / Language:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** `Starter` (ko sama da haka). **Kada ka zaɓi "Free"** — Free ba ya da Disk.

---

## MATAKI NA 4 — SA ENVIRONMENT VARIABLES

A ƙasan shafin ƙirƙira, ko a menu na hagu **Environment** bayan an ƙirƙira, danna **Add Environment Variable** sannan ka saka waɗannan ɗaya bayan ɗaya (Key = suna, Value = abin da za a saka):

| Key | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `NODE_ENV` | `production` |
| `SESSION_SECRET` | dogon rubutu na kai-tsaye (misali haruffa 40 daban-daban). Ko ka danna **Generate** idan akwai. |
| `DATA_DIR` | `/var/data` |
| `UPLOADS_DIR` | `/var/data/uploads` |
| `ORG_CODE` | gajeren lambar cibiyarka, haruffa da lambobi kawai (misali `KDC`). Za ta fara kowace lambar rajista: `KDC/INM/2026/000001` |
| `GM_EMAIL` | email ɗin Controller (shugaban cibiya) — da ita zai shiga |
| `GM_PASSWORD` | password na farko na Controller (a ƙalla haruffa 10, haɗa manya, ƙanana da lambobi) |
| `FRONTEND_URL` | adireshin shafinka na Whogohost, misali `https://www.cibiyarmu.com` (ka iya sa shi daga baya, duba Mataki na 7) |

Muhimmi:
- Kada ka rubuta password a cikin code ko a GitHub. Sai a nan kaɗai.
- Idan ka manta saka `GM_PASSWORD`, tsarin zai ƙirƙiri password ɗaya na bazuwar ya rubuta shi **sau ɗaya** a cikin "Logs" (duba Mataki na 6). Ka kwafe shi nan da nan.

---

## MATAKI NA 5 — ƘARA PERSISTENT DISK (MUHIMMI SOSAI)

Disk ɗin ne ke riƙe bayanai (database) da hotuna da takardu. Ba tare da shi ba, za a rasa komai a kowane sake kunnawa.

1. A menu na hagu na service ɗinka danna **Disks**.
2. Danna **Add Disk**.
3. **Name:** `custodial-data`
4. **Mount Path:** `/var/data`  (dole ya zama daidai da `DATA_DIR`)
5. **Size:** `1` GB (ka iya ƙara daga baya).
6. Danna **Save**.

---

## MATAKI NA 6 — DEPLOY DA SHIGA NA FARKO

1. Danna **Create Web Service** (ko **Manual Deploy → Deploy latest commit** idan an riga an ƙirƙira).
2. Danna **Logs** a menu na hagu ka jira. Za ka ga layuka masu cewa `[CUSTODY] Loaded 02-branding-ui.js` da sauransu har zuwa `38-...`. Idan an gama, za ka ga "Your service is live".
3. Idan ka manta `GM_PASSWORD`, nemi layin da ya ce `GM_PASSWORD was not set. One-time generated password:` ka kwafi password ɗin.
4. Buɗe adireshinka: `https://custodial-centre-ms.onrender.com/health` — ya kamata ya nuna `"status":"ok"`.
5. Buɗe `https://custodial-centre-ms.onrender.com/login`
6. A "Email / Phone / Registration No." rubuta `GM_EMAIL` ɗinka; a "Password" rubuta `GM_PASSWORD`.
7. Za a tilasta maka **canza password**. Zaɓi sabon password mai ƙarfi, ka adana shi a wuri mai tsaro.
8. Za a buƙaci ka **kammala profile ɗinka** (suna da sauransu). Waya ba dole ba ce.
9. Danna **Enterprise Data Center** a menu ka saita **EDC password**. Za a ba ka **Recovery Key** — **ka rubuta shi a takarda ka ajiye a wuri mai tsaro**. Ba za a sake nuna shi ba.
10. Ka share `GM_PASSWORD` daga Environment (ba a buƙata bayan an ƙirƙiri Controller). Don yin haka: **Environment** → danna ƙaramar alamar share kusa da `GM_PASSWORD` → **Save Changes**.
11. Ka buɗe **Settings** ka duba `ORG_CODE`. Za ka iya canza shi a nan; zai shafi sababbin lambobi kaɗai.

Bayan haka, daga **Staff → Register Staff** ka ƙirƙiri sauran jami'ai. Za a nuna maka lambar rajista da password na wucin gadi sau ɗaya — ba da shi ga jami'in kai tsaye. Waya da email ba dole ba ne su zama biyu; ɗaya ya isa don shiga (lambar rajista ma za a iya amfani da ita).

---

## MATAKI NA 7 — HAɗA DA SHAFIN WHOGOHOST (FRONTEND)

Bi `README.txt` na folda ɗin frontend. A taƙaice:
1. A `config.js` na frontend, sa adireshin Render ɗinka a `BACKEND_URL`.
2. Ɗora fayilolin zuwa `public_html` a cPanel.
3. Koma Render → **Environment** → saita `FRONTEND_URL` ya zama adireshin Whogohost ɗinka (misali `https://www.cibiyarmu.com`, babu `/` a ƙarshe) → **Save Changes**. Render zai sake kunna kansa.

---

## SAKE GYARA (UPDATE) DA BACKUP

- **Sabunta code:** ka sauya fayil a GitHub (**Add file → Upload files**) sannan Render zai sake yin deploy da kansa.
- **Backup:** shiga tsarin a matsayin Controller ko Head of ICT → **Backup & Recovery** → ƙirƙiri backup, sannan ka sauke ka ajiye a wuri mai tsaro akai-akai.

---

## MATSALOLI DA MAGANINSU

| Matsala | Magani |
|---|---|
| Deploy ya gaza a "Build" | Duba **Logs**. Tabbatar `NODE_VERSION` = `22` kuma `package.json` yana nan. |
| Shafi yana ɗaukar kusan minti ɗaya a farko | Wannan na faruwa idan app ya yi barci. Jira. |
| Bayanai sun ɓace bayan sake kunnawa | Ba a ƙara Disk ba, ko Mount Path ba `/var/data` ba ne, ko `DATA_DIR` ba daidai ba ne. Koma Mataki na 4 da na 5. |
| Frontend yana nuna "Cannot reach the system" | `BACKEND_URL` ba daidai ba ne a `config.js`, ko app yana barci (jira minti ɗaya ka sake gwadawa). |
| Ana samun kuskuren CORS | `FRONTEND_URL` dole ya zama daidai da adireshin Whogohost (haɗa `https://`, babu `/` a ƙarshe). |
| An manta password na jami'i | Controller ko Head of ICT: **Staff** → buɗe jami'in → **Reset Password**. Za a ba da sabon password na wucin gadi sau ɗaya. |
| Ana ganin "Access Denied" | Matsayin mai amfani ba shi da izinin wannan sashe. Wannan yana aiki yadda ya kamata. |

---

## ABIN DA YA KAMATA KA SANI GAME DA TSARO

- Hotunan fursunoni da takardun shari'a ana iya buɗe su ne kawai ta hanyar shiga (login) da kuma izini daidai.
- Sassan sirri guda uku — **Case & Sentence**, **Transfers**, **Release / Discharge** — jami'an da aka ba izini kawai ke iya buɗe su, kuma kowane kallo ana rubuta shi a **Audit Logs**.
- Fursunoni ba sa shiga tsarin (ba su da login).
