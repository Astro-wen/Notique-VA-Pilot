import assert from "node:assert/strict";
import { test } from "node:test";
import { offerLine, readsOn } from "@/lib/client/offer";
import { numbersHeld } from "@/lib/client/words";

/** The line as it is read, with the older amounts left out and plain spaces. */
const line = (title: string, count = 1, va: string | null = "Rosalind", user?: string) => offerLine(va, { title }, count, user).map((p) => p.now ?? p.text).join("").replace(/\u00a0/g, " ");

const GOOD = `Call the lender about 74 Juniper Road
Call Marta about the key
Call the plumber
Compare three lenders for a $540,000 purchase
Compare moving quotes
Ask about the fence
Ask Hugh about the price
Check whether 27 Linden Avenue has a garage
Confirm whether the $310 dues at 13207 NE 129th Pl cover the Kingsgate pool association
Pull recent sales
Pull what the last five Kingsgate townhomes sold for against list price
Find out whether the HOA allows a front yard sign at 1188 Lowell Blvd
Find Walt two carpet quotes
Find a photographer for the Ponce house on January 7
Follow up with the lender on Friday
Look up the sewer records for 412 Fir St
Send Dana the lender list
Send Finn a market update
Set up the lockbox
Pick up the keys
Order a termite inspection
Order the title search
Offer a cleaning crew
Email Irma the keys
Text the photographer
Write to Dana about parking
List three movers near Larkspur Lane
Request two years of HOA minutes and the reserve study for Maple Ridge
Build a repair-versus-skip list for 58 Tamarack Lane
Summarize the inspection report
order  the sign
Offer the buyers a home warranty
Update the list of homes sold near 41st Ave
Get the sign put on the lawn
Track the package to the title company
Compare features of the two condos
Compare tools for the open house guest book
Extend the lease to January 5
Order two framed prints
List two needy spots on the roof
Send date options to the Hartleys
Send email addresses of the buyers to the lender
Email Marta about the new card
Call Formica about the counter`.split("\n");

/** Titles that two checkers of the first version and its builder found to read wrong after "can", and others of their kind. */
const BAD = `Report on the roof
Offer for 12 Oak Street
Offer to the Hartleys on Friday
List to buyers with a dog
Call with the lender on Friday
Email to the lender
Email to the lender about the rate
Email to the lender 35550
Email to the listing agent about the washer and dryer
Email to Carol 5096
Email to Lucille about the spring market
Email to Martha about photo day
Text to Dale about the key
Text to Dale about signing the listing papers
Text to Delia about her payoff statement
Text to Neil 3996
Text to the photographer to book Teller Street
Request for the HOA papers
Request to the city for permits
Request with a text file
Request 5096
Update on the inspection
Draft for the flyer
Draft two of the flyer
Estimate for the roof repair
Estimate with 3 options
Message to the Hartleys
Move out cleaning
Move in date for the tenant
Rent back agreement for the sellers
Fix up list for the seller
Get well card for Marta
Make ready list for the condo
Pull tab flyers for the open house
Invite list for the open house
Cancel order for the sign
Cancel with question open
Add on closing costs sheet
Follow up: price drops
Follow up: 9 Quarry Rd drops its price below $520,000
Follow up: A three bedroom ranch within half a mile of 1840 S Field Ct goes under contract
Follow up: Freddie Mac publishes a 30 year mortgage rate below 9 percent
Follow up call with the lender
Remind me on Friday
Remind me which day the MLS dues are due
Remind my office I am away on Monday
Send me 3 names
Compare 3 lenders and tell me which is cheaper
Book the photographer for January 12 at 10 and send me his name
Find a car wash near my office that opens on Sundays
Find me a good stager
Find me a plumber who can look at the water heater
Find me two good dog friendly parks near Avondale Estates to mention to the Webbs, by Wednesday
Find me two stagers near Garnet Lane
Get me a list of what sold near 41st Ave in the last 6 months
Get us approved for the Fern St tour
Make a flyer for my open house on Elm St
Make a one page sheet on the Wolcott bungalow I can hand to Denise and Tom
Order a sign like my last one
Order a yard sign and lockbox for the Ivanhoe house. I need them by January 5.
Read the attached inspection photo and tell me what to fix
Write an email to Paula about the inspection and what I will send
Write an update on where things stand that I can send to Alma Ridley
Write the open house invitation for my past clients
Write to the buyer that we need the signed papers back before the holidays end.
Write to the painter that we need the porch done before the photos
Send Tom the disclosures?
Ask the seller about the roof and the gutters and the fence. Ask the seller about the roof and the gutters and the fence.
CALL THE LENDER
CALL the lender
Order confirmation for the sign
File copy of the lease
Plan B for closing
Plan A for closing
Review of the contract
Offer comparison
List price history
Schedule changes
Report card
Text of 13 lines
Call sheet
Call Sheet for the Listing Agent
Call Thursday about the key
Call back
Order
Order theatre tickets
Email Template to the lender
Email Marta sent about the key
Email the buyer sent on Friday
Estimate the roofer promised
Ask price history for 12 Oak Street
Pull quotes for the flyer
Write up of the visit
Send off party for the Hartleys
Look up table of dues
Set up fee for the lockbox
Meet and greet with the neighbors
Three lenders for Irene
Photo of the gate
Orders for the week
Sending the list
Race 3012
Compare Three Lenders for the Hartleys And Their Son
Compare quotes From three movers
Find a stager For the Ponce house
Offer the buyers put in on Monday
Offer the seller will accept
Offer the bank cannot live with
Fix the plumber did last week
Plan the architect drew for the deck
Search the title company ran in May
Message the tenant forgot to answer
Request the buyer put in for the fridge
Update the lender owes the buyers
Contact Form to the website
Email Chain about the roof
Email Newsletter to the past clients
Email Buyer Newsletter to the past clients
Email Blurb about the open house
Text Alert to the buyers
Message Board about the pool
Call Recording about the offer
Contact Card to the lender
Order two arrived damaged
Order three came without a frame
List two needs a new price
Request two still open
Schedule two starts Monday
Send button does not work
Send date for the letters
Send time for the newsletter
Ask rate for 12 Oak Street
Ask amount for the Webb house
Pull chain for the fan
Pull handle for the gate
Pull through driveway at 12 Oak St
Translate app for the buyers
Compare chart for two lenders
Compare tool for rates
Extend stay hotel for the Hartleys`.split("\n");

