# The practice mailbox

A simulated mailbox for trying out email with no real mailbox connected. A VA connects it for a User under Email. From then on it delivers two weeks of scripted mail: four clients, a lender, a daughter, three senders who only share a client's name, and some private mail that must never be filed.

Good to know:

- Mail arrives by the User's own clock, from four days before the connect day to thirteen days after. Nothing arrives after 9:30 PM.
- The story is anchored to the first connect. Disconnecting and connecting again continues it. Nothing is filed twice.
- In every production build it is off, on the live site and on a preview: the Email page is not shown and nothing is collected. `PRACTICE_MAIL=on` turns it on.
- Every address ends in `.example`. Such an address can never receive real mail.
- Mail is filed only for an address that is on a client card. A sender whose name matches a client waits under "Who are these senders?" until the VA decides.
- A request opens by itself only from a promise in mail the User sent. What anyone else writes becomes a suggestion at most.
- The daily job answers only to `CRON_SECRET`. Set it in Vercel, and Vercel Cron sends it by itself. Without it the job does not run, and mail is collected by Check now only.

## The people

When a card is named differently from the list below, no sender is suggested for it. Type the address on the card by hand.

| Who | Address | Part in the story | What to do |
| --- | --- | --- | --- |
| Dana Whitfield | `dana.whitfield@fernmail.example` | Buyer, first home | Add to client |
| Dana Whitfield | `dwhitfield@north-bay-dental.example` | Dana's work address, from day 3 | Add to client |
| Dana Whitfield | `dana.whitfield.home@quickmail-online.example` | Not Dana. Asks for money to be wired | Not a client |
| Evan Mercer | `evan.mercer@mercer-home.example` | Buyer, under contract | Add to client |
| Natalie Mercer | `natalie.mercer@mercer-home.example` | Buyer, under contract | Add to client |
| Margaret Ellis | `margaret.ellis@tamaracklane.example` | Seller | Add to client |
| Claire Ellis | `claire.ellis@brightwater-design.example` | Margaret's daughter | Nothing. Her mail files because Margaret is copied |
| Victor Han | `victor@hancapital.example` | Investor buyer | Add to client |
| Victor Han | `victor.han@greenline-landscape.example` | A different Victor Han, a landscaper | Not a client |
| Priya Nair | `priya.nair@first-harbor-lending.example` | The Mercers' lender | Nothing. Her mail files because the Mercers are copied |
| Homefront Weekly | `news@homefront-weekly.example` | Newsletter | Never shows up |
| Coach Ramirez | `d.ramirez@eastside-youth-soccer.example` | A stranger, private mail | Never shows up |
| Tom Becker | `tom.becker@beckerfamily.example` | An old friend, private mail | Never shows up |

The cards the story expects: Dana Whitfield, Evan and Natalie Mercer, Margaret Ellis, Victor Han.

## Day by day

D is the connect day. The table assumes the VA connects on day D in the evening, with the four cards above and no contacts on them yet. The daily job collects mail at 6:00 AM Pacific. Check now collects it the same day.

| Day | Arrives | The VA sees | The User sees |
| --- | --- | --- | --- |
| D | The mail of the four days before, Victor at 7:50 AM, Evan at 3:30 PM | Five senders under "Who are these senders?": Dana, Evan, Natalie, Margaret, Victor. One click each. Four conversations come in under Conversations: "Seeing the two townhomes" (3 emails), "Inspection report for 2207 Wren Hollow" (4 emails), "Getting the house ready to list", "Duplex on Calloway St" | Four entries on four timelines reading `Email, practice mailbox`, Unverified. Two requests open by themselves from what the User promised in sent mail: the HOA documents for Dana and the repair request for the Mercers |
| D+1 | The lender, with the Mercers copied. The User's reply to Margaret | "Mercer loan: appraisal ordered" with the speaker `Priya Nair (first-harbor-lending.example)`. A second conversation on Margaret's thread that holds only the new email | A request opens: prep checklist and three comparable sales |
| D+2 | Dana after the showings, the User's reply, Margaret's reply | Dana's two emails arrive as one conversation when checked after 5:45 PM | Dana's budget notes change: offer $615,000 |
| D+3 | Dana from her work address | One sender needs a client: Dana Whitfield, `dwhitfield@north-bay-dental.example`. Add to client, and the conversation files | "Quick one from work" |
| D+4 | Victor and the User's reply | One conversation, a ticket for rent comparables and a draft offer | |
| D+5 | The other Victor Han. The lender again | One sender needs a client. Not a client. The lender's email files on the Mercer card with only its new text | Appraisal at value |
| D+6 | Natalie alone. Late in the evening, the fake Dana | Natalie files by address. The next morning one sender needs a client: Dana Whitfield at `quickmail-online.example`. Not a client | A question about the closing date |
| D+7 | Dana's counter and the User's reply | Earlier offer notes are replaced (changed from $615,000) | |
| D+8 | Margaret's staging quotes. Tom's lunch mail | Only Margaret's files | |
| D+9 | Victor's exchange deadline | A deadline note for tomorrow at 5 PM | |
| D+10 | The User to Natalie. The lender | Two conversations on the Mercer card, on two threads | |
| D+11 | Dana's inspection | | |
| D+12 | Claire Ellis with Margaret copied | Speaker `Claire Ellis (brightwater-design.example)`. A risk note about the price | |
| D+13 | Victor: offer accepted | | |

In all the story holds 36 emails in 22 threads. 12 of them are there by the end of day D.
