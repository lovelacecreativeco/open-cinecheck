# Roles and permissions

What a staff member may do is a list of **permissions**. The core declares its own; each plugin declares more.

| Permission | What it allows |
| --- | --- |
| `bookings` | Make and change bookings: new bookings, their gear and return time, cancelling |
| `allow_once` | Make a checkout that Settings → Rules or a plugin refused, once, with a reason kept on record (administrators' by default) |
| `checkout` | Scan or count gear out, hand over what waits |
| `checkin` | Scan or count gear back, mark it back by hand, check a whole kit in with a reason |
| `backdate` | Record a return at its real earlier time, up to 48 hours back, with a reason (administrators' by default; [the day the app is down](outage.md)) |
| `catalog` | Add and change models, items, kits and kit models (not their day rates and values: Pricing's administrators set those) |
| `labels` | Print labels |
| `borrowers` | The borrowers list and each borrower's page |
| `reports` | Who has what, the catalog's spreadsheets, and lists as CSV files |
| `settings.see` | Open Settings and change their own password |
| `settings` | Change settings, plugins, email, documents, imports and backups; open System status and Activity; merge two records of one person, or combine two of the same gear (administrators' by default) |
| `staff` | Add and remove staff, reset passwords, choose roles (administrators' by default) |
| `<plugin>.use` | Use an installed plugin's pages and menu |
| `<plugin>.admin` | A plugin's administrator pages and actions (administrators' by default) |

## Roles

- **Administrator** holds every permission, including ones a plugin declares later.
- **Staff** (or what the program calls staff) holds every permission not marked for administrators: exactly what
  staff could do before roles existed.
- **Your roles** are made under Settings → Roles (`/admin/settings/roles`, people with `staff`): a name and the ticked
  permissions. A role is chosen for a person under Settings → People, or when adding someone.

A permission of a plugin that is uninstalled stays on a role and comes back with the plugin. A role in use can't be
removed. If a custom role is removed anyway (by hand in the database), its people fall back to Staff.

## Ready-made roles

Setup offers some to tick, and Settings → Roles has them all: for a rental house Manager, Warehouse Manager, Business Rep,
Counter, Prep Tech, Maintenance Tech, QA Tech, Driver, Purchasing, Accounting, Marketing, Human Resources and View only;
for a school Manager, Teacher, Lab Tech, Student Worker and View only (no Teacher where the built-in Staff role is called that already);
anywhere else Manager, Counter and View only. Once made, one is a role like any other: change it, rename
it, remove it. None of them holds `settings` or `staff`.

Each also holds the permissions of plugins that aren't installed yet, so Accounting has the invoices the day Pricing and
invoices is installed. Settings → Roles names those plugins under the role. Only an administrator makes ready-made roles.
They are plain data in `src/lib/ready-roles.ts`.

## A second step at sign-in

Each role has a switch, Administrator too: do its people need more than a password to sign in? **All are off until an
administrator turns one on**, at setup or under Settings → Roles. Anybody may add a second step for themselves on Your
account, whatever their role.

A second step is one of these:

- **A passkey**: a fingerprint, a face or the device's PIN. It also signs in alone, without a password. It needs this program to
  have an address of its own that starts with `https://` (or `localhost`).
- **A code from an authenticator app**. It works everywhere, without JavaScript too.
- **A backup code**: ten are made with the first of the others, shown once, and each works once.

Codes never go by email or text: whoever reads the one can often read the other.

What holds:

- Until the second step is right, the session opens one page, the one that asks for it. That is so after a password, after Google
  or Microsoft, after a link to choose a password, and when a kiosk screen is unlocked.
- Whoever needs one and has none sets it up right after their password. Somebody who is signed in already goes on until that
  sign-in ends, a week at most; the page can sign them out at once.
- Google and Microsoft don't tell us whether they asked for a second step. If your accounts there do, tick "Signing in with
  Google or Microsoft is enough by itself".
- A code or a passkey's answer works once. After ten wrong codes, that person's codes are refused for 15 minutes; a passkey still works.
- Adding or removing one asks for the password again, unless they signed in within the last 15 minutes. The person gets an email about
  it (Settings → Email → Automatic emails can turn that off).
- An app's key is stored sealed with `SECRET_KEY`, backup codes as hashes. **If `SECRET_KEY` is lost or changed, app codes
  stop working**; passkeys and backup codes still do. The sign-in says so, and **Your account** offers to set the app up again.
- A role made later starts as the Staff role is set: where Staff needs a second step, so does the new role, until an
  administrator says otherwise.
- Somebody who manages people but is no administrator can't move a person from a role that needs a second step to one that
  doesn't.
- An app or program connected with a token or an API key isn't asked: the person who made it was.

**A new phone.** On Your account, **Move the app to a new phone** shows a new picture to scan. The old phone's codes stop working.

**A lost phone.** A backup code gets them in. Without one, somebody who may manage them takes the second step away under Settings →
People. If the only administrator is locked out, whoever runs the server uses
[one command](DEPLOYMENT.md#locked-out).

## Where it is checked

- On the server, twice. First the hook: `routePermission(path, method, action)` in `src/lib/permissions.ts` names
  what a core page or action needs and refuses with 403 in words. Then the route itself: every load, endpoint and
  action it names calls `requirePerm(locals, '<permission>')` (`src/lib/server/roles.ts`, the same words) or the
  route's own `can()` helper. Plugin pages need `<id>.use` (or the page's own `permission`, or `<id>.admin` for an
  `admin` page), checked in their route.
- **No route is open by default.** `tests/unit/route-permissions.test.ts` walks `src/routes` and fails unless each
  route is open without sign-in (`OPEN_ADMIN`), named by `routePermission`, guarded by its own check
  (`OWN_GUARD`), or listed in `ANY_STAFF` with a reason; and fails when a named load, endpoint or action has no check
  of its own. A new route is placed on purpose.
- Pages and the menu hide what a person can't use (`can(page.data.staff, …)`); hiding is never the guard.
- **Nobody hands out more than they hold** (`grantProblem`, `targetProblem`, `roleEditProblem`
  in `permissions.ts`, checked in `assignRole`, `saveRole`, `removeRole` and the Settings actions `staff`, `password`,
  `removeStaff`): a role given to anyone must be within the giver's own permissions; only an administrator makes an
  administrator, or changes an administrator's password, role or account; a person whose role can do more than
  yours is an administrator's to change; a role is saved only with what the saver holds, and one holding more is an
  administrator's to change or remove; nobody changes their own role. The pages offer only what passes these rules.
- **The last administrator** can't be given another role, by themselves or anyone (`roleChangeProblem`), so the
  program always has someone holding every permission. Administrators are always the built-in role.
- Making, changing and removing roles is audited (`role_added`, `role_saved`, `role_removed` with the count of
  permissions) as is choosing a person's role (`staff_role_changed` with the role and role ids). Never a name.

## For plugins

Declare permissions in the manifest (`permissions: [{ key: '<id>.approve', label, hint?, admin? }]`, keys must start
with the plugin's id), read them with `ctx.can('<id>.approve')` in a page, and put `permission` on a page or menu
entry to require one. `ctx.staffRole` is still `'admin'` for someone holding `<id>.admin`, else `'staff'`.

## In an app

Someone signed in from a phone or another app ([The REST API](api.md), "A person signs in from an app") may do there what their role
allows here, asked again on every request. **Sign in from a phone or app** (`api.connect`) is the permission to make the
code for one.