test("offer: a title that certainly is something to do reads on after can", () => {
  for (const title of GOOD) assert.equal(readsOn(title), true, title);
});

test("offer: every other title keeps its own words behind a colon", () => {
  for (const title of ["", ...BAD]) {
    assert.equal(readsOn(title), false, title);
    assert.equal(line(title), `Rosalind can do this for you: ${title}`);
  }
});

test("offer: the words of a row, for one and for several, with and without an assistant", () => {
  assert.equal(line("Call the lender about 74 Juniper Road"), "Rosalind can call the lender about 74 Juniper Road");
  assert.equal(line("Ask about the fence", 2), "Rosalind can ask about the fence and do 1 other thing");
  assert.equal(line("Ask about the fence", 3), "Rosalind can ask about the fence and do 2 other things");
  assert.equal(line("Report on the roof", 3), "Rosalind can do 3 things for you");
  assert.equal(line("Ask about the fence", 1, null), "Suggested follow-up: Ask about the fence");
  assert.equal(line("Ask about the fence", 3, null), "3 suggested follow-ups");
});

test("offer: a full stop is not read in the middle of a sentence", () => {
  assert.equal(line("Find the lease end date at 88 Juniper Ct.", 2), "Rosalind can find the lease end date at 88 Juniper Ct and do 1 other thing");
  assert.equal(line("Find the lease end date at 88 Juniper Ct."), "Rosalind can find the lease end date at 88 Juniper Ct.");
});

test("offer: an assistant is not told to ask the assistant, and a short name inside another word is not that name", () => {
  assert.equal(line("Ask Rosalind about the key"), "Rosalind can do this for you: Ask Rosalind about the key");
  assert.equal(line("Call the bank", 1, "Al"), "Al can call the bank");
});

test("offer: a title that names the User whose home it is keeps its own words", () => {
  assert.equal(line("Remind Everett to call the lender", 1, "Rosalind", "Everett"), "Rosalind can do this for you: Remind Everett to call the lender");
  assert.equal(line("Send Everett's list to Dana", 3, "Rosalind", "Everett"), "Rosalind can do 3 things for you");
  assert.equal(line("Ask Mary-Ann about the key", 1, "Rosalind", "Mary-Ann"), "Rosalind can do this for you: Ask Mary-Ann about the key");
  assert.equal(line("Remind Jose to call the lender", 1, "Rosalind", "José"), "Rosalind can do this for you: Remind Jose to call the lender");
  assert.equal(line("Remind Jose\u0301 to call the lender", 1, "Rosalind", "José"), "Rosalind can do this for you: Remind Jose\u0301 to call the lender");
  assert.equal(line("Remind Everett to call the lender", 1, "Rosalind", "Naomi"), "Rosalind can remind Everett to call the lender");
  assert.equal(line("Call the bank", 1, "Rosalind", "Al"), "Rosalind can call the bank");
});

test("offer: a changed amount stays struck, and the title of the offer is left as it was", () => {
  const offer = { title: "Compare lenders for a $540,000 purchase.", title_parts: [{ text: "Compare lenders for a " }, { text: "$540,000", now: "$560,000" }, { text: " purchase." }] };
  assert.deepEqual(offerLine("Rosalind", offer, 2), [{ text: "Rosalind can " }, { text: "compare lenders for a " }, { text: "$540,000", now: "$560,000" }, { text: "\u00a0purchase" }, { text: " and do 1\u00a0other thing" }]);
  assert.equal(offer.title_parts[0].text, "Compare lenders for a ");
});

test("offer: a number is held to the word after it, also across a struck amount", () => {
  const text = (t: string) => numbersHeld([{ text: t }])[0].text;
  assert.equal(text("call about 74 Juniper Road"), "call about 74\u00a0Juniper Road");
  assert.equal(text("13207 NE 129th Pl"), "13207\u00a0NE 129th\u00a0Pl");
  assert.equal(text("a $560,000 purchase and 5% down"), "a $560,000\u00a0purchase and 5%\u00a0down");
  assert.equal(text("Unit B2 is 12"), "Unit B2 is 12");
  assert.deepEqual(numbersHeld([{ text: "for a " }, { text: "$540,000", now: "$560,000" }, { text: " purchase" }]), [{ text: "for a " }, { text: "$540,000", now: "$560,000" }, { text: "\u00a0purchase" }]);
  assert.deepEqual(numbersHeld([{ text: "for a " }, { text: "$540,000", now: "" }, { text: " purchase" }]), [{ text: "for a " }, { text: "$540,000", now: "" }, { text: "\u00a0purchase" }]);
});
