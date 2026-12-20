# Chronos

## Try it

<!-- Replace both web addresses on the next line with your GitHub Pages link. -->
**[https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/](https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/)**

Focus, break, exercise and breathing timers on one page, with a log of where your time went. It runs in your browser: no account, no install and no build step.

![The timers page: a Pomodoro on the clock, three health reminders running alongside, and an upcoming meeting](screenshots/timers.png)

## What it does

- **Run several timers at once.** Put a focus timer on the clock and stack health reminders alongside it.
- **Get your attention.** Chimes, your own sound files, YouTube videos, desktop notifications and a flashing tab title.
- **Keep a log.** Save sessions by activity and subject, with start and end times and an optional hourly rate.
- **Plan around events.** Add a meeting and get a reminder beforehand. If the next work block would run into it, you're offered a shorter one.
- **Make it yours.** Edit any built-in timer, build your own, and pin favorites.

## The timers

| Group | Timer | How it goes |
| --- | --- | --- |
| Focus | Pomodoro | 25 minutes of work, 5 off, and 15 off after the fourth round |
| | 52/17 | 52 minutes of work, 17 off |
| | 90-minute block | 90 minutes of deep work, 20 off |
| | Flowtime | Counts up until you take a break, which is a fifth as long |
| | Timebox | One 15-minute block |
| | 10+2 | 10 minutes of work, 2 off, five times |
| | Animedoro | 45 minutes of work, then a 20-minute episode |
| Health | 20-20-20 | Every 20 minutes, look 20 feet away for 20 seconds |
| | 20-8-2 | Sit 20 minutes, stand 8, move 2 |
| | Microbreak | 45 seconds off every 20 minutes |
| | Exercise snack | 5 minutes of light movement after eating |
| Exercise | Tabata | 20 seconds on, 10 off, 8 rounds |
| | EMOM | Every minute on the minute, for 10 minutes |
| | AMRAP | As many rounds as you can in 12 minutes |
| Breathing | Box breathing | In, hold, out, hold, 4 seconds each |
| | 4-7-8 breathing | In for 4, hold for 7, out for 8 |

There's also a stopwatch. A longer guide to each timer opens on your first visit and stays under **Help**.

## Using it

1. Pick a group, then a timer. Press **Start**.
2. Add more if you like. When you're asked, **In step with** makes the new one count along with what's already running.
3. Choose what you're doing (**Work**, **Study**, **Personal** or your own) and, optionally, a subject.
4. Press **Finish session** to stop a focus timer and save the time.

| Button | What it does |
| --- | --- |
| **Start all timers** / **Stop all** | Starts or finishes everything at once |
| **Sync** | Restarts a health or exercise timer in step with the clock |
| **Move to clock** | Makes a timer running alongside the main one |
| **Edit** | Changes a timer's steps, with **Restore original** for built-in ones |

After a break of 15 minutes or more, a focus timer waits for **I'm back**, so an empty chair isn't counted.

## Sounds

![Choosing a different sound or video for each step of a Pomodoro](screenshots/sounds.png)

Under **Edit sounds and notifications**, every step has its own row.

- **Your own files:** up to 2 MB, and the first 10 seconds play.
- **YouTube:** add one or more videos to a step, and they play in order until it ends. They need internet and may show ads. Some don't allow embedding, and browsers may block autoplay, in which case you hear a chime.

## The log

![The log, with totals for time and earnings and a chart by week](screenshots/log.png)

- **Totals** by activity, subject and method, for any date range, with a chart by week or month.
- **Money:** paid activities record an hourly rate. Totals can be converted with [Exchange Rate API](https://www.exchangerate-api.com)'s free daily rates. Conversions are estimates.
- **Export** to PDF (through the print screen), CSV, or both. You can leave out subjects or methods, or hide which method you used.
- **Subjects** can be renamed, combined, given start and end dates, or archived.
- **Activities** you add can be deleted under **Manage**. Their time moves to Work, Study or Personal.
- Time spent on breaks or paused isn't counted. A session's start and end still show the whole stretch.

## Your data and backups

Everything is saved in your browser only. Clearing browsing data erases it, so download a backup now and then. It's at the bottom of **Log**.

| Choice on upload | Result |
| --- | --- |
| **Add** | Keeps yours and brings in what's missing |
| **Update** | Brings in what's missing, and the file wins where both have an item |
| **Replace** | Uses only the file |

If sessions in the file ran at the same time as ones already there, you choose which to keep. Sessions added by hand have no time of day, so they aren't compared. Uploaded sound files aren't part of a backup.

**Start fresh** clears the log, or erases everything.

Your log and settings are never sent anywhere. The page only goes online for YouTube videos you add and, if you convert money, for exchange rates (only the currency code is sent).

## On a phone

<img src="screenshots/phone.png" alt="Chronos on a phone" width="300">

The page has to stay on screen: switching apps or locking the phone stops alerts. **Dim screen** shows a mostly black page and tries to keep the screen on.

On a computer, keep the tab open and the device awake. The same goes for event reminders.

## Run it yourself

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://localhost:8765.

Run the tests with:

```bash
node --test
```

## Publish with GitHub Pages

1. Create a repository and upload all the `.html`, `.css` and `.js` files, keeping `index.html` at the top level. Upload `README.md` and the `screenshots` folder too.
2. Open **Settings > Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
4. After a minute or two, the page shows your site's address.
