# Connect Line to your Google Sheet

About 5 minutes, once. The app already works without this, but only on one device.

## 1. The sheet
1. Create a blank Google Sheet and name it `Line`.
2. Open **Extensions > Apps Script**. Delete what is there, paste all of `backend/Code.gs`, and save.
3. Choose **setupLine** in the toolbar and press **Run**. Google asks for permission to this one spreadsheet. Allow it.
   The sheet now has three tabs: Sets, Crosses and Preferences.
4. Open **Project Settings** (the gear), then **Script Properties**. Add `APP_PASSPHRASE` with a passphrase of 8 characters or more.
5. **Deploy > New deployment > Web app**. Execute as **Me**, access **Anyone**. Press Deploy and copy the address ending in `/exec`.
   "Anyone" is safe: every request must prove it is you.

## 2. The app
Open `https://<your-name>.github.io/line/?api=<the /exec address>` and type your passphrase.

## 3. Telegram (optional)
1. In @BotFather send `/newbot` and copy the token.
2. In Script Properties add `TELEGRAM_BOT_TOKEN` and `ALLOWED_TELEGRAM_USER_ID` (your numeric id).
3. In @BotFather: `/mybots` > your bot > **Bot Settings > Menu Button**, and give it the same address as in part 2.

## Command line (optional)
Create `data/cloud.json` with `{ "apiUrl": "<the /exec address>", "apiToken": "<API_TOKEN from Script Properties>" }`. It is never uploaded.

```
node cloud/line-cloud.mjs ping
node cloud/line-cloud.mjs list
node cloud/line-cloud.mjs restore line-2027-01-05.json
```

## Changing the backend later
Paste the new code, then **Deploy > Manage deployments > pencil > New version > Deploy**. The address stays the same.
"New deployment" would give a new address.

## Backups
Each device keeps its own copy, the sheet has Google's version history, and **Download a copy** in the app saves a file that `restore` can read.
