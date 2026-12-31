# Reports, dashboards and tracking

Install **Reports and dashboards** under **Settings → Plugins**. Every number the program and its plugins count is then in one
place, and means the same thing everywhere it stands.

- [Reports](#reports)
- [Dashboards](#dashboards)
- [Tracking: goals, alerts and reports by email](#tracking-goals-alerts-and-reports-by-email)
- [Who sees what](#who-sees-what)
- [What there is](#what-there-is)
- [How it works](#how-it-works)
- [A figure of your own](#a-figure-of-your-own)

## Reports

**Reports → Reports** lists them by what they are about: bookings, sales, money, purchases, profit, gear, care, people, staff,
rooms. Search by a word, or put a star on the ones you open often: they stand on top.

A report has the same page whatever it is about.

1. **Choose the days.** Today, the last 7, 30, 90 or 365, this or last month, quarter or year, or any two dates. A plugin can
   add days with a name: Semesters adds your terms.
2. **Choose what to hold them against.** The days before, the same days last year, or nothing. A term stands beside the term
   before. Days that aren't over stand beside as many days, never beside a whole month.
3. **Press a figure to draw it.** The chart shows the days before behind it. **The numbers** under it lists them.
4. **Narrow it** to one category, group, room or company. Every figure on the page follows.
5. **Take it with you.** **PDF** and **CSV** hold what the page shows. **Copy the link** opens the same view for somebody else.

A figure marked **now** is how things stand this minute, whatever days you choose. What exactly is counted
stands above the chart.

## Dashboards

**Reports → Dashboards** starts with ready-made ones: Overview, Day to day, Money, Sales, Inventory, People, Team. You only see
those that have something to show here.

- **New dashboard** makes one of your own, empty or copied from another. Only you see it until you share it.
- **Edit** adds, moves and resizes widgets, as on [Home](home.md). A widget is a figure, a chart, a list, a goal, a heading or a
  note.
- **The days** at the top count for every widget. A dashboard remembers the ones it starts from.
- **Open this one first** makes it the one you see when you press Dashboards. An administrator can choose one for everybody.

From a report, the **More** button puts the figure that is drawn on a dashboard or on your Home.

## Tracking: goals, alerts and reports by email

**Reports → Tracking** has three lists.

| | What it does |
|---|---|
| **Goals** | A number to reach, or to stay under, each month, quarter or year. It says whether you are ahead or behind for today |
| **Alerts** | Tells people when a figure goes above or below a number, or changes by so many percent. It speaks once, and again only after the figure has been back |
| **Sent by itself** | Any report or shared dashboard as a PDF or a CSV, every day, week or month, to people on staff |

- An alert is looked at about once an hour. It stands under the bell, and goes by email if you turn on **Alert on a figure** under
  **Settings → Email → Automatic emails**.
- An alert also raises the event **A figure crosses the line of an alert**. A [workflow](workflows.md) can start from it.
- **When something stops, it says so.** An alert whose figure is gone, or that was set by somebody who may no longer see it, says
  that on its row. A report that didn't go out does too.

## Who sees what

- Reports need the permission **Reports** on a person's role. Money, names and hours need what they need elsewhere: somebody who
  can't open invoices has no money in their reports.
- **Profit** adds up everything that came in and everything the work cost. Somebody who may not see one of its parts doesn't see
  it at all, since a part of it would be a wrong number.
- **Margin on bookings** (Job profit) is another sum than **Profit**. It takes the bookings that came back in these days, with
  everything that was ever spent on them, your own gear by the day included. Profit takes what came in and went out in these days.
- **Staff time on bookings** goes by booking, customer, kind of work and gear, never by person. What it cost asks for **See and set what
  staff cost**, and it isn't in **Profit**: that is money in and out.
- An emailed report holds what the person who gets it may see. Two people can get the same report with different figures in it.
- Goals and emailed reports are set by whoever may manage this plugin. Alerts and dashboards are each person's own.

## What there is

| About | Reports |
|---|---|
| Bookings | Overview · Returns and lateness · How far ahead, how long · Productions · Projects and deliveries |
| Sales | Overview · Income by gear · Quotes · Online orders · From booked to paid |
| Money | Collected · What is owed · Tax |
| Purchases | Overview · Gear rented in |
| Profit | Overview · By project · What bookings earned |
| Gear | What is used · What is often all out · What nobody takes out · What there is · What there is too little of |
| Repairs and care | Service and repairs · Damage and losses |
| Borrowers | Who comes · Who stopped coming · Holds and strikes · Companies |
| Staff | At the counter · Hours · Crew on jobs · Staff time on bookings · Where paid hours go |
| Rooms and vehicles | Rooms · Labs · Vehicles |

A report comes with the plugin that counts it, and goes when you uninstall that. Its numbers are worked out from the records
each time, so nothing is lost: install the plugin again and the report has its past.

## How it works

| What | Where |
|---|---|
| The arithmetic: days, stretches, shares, changes | `src/lib/figures.ts`. No database, so a phone app can use the same |
| The program's own figures and reports | `src/lib/server/core-figures.ts` |
| Putting everybody's together, by what one person may see | `src/lib/server/figures.ts` |
| The pages, dashboards, goals, alerts and files | `src/plugins/dashboards` |

- **One figure, one meaning.** Reports, dashboards, goals, alerts, Home, the API and workflows all ask for it by its name, such as
  `core.picked_up`. Its words and its counting are written once.
- **Nothing keeps a total.** Every number is counted from the records when it is asked for.
- **It works without JavaScript.** Then every widget comes with the page. With it, they come one after another.
- **An app and a program can do all of it**: [reports in the API](api/rest-plugins.md#reports-and-dashboards). A key has no dashboard and no
  alert of its own, since those belong to a person.
- A workflow reads a number with the step **One figure, over any days**, and decides by it.

## A figure of your own

A plugin says what it counts with `figures`, what those can be told apart by with `dimensions`, and which pages they make with
`reports`. The chart, the days, the files, the alerts and the API come by themselves.

```ts
figures: [
  {
    key: 'answered',                      // '<plugin>.answered' everywhere: never change it
    section: 'bookings',                  // which part of the reports it is under
    label: 'Forms answered',              // may hold {bookings} and the program's other words
    about: 'Forms somebody answered in these days. One sent back counts too.',
    good: 'up',                           // more of it is good news. Leave it out when it is neither
    by: ['borrower', 'form_kind'],        // what its rows say they belong to
    async load(ctx) {                     // from ctx.from, up to (not with) ctx.to
      const rows = await ctx.db.all('SELECT answered_at, borrower_id, kind FROM p_forms_items WHERE answered_at >= ? AND answered_at < ?', ctx.from.toISOString(), ctx.to.toISOString());
      return rows.map((r) => ({ at: r.answered_at, value: 1, in: { borrower: r.borrower_id, form_kind: r.kind } }));
    }
  }
],
dimensions: [
  { key: 'form_kind', label: 'Kind of form', names: async (ctx, keys) => Object.fromEntries(keys.map((k) => [k, { label: KINDS[k] ?? k }])) }
],
reports: [
  { key: 'forms', section: 'bookings', title: 'Forms', about: 'How many are answered, and which kind.', figures: ['answered'],
    parts: [{ title: 'By kind', figure: 'answered', by: 'form_kind' }] }
]
```

- **A row is one thing**, with when it was. The program adds them up by day, week or month, and by what they belong to.
- **What a row leads to comes by itself.** Say the `model`, and the report can also be told apart by category. The program knows
  `borrower`, `group`, `booking`, `item`, `model`, `category`, `location`, `status`, `staff`, `weekday` and `hour`.
- **Money is in whole cents.** Say `unit: 'money'`. Say `counts: 'income'` or `counts: 'cost'` and it is in Profit.
- **A share or an average** gives each row an `of`: 1 for a late return, 0 for one on time, each `of: 1`.
- **How things stand now** is `now: true`, and its rows have no time.
- **A figure made of others** says `sum` or `over` in place of `load`. With `needs`, it reads "None" while that other figure
  is empty: a margin with no cost written down isn't 100%.
- **Deals** (CRM) says what is open and worth, what was won and lost and why, and how long it took.
- **Not counted yet.** A report whose sums are worked out by a minute job says so with `unfinished(ctx)`: a sentence with `{bookings}`
  for the program's word, or null. It stands above the figures, in the files and in the API, so nobody takes $0.00 for an answer.
- **Another plugin's report** can be added to: a report with `of: 'pricing.sales'` puts its parts under that one.
- It is offered to whoever may use the plugin. Name a `permission` when it shows more than that.
