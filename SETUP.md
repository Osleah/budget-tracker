# Set up your budget app

Do parts 1 to 3 on your PC, signed in to the Gmail account that gets your bank alerts. Allow about 15 minutes.

First, check that your bank emails you for **every** purchase. This is usually under Alerts in your bank's app. If it asks for a minimum amount, choose the lowest.

## 1. Put the app in your Google account

1. Go to https://script.google.com and choose **New project**. Name it "Budget".
2. Open **Project Settings** (the gear) and turn on **Show "appsscript.json" manifest file in editor**.
3. Go back to the **Editor**. For each file below, replace everything in it with the contents of the matching file in the `app` folder:
   - `Code.gs`
   - `appsscript.json`
   - `Index.html`: create it first with **+ > HTML**, and name it exactly `Index`
4. Save.

## 2. Turn it on

1. Open `Code.gs`, choose **setup** in the function list at the top, and select **Run**.
2. Google asks for permission. Because this is your own private script, it says the app isn't verified. Choose **Advanced > Go to Budget**, then tick every permission:
   - **Read Gmail:** to find bank alerts. The app can't send or delete email. Google's permission covers your whole mailbox, but the code only searches for the senders you enter.
   - **Google Sheets:** to store your data in a sheet called "Budget app data".
   - **Connect to an external service:** to send notifications.
   - **Run when you're not present:** to check email every 5 minutes.
3. Choose **Deploy > New deployment**, select the gear, then **Web app**. Set **Execute as: Me** and **Who has access: Only myself**, then **Deploy**.
4. Copy the web app link, which ends in `/exec`.

## 3. Connect your bank

1. Open the link and go to **Settings**.
2. Paste the address your bank's charge alerts come from, then **Save settings**.
3. Look at **Bank emails** at the bottom to see what was added or skipped, and compare the amounts with your real alerts.

## 4. Put it on your phone

1. Send yourself the link and open it on your phone, signed in to the same Google account.
2. Add it to your home screen: **Share > Add to Home Screen** on iPhone, or **menu > Add to Home screen** on Android.

## 5. Get notifications

- **Phone:** install the free **ntfy** app, tap **+**, and enter the topic shown in the budget app's Settings.
- **Windows:** in Settings, choose **Open the topic in this browser**. Subscribe, allow notifications, and turn on **background notifications** in ntfy's settings. Your browser must be running, and ntfy pauses these if you don't open its page for over a week.
- Choose **Send a test** to check both.

## Good to know

- **Cash withdrawals** don't count as spending. Otherwise, the cash would count twice when you log what you bought.
- **Pending charges** are counted at the amount in the alert. If the final amount differs, such as after a tip, edit the transaction.
- **Changing the code later:** paste in the new version, then choose **Deploy > Manage deployments > Edit > New version**.
- **Turning it off:** delete the trigger under **Triggers** (the clock) in the script editor.
