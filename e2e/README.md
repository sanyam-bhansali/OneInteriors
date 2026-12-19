# Pre-production scenarios

The browser tests that run before anything reaches production (owner, 3 Dec 2026).
How they fit into shipping, and how to run them: [docs/STAGING-AND-RELEASE.md](../docs/STAGING-AND-RELEASE.md).

```powershell
npm run e2e
```

| Folder / file | What it is |
|---|---|
| `run.mjs` | The runner: throwaway database → migrations → seed → build → app → scenarios → stop. Refuses to run beside a `.env` file. |
| `db/server.mjs` | The throwaway Postgres (PGlite, in memory, 127.0.0.1:54330). |
| `seed/world.ts` | The made-up studio, team, society, leads and customers. Also seeds staging (owner only, with `STAGING_PASSWORD`). |
| `support/world.ts` | Names, mobiles and the test password the seed and the scenarios share. |
| `support/fixtures.ts` | `as('owner')` etc.: a page signed in through the real studio sign-in. |
| `support/functionality-reporter.ts` | Prints `BROKEN  <area> › <functionality>` and writes the GitHub summary. |
| `scenarios/*.spec.ts` | The scenarios, run in file order: later files build on earlier ones (03 quotes Qadir, 04 converts him, 05 signs him in to the app). |

## Rules for a scenario

- Its title is the functionality, written so a failure reads as a sentence: `Pool: search by society finds the lead`.
- It drives the app the way a person does (roles, labels and buttons people see), not by calling the database.
- A bug we know about and have not fixed yet: `test.fail(true, '<the bug in one line>')` at the top, with a comment. It is reported as KNOWN and does not block; the day it is fixed the run says FIXED, and the line is deleted.
- No real phone numbers, names, studios or keys. Mobiles are +91 90000 0xxxx.

## The 91 scenarios

**Studio sign-in** (`01-sign-in.spec.ts`)

- Owner signs in with mobile and password and lands in the studio
- Wrong password is refused with a message, and nobody is signed in
- Sales rep signs in and lands in the studio
- Designer signs in and lands in the studio
- Accounts signs in through the "not your role" prompt
- Signed-out visitor to /studio is sent to sign in

**Leads** (`02-leads.spec.ts`)

- Leads board opens with every stage and the seeded leads
- Leads list view shows the leads as rows
- Add a lead with an Indian mobile typed with a 0: saved as the ten digits
- Add a lead with a foreign number: kept with its own country code
- Add a lead with a number already on the list: warned, and added only when ticked
- Add a lead needs a name
- Lead page opens with its details, next step and assignment box
- Internal note on a lead is saved and shown
- Global search finds a lead by phone
- Import CSV: pasted rows are checked, then added as leads
- Sales rep sees their own lead but not another rep’s

**Leads › Pool** (`02-leads.spec.ts`)

- Pool lists the unassigned leads with their pools
- Pool: a team pool tab shows only that team’s leads
- Pool: search by name finds the lead
- Pool: search by society finds the lead
- Pool: search by phone finds the lead
- Pool: Filters panel opens
- Pool: Assign to… gives a lead to a salesperson and it leaves the pool
- Pool: Assign to… moves a lead into a team pool
- Lead page: Assign gives the lead to a salesperson

**Leads › Societies** (`02-leads.spec.ts`)

- Societies list shows the society with its lead count
- Societies: search by name filters the list
- Societies: add a society
- Society page opens and lists its leads

**Quotations** (`03-quotations.spec.ts`)

- Quotations home opens with the builder and the at-a-glance numbers
- New quotation from a lead opens the builder already filled from the lead
- Builder will not send a quotation without a category
- Builder: a custom room can be added
- Builder: a line added from the product master changes the total and is saved
- Generate PDF: picks a category, opens the printable quotation and records R1
- Sales Final: the client’s revision is marked with notes for design
- The lead shows its quotation, and the timeline says it was started
- Quotation builder page: a quotation for someone new opens filled
- Product master opens with the studio’s rates

**Convert** (`04-projects.spec.ts`)

- Convert needs the building name and the property address
- Convert starts the project from the sales final and moves the lead to Converted

**Projects** (`04-projects.spec.ts`)

- Project board shows the new project, its card titled with the client’s full name
- Project page opens with the client, the contract value and its sections
- Project tab "plan" opens without an error
- Project tab "log" opens without an error
- Project tab "snags" opens without an error
- Project tab "crews" opens without an error
- Project tab "electrical" opens without an error
- Design tab: the sales handover note reaches design
- Design tab: the owner assigns the designer
- Design tab: a task is added to a design step
- Designer sees the project they were given
- Design Final: the designer revises from the sales final and Generate PDF makes it the design final
- Payments tab lists the payment stages from the quotation
- Payments: the booking advance is recorded as received
- Invoice: the tax invoice for the first stage opens with a number
- Accounts sees the project’s payments
- Expected closing page opens

**Customer app** (`05-customer-app.spec.ts`)

- Client app sign-in page opens
- Client app refuses a wrong password
- Client signs in to the app with mobile and password
- Client sees the project the studio started for them
- Client project app pages open: payments, locker, chats
- Signed-out visitor to the client app sees only the example project

**Public pages** (`05-customer-app.spec.ts`)

- Home page opens
- Studio application page opens
- Customer quiz opens
- Studio enquiry form opens
- Item catalogue API answers
- Studio public API answers for a live studio

**Studio screens** (`06-studio-screens.spec.ts`)

- Owner home opens (owner)
- Calendar opens (owner)
- Chats opens (owner)
- Documents opens (owner)
- Accounts & Finance opens (owner)
- Vendors and crews opens (owner)
- Settings opens (owner)
- Settings: payment stages opens (owner)
- Lead analytics opens (owner)
- Projects: design overview opens (owner)
- Sales head home opens (salesHead)
- Sales head pool opens (salesHead)
- Sales rep home opens (salesRep)
- Designer home opens (designer)
- Designer projects opens (designer)
- Design head: design overview opens (designHead)
- Accounts home opens (accounts)

**Who sees what** (`06-studio-screens.spec.ts`)

- Sales rep cannot open the projects board
- Designer cannot open the leads pool
- Studio pages need a studio sign-in (a customer is refused)
