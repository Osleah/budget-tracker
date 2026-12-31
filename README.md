# Personal Budget Tracker

A mobile-friendly budget app that turns bank alert emails into categorized spending and income. It runs entirely in your own Google account, with no server to host and no bank login to share.

<p>
  <img src="screenshots/home.jpg" width="240" alt="Home screen comparing money spent and earned this month, with bills still to come">
  <img src="screenshots/budgets.jpg" width="240" alt="Three budgets shown as under the limit, getting close and over">
  <img src="screenshots/past-month.jpg" width="240" alt="A past month with spending broken down by category">
</p>

*Screenshots use made-up data.*

## Features

- **Automatic tracking:** reads bank alerts from Gmail every 5 minutes and records the amount, store, date and category
- **Spent vs. earned:** compares each month's spending and income, with past months and a category breakdown
- **Budgets:** daily, weekly, monthly, yearly or custom dates, with phone and desktop notifications near and at the limit
- **Cash and bills:** manual cash entries, plus repeating bills that clear when the matching charge arrives
- **Learns corrections:** changing a store's category applies to its future charges

## How it works

```
Bank alert email -> Gmail API -> Parser -> Google Sheet -> Web app
                                                       \-> Budget check -> ntfy notification
```

| File | What it does |
| --- | --- |
| `app/Code.gs` | Reads and interprets emails, stores data, checks budgets |
| `app/Index.html` | The app's screens, in plain HTML, CSS and JavaScript |
| `app/appsscript.json` | Google permissions and settings |
| `dev/` | Tests and a preview with sample data, using stand-ins for Google's services |

## Problems worth solving

- **Every bank words alerts differently.** The parser tells charges from credits, refunds, internal transfers and declined payments, and holds unclear ones for review.
- **Large imports blocked the app.** Importing months of email held a lock until the run timed out, then started over. Imports now run in short batches that save their progress, with a separate lock so the app stays usable.
- **Emails are untrusted input.** Senders are checked against the full address, text is never inserted as HTML, and leading formula characters are removed before saving to Sheets.
- **Notifications pass through a third party.** They contain only a budget's name and percentage, never amounts or stores.

## Try it

Preview it with sample data, without a Google account:

```
python -m http.server 8765
```

Then open `http://localhost:8765/dev/preview.html`. The tests are at `/dev/test.html`.

To install it for yourself, follow [SETUP.md](SETUP.md).

## Limitations

- It only knows about transactions your bank emails you about.
- Alert wording varies, so another bank may need changes to the parser.
- Dates written as numbers are read month first.

## How it was built

I designed this app around my own budgeting needs and built it with AI-assisted development using Claude. I chose the features, deployed it, and tested it with my own bank's alerts. The problems I found in real use shaped the filtering rules and the batched import.
