# CineCheck documentation

## Using it

- [What it does and how to use it](USAGE.md): start here. It leads to a guide for each part, with pictures.
- [Getting started](guides/getting-started.md), [the counter](guides/counter.md), [the catalog](guides/catalog.md), [people](guides/people.md), [looking after gear](guides/care.md).
- [Rental houses](guides/rental.md), [your website](guides/website.md), [schools](guides/school.md), [your team](guides/team.md).
- [Workflows](guides/workflows.md), [reports](guides/reports.md), [settings](guides/settings.md), [connections](guides/connections.md), [every plugin](guides/plugins.md).
- [Gallery](gallery.md): a picture of every plugin's main page and of the core screens.

## More about one thing

- [Home](home.md): the first page staff see. Each person chooses what is on it, and a plugin can add to it.
- [The home page](home-page.md): what visitors see at your main address, and how to change it.
- [Spreadsheets](spreadsheets.md): every sheet's columns, generated from the code.
- [Counted stock and options](stock.md): gear kept by quantity, and products with options.
- [Pictures of gear](pictures.md): adding them, and searching the web for one.
- [Reports, dashboards and tracking](reports.md): every figure over any days, goals, alerts, and how a plugin counts something.
- [Workflows](workflows.md): when something happens, do something. How to build one, what each step does, what it may do.
- [NFC and RFID tags](tags.md), [borrowing rules](rules.md), [roles](roles.md), [student IDs](student-ids.md), [the setup guide](setup-guide.md).
- [Privacy](privacy.md): what the app and each plugin keep about people, and who sees it, for your own notice.

## Running it

- [Putting it on a server](DEPLOYMENT.md): Docker or Node, HTTPS, updates, backups.
- [Configuration](configuration.md): every environment variable, with defaults.
- [Troubleshooting](TROUBLESHOOTING.md): what a message means and what to do.
- [The day the app is down](outage.md): one page for the counter, and what the server's owner checks.
- [The database](database.md): SQLite or Postgres, how transactions keep custody right, running the tests on Postgres.
- [A demo server](demo.md): let strangers try the program, each in a copy of their own.
- [A test site](test-site.md): put a copy on a server with `.env` and fill it with sample records.

## Connecting to it

- [The shop on your own website](shop-api.md): gear, orders and customers' accounts in a page of your own.
- [The REST API](api.md): for other programs and phone apps, and [every address](api/rest.md) with a real request and answer.
- [AI assistants](mcp.md): the same addresses as tools.

## Changing it

- [Working on the code](DEVELOPMENT.md): set up, run, test.
- [How it is built](ARCHITECTURE.md): a map of the code and the rules that keep custody right.
- [API reference](API_REFERENCE.md): every page, form and endpoint, and [the shared modules](api/modules.md).
- [Made to be extended and changed](extending.md): the rule everything here is built by, and which part to use for what you want to change.
- [Plugins](plugins.md): the contract, hooks, pages, events and how to write and upload your own.
- [How each plugin works inside](plugins-inside.md): its rules, its tables and what it asks of others.
- [What is core and what is a plugin](core-and-plugins.md), [what each plugin delivers](plugin-outcomes.md), [who each is for](plugin-audiences.md), [which work together](plugin-crossings.md).
- [Contributing](../CONTRIBUTING.md) and [security reports](../SECURITY.md).

## Notes from building it

- [What running a real counter taught us](lessons.md): the lessons behind the principles, and what is still open.
- [Roadmap compared with paid competitors](competitor-parity.md): what a rental house would expect that isn't built yet.
- [Desktop app plan](desktop.md): a Mac, Windows and Linux app around the same server, and how it reaches people.
