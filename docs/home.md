# Home, arranged by each person

Home is the first page staff see. It is made of **widgets**: small parts, each showing one thing. Everybody starts from the
same Home, and each person changes their own.

- [Change yours](#change-yours)
- [Shortcuts](#shortcuts)
- [The Home everybody starts from](#the-home-everybody-starts-from)
- [What there is](#what-there-is)
- [How it works](#how-it-works)
- [A widget of your own](#a-widget-of-your-own)

## Change yours

1. On **Home**, press **Edit Home**.
2. Press **Add a widget**. Pick a kind at the left or search, choose a size, and press **Add**.
3. Drag a widget by its handle, or move it with its arrows. Pull its right edge, or press a size, to make it wider.
4. Press **Done**. Every step is kept as you make it, so there is nothing to save.

- Some widgets have a choice in their corner, like **Today**, **Tomorrow** and **Next 7 days**. It is kept too.
- **Note** holds your own words. **Heading** puts a title over the widgets under it. You can have several of both.
- **Reset** gives you back the Home everybody starts from.
- On a phone the widgets stand under each other, in the same order.

Nobody else sees your changes. You are only offered widgets your role may see: if your role changes, a widget you may no
longer see goes, and comes back if you may again.

## Something to do about a whole list

Under a list in **Needs attention** a plugin can offer one thing for all of it at once. With Workflows on, late gear has
**Write to everybody who is late**: it shows the emails first, and you decide whether to turn it on. Once it is on, the same
place says when it runs next.

## Shortcuts

The **Shortcuts** widget opens the pages you use most. Press **Choose shortcuts** to add and remove them, and drag a row
up or down to change the order: the number beside it is its place. From the keyboard, the arrow keys on a row's handle do
the same. Until you choose any, it shows the first eight a counter needs. Any page in your menu can be one, and so can **New booking** and **Add a person**.

## The Home everybody starts from

Somebody who may change settings can arrange their own Home and press **Start everybody from this Home**. People who have
changed theirs keep it. Notes are never copied: they are one person's words.

## What there is

| From | Widgets |
|---|---|
| The program itself | Shortcuts, The day in numbers, Needs attention, Waiting for you, Picking up, Due back, The week ahead, Latest bookings, Out now, Overdue, Gear in numbers, In maintenance, Labels to print, New borrowers, Where you left off, Latest activity, System status, Note, Heading |
| Shift notes | Shift notes |
| Training and certifications | Training that runs out |
| Calendar | The day, hour by hour |
| Waitlist | Waitlist |
| Productions | Productions to approve |
| Room bookings | Rooms booked, Room requests to decide |
| Vehicles | Vehicles on the road, Vehicle papers that run out |
| Crew on jobs | Crew still to find, Who works where |
| Lab check in and out | In a lab now |
| Time tracking | Clocked in now, Your hours this week |
| Staffing schedule | On shift today, Your shifts |
| Tasks | Your tasks, Tasks still open |
| Insights | Bookings booked, Bookings that went out, the same over time, Items checked in, Most borrowed gear, Checkouts by day of the week, Gear nobody took out, Share of the time out, by category, What the gear is worth, by category, Lab visits, Staff hours worked, Room bookings, Productions approved |
| Maintenance flags | Due for service |
| Inventory audits | Open audits |
| Pricing and invoices | Owed to you, Past due invoices, Invoices coming due, Paid in, the same week by week, Quotes waiting for an answer, Drafts to finish |
| CRM | Latest CRM notes, New companies, My deals, Deals to ask about |
| Mailboxes | Unread email, Email waiting for an answer |
| Reports and dashboards | Any figure, with the days before it |
| Projects and jobs | Projects under way, Deliveries, Collections |
| Insurance certificates | Insurance that runs out |
| Suppliers and subrentals | Orders on their way, Orders to pay, Bills to pay, Hired gear to send back |
| Incidents and repairs | Open incidents, Repairs under way |
| Notifications | Unread notifications |
| Workflows | Start a workflow, Workflow runs that failed |

A plugin's widgets are there while it is installed. Uninstall it and they go from everybody's Home; install it again and
they are back where they were. The same goes for a shortcut to one of its pages.

## How it works

| What | Where |
|---|---|
| The rules of a layout: what may be added, moved and resized | `src/lib/widgets.ts`. No database, so a phone app can keep the same rules |
| The program's own widgets, and each person's layout | `src/lib/server/widgets.ts` |
| The page | `src/routes/admin/+page.server.ts`, with its one form action `arrange` |
| What is kept | One row for each person in `home_layouts`: the widgets in order, each with its size, its choice and a note's words, and the shortcuts. No row means the usual Home |

- **A widget that fails costs its own place.** It says it couldn't be read, and the rest of Home works.
- **Slow ones come after the page.** Home asks for them one at a time at [`/admin/widget`](api/bookings.md#get-adminwidget).
- **It works without JavaScript**: every step is a button in a form. Dragging is only a quicker way to do the same.
- **An app can do all of it** for the person signed in: [`/home` in the API](api/rest.md#your-own-home). An API key has no Home.
- Arranging your own Home isn't on the activity record. Choosing the one everybody starts from is.

## A widget of your own

A plugin adds widgets with `homeWidgets`: a list, or a function that answers one.

```ts
homeWidgets: [
  {
    key: 'waiting',                    // '<plugin>.waiting' in a layout: never change it
    title: 'Forms to answer',          // may hold {bookings} and the program's other words
    about: 'Forms sent in and not answered, the oldest first.',
    group: 'planning',                 // which kind it is under in "Add a widget": 'general' or a menu group
    icon: 'film',
    sizes: ['half', 'third', 'full'],  // the first is what it is added as
    choices: [{ key: '7', label: 'Next 7 days' }, { key: '30', label: 'Next 30 days' }],
    async load(ctx) {                  // ctx.choice, ctx.rows (how many fit), ctx.can('…'), ctx.staffId, and all a hook gets
      const rows = await ctx.db.all('SELECT id, title FROM p_forms_items WHERE status = ? LIMIT ?', 'sent', ctx.rows);
      return {
        rows: rows.map((r) => ({ text: r.title, href: `/p/forms/view?id=${r.id}` })),
        empty: 'No form is waiting.',
        links: [{ label: 'View all', href: '/p/forms' }]
      };
    }
  }
]
```

A widget answers any of these, and the page draws them in this order:

| Part | What it is |
|---|---|
| `title` | In place of its usual title ("Picking up today (3)") |
| `number` | One figure: `{ value, hint, tone, href }` |
| `tiles` | Up to 8 figures side by side: `{ label, value, href, tone }` |
| `rows` | A list. A row is `{ text, href, ref, note, value, badge, marks, print }`. A `badge` that is a booking's or an item's state names it (`status: 'out'`) and gets the color it has everywhere |
| `parts` | Up to 6 lists under titles of their own, each with a `tone`, and up to 4 `links` under it |
| `chart` | `{ items: [{ label, value, say, shown }], over: 'time', unit, whole }` |
| `text` | A sentence |
| `empty` | What it says when there is nothing |
| `links` | Up to 4 links under it |
| `away` | `true`: there is nothing to say, so it isn't drawn at all |

- It is offered to whoever may use the plugin. Name another `permission` when it shows more than that.
- Mark it `slow: true` when it reads a lot: Home opens first, then asks for it.
- Links stay inside the app. Any other address is dropped.
- `src/plugins/home-kit.ts` has the short ways the bundled plugins use for a list or one figure.
