# The day the app is down

One page to print and tape up at the counter. The counter stays open: write it down now, type it in later, and nobody
is late for it.

## Every morning

- Open **Home** and press **Print today on paper**. It prints what is late, what is due back, who is picking up, and
  two blank forms. A page printed yesterday is still better than none: the link **Tomorrow** prints the next day.

## While it is down

1. **Going out:** fill in one form for each person. Copy the code from every label. Have them sign.
2. **Coming back:** write the time and the code of each piece on the other form. The time matters: it is what they are
   judged by.
3. Don't promise gear for later. Without the app you can't see what is booked.
4. Tell whoever runs the server. They start with [the checks below](#for-whoever-runs-the-server).

## When it is back

1. **Returns first.** Open **Scan**, press **It came back earlier?**, enter the time from the form and "The app was
   down", then scan every piece on that line. Press **Stop** in the notice, or enter the next time. It goes back 48
   hours at most, and needs the permission "Record a return at its real earlier time" (administrators hold it; a role
   can be given it on Settings → Roles).
2. **Then what went out.** Make the booking with the return time from the form and scan or type each code out.
3. If Holds and strikes is on, a late strike given while the app was down comes off within a minute or two of the
   return being typed in, when it was on time.
4. Keep the paper until someone has checked it against the bookings.

## For whoever runs the server

- `/healthz` answers `ok` when the app and its database answer. `/healthz?jobs` also checks what runs every minute:
  it answers 503 when nothing has run for 15 minutes or one job has failed for an hour. Point a monitor at the second.
- **Settings → System status** says which job, since when and the error.
- Restarting is safe: nothing is half done. Bookings and scans are written completely or not at all.
- Restoring a backup brings back the day it was made. Type in everything since from paper and the email log.
