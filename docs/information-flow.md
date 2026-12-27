# Information flow

Draft for review, 2026-12-23, brought up to date on 2026-12-25. "Today" was checked against the code. "Next" is the proposal.

The User is the real estate agent. The VA does the work. The client only ever hears from the User.

## Rules that hold today

- **Email as a source:** the VA connects a mailbox for a User under Email and decides which senders belong to which client. Mail from an address on a client card is filed once. Until a real mail provider is connected, only the practice mailbox works (`docs/practice-mailbox.md`). It is off on the live site unless `PRACTICE_MAIL` is on, and without it the Email page is not shown.
- **Days:** the day stored with a promise or a request is the truth, and every screen shows it. That day is never read out of a sentence again, and never written into a sentence, a summary or a ticket. The sentence only says what kind of day it is, and its hour. When the product cannot tell, it asks the User or the VA. One exception: a timeline note has no day of its own, so Coming up on Today goes by the date its words name, when they name exactly one.
- **Requests:** a request can carry the day it is needed by. A ticket lists what has changed for the client since it was opened, and its own words stay as written. An older amount it names, or a day the User corrected, is shown struck through with the new one behind it.
- **One promise, one ticket:** a promise made anew in a later conversation keeps its ticket. The ticket hangs on the newest note that still stands, so a note the VA declines, the User calls not true, or a deleted conversation gives it back to the one before. One function decides the note, the day and the first line.
- **Messages:** what a User writes on a request stands under New messages on the VA's Today, and on the ticket's row, until a VA replies, changes the ETA or the day, delivers, or marks it as needing no reply. Opening the ticket clears nothing. An answer to a question on a note, a cancelled request and a file the User added stand there too, until a VA opens them, for 14 days at most. The number of all of these stands beside Today on every VA screen. The other way round, what the assistant wrote or cancelled stands on the User's home page until the User opens the request, and a question until the User answers it.
- **What a day is:** a day is kept as the sentence gives it, and every screen says what it is: "Promised for" a deadline, "Promised before" a day the work has to be done before, "For Thu, Jan 7 at 10 AM" the day of a shoot or a showing being arranged. A deadline shows its hour when the sentence gives one ("Promised for Thu, Dec 24 at noon"). A day moved by hand keeps what it was.
- **Who contacts anybody outside:** the User, always. The assistant prepares, the User sends. The model is told so for the client and for third parties. A request that still tells the assistant to contact the client gets "Prepare it for <first name> to send." at its end. Looking something up, or calling a public office for a public fact, stays the assistant's work.

Decision 1 is settled for email only: mail from a client or a stranger never opens a ticket by itself. Only what the User wrote can. It is still open for recordings.

## The flow

1. **Sources in.** A conversation, message or email arrives.
2. **Client card.** It is filed under one client. The AI writes a summary, notes and action items.
3. **User glance.** The User sees the notes at once and corrects numbers and dates.
4. **VA.** The VA checks the notes, does the tickets and asks the User when something is missing.
5. **User sends.** The finished work goes back to the User, who sends it to the client.
6. The client's reply is a new source, back to step 1.

## 1. Sources in

| Source | Today | Next |
| --- | --- | --- |
| In person recording | Uploaded by hand | Same |
| Phone call | Uploaded by hand | Recording card |
| Texts | Screenshots or pasted text | Matched by phone number |
| Email | Pasted as text, or collected from the practice mailbox | Collected from a real mailbox |
| Calendar, CRM | CRM notes pasted by hand | After email, only for Users who have them |

Today whoever uploads also picks the client. Email finds its client by the address. A conversation under the wrong client can be moved to the right one.

Rules for automatic sources:

- Match on the exact email address or phone number first. A name alone is only a suggestion, and the VA confirms it.
- No match means we do not keep the message body. A User's mailbox also holds private mail.
- One message is filed once, even if it syncs twice.

## 2. Client card

This is the `projects` record today. One card holds:

- **Who:** name, deal type, area, budget, email addresses and phone numbers, several of each, because couples share a card.
- **Timeline:** every conversation with its summary and action items.
- **Profile:** motivation, criteria, budget, people, properties, decisions, timeline, risks, open questions, commitments. Each AI note points to the lines it came from.
- **Work:** tickets, files and watched conditions.

A newer conversation retires the older notes it replaces. The AI reads the new conversation plus the notes still open (up to 120), not the full history. Email works the same way, which keeps cost down.

## 3. What the User confirms

| Item | Today | Next |
| --- | --- | --- |
| New notes | Visible at once. The page says "Not checked yet" | Same |
| Numbers and dates | Shown under the newest conversation. The User fixes one in place | Same |
| Notes the VA could not settle | Yes, fix or not true. A question gets an answer in the User's own words | Same |
| Something the User promised a client | Ticket opens by itself, up to 6 per conversation. The User can cancel | See decision 1 |
| Other ideas from the AI | The User or the VA turns them into a ticket | Same |
| Finished work | The User reviews it and sends it | Same |

Everything else is the VA's job. If the User fixes nothing, the VA still checks every note against the transcript.

## 4. What the VA sees

- **Today:** one list of the work of all the VA's Users, in this order: new messages, tickets due, tickets that need an ETA, conversations to verify, conversations that could not be prepared, check-ins, dates coming up, clients gone quiet, senders that need a client, escalated conversations.
- **Conversations:** what is to verify, due 9:00 AM the next business day in the User's time zone.
- **Verify:** each note beside its transcript lines. High confidence notes can be approved in one step.
- **Tickets:** the request, the client's context and an AI first draft, written when the VA opens the ticket.
- **Check-in:** what is waiting on the User, with a message ready to send.

## 5. How the VA and the User talk

| What | Where |
| --- | --- |
| A question about one piece of work | In the ticket. It shows as waiting until the User answers |
| Everything else still open | One check-in message a day |
| The User answers by text, email or phone | The VA logs the answer on the ticket |
| Finished work | Delivered in the ticket |

Email and SMS notices are built but have no keys yet. Until then the VA copies the check-in message and sends it by hand.

## Decisions for Aaron

1. **Does a promised ticket wait for the User's glance?** The direction says the User looks before a ticket goes out. Today it opens immediately. Suggestion: keep opening it so the VA can start, but do not allow delivery until the numbers and dates it uses are confirmed by the User or checked by the VA.
2. **Does every email go through the AI?** Each read is a paid call. Suggestion: file every matched email, and read each thread at most once a day, only when it has something new.
3. **Whose mailbox, and how much of it?** Suggestion: the User connects their own, read only, and we look only at mail with addresses on their client cards.
