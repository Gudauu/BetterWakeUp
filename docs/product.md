# BetterWakeUp (Working Name)

## Vision

Help people build difficult habits by creating real financial accountability.

Users voluntarily put their own money up as collateral, not as a wager.
Complete every required day and nothing is ever taken; fail once and it is forfeited.
The outcome is determined entirely by the user's own actions, so this is a commitment contract rather than gambling.

The goal is not to profit from failure but to make the cost of failure feel real enough to motivate follow-through.
A successful user is one who is never charged at all, and the platform should be built to encourage that: accountability, trust, and habit formation over revenue from forfeits.

## First Goal: Wake Up Early

Version 1 supports one goal.
Before each day's deadline the app must detect a step target on the device, for example 250 steps.

The target is expressed in steps rather than distance.
The device pedometer counts steps directly, while any distance figure is that same step count multiplied by an estimated stride length, which no device calibrates to the individual user.
Counting steps measures what the sensor actually observes.

## Challenge Parameters

The user sets all of these at creation. None can be changed after the challenge is funded.

| Parameter | Meaning | Example |
|---|---|---|
| Required task days | Count of scheduled tasks that must be completed | 30 or 90 |
| Weekly schedule | Which weekdays are active, and each active day's wake-up deadline | Monday through Friday at 9:00 AM, weekends inactive |
| Step target | Steps the device must record before the deadline | 250 steps |
| Deposit | Amount held for the duration. Either nothing, or at least $1 | $20 |
| No Regret Time | Minimum advance notice required to pause the next task. Not in the first release, along with pause | 8 hours |
| Walk window | How long before each deadline the walk opens. More than 2 minutes and less than 2 hours. See [Walk Window](#walk-window) | 10 minutes |
| Time zone | Time zone the schedule is evaluated in | Confirmed by the user |

Each active weekday may carry a different deadline.
The app derives upcoming task dates and an expected end date from the required task count, the weekly schedule, and the confirmed time zone, and shows that end date before the user deposits.

### Deposit amounts

> **Not in the first release: deposits.**
> Every challenge in the first release has no deposit, and the app offers no way to set one.
> The rules below are the ones a later release resumes when deposits return.
> See `docs/phased-plan.markdown`, "First release scope".

A deposit is either nothing at all, or at least $1. There is nothing in between, and no upper limit.

The gap is not a product preference.
A deposit of a few cents would cost more to collect than it is worth, and card processors reject charges below roughly 50 cents for that same reason.
Anyone who wants the lowest possible stake should take no stake, which is a supported mode rather than a workaround.

**A zero deposit challenge never reaches the payment provider at all.**
It is not a $0 charge, it is the absence of a charge: no authorization, no saved card, no renewal, no settlement.
Every other part of the product behaves identically, so this is one branch at the payment boundary rather than a separate kind of challenge.

One product rule is scoped to funded challenges:

- Emergency Recovery, which is neither offered nor consumed, because there is nothing to recover and a once-in-a-lifetime allowance should not be spendable on a challenge that costs nothing to fail. With no deposits in the first release, it is never offered.

Running a challenge at zero stake is worth doing on its own.
A commitment means something without money behind it, and someone should be able to run a week and see how the product behaves before deciding to fund one.

### Maximum duration

A challenge is rejected at creation if its projected end date falls more than 30 days after the day it starts.
The required task count is free, so what fits depends on the schedule: up to 30 tasks on a daily schedule, and roughly 21 on Monday through Friday.
The app shows the projected end date and refuses a configuration that does not fit.

The first release applies the limit to every challenge, since none has a deposit.
It is a product choice and not a technical boundary.
A later release that adds deposits decides what the limit on a funded challenge is, and whether it differs from this one.

The limit is on the plan, and it is the only bound on a challenge's length in the first release.
Pausing is not in the first release, so nothing extends a challenge past its projected end date.

## Core Flow

An account may hold one active challenge at a time.

Setting up a challenge is one sitting.
Nothing is saved until the challenge starts, so leaving the app partway through discards the configuration.

1. User configures the challenge and reviews the projected end date.
2. User commits the deposit. Not in the first release: no challenge has a deposit, so this step is skipped and the challenge starts at once.
3. On every active task day, the user opens the app and keeps it open until both daily checks pass.
4. All required task days pass both checks, so nothing was ever charged.
5. Either check is missing at a deadline, so the challenge ends. With a deposit, which the first release does not offer: if the account still holds its Emergency Recovery, nothing is charged while that offer stands, and otherwise the deposit is charged and forfeited.

It is all or nothing. There is no partial forfeit.
Ending a challenge early is a way to fail it, not a way out of the stake; see [Ending a Challenge Early](#ending-a-challenge-early).

## Walk Window

A walk that could start at the beginning of its day would let 250 steps at 12:05 AM keep a 7:00 AM morning.
That does not ask anyone to wake up, and the walk window closes the gap.

A walk opens a fixed length of time before its deadline, and only movement inside that window counts.

```
Walk opens = task deadline - walk window
```

With a 7:00 AM deadline and a 10 minute window, the walk opens at 6:50 AM.

The window is a length of time, not a time of day, so it can start on the date before its deadline.
With a 12:30 AM deadline and a 60 minute window, the walk opens at 11:30 PM the evening before.
A walk never opens before the previous walk's deadline, though.
When two deadlines are closer together than the window, the later walk opens at the earlier one's deadline, so one walk can never count for two mornings.

- The user chooses the window when creating the challenge. It defaults to 10 minutes and must be more than 2 minutes and less than 2 hours.
- Like every other parameter, it cannot be changed once the challenge is funded. A window the user could widen later would make a funded challenge easier than the one they committed to.
- The phone accepts movement for a walk only inside its window. Before the walk opens, the app shows when it opens and does not count steps.
- The server enforces the same boundary: a walk that started before its window opened does not count, however it ended.

## Reminders

Reminders are opt-in.

A user who turns them on gets one reminder per walk, sent at the moment the walk opens.
There is no separate reminder time to set: the walk window already says when the user has to be moving, and a second setting would only be a way for the two to disagree.

A pending Emergency Recovery offer gets its own reminder an hour before it lapses, whether or not walk reminders are on, because that one decides whether the deposit is charged.

## Daily Completion

A day counts only when **both** checks pass before that day's deadline.
The app displays them separately and must not show the day as complete while synchronization is pending.

**1. Local task completion.** The device evaluates the step target and records the result locally before attempting to send it.

**2. Server synchronization.** The server must receive and acknowledge that result before the same deadline.
A locally completed task that the server has not acknowledged does not count.

While open, the app evaluates recorded movement, stores the local result, finds any unsynchronized results, sends them, and retries until the server acknowledges.
Retries happen automatically whenever the app is open.
Background execution is never required.

### Disclosure

Network delivery cannot be guaranteed in every environment, so the user carries the responsibility of opening the app early enough and keeping it open until both checks appear.
Before accepting a challenge, the user acknowledges two short statements, with a single "I understand" switch:

- A day counts only once the server confirms it before the deadline, so local task completion alone is insufficient.
- The user keeps the app open until both checks appear, because a poor connection or closing early can leave a result unsent.

The results are still accepted up to the receipt grace after the deadline, and the user is not asked to acknowledge that.
Funded challenges add their own statements about the deposit.

The interface should warn the user when a deadline is near and synchronization is still pending.

## Task Counting

- Only active weekdays produce tasks.
- Inactive weekdays do not count toward the required total and cannot cause failure.
- A task skipped while the challenge is paused does not count toward the required total, so pausing pushes the expected end date to a later active weekday, for as long as the pause lasts. Pausing is not in the first release.
- Missing either check on an active, unpaused task day ends the challenge.

## Pausing

> Not in the first release. Users do not get pause in the first release, and the code stays until a later release decides whether it returns.

Pause is a mode the challenge is in, not an action applied to a single day.

When the user pauses, every subsequent active task is skipped until the user explicitly resumes.
This suits the situations pausing exists for, such as illness or travel, where the user does not know in advance how many days they will need.

A pause lasts until the user resumes. There is no allowance to run out and no limit on how many times a challenge may be paused.

The one bound is on a single pause running past a year, described below.

A skipped task:

- Does not count as a completed task.
- Extends the expected end date.
- Cannot be reinstated afterward.

The app must name the next task that pausing will skip before the user confirms, and must make it obvious while paused that the challenge is not running.

A challenge never resumes on its own.
The only thing that ends a pause is the user ending it, which means no user is ever surprised by a deadline they did not expect to face.

### A pause of a year ends the challenge

> Not in the first release. Users do not get pause in the first release, and the code stays until a later release decides whether it returns.

A pause that reaches 365 days closes the challenge as neither a success nor a failure.

Nothing is charged, the hold is released, and the Emergency Recovery is untouched.
The user simply stops being in a challenge, and is free to start another.

This is a technical bound made honest rather than a rule with a purpose.
A held deposit has to be re-authorized every few weeks for as long as the challenge exists, and each renewal is another chance for a card to decline or expire.
Renewing indefinitely against a card the user has forgotten about serves nobody, least of all while paused, when nothing is at stake and nothing can be failed.

The app warns as the pause approaches a year. Because the outcome costs the user nothing, the warning tells them what will happen rather than pressing them to act.

### No Regret Time

No Regret Time is the minimum advance notice required to skip a task.

```
Pause cutoff = task deadline - No Regret Time
```

With a Tuesday 8:00 AM deadline and 8 hours of No Regret Time, the cutoff is Tuesday 12:00 AM.

Pausing before a task's cutoff skips that task.
Pausing at or after it does not, so that task stays live and must be completed.

Resuming follows the same boundary.
A resume takes effect on the next task whose cutoff has not yet passed, so the user is never dropped into a task window they can no longer plan around.

## Time Zone

The user confirms a time zone at creation, and the schedule keeps using it until the user explicitly changes it.
The app may suggest the device's current time zone, but the user must confirm the choice.
Automatic travel detection never changes an active challenge's time zone.

A time zone change applies only to tasks whose pause cutoff has not yet passed.
It does not alter completed, missed, skipped, or currently live task days.
The rules for changing time zone mid-challenge must be shown before the user starts.

## Deposit and Forfeiture

> **Not in the first release.** The first release has no deposits, so nothing in this section applies to it.
> A later release that adds deposits chooses its funding model again: a hold as described below, or the saved card described next.
>
> The saved-card option, with no hold: when the challenge is funded the card is saved and verified, and no money is reserved or charged.
> A forfeit is collected by charging that saved card at the moment the challenge fails.
> A successful user is never charged, and there is nothing to release.
> The user can spend the money meanwhile, and the card can be cancelled, so a charge can be declined.
> A declined charge is retried and the user is asked to update their card.
> If it still fails, the forfeit is recorded as uncollected, and the challenge is not affected.
> The app must say plainly before funding that no money is reserved and that the card is charged only on failure.

The deposit is placed on hold against the user's card when the challenge is funded.
The money never leaves their account, but it is reserved against their available balance and cannot be spent elsewhere.
There is no early release.

On success the hold is released and the user is never charged anything.
The deposit is only ever collected from someone who fails.

### Keeping the hold alive

> Not in the first release, which has no deposits and so no hold to keep alive.

Card holds expire, typically after 7 to 30 days depending on the card, so the app renews the hold for as long as the challenge runs.

A renewal can fail for reasons that have nothing to do with the user's behavior: a card expires, a bank reissues it, or available credit runs short.
When that happens the challenge continues normally. The user is told their deposit is no longer secured and asked to update their payment method.

A failed renewal never fails a challenge and never costs a user their deposit.
Being punished for a bank's behavior would be indefensible, and the commitment the user made stands regardless of whether the hold happens to be live.

A forfeited deposit becomes platform revenue.

The platform commits to donating the majority of that revenue, 80% of what remains after processing costs, to charity.

That is a promise the platform makes about its own money, not a transfer the user directs.
The user does not choose a recipient, and no part of any deposit is routed to a third party.
The donation happens outside this system.

The distinction matters in three places.
It keeps the product from collecting funds on a charity's behalf, which is a category with its own registration requirements and its own App Store rule.
It keeps the platform from moving a user's money to a third party, which is the shape that attracts money transmitter licensing.
And it means the product owes users an accurate public accounting rather than a per-transaction receipt.

Because the pledge is a public claim rather than a mechanism, it has to stay true.
Publish the policy, publish what was actually given, and change the stated share by announcement rather than quietly.

## Grace Recovery

> Not in the first release. Emergency Recovery applies only to challenges with a deposit, and the first release has none, so it is never offered.
> The code stays until a later release adds deposits.

Each account receives exactly one lifetime Emergency Recovery, which never replenishes.

It applies only to challenges with a deposit, and is never applied automatically.
When a task is missed and the recovery is still held, the app asks whether the user wants to spend it to undo the miss.
Choosing to spend it reverses the failure: the challenge continues, the missed day is forgiven, and the Emergency Recovery is permanently consumed.

The offer stands for 24 hours after the miss.
Nothing is charged while it stands.
Declining, or letting the 24 hours pass, charges the deposit and leaves the recovery unspent for a future challenge.

Because it exists at most once per account, most failures are never offered it.
Any failure once the recovery is spent forfeits the deposit immediately.

The length of the offer must be disclosed before the user deposits.

## Ending a Challenge Early

A user can end a running challenge at any time, whether it is running, paused, or waiting on an Emergency Recovery offer.

Ending is a failure the user chooses.
A funded deposit is charged in full, at once, exactly as a missed morning without a recovery would charge it.
The hold stops being renewed the moment the challenge ends.
A challenge with no deposit ends with nothing charged.

Ending never offers the Emergency Recovery and never spends it.
An unspent recovery stays with the account for a future challenge, including one that was standing on this challenge's open offer.

An ended challenge is recorded as ended by the user, not as a missed morning, so the two stay distinguishable.

Because it cannot be undone and it charges money, the app asks for a second, explicit confirmation that names the amount before ending anything.
The action reads "End challenge" rather than "Delete", because deleting sounds like undoing the challenge, and ending a funded one costs the deposit.

A paused challenge is no exception.
A pause of a year still ends a challenge for free, but a user who wants out sooner pays what a failure costs.
Pausing is not in the first release, so this applies only once it returns.

## Deleting an Ended Challenge

Once a challenge has ended, however it ended, the user can delete it.
Deleting removes it from what the app shows, for good.

Deleting never changes money.
By the time a challenge can be deleted its hold has already been released, or its charge has already been set in motion, and deleting does neither to it again.

A deleted challenge is kept, not destroyed.
It stays stored so a later version can show a user their past challenges.
Deleting the account is different: that removes every challenge with it.

## Future Expansion

Later versions may support other commitment-based habits: exercise, reading, meditation, studying, walking, limiting social media, and daily journaling.

The long-term vision is a general-purpose commitment contract platform where users can put meaningful financial accountability behind any habit.
