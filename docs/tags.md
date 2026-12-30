# NFC and RFID tags

A tag does what a printed label does: it says which piece this is. Printed labels keep working beside tags, on the same
gear.

**No real tag or reader was used in making this.** The number rules, the pages and the API are tested with made-up readers. Try
one tag and one case with your own reader before you buy a hundred.

| | NFC | RFID (UHF) |
|---|---|---|
| Read from | About an inch, one at a time | Several feet, many at once |
| Read with | An Android phone, an iPhone (to open the page), a USB reader | A reader made for it |
| Good for | Opening a piece's page, scanning without a camera | A whole case, an audit |

A metal case or camera body needs a tag made for metal. An ordinary one won't read on it.

## What is core and what is the plugin

- **Core:** an item and a kit each keep any number of other codes, tags among them. A tag's number finds its gear at every scan
  box, on the spreadsheets and in the API, with or without the plugin. One number is on one thing only.
- **The Tags plugin** (Settings → Plugins): the ways to put tags on and to read them.

The same tag is the same number however a reader writes it: capitals or not, with colons, dashes or spaces, with `0x`
before it, in groups of four, bytes the other way round, with the tag's control bytes before it, or as the ten digits some desk readers type. A phone or bank card that makes up a new number at each tap is refused.

Have the numbers in a list already? Add a column headed `rfid`, `epc` or `nfc` to the Items or Kits sheet: it adds tags to the
codes a piece has and replaces none. Or put them in its **Other codes** column, which replaces the ones it has, or type them in **Other codes** on the page. A number that can only be a tag's is kept as a
tag wherever it came from. One made of digits alone could be a barcode too, so say which it is: that heading does it, or a word before
the number (`rfid:301400000000000000005678`). Its **Tag** page asks about one nobody has said it of.

## Put a tag on

1. Open the item or the kit and press **Add a tag**. For a whole shelf, open **Tags → Tag gear** and scan a label first.
2. Read the tag: hold an Android phone to it, or read it with a USB reader. The tag goes on whatever was scanned last.
3. Scan the next label. On a phone, press **Next: scan a label**, or **Use camera**: it reads one label and closes.

A second new tag right after the first isn’t put on by itself, since the next label may have been forgotten. Scan that
label and the tag goes on it, or press **Put it on … too**.

A printed barcode read here by mistake isn't kept. If a tag's number happens to look like one, type `nfc:` or `rfid:` before it.

A tag that is on something else never moves by itself. Take it off there first.

NFC or RFID is told by the number's length. If a short number was guessed wrong, press **It is an RFID tag** beside it. The
button shows once a reader is chosen in the settings.

An Android phone also writes a link on the tag: `https://your-address/g/<code>`. Any phone held to it opens that address.
Signed-in staff land on the gear's page. Anyone else sees whose it is and how to reach you, with nothing about the gear.
Something already written on a tag is left alone unless you say to write over it.

## Tap instead of scanning

**Tap tags** is beside **Use camera** at check-out, check-in and Scan. Press it once, then hold the phone to one tag
after another.

This needs Chrome on Android and an address that starts with `https`. An iPhone can't read tags from a web page: it can
only open the link on one. Where a phone can't, the button isn't there.

At **Scan**, a case with nothing out says how many of its pieces are in, with **Read this case** when a reader is chosen. A
tag that is on nothing yet offers **Put this tag on something**: scan a label, and it goes on that.

## Choose your RFID reader

Settings → Plugins → Tags has **RFID reader that reads many tags at once**. It starts at **None**, which keeps everything about RFID
readers off the bookings. Pick the kind you have:

| Kind | For |
|---|---|
| **It types like a keyboard** | A USB or Bluetooth reader that types each number and presses Enter |
| **It sends text over USB (a serial port)** | A reader that sends each number as a line of plain text. Chrome or Edge on a computer. Set its speed here too |
| **Its app makes a list** | A handheld whose app saves a CSV, text or JSON list, or copies one |
| **Its app sends the list here by itself** | An app that posts to the API |

That is what every device starts with. On the page that reads, any one computer or phone can choose another kind, and
that device remembers it.

Most readers can be set to one of these four. One that speaks only its maker's own language needs its maker's app.

## Read a case

A reader that types sends its numbers to whatever box has the cursor, and it hears the next shelf too. So once you have chosen
a reader, an RFID tag never checks anything out or in by itself: at **Scan**, **Check in** and a booking’s own scan box the
answer is “Nothing has changed yet”, with **See what was read**, which opens the list with those tags in it. An app that sends
one scan through the API gets the same answer. Labels and NFC taps go through at once, as before. With the setting at
**None**, an RFID tag counts as a label: right for a small reader on the counter that reads one tag at a time.

