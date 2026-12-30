# Line

Push-ups and pull-ups, drawn on one line. Drag down for push-ups, up for pull-ups, across to finish the day.

A static page with no build step. Sets are kept on the device and, if connected, in the owner's own Google Sheet. No personal data or keys are in this repository.

- `drawing.js` the picture and the gestures, `view.js` puts it on the page, `store.js` saves and syncs, `app.js` connects Google and Telegram
- `backend/SETUP.md` how to connect a sheet
- `node --test test/*.test.mjs` runs the checks
