# Security

CineCheck keeps records about people (staff, borrowers, students, customers) and can hold payment and sign-in keys.
Please report a security problem privately, so it can be fixed before it is known.

## How to report

Use GitHub's private reporting: the repository's **Security** tab → **Report a vulnerability**. Say what you found,
how to reproduce it, and what someone could do with it. Please don't open a public issue or pull request for it.

You'll get an answer within a week. Once a fix is released, the report can be published with credit to you, if you
want it.

## What is in scope

- Reading or changing records you shouldn't (another borrower's rentals, invoices or certificates; staff pages
  without signing in; admin actions as a staff member).
- Getting gear booked or checked out past the rules (two bookings for the last unit, an item out twice).
- Anything that reveals a stored key or password, or lets a public page send email or requests on its own.
- Cross-site scripting, request forgery, or a way around the Content Security Policy.

Plugins an administrator uploads (`PLUGIN_UPLOADS=on`) run with the app's full rights by design; that a plugin can
read every record is not a vulnerability.

## Supported versions

Only the latest version on the default branch gets fixes. Update with `git pull`, then rebuild
([Backups and updates](https://opencinecheck.com/docs/hosting/backups)).
