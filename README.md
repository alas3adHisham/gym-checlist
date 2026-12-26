# Gym Checklist

An offline checklist for the fixed six-week **Upper body & core** program. Plain HTML, CSS and JavaScript with no build step, account, server or tracking. Your log stays in the browser on your device.

## Preview on a computer

```
python3 -m http.server 8000
```

Run it in this folder, then open <http://localhost:8000/>. Opening `index.html` directly as a file does not work.

## Put it on GitHub Pages

1. Create a GitHub repository, for example `gym-checlist`. On a free account it must be public. Your log is never uploaded, but the program and pictures will be visible.
2. Upload everything in this folder to the top level of the repository, so that `index.html` is not inside another folder. Or, from this folder:

   ```
   git init -b main
   git add .
   git commit -m "Gym checklist"
   git remote add origin https://github.com/alas3adHisham/gym-checlist.git
   git push -u origin main
   ```

3. In the repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, then `main` and `/ (root)`. Save.
4. After a minute or two the app is at `https://alas3adhisham.github.io/gym-checlist/`.

All paths are relative, so any subdirectory or domain root works. Any other static host also works, but it must use HTTPS.

## Install on Android

1. Open the address in Chrome while online.
2. Tap **Guide** and wait for **Offline copy: ready** at the bottom of the panel.
3. In the Chrome menu, choose **Add to Home screen**, then **Install**.

**Check offline use:** close the app, turn on airplane mode, open it from the home screen, and visit a day you have not opened before. Its pictures should appear.

## Adding more weeks

On the last Sunday (Week 6, then Week 12, and so on), tap **Add weeks 7–12**. The same six weeks repeat with a blank log, and earlier weeks stay as they are. `program.json` does not change.

## Backups

The log exists only in this browser on this device. Clearing site data can delete it. Changing the web address starts an empty log.

- **Export:** Guide → **Export backup** saves a JSON file to your downloads. Copy it somewhere off the phone.
- **Restore:** open the app on the new phone or address, Guide → **Restore backup**, choose the file and confirm. This replaces the whole log. An invalid file or a cancelled restore changes nothing.

## Releasing a change

1. Change `VERSION` in `sw.js` every time any file changes. Otherwise installed phones keep the old copy.
2. Upload the files.
3. The phone downloads the update in the background while online. It takes effect after the app is fully closed (swipe it away from recent apps, and close any browser tab showing it) and reopened. It never reloads during a workout, and the log is kept.

Do not change `PROGRAM_ID` in `logic.js` or `DB_NAME` in `store.js`. Saved entries depend on them.

## Tests (optional)

`npm test` needs Node 22 and Playwright with Chromium. The app itself does not need either.
