# Memberships: plans, prices, and dated training periods

The product spec for how someone joins and pays. `docs/database.md` documents
the schema that backs this (the `## Membership ledger` section) and
`docs/check-in.md` what spends a session once someone is training; keep all
three aligned with the code in the same change.

## The model in one paragraph

A **plan** is what the club sells (free trial, casual class, a dated training
period, yearly insurance), and it carries everything about itself: its price
and how long it runs. A **membership** is one person's enrolment against a
plan. It is **authorised** the moment it is raised — `active`, with its
`starts_at`/`ends_at` window and its credits — and its invoice is outstanding
until somebody records a payment. Those are two separate facts about the same
row, and keeping them apart is what lets a member train while their transfer
clears. A
plan's **kind** decides how it ends, and the manager screen asks for it as a
single plain-language question ("what kind of plan is this?"): a **training
period** runs between fixed dates (everyone who buys it gets exactly those
dates, regardless of when in it they joined), **yearly insurance** runs N days
from the day it starts (today unless a manager says otherwise, see "Setting the
day yearly cover starts"), and a **casual class** or the **free trial**
ends with its session credits instead of on a date. There is no self-serve
sign-up: a membership only exists because someone bought one, because a manager
raised it for them, or because a manager approved a waiver and the club's free
trial was assigned automatically.

## Plans

| Plan               | Kind        | Shown to managers as       | Runs                                | What it buys                                                    |
| ------------------ | ----------- | -------------------------- | ----------------------------------- | --------------------------------------------------------------- |
| `trial_2_session`  | `trial`     | Free trial                 | ends with its credits               | Two free classes, ever, no expiry.                              |
| `casual_session`   | `session`   | Casual class or class pack | ends with its credits               | One class, tied to a session date.                              |
| `2026-s2`, …       | `period`    | Training period            | fixed dates (`starts_on`/`ends_on`) | Unlimited classes for that training period.                     |
| `insurance_yearly` | `insurance` | Yearly insurance           | rolling (`duration_days`)           | Club affiliation & insurance, 12 months from the day it starts. |

A plan that ends with its credits carries a `starts_at` for the record, but
**nothing reads it as a limit**: at check-in a credit balance covers any class
until the credits run out, including one held before the membership existed
(`docs/check-in.md`). Training is a fact that already happened, and late
paperwork must not be able to unmake it. The auto-assigned trial still dates
itself from the day its **waiver was signed** rather than the day a manager
approved it, so the row reflects when the entitlement was really earned.

The kind is the **only** control over how a plan runs: picking one on
`/manager/membership-plans` shows just that kind's fields and clears the
others, so a plan can never carry both a date range and a rolling duration
(which `savePlanSchema` rejects anyway). A `period` plan with no session
credits means unlimited classes for its dates, and the member purchase screen
says so. The database still permits any kind/date combination, so the manager
agent API can write one; the manager screen flags such a row rather than
hiding the values.

The screen also refuses to save a plan that could never end: a training period
with no dates, yearly insurance with no day count, or a casual/trial plan with
no session credits. `savePlanSchema` allows all three, but they activate to
`ends_at: null` (`planMembershipWindow`) while still passing `sellablePlans`,
so the membership never expires. For the two credit kinds it is worse:
`resolveCoverage` matches no tier at all (`docs/check-in.md`), so the member
is sold something that covers no class either. The old generic `semester` plan
was exactly that shape and is deleted by
`20260805000000_delete_generic_semester_plan.sql`.

The guard only applies to a shape a manager is actually changing: a row that
arrived malformed (written through the manager agent API, which the database
still permits) can still be renamed or taken off sale without fixing it first.

Each dated training period is **its own plan**, not a shared plan pointing at
a separate table of windows: "Semester 2 2026" and "Semester 1 2027" are two
rows, each with its own price and its own dates, so next year's can cost more
than this year's without touching anyone who already bought this year's.
Managers add, price and date plans on `/manager/membership-plans`; "Duplicate"
on an existing plan starts a new one pre-filled, with the dates cleared.

**Opening a new semester** is therefore: Duplicate last semester's plan, set
its code, dates and price, tick **"Email all members about this plan"** beside
the Save button, and press Save. The app asks first, with the number of emails
it is about to send ("Save and email 84 people about Semester 1 2027? This
can't be undone."), saves the plan, then emails every member with an approved
waiver straight away: one email per family, with the dates, both prices, a line
on insurance for whoever needs it, and a link to buy the plan on `/membership`.
The card then reads "Announced on 3 Nov to 84 people". Nobody can switch this
email off, and a plan can be announced again with a fresh tick (after a price
change, say). If the plan saves but the email fails, the card says so and the
retry sends the email without saving the plan again. The full rules, including
who counts as a member for this, are in `docs/notifications.md`, "A plan is
announced".

**The public pricing page (`/pricing`) is hand-written copy, not driven by
this catalogue.** It used to read the live plan list, but that breaks once
more than one dated plan can be on sale at once (this training period and the
next, at two different prices) — a marketing page cannot show two prices for
"membership". Only the member purchase screen (`/membership`, signed in) and
the manager screens read the live catalogue now. A price change is edited in
two places: the plan (immediate, drives what people actually pay) and the
pricing page copy (a code change, like any other website wording).

**The free trial is two sessions, used at any point during the semester**, and
that is the most the site may claim. `/first-class` states the terms in full.
`/pricing` sold the same offer as year-round in three places ("all year long",
"every day of the year", "always free") and the footer repeated it site-wide
("all year round"), which promised more than the club honours. Shorter
statements ("first two sessions free", "your first two are on us") are fine:
they state the offer without claiming a window. `free-trial-copy.test.ts`
fails the suite if a year-round claim comes back, and pins the qualifier on
`/pricing` and `/first-class`.

A plan's own `description` is bound by the same rule and is the one place the
guard cannot see, because it is **data**: managers type it on
`/manager/membership-plans` and `/membership` prints it. The trial plan's
seeded description (`20260722000000_memberships.sql`) predates the rule and
still reads "Your first two sessions, free all year round.", so signed-in
members are shown the year-round claim the public pages no longer make.
Correcting it is a manager edit on that screen, not a code change: editing the
applied migration would change nothing live and only cause drift.

That is the club's **offer**, not the membership row. The `trial_2_session`
plan is a credit balance with no expiry (above), so a manager can still check
someone in on a leftover trial session after the semester ends. The two are
allowed to differ: the site promises the smaller thing, and the club can
honour more than it promised.

The pricing page's call to action (`MembershipCta`) reads who is looking before it decides
where to send them, because `/membership` is behind the auth gate and there is
no self-serve sign-up: a login exists only once a manager has approved your
waiver. A signed-in member gets "Manage your membership" straight to
`/membership`. Everyone else gets "Join the club" into `/register-interest`,
plus a sign-in link carrying `redirect=/membership` for a member who happens to
be signed out. That redirect is honoured when they already have a live session
and when they sign in with a password; the emailed magic link still finishes on
`/account`, because `MagicLinkSignIn` hard-codes its `emailRedirectTo` and never
sees the parameter (true of every `?redirect=` link on the site, not just this
one). Until the browser has resolved the session it shows the signed-out
branch, which is what the server renders anyway and is right for almost
everyone reading a public pricing page.

**Any other public page linking into `_authenticated` needs the same
treatment**, for the same reason: the gate behind it has nothing a person
without a login can do.

## What an ended membership is called

`memberships.status = 'expired'` is one stored word for two different endings,
and reading it out loud was wrong half the time. A training period or a year of
insurance really does expire: a date passed. A free trial or a casual class does
not — it holds a **number of classes**, and it ends when they are used up. So
the screens name the ending from the plan's **kind**, not from the status:

| The plan ends with | Ended row reads | When                                      |
| ------------------ | --------------- | ----------------------------------------- |
| session credits    | **Used up**     | the row is `expired` AND its balance is 0 |
| session credits    | **Expired**     | `expired` with classes still on the row   |
| a date             | **Expired**     | always                                    |

`isUsedUp` in `src/lib/status-labels.ts` owns that test, and which plans are
sold as classes comes from `endsWithCredits` in `src/lib/validation.ts` (it
reads `creditsRequired` off `PLAN_TYPES`, so the two cannot drift).

**The balance is asked, not inferred from the status**, and that middle row is
why. A credit plan can sit `expired` with classes still in it: undoing a
check-in refunds the credit but reopens the membership only when that same
check-in is the one that closed it (`refundCheckInCredit` in
`src/lib/checkin.functions.ts`), so undoing an EARLIER visit gives the class
back and leaves the row closed. A manager can also expire a never-used trial by
hand through `edit_invoice` or `setMembershipStatus`. "Expired" was vague enough
to survive those; "Used up" is a specific claim, printed next to the balance on
the same row, so it has to agree with it.

The person-level funnel phase has the same problem in miniature. `lapsed` is
derived both for somebody whose paid membership ended and for somebody who came
to their two free classes and stopped, and only the first has lapsed — the
second is the club's warmest lead, with no membership to renew. The phase reads
**Trial used up** when their newest membership is a free trial that **expired**,
and `/membership` tells them "You've used your free trial classes. Pick a plan
below to keep training." instead of offering a renewal. Both halves of that test
matter:

- **newest**: the trial is assigned at waiver approval, so in practice it is a
  person's oldest membership and one that is still their newest means nothing
  followed it. Not an invariant the database enforces: a manager can raise an
  invoice for an applicant before approving their waiver, which makes the trial
  the newer row. It costs nothing when it happens, because such a trial is
  `active` and so is neither `lapsed` nor used up.
- **used up**: `lapsed` is derived from `expired` **or** `cancelled`, and a
  cancelled trial may have both its classes sitting untouched. Being `expired`
  is not proof either, for the reasons above, so the phase asks the same
  `isUsedUp` the row's own label asks: ended, sold as classes, and none left.

`isTrialUsedUp` owns that test, and both `lifecycleLabel` (the manager's pill)
and `/membership` (the member's card) call it rather than re-deciding, so the
two cannot disagree about the same person. Only the blurb is the member page's
own.

**The stored vocabulary is deliberately untouched.** `expired` and `lapsed` are
still what the database, `deriveLifecycleStatus`, the `/manager/users` filter and
the manager agent API speak; only the words a human reads change. The label maps
live in `src/lib/status-labels.ts`, the naming counterpart to
`src/lib/status-colours.ts`, and both are keyed by their status unions so a new
status fails the typecheck until it has been given a word and a colour. Labels
come out sentence-cased, so callers pass `preserveCase` to `<Pill>`.

## Buying a dated plan

The member purchase screen shows one card per still-sellable plan — a dated
plan (`sellablePlans` in `src/lib/validation.ts`) stays listed until its
`ends_on` has passed, then drops off on its own with no manager step to retire
it; a plan not yet started is still offered (pre-sale). Whichever they pick,
the membership runs **exactly that plan's dates** — `00:00` on `starts_on`
through `23:59:59` on `ends_on`, both in the club's own timezone
(Australia/Sydney) — computed once at activation
(`planMembershipWindow`/`activateMembershipRow` in `src/lib/membership.functions.ts`
and `src/lib/validation.ts`) and never touched again. That last point matters
for a manager correcting a plan's dates after some memberships have already
activated against it: the correction only changes what a membership activated
**from now on** gets. Anyone already active keeps the dates they were given —
there is no re-sync.

**There is no pro rata.** Joining in week one or week ten costs the same. A
late joiner who would rather pay for only what is left is pointed at the
casual per-class rate instead — that is what it is for.

### Buying for a child

A parent has one login and the club may hold several people on it (#102,
`src/lib/household.ts`). So `/membership` asks **who is this for** before it
asks which plan, as a row of buttons above the status card, and the choice rides
in the URL as `?for=<user id>` so it survives a reload and can be linked to from
that child's page. The control renders only for an account that has somebody
else on it: for everybody else it would be a choice with one option.

Everything downstream is per person and needed no change to become so:

- **One invoice per child.** `buildPaymentReference` already mixes in
  `stableCode(userId)`, so two siblings with the same surname on the same plan
  get different references. A parent with three children makes three transfers.
- **One free trial per child.** `assignTrialMembership` was always per person,
  and `startMembership`'s own "you have already had your trial" check now asks
  about the SUBJECT. Asked about the caller it would refuse a second child their
  trial because their sibling had taken one, which is #102's bug in a new place.
- **`enrolMember` takes a user** and was already indifferent to whose it is.
- **The email says which child.** Every invoice and receipt for a dependant
  lands in the same parent's inbox, so "Pay $245 to activate your One semester"
  three times over is three identical lines in a mail client's list and no way
  to tell which is still unpaid. The subject names the child
  (`Pay $245 to activate Bea's One semester`), the body greets the parent, and
  the manager's copy captions the address it carries as the parent's, for the
  same reason the screens do. Its Reply-To is that address too, so a manager
  pressing reply reaches the parent.

The gate is `assertActingFor`, through `resolveSubject`, in exactly one place:
`startMembership` and `getMyMemberships` both resolve their subject before they
read or write anything, so a hand-typed `?for=` buys a stranger's child nothing.

## Setting the day yearly cover starts

**The yearly insurance is the one plan whose start date is a question**, and a
manager answers it twice: once when the membership is raised, and again
afterwards if the answer turns out to be wrong. Everywhere else the date is
settled by something else and is not offered at all — a training period runs the
plan's own dates and everyone who buys it shares them, and a casual class or the
free trial ends with its classes rather than on a date, so there is no window to
place. `planStartIsChoosable` is that rule, read off the plan's own window rather
than its `kind`, and both the screen and the API ask it.

**It defaults to today**, which is right for a member paying at the counter. It
matters for the other case: a manager writing down cover that really began in
February. Together with `send_email: false` that is a complete backfill — the
year of cover sits where it ran, and nobody is invoiced for it now.

- **The date is a day, and the club's day.** 00:00 Australia/Sydney on whatever
  is picked, so cover starts at the beginning of that day and can cover a class
  somebody trained at that morning. The screens read the stored instants back in
  club time too, so the date typed and the date shown are the same date wherever
  the manager is.
- **Correcting it moves the window, it does not resize it**
  (`rescheduleMembershipStart`): the cover keeps the number of days it was sold,
  ending at the time of day it already ended. Recomputing the end from the plan's
  current `duration_days` would make this the one back door through which a later
  plan edit re-dates a membership somebody already bought, which is exactly what
  "Buying a dated plan" says never happens. The start snaps to the beginning of
  the chosen day while the end keeps its time, so the rounding can only add
  hours, never take them away: correcting a record must not quietly shorten
  cover somebody is relying on.
- **A rolling plan's length is counted in club days, not in milliseconds.**
  Sydney's clocks move twice a year, so `start + days x 86,400,000` lands an
  hour out either side of a change, and an hour before midnight prints as the
  previous day. A year of cover starting 5 April 2026 read as ending 4 April
  2027: a day short, on screen, in the club's own words. Both
  `planMembershipWindow` and `rescheduleMembershipStart` add calendar days at
  the same time of day instead. **Leap years are a different question and are
  deliberately not adjusted**: a plan that sells 365 days sells 365 days, and
  one of them may be 29 February. If the club ever means "the same date next
  year", that is a change to what the plan sells, not to this arithmetic.
- **A start date is refused, never ignored**, on a plan that has none. A date
  quietly dropped leaves an invoice that looks backdated and is not, and nothing
  downstream would ever show the difference.
- **Correcting is not gated on payment.** The dates say when somebody is
  covered, not what they paid, so they sit outside the paid-invoice guard that
  protects price, reference and method. The correction is wanted most often
  precisely because the money already landed: settled in March, recorded in
  April, dated from the day the manager got to it.
- **A bundled insurance invoice always runs from today**, whatever start date
  the plan beside it was given. It is a second plan being sold now, and dating
  it from a backfilled training period would hand out a year of cover that has
  already half run out. Backdating cover means raising the insurance on its own.
- **Re-raising the same plan with a different start date moves the invoice it
  reuses.** Raising a membership twice resolves back to the same unpaid row
  rather than making a second one, and nothing re-runs the dating on that path —
  so without this a manager who re-raised the insurance with the right date
  would be told it worked while the window stayed where it was.
- **That is also why the Add a membership panel sends the date only when a
  manager actually sets one.** The field is prefilled with today because today
  is nearly always right, but sending that prefill on every raise would drag a
  deliberately backdated invoice forward the next time somebody opened the panel
  to fix a student number. Untouched means "no opinion", which for a membership
  that does not exist yet is today anyway. Correcting one that does exist is the
  Start date button on its row, where the field opens on the date it holds.
- **Two spellings of one instant are not a change.** Postgres returns a
  timestamp as `+00:00` where this code writes `Z`, so both the reuse move and
  the agent's edit diff compare by instant (`sameInstant`). Comparing the
  strings would write a move that never happened into the invoice audit log,
  which is the club's only record of who changed what.

A manager sets it in **Add a membership** on a person's page, and corrects it
with **Start date** on the membership row (both manager screens, since they
share `MembershipRowActions`). The correction is deliberately not a hard
confirm: it changes a record rather than doing anything to anybody, sends
nothing, and setting the date back undoes it. What it does show, before the
save, is the end date moving with the start. The agent equivalents are
`create_membership`'s and `edit_invoice`'s `starts_on`.

## When yearly insurance ends

A year of cover runs `duration_days` from its start, and nobody re-raises it by
hand. Until this, nothing told anybody when it ran out: check-in never looks at
insurance (it never covers a class, `docs/check-in.md`) and there is no expiry
sweep, so an ended year sat `active` and silent. Now the club sends two
reminders per insurance membership:

- **14 days before** it ends: "Your club insurance ends on 12 March".
- **On the day it ends**, in Sydney: "Your club insurance ended today". A year
  bought at the counter ends at the time of day it was bought, often the
  evening, and the job runs at 8 or 9am, so until the cover has actually run out
  it says "Your club insurance ends today" and to renew today.

Both say how to renew, and that works: the yearly insurance is on sale on its
own on `/membership` (the "Also available" card), and it is also offered with a
training period, ticked by default once current cover is within 30 days of
ending. A child's reminder links to `/membership?for=<child>`.

**Who gets one.** `insuranceRemindersDue` in `src/lib/insurance-reminders.ts`,
and nowhere else, so every surface that asks agrees:

- Insurance memberships are the ones whose plan has `kind = 'insurance'`, never
  the `insurance_yearly` code, the same control the screens use.
- **Unpaid cover is still reminded.** Cover is about dates, and an unpaid
  invoice is a separate problem the "How to pay" panel already shows.
- **Only active cover is.** A cancelled or expired one was ended on purpose by
  a manager, and a leftover `pending` invoice is a promise rather than cover.
- **Somebody who has already renewed is not.** That is another insurance
  membership of theirs, active, that ends later than this one, paid or not.
- When "left the club" exists, the people who left drop out in that same
  function. There is deliberately no switch for it yet.

**Windows, not exact days, counted in club days.** The job runs once a morning
and can miss one, so "ending soon" is any of the 14 Sydney days before the end
day, and "ended" is the end day or up to 3 days after it. The day a cover ends
is the club date of its `ends_at`, the date every screen prints, and the
distance is counted on the calendar with the same arithmetic
`planMembershipWindow` uses, so a daylight-saving change in between never moves
a reminder a day. Each reminder still goes out once per membership: the unique
index on `notifications (user_id, kind, subject_id)` refuses a second row.

**The 3-day cap is what keeps the first deploy quiet.** Without it the first
run would email everybody whose cover ever ran out. Read live on 2026-10-23
(SELECT only): 11 yearly insurance memberships, none ending within 14 days or
ended within 3, so **the first morning after deploy sends nothing**. The
nearest end is about 11 February 2027, so the first reminder goes out around
28 January 2027.

**One email per inbox.** A child's reminder goes to the parent and names the
child. Two children whose cover ends on the same day are one email naming both;
a third ending another day is its own email.

**Nobody can turn these off.** They are about somebody's membership, like an
invoice, so they are not governed by the email switches, and they are sent on
their own rather than in the morning summary. See `docs/notifications.md`.

**How it runs.** On the same morning job as the summary (`docs/notifications.md`,
"The daily summary"), before it, and never stopping it:

1. Write the rows owed today, one `notifications` row per membership per
   reminder (`subject_type = 'membership'`, `subject_id` the membership). The
   row belongs to whoever reads the mail, so a child's reminder sits on the
   parent's `/notifications` and its title names the child.
2. Withdraw pending rows nobody is owed any more (they renewed, a manager
   cancelled, the window passed). Deleted rather than stamped, so `emailed_at`
   on one of these rows only ever means the email went out.
3. Send what is pending, at most 20 emails a run and the earliest end day
   first, stamping `emailed_at` only on a successful send. Anything left over
   or failed stays pending and goes on the next morning under the same
   idempotency key, so a send that was delivered but answered with an error is
   not delivered twice. The summary never sends these. Rows that sit unsent are
   what the stalled-email attention item watches.

Until `20261026000000_notification_insurance_reminders.sql` is applied the
database refuses these kinds, so the writes are logged and nothing is sent.

**What managers see.**

- On `/notifications`: "3 people's insurance ends in the next 14 days", counting
  people owed the first reminder, with "See who".
- On `/manager/memberships`: those people first, under "Insurance ending in the
  next 14 days". Every yearly insurance row also says when it ends and which
  reminder went out: "14-day reminder sent 26 Feb", "Ended reminder sent 12
  Mar", or "Reminder not sent yet" / "Ended reminder not sent yet" while one is
  owed and has not gone out.
- The same line on a person's page, under the end date.
- The agent API reports the same thing on every invoice in `list_invoices` and
  `list_users`, as `insurance_reminder`. There is no action to send or stop one.

**Nothing closes the membership.** It stays `active` after the end, as before;
see "Staying a member through the break" and `docs/check-in.md`. The reminder
is the only thing that happens on the day.

## Staying a member through the break

Nothing in the app closes a membership automatically when its `ends_at`
passes — see `docs/check-in.md`'s "When the last session goes" — so a member
who paid for the period just finished keeps the members-only calendar and blog
comments straight through the winter or summer break and into the next period's
first class. That is deliberate: the alternative (locking members out at the
exact hour a period ends) would drop the whole club out of members-only areas
every few months for no product reason. The trade-off is symmetric with every
other plan in this app: someone who never comes back also keeps that access
until a check-in eventually closes their membership, or a manager cancels it by
hand.

**Members-only access is not gated on the `member` role.** It is gated live by
the `has_active_paid_membership` SQL helper — an active, non-`trial`,
`price_cents > 0` membership — which the `calendar_events` RLS policy calls
directly. So the moment a membership is cancelled, access closes, with no role
change involved.

**It is the calendar, and only the calendar.** This paragraph used to say the
blog comment policy called the helper too. It never has: `Signed-in non-blocked
users can comment` checks identity and block status and nothing else, so any
signed-in person may comment whether or not they have ever paid the club a
cent. `docs/blog.md` has always said so; this file disagreed with it.

**The helper also answers for a person's dependants.** A parent who does not
train holds no membership of their own, so without that they would be shut out
of the class calendar they are paying for.

`deriveLifecycleStatus` and `syncMemberRole` **now agree with it**, and did not
until #107. The gap in between is worth knowing about, because it was live: a
guardian read the members-only calendar while `/manager/users` and `list_users`
called them a `lead`, or a `lapsed` one, which this file defines as somebody to
chase for a renewal — pointing a chase at a family that is paid up. The label
moved rather than the gate, because the gate is a product decision (#102: "a
non-training parent gets members-only access, yes"), because the two were
designed to mirror each other in the first place, and because moving the label
grants nothing: no RLS policy anywhere asks for the `member` role.

**The reach stops at `member`.** The gate only ever asks about an active paid
membership, so that is the only phase where the two could disagree. `lapsed`
stays a person's own, because folding a household in would put two rows on the
chase list for one lapse and buy nothing — the child's own row already carries
the parent's address to chase. `visitor` and `applicant` stay personal too:
they come from a waiver, and each person signs their own.

The reach is **asked for, not automatic**: `aggregateClubUsers` takes
`countHouseholdMemberships`, off unless a caller sets it, and the three manager
readers set it (`listClubUsers`, `getClubUser`, and the agent API's
`list_users`). Off is the conservative direction, because a caller that says
nothing gets each person's own answer, which is never wrong about them, only
less generous.

Three neighbours deliberately do NOT reach, so they read as considered rather
than missed:

- **Check-in coverage** is strictly the person's own, so a guardian at the door
  correctly shows "No cover". "May this person see members-only pages" and "may
  this person train today" are different questions.
- **`/membership`** shows the subject their own phase, because that page exists
  to sell them a plan and must not tell a parent with none that they are already
  a member.
- **`listMyHousehold`**, which draws the "People on your account" card. The
  parent's own row there sits directly above a line saying what they hold, so
  reaching would paint a `Member` pill over the words "No membership yet".

The consequence of the third is worth stating plainly, because two people see it
at once: a non-training parent reads as a **member** on the manager's directory
and as a **lead** on their own account card, at the same moment. Both answer
honestly about different questions -- what the club is being paid for the
household, and what this person holds -- and a member's own screens answer about
the person they name, which is the line `/membership` already takes.

That helper's **name is now a leftover**: it never read `paid_at`, and since
`active` means authorised rather than paid, what it actually asks is "do they
hold a real membership". Members-only areas therefore open when a membership is
raised, not when its invoice is settled — deliberately, and the same rule
`deriveLifecycleStatus` and `syncMemberRole` use. Renaming a function that RLS
policies call would mean a migration and a production apply gate for a cosmetic
gain, so it keeps the name.

The `member` role row is a **label**: what `/manager/users` and the agent API's
`list_users` report. It used to be granted on a paid activation and never taken
back, so somebody tidied up months ago still read as a member. `syncMemberRole`
in `src/lib/membership.functions.ts` now owns that rule in one place and
reconciles it after every activation, cancellation and deletion. A failed read
leaves the label alone: "the query fell over" must never be answered the same
way as "they hold nothing", because the second one revokes. That applies to the
household read too — "we could not ask who is on this account" is not "nobody
is", and answering it as one would strip the label off every paid-up parent at
once.

It reconciles **in both directions**. A person's label counts everybody on their
account, and a **child's** membership opening or closing re-syncs the **parent**.
Every caller hands the function the single user id whose membership just moved,
so the parent is nobody's argument and would otherwise never be reconciled.

**Expiry deliberately does not reconcile the label**, only an explicit cancel
does. That is the same break rule as above: a period ending is not somebody
leaving the club, and a manager cancelling is.

## Closing and clearing up

What a manager can do to an existing membership, from either
`/manager/memberships` or the person's own page at `/manager/users/<id>`. Both
screens share `MembershipRowActions`, so the rules cannot drift between them.

**Mark as paid** records the money and is the manual counterpart to bank
reconciliation, for cash at the door or anything else that never touches the club
account. A manager cannot mark their own membership paid by hand; another
manager has to confirm that money arrived. Matching a real bank statement line
still works on their own row. It writes `paid_at` through `recordMembershipPayment` — the only writer
of that column — emails a receipt, and is idempotent, so a second press records
nothing and re-sends nothing. Its confirm asks the day the money arrived (today
unless changed; a future day is refused, and so is one more than two years
back, which is a mistyped year; an earlier one is fine, including one before
the invoice was raised when backfilling) and an optional receipt or
reference (`paid_reference`). Both tables print "Paid <date>" and that
reference under the price. The reference is for managers only: a member's own
page never shows it. There is no **Activate** button any more, because
there is nothing left for it to do: a membership is authorised from the moment it
is raised. **Reopen** is the narrow leftover, putting a cancelled or expired
membership back into service, and it says nothing about money either way.

**Start date** appears only on a membership whose start is a real choice (the
yearly insurance) and corrects the day its cover began, moving the end with it.
See "Setting the day yearly cover starts".

**Cancel** works from any state and is the ordinary tidy-up for somebody who said
they would join and never paid. It keeps the row, its dates and its credits;
reopening still works.

**Delete** removes the row outright, for an invoice that should never have
existed. `whyMembershipCannotBeDeleted` (in `src/lib/validation.ts`) refuses it
for two reasons, and reports **both** when both apply rather than the first found
— a manager who clears one blocker only to be refused by the next has been sent
round the loop for nothing:

| Blocker    | Why                                                            | What to do instead                  |
| ---------- | -------------------------------------------------------------- | ----------------------------------- |
| `paid`     | `paid_at` set: the club's record of money that actually moved. | Cancel it. Never deletable.         |
| `attended` | A class was checked in against it.                             | Move those check-ins first (below). |

**Being active is deliberately not a blocker.** Every membership is active from
the moment it exists, so refusing on it would make every delete a two-step
cancel-first. And `paid_at` needed no propping up with `price_cents > 0` once
authorising stopped writing it: it had been stamped on every activation, free
trials included, which is what made a hand-authorised membership permanently
undeletable and refused it with a reason the club knew to be false.

`attended` is not bookkeeping fussiness: `session_checkins.membership_id` is
`ON DELETE SET NULL`, so without the guard the delete would succeed and quietly
turn a class somebody trained at into an uncovered one.
`bank_transactions.matched_membership_id` points the same way, but a matched
transaction always implies `paid_at`, so `paid` already covers it.

**Move a check-in to another membership** (`transferCheckInCoverage` in
`src/lib/checkin.functions.ts`) is what clears the `attended` blocker, and the
only way to correct wrong coverage without destroying the record: previously a
manager had to undo the check-in and record it again, which deletes the row and
loses `checked_in_at`, the record of when they were actually on the mat. It
releases the row with a compare-and-swap against the coverage it had, refunds
the old membership's credit only once that release is won, then finishes through
the same `applyCoverage` the door runs — so a target that cannot cover the class
lands it uncovered and warns, rather than being force-fitted. See
`docs/check-in.md`.

## A manager raising somebody's membership

`createMembershipForUser` is the manager's counterpart to a member pressing
"Choose" on `/membership`, and both go through the same `enrolMember`. The
membership is authorised immediately whatever the plan costs, carrying the
payment reference the member would quote on a transfer, so its invoice reconciles
off a bank statement normally. Recording the money stays a separate act, because
that is what emails a receipt and makes the row permanent.

Two things differ from a member's own purchase, and both follow from a manager
often writing down an enrolment that already happened rather than selling one:

- **Any plan, not just a sellable one.** `startMembership` refuses anything
  outside `sellablePlans`; a manager can pick a past training period, which is
  what backfilling needs. The screen groups those under "No longer on sale" so
  it cannot happen by accident.
- **Insurance is their call.** A member with no current cover cannot decline it
  (see "Buying a dated plan"); a manager can, because an enrolment that really
  did happen without cover is history, not a sale.
- **Yearly cover can be dated.** A member buying for themselves gets cover from
  now, because that is when they are buying it; a manager can say when it
  actually began. See "Setting the day yearly cover starts".

**The rate is picked on screen, not implied by a text box.** The pricing rule
is the same one a member's purchase follows (a UTS student number means the
student rate, `isUtsStudent`), but on the manager's panel it used to show up
only as a free-text box below the plan list, so typing a number changed the
invoice while every price on screen still read as the public one, and a box
that started empty invoiced a UTS student at the public rate. Now:

- the plan list shows both prices (`Semester 2 2026 ($445, students $245)`);
- a plan with a student price asks **Rate**, with the price on each option,
  preselected to the student rate when the person's profile holds a number;
- the number sits inside the student option, prefilled from the profile and
  required to submit it. Choosing public sends no number, so the server cannot
  charge the student rate behind a ticked "Public rate". A number typed or
  cleared here is for that invoice only and never changes the profile. Every
  invoice starts from the profile again: on opening the panel, on choosing a
  plan, and after each raise, since the panel stays open for the next one;
- a plan with one price asks no rate. The number is an optional field of its
  own there, prefilled from the profile, and only goes on the invoice as a
  record;
- **re-raising a plan whose invoice is still unpaid does not reprice it.** The
  reuse path in `enrolMember` hands back that invoice unchanged apart from a
  start date, and says so (`reused`, `price_cents`). When that price is not the
  one picked, the panel says the invoice still holds the old price and to cancel
  or delete it and raise the plan again. Repricing on reuse was tried and taken
  out: a re-raise sent only to move a start date, or a member pressing Choose
  again, would quietly undo a rate a manager had chosen, and the payment email
  already sent would quote an amount the bank-statement match no longer
  accepts.

The agent's `create_membership` takes `uts_student_number` as before and does
not read the profile: an agent states the rate it means.

`send_email: false` records the invoice without telling anyone about it, so
backfilling last semester does not invoice the whole club for it. The free trial
is still once per person ever, however it is raised.

That suppression is only ever about the RAISING email, though. If a casual
credit raised with `send_email: false` is later actually spent — checked in at
the door, or attached to an old uncovered check-in — the check-in itself
guarantees an invoice or receipt for it regardless, on the reasoning that
someone who really trained on a credit should not be the one left with no
record of what they owe or paid. See "A casual credit is invoiced when it is
spent, not just when it is raised" in `docs/check-in.md`.

## Reconciliation and invoices

An "invoice" is a `memberships` row: its `price_cents`, `payment_reference`
and `status` **are** the invoice. A member buying a dated plan pending payment
gets a reference tagged to that plan's start date (so buying next period while
an invoice for this period is still sitting pending reconciles to the right
one — different periods are different `plan_id`s, so this falls out on its
own), and reconciliation, activation and cancellation follow the same
`edit_invoice` / bank-reconciliation flow as any other plan — see
`.claude/skills/uts-manager-agent/SKILL.md` and `/manager/reconciliation`.

The same import also settles **item invoices** (a gi, a grading fee), from the
lines the membership pass leaves: see `docs/item-invoices.md`, "Getting paid".

### Reading the statement CSV

The file a manager drops on `/manager/reconciliation` is parsed by
`src/lib/bank-statement-csv.ts` (in `src/lib/`, not in the route, so every case
below is a unit test in `bank-statement-csv.test.ts`). It handles quoted fields
with commas in them, doubled `""` inside a quoted field, `\r\n` and lone `\r`
endings, a leading BOM, blank lines, and a last row with no newline after it.
Dates are read day-first (`01/08/2026` is 1 August) or as ISO, with any time
after them ignored. Amounts go through `parseMoneyToCents`, so `$1,234.50` is
fine.

Four things are decided rather than obvious:

- **The header row is the first row of the file**, and the import **refuses a
  file whose Date, Amount or Description column it cannot find**, naming the
  ones it could not. Every one of those is resolved by substring
  (`transaction date` matches `date`), and a missing one used to import zero
  rows and say "no credit transactions found", which reads exactly like a quiet
  month. A bank that prints its account summary above the headings is the same
  failure, so the message says to delete anything above them.
- **A credit or deposit column wins over a plain amount column, and nothing
  naming a debit, a withdrawal, a limit or a balance is ever the amount.** An
  export with `Debit Amount` beside `Credit Amount` otherwise resolved to the
  debit one, and every card purchase in the statement imported as money coming
  in. The same rule keeps a `Debit/Credit` indicator column (which holds `DR` /
  `CR`, not a sum) and a `Credit Limit` out of it. A credit header only wins
  when the rest of it agrees it is a money column, so `Credit Card Surcharge`
  is a fee and loses to a plain `Amount`.
- **When the direction lives in its own DR/CR column, that column is read.**
  Some exports leave the amount unsigned and put `DR` / `CR` beside it. Rows
  marked as going out are dropped; a cell we do not recognise leaves its row
  alone, because dropping a credit is the more expensive mistake.
- **A date that is not a real calendar date is dropped, not passed on.** A
  US-formatted export reads `08/13/2026` as day 8 of month 13, which clears the
  row schema's regex and then kills the entire import at insert time on a raw
  Postgres range error. The row keeps its amount and description and shows no
  date, which is the same as any other date we cannot read. That means a wholly
  US-formatted export imports dateless rather than being refused: worth
  revisiting if one ever turns up.
- **Only positive amounts are kept**, because only an incoming credit can pay a
  membership. Reference is optional. The description is taken from the first of
  `description`, `narrative`, `details`, `memo`, `reference` that the file has,
  in that order rather than in column order, so a file carrying both a bare
  reference and a human-readable narrative shows the narrative to the manager.

## Paying an invoice

The member sees everything they need to pay on `/membership` itself: a **How to
pay** panel above the plan list carrying the amount, the payment reference, and
the club's bank account. Any signed-in person can read the club's account, not
only someone who owes money.

The panel appears only while something is unpaid, and it counts **transfers, not
rows**: a plan bought with yearly insurance is two pending memberships behind one
reference, so it shows as one payment with the split underneath, matching the
single combined amount the email quotes. The memberships table above it stays the
per-row record.

It covers **the whole account, not just the person on screen**. A parent with
three children owes three transfers with three different references, and each
one is captioned with who it is for. Switching between children to find out what
each owes would be a worse version of a list they can read at once. The caption
is hidden for an account with nobody else on it, where "For you" is noise. If the
read of what the account owes fails, the page does not fail with it: the panel
falls back to the subject's own invoices, says so above the amounts, and offers
the retry, so a broken extra can never hide an invoice somebody has to pay and
can never quietly present a part of the bill as the whole of it.

The list of people has the same posture with one exception. It normally degrades
to "just you", with the failure rendered where the picker would be, because an
account with three children must never read as an account with none. But when
the URL names somebody (`?for=`), that read is the only thing that says who they
are, so a failure there fails the page: the alternative is a screen showing a
child's memberships while addressing their parent as if they were the member.

**The invoice email is a second copy of the same details, not a replacement**, so
a member who deleted the email is not stuck, and it links back to the page.

### The club's account is fields, not prose

The account is eight named values under the `club_settings` key
`invoice_payment_details` (a JSON blob), edited on `/manager/settings`, and
**every one of them has its own copy button** on the page. That is the whole
reason it is structured: a member is in a banking app on a phone, and a block of
prose gives them one thing to select by hand.

- **Account name, BSB, account number, bank** are required **together**. A
  half-filled account never parses, because it looks payable: somebody copies the
  BSB, finds no account number, and guesses. An incomplete set is treated exactly
  like nothing published.
- **SWIFT/BIC, bank address, account holder address** are each optional and sit
  behind a "Paying from overseas?" disclosure, hidden entirely when all three are
  blank. Australia has no IBAN, so the BIC (the same thing as a SWIFT code, 8 or
  11 characters) plus the BSB and account number is what a sending bank abroad
  asks for.
- **The note** is the one free-text field left, markdown, with no copy button.

The BSB is stored as six bare digits and displayed **and copied** as `062-000`,
formatted in one place (`clubPaymentFieldValue`) so what is on screen and what
lands on the clipboard cannot disagree. `CLUB_ACCOUNT_FIELDS` /
`CLUB_INTERNATIONAL_FIELDS` in `src/lib/validation.ts` are the single ordered
list both the page and the email walk, which is what stops the two drifting.

**An overseas transfer often arrives short**, because a bank in the middle took a
cut. Reconciliation matches on the reference _and the exact amount_
(`matchesMembershipReference`), so a short payment does not activate anything and
waits for a manager. The overseas block says so before anyone pays.

### Before the club has published an account

The page and the email both say the club has not published its details yet and to
get in touch, rather than rendering an empty block. `/manager/settings` leads with
a warning while that is true, and shows whatever free text is left in the old
`invoice_payment_instructions` row read-only, so the values can be copied across.
Nothing member-facing reads that legacy row any more; it is deleted in a later
change.

A failed **read** of the settings is kept apart from a club that never published
anything (`readClubPaymentDetails` returns `ok`), because the two say different
things to somebody about to transfer money.

## Manager screens & the manager agent API

| Manager UI                        | Manager agent actions                                              | What it does                                                                              |
| --------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `/manager/membership-plans`       | `list_membership_plans` / `save_membership_plan`                   | Add, price, date, retire, or duplicate a plan; email every member about one (`announce`). |
| `/manager/memberships`            | `list_invoices` / `edit_invoice`                                   | See and correct invoices.                                                                 |
| both membership screens           | `edit_invoice` (`status`) / `delete_invoice`                       | Cancel from any state; delete a junk invoice.                                             |
| `/manager/users/<id>`             | `create_membership`                                                | Raise a membership for a person.                                                          |
| both membership screens           | `edit_invoice` (`starts_on`)                                       | Correct the day yearly cover began.                                                       |
| both membership screens           | `list_invoices` / `list_users` / `get_user` (`insurance_reminder`) | See which insurance reminder went out.                                                    |
| `/manager/users/<id>` (check-ins) | none                                                               | Move a check-in to another membership.                                                    |

Moving a check-in is the one row with no agent equivalent: the API has no
check-in actions at all, and adding the first one is a wider decision than this
needed. It means an agent cannot clear an `attended` delete blocker on its own.

Per this repo's standing rule (`docs/manager-agent-api.md`), the agent
actions mirror what a manager can do in the UI — see the skill file for the
full parameter list and worked examples.
