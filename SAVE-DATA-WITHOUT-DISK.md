# ADANA BAYANAI BA TARE DA DISK BA (Render Free + Aiven Postgres)

Wannan yana barin `custody.db` da hotuna/takardu da aka loda su rika adanuwa a cikin Postgres dinka (Aiven/Neon),
saboda Render Free yana goge fayiloli idan ya sake farawa.

## Environment a Render
- DATABASE_URL = Service URI na Aiven, BA tare da `?sslmode=require` a karshe ba
- DB_SSL = true
- DATA_DIR = /tmp/data
- UPLOADS_DIR = /tmp/uploads
- SESSION_SECRET, GM_EMAIL, GM_PASSWORD, ORG_CODE, FRONTEND_URL kamar yadda aka bayyana a DEPLOY-RENDER.md
- (zabi) SNAPSHOT_EVERY_SECONDS = 15   (sau nawa yake duba canji)
- Start Command = npm start   (wanda yanzu yake gudanar da start.js)

## Yadda yake aiki
- Idan app ya tashi: yana dawo da kwafin database na karshe da fayilolin da aka loda daga Postgres kafin komai.
- Yana aiki: duk bayan dakika 15, idan an samu canji, yana ajiye sabon kwafi (yana rike 8 na karshe).
- Idan Render ya rufe app (deploy / barci): yana ajiye kwafi na karshe.
- Idan Postgres ba ya samuwa a lokacin farawa: app ba zai tashi ba (don kada ya fara da wofi ya rubuta a kan bayanai masu kyau). A log za ka ga `[PERSIST] FATAL`.

## Iyaka (karanta)
- Idan Render ya fadi farat daya kafin kwafi ya shiga, za a iya rasa canje-canjen dakika kadan na karshe.
- Tsarin yana ajiye kwafi a Postgres dinka; ka rika saukar da Backup daga shafin Backup na app din ma.
- Kada ka dauki wannan a matsayin madadin Render Disk mai kudi idan bayanan suna da matukar muhimmanci.