1. On a booking press **Read tags to check out** (or **to check in**), or open **Tags → Read many at once**.
2. Read. The page takes what a typing reader types wherever you last pressed, and says **Listening**. If it says **Not
   listening**, press the button beside it. The case and its pieces show as they answer (“4 of 6”), so you know when to
   stop. It is green when everything is here, and stays plain while a piece is left to check by eye. A tag seen twice counts once, and one read holds at most 2,000.
3. Press **Next: check out** (or **Next: check in**, or **See what was read**). Nothing has changed yet.

The raw numbers are folded away under **Show the numbers**.

The list is sorted:

- **Can go out** or **Came back**, ticked. A case shows how many of its pieces were read.
- **Not read:** it has a tag, should be there, and didn't answer. A case with one of these isn't ticked until you tick it.
- **No RFID tag: check by eye.** A reader can't see these, so they are never called missing. An NFC tag is one of them: only a phone held to it reads it.
- **Can't go out,** with the scan's own reason.
- **Yours, but not needed on this booking.** A reader hears the shelf behind you too. This is folded into one line.
- **On record as out, and heard here.** Gear that is on your shelf while the record says somebody has it. It says who.
- **Not yours, or not known.** Clothes and other people's gear often have a tag.

A list that is more than two hours old says so and starts with nothing ticked, because gear moves. **Read again** on one like that, or on
one that was put away, starts a new list with only what is read then. When gear comes back with no booking
chosen and it is out with several people, only the pieces of the one who has most of them are ticked. **Put this list away** ends a
list: nothing on it can be done after that.

Missed one? Open **Read again**, and it joins the same list. Then press **Check out** or **Check in**. Each piece goes
through the ordinary scan, so signatures, holds and training still apply. When something has to happen first, like a
signature, the page says so once, with the way to do it, brings you back to the list, and the button to check out comes after.

The list's top line is amber when something with a tag didn't answer, and green when nothing is left to look at.

Left it for something else? For two hours the list waits on its booking’s page (**Open the list of 6 tags read at 4:14 PM**)
and on **Read many at once**, until its gear has moved or you put it away.

A case goes out as one. It comes back piece by piece, as what is really in it.

## Walk the room

With the Inventory audits plugin, start an audit there, press **Read tags** on its page, and walk. The whole read goes
into the open audit at once: found, still to find, and what turned up. Before you press **Record**, the top line says how
many of its pieces these add. After it, **Read the next shelf** goes straight on.

**Just look** changes nothing. It says whether a case is whole, what each tag is on and where that should be. Gear that
answers from the next shelf is listed apart, under **Also heard**, and never makes the case look short.

## A reader app of your own

With the API plugin and a key that may check gear out and in:

```
POST /api/v1/tag-reads
{ "way": "out", "booking_id": 12, "reader": "Handheld 2", "tags": ["E28011700000020F1234ABCD", "…"] }
```

The answer is the sorted list. It also waits on Home and on **Read many at once**, where a person confirms it. An app that a
person signed in to can confirm it too. A key can't, unless you turn on **A program with a key may confirm its own lists** in the
plugin's settings. A `look` has nothing to confirm, so it doesn't wait. A list waits only while something on it can be
checked out or in: not once its gear went out or came back another way, not when the same list came twice, and never longer than a day. The answer names who has a piece only when the key may read borrowers.

To confirm it from the app, `POST /tag-reads/{id}/check-out` (or `/check-in`, or `/record` for an audit). With `codes` it does only those
rows; without, every row that is ready. In the answer, `refused` can't go and says why; `nearby` is yours but not needed. Lists are kept 30 days.

## Not covered

- A gate that watches a door by itself. It sends the same tags all day, and nobody is there to confirm.
- Telling two unusual numbers apart. Some readers put four characters that say how long a number is before it (`3000` before
  24 characters), and those are taken off. A tag whose own longer number happens to begin that way counts as the same tag.
- Turning a reader's power up or down, or finding one tag by its signal.
- Programming RFID tags. Buy them with numbers already on them: most are.

## To change it

| To change | Look in |
|---|---|
| How a tag's number is matched | `src/lib/tag-number.ts` |
| The kinds of reader: add one to the list | `src/plugins/tags/readers.ts` |
| A reader that hands numbers over in a new way | a new `by` there, drawn in `src/plugins/tags/Capture.svelte` |
| How a read is sorted, and what confirming does | `src/plugins/tags/reads.ts` |
| What a tag's address shows | `src/routes/g/[code]` |
| Another button beside “Use camera” | `scanWay` in your plugin ([plugins.md](plugins.md)) |
