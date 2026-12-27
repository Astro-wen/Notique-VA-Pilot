import assert from "node:assert/strict";
import { test } from "node:test";
import { attends, dayKind } from "@/lib/server/daykind";

const kind = (statement: string, day: string) => { const k = dayKind(statement, day); return k.day_time ? `${k.day_kind} ${k.day_time}` : k.day_kind; };
const check = (day: string, cases: [string, string][]) => { for (const [statement, want] of cases) assert.equal(kind(statement, day), want, statement); };

test("DATES-8 A: the cases of the decision", () => {
  check("2027-01-07", [
    ["Gloria will have Patrick book the photographer for the Cholla St house on Thursday, January 7 at 10 AM.", "for 10 AM"],
    ["Diane will book the inspector and send Connie the confirmation on Thursday, January 7.", "by"],
    ["Diane will book the photographer, due on January 7.", "by"],
  ]);
  check("2027-01-09", [
    ["Diane will set up a showing of the Wolcott bungalow on Saturday, January 9 at 11 AM.", "for 11 AM"],
    ["Morgan will tour homes with Marcus on Saturday, January 9 at 10 AM.", "for 10 AM"],
  ]);
  check("2026-12-27", [["Morgan will have the two companies ready before Sunday, December 27.", "before"]]);
});

test("B8: a day behind a second piece of work is a deadline", () => {
  check("2027-01-07", [
    ["Diane will schedule the showing and call Connie on Thursday, January 7.", "by"],
    ["Diane will order the yard sign and drop it off on January 7.", "by"],
    ["Diane will book the inspector, and Patrick will send Connie the confirmation on January 7.", "by"],
    // Two people, or two things to arrange, are not a second piece of work.
    ["Diane will book the inspector and the photographer for January 7.", "for"],
    ["Diane will call the inspector and book him for January 7.", "for"],
  ]);
});

test("B9: set up, line up and move, and what may stand in front of the date", () => {
  check("2027-01-07", [
    ["Diane will book the photographer for the morning of Thursday, January 7.", "for"],
    ["Diane will line up the photographer for January 7.", "for"],
    ["Diane will move the photographer to January 7.", "for"],
    ["Diane will reschedule the showing from January 5 to January 7 at 10:30 a.m.", "for 10:30 a.m."],
    ["Diane will book the photographer for next Thursday, January 7.", "for"],
    ["Diane will book the photographer for 10 AM Thursday, January 7.", "for"],
    ["Diane will have the shoot set up for Thursday at noon.", "for noon"],
    // Only behind on or for, or to.
    ["Diane will book movers, January 7.", "by"],
  ]);
});

test("a deadline stays one, whatever is arranged", () => {
  check("2027-01-07", [
    ["Diane will book the photographer by Thursday, January 7.", "by"],
    ["Diane will book the photographer by 5 PM on Thursday, January 7.", "by 5 PM"],
    ["Diane will book the photographer on or before January 7.", "by"],
    ["Diane will book the photographer before noon on January 7.", "by noon"],
    ["Diane will book the photographer before January 7.", "before"],
    ["Diane will send the schedule for January 7.", "by"],
    ["Diane will book the photographer. The offer is due on January 7.", "by"],
    ["Diane will book the photographer. Connie is away on January 7.", "by"],
    ["Diane will book the photographer for Thursday, January 14.", "by"],
    ["Diane will book the photographer.", "by"],
  ]);
});

test("the time is only what stands directly behind the date, as it is written", () => {
  const time = (behind: string) => dayKind(`Diane will book the photographer for January 7${behind}`, "2027-01-07").day_time;
  assert.deepEqual([" at 10 AM.", " at 2, if it is dry.", ", 2027 at 1:30 pm.", ", 9 AM.", " at 10 a.m.", " at noon."].map(time), ["10 AM", "2", "1:30 pm", "9 AM", "10 a.m.", "noon"]);
  // An address, a span and two choices are no one time.
  for (const behind of [".", " at 10 Elm St.", " at 905 Glenmoor Ct.", " at 2 to 4 PM.", " at 10 or 11 AM.", " at 10-11 AM.", " at 10 AM to noon.", " with Dan at 10 AM."]) assert.equal(time(behind), null, behind);
});

test("a day with the thing it is before in between is a day to be done before", () => {
  check("2026-12-27", [
    ["Morgan will have the two companies ready before Sunday's meeting, Sunday, December 27.", "before"],
    ["Morgan will have the two companies ready before the meeting on Sunday, December 27.", "before"],
    ["Morgan will send Colleen the list before their flight on December 27.", "before"],
    // A time of that day is still that day.
    ["Morgan will call Colleen before the end of the day on Sunday, December 27.", "by"],
    ["Morgan will call Colleen before the lunch on Sunday, December 27.", "by"],
    ["Morgan will call Colleen before noon on Sunday, December 27.", "by noon"],
  ]);
});

test("the hour of a deadline is kept, when the sentence gives one", () => {
  check("2026-12-24", [
    // What the VA met: promised for noon, shown as "today".
    ["Morgan will email Kent the HOA questions by noon Thursday, December 24.", "by noon"],
    ["Morgan will email Kent the HOA questions by Thursday, December 24 at 3 PM.", "by 3 PM"],
    ["Morgan will email Kent the HOA questions by Thursday, December 24.", "by"],
    ["Morgan will email Kent the three options by Thursday, December 24, 3 at most.", "by"],
  ]);
});

test("R2 to R5: more ways to say before, to arrange, and to do a second thing", () => {
  check("2026-12-28", [
    ["Diane will send the net sheet before the seller meeting on Monday, December 28.", "before"],
    ["Diane will send the net sheet before Connie's flight on Monday, December 28.", "before"],
    ["Diane will send the net sheet before the 2 PM call on Monday, December 28.", "before"],
    ["Diane will send the net sheet before they write the offer on Monday, December 28.", "before"],
    // Her own work on a day, with a thing that is ordered or moved.
    ["Diane will order the HOA documents on Monday, December 28.", "by"],
    ["Diane will move the yard sign on Monday, December 28.", "by"],
    ["Diane will set up the MLS search on Monday, December 28.", "by"],
    // A second verb ends the arranging.
    ["Diane will schedule the inspection and report back on Monday, December 28.", "by"],
    ["Diane will schedule the inspection and request the HOA papers on Monday, December 28.", "by"],
  ]);
  check("2026-12-30", [
    ["Diane will request a showing of 1482 Beecher St for Wednesday, December 30 at 5:30 PM.", "for 5:30 PM"],
    ["Diane will confirm the inspection for Wednesday, December 30 at 9 AM.", "for 9 AM"],
    ["Diane will make an appointment with the lender for Wednesday, December 30 at 3 PM.", "for 3 PM"],
    ["Diane will arrange a walkthrough the morning of Wednesday, December 30.", "for"],
    ["Diane will request the HOA papers for Wednesday, December 30.", "by"],
  ]);
  check("2027-01-08", [["Diane will send the list before the inspection deadline of January 8.", "before"]]);
});

test("A1: the hour of an appointment the work comes after is not the hour of the work", () => {
  check("2026-12-28", [
    ["Diane will call Connie after the inspection on Monday, December 28 at 9 AM.", "by"],
    ["Diane will send the offer after the showing at 3 PM on Monday, December 28.", "by"],
    ["After the inspection on Monday, December 28 at 9 AM, Diane will send Connie the repair list.", "by"],
    ["Diane will follow up with the buyers' agent once the showing is done on Monday, December 28 at 5:30 PM.", "by"],
    ["Diane will ask Connie about the walkthrough on Monday, December 28 at 4 PM.", "by"],
    // A deadline behind it has its own hour.
    ["After the inspection, Diane will send Connie the repair list by 5 PM on Monday, December 28.", "by 5 PM"],
    // To be somewhere is an appointment, on its day and at its hour.
    ["Diane will tour homes with Connie on Monday, December 28 at 10 AM.", "for 10 AM"],
  ]);
});

test("A4: a showing or an inspection is arranged only when it is the thing asked for", () => {
  check("2026-12-28", [
    ["Diane will request an extension of the inspection deadline on Monday, December 28.", "by"],
    ["Diane will request a price change after the open house on Monday, December 28.", "by"],
    ["Diane will request repairs from the inspection on Monday, December 28.", "by"],
    ["Diane will request feedback on the showings on Monday, December 28.", "by"],
    ["Diane will request the HOA documents and the inspection summary on Monday, December 28.", "by"],
    ["Diane will make a list for the meeting on Monday, December 28.", "by"],
    ["Diane will make brochures for the open house on Monday, December 28.", "by"],
    ["Diane will confirm that the seller got the appraisal on Monday, December 28.", "by"],
    ["Diane will request the inspection report for Monday, December 28.", "by"],
    ["Diane will request a second showing for Monday, December 28 at 4 PM.", "for 4 PM"],
    ["Diane will confirm the final walkthrough for Monday, December 28 at 9 AM.", "for 9 AM"],
  ]);
});

test("A5: before a thing on a day, with or without on", () => {
  check("2027-01-10", [
    ["Diane will send the brochure before the open house Sunday, January 10 at 1 PM.", "before"],
    ["Diane will send the brochure ahead of the showing on Sunday, January 10 at 10 AM.", "before"],
    ["Diane will send the brochure before the business meeting on Sunday, January 10 at 10 AM.", "before"],
    ["Diane will send the brochure before the start of the open house on Sunday, January 10 at 10 AM.", "before"],
    ["Diane will send the brochure before the night closing on Sunday, January 10 at 6 PM.", "before"],
    ["Diane will send the brochure before the open house this Sunday, January 10.", "before"],
    // A time of that day is the deadline that day.
    ["Diane will send the brochure before lunch on Sunday, January 10.", "by"],
    ["Diane will send the brochure before the end of the day on Sunday, January 10.", "by"],
    ["Diane will send the brochure before close of business Sunday, January 10.", "by"],
    // A second piece of work ends what it comes before.
    ["Diane will send the brochure before the weekend and call Connie on Sunday, January 10.", "by"],
  ]);
});

test("N6: a showing or an inspection with a word or two in front is still arranged", () => {
  check("2026-12-28", [
    ["Diane will request two showings for Monday, December 28 at 3 PM.", "for 3 PM"],
    ["Diane will request an evening showing for Monday, December 28 at 6 PM.", "for 6 PM"],
    ["Diane will confirm the home inspection for Monday, December 28 at 9 AM.", "for 9 AM"],
    ["Diane will confirm the listing appointment for Monday, December 28 at 4 PM.", "for 4 PM"],
    ["Diane will confirm Connie's inspection for Monday, December 28 at 4 PM.", "for 4 PM"],
    ["Diane will confirm the pre-listing inspection for Monday, December 28 at 1 PM.", "for 1 PM"],
    ["Diane will confirm the photo shoot for Monday, December 28 at 1 PM.", "for 1 PM"],
    ["Diane will confirm all three showings for Monday, December 28 at 1 PM.", "for 1 PM"],
    ["Diane will request a showing of 14 Elm St for Monday, December 28 at 2 PM.", "for 2 PM"],
  ]);
});

test("N7, N8 and M4: only a deadline has an hour", () => {
  check("2026-12-28", [
    ["Diane will send the list by 5 PM on Monday, December 28 after the inspection.", "by 5 PM"],
    ["Diane will send the list after the inspection by Monday, December 28 at 5 PM.", "by 5 PM"],
    ["When she is back, Diane will send the list by noon Monday, December 28.", "by noon"],
    // Her own work at an hour, and what somebody else does at one: no sentence tells them apart for certain.
    ["Diane will call Connie about the offer on Monday, December 28 at 3 PM.", "by"],
    ["When she is back, Diane will call Connie at 3 PM on Monday, December 28.", "by"],
    ["Diane will remind Connie that the appraiser will come on Monday, December 28 at 2 PM.", "by"],
    ["Diane will tell Connie the movers will arrive on Monday, December 28 at 8 AM.", "by"],
    ["Diane will ask Connie if she will be home on Monday, December 28 at 9 AM.", "by"],
    ["Diane will text Connie that the stager will be there at 9 AM on Monday, December 28.", "by"],
    ["Diane will have the house cleaned for the photographer on Monday, December 28 at 9 AM.", "by"],
    ["Diane will remind Connie that the appraisal is on Monday, December 28 at 2 PM.", "by"],
    ["Diane will let Connie know the inspection is on Monday, December 28 at 9 AM.", "by"],
    ["Diane will send Connie the confirmation for the showing on Monday, December 28 at 11 AM.", "by"],
    ["Diane will bring a CMA to the listing appointment on Monday, December 28 at 4 PM.", "by"],
  ]);
});

test("M5 and M6: things made for an event are plain work, and before they close is before", () => {
  check("2026-12-28", [
    ["Diane will put together the open house packet for Monday, December 28.", "by"],
    ["Diane will put together a showing schedule for Monday, December 28.", "by"],
    ["Diane will request HOA meeting minutes on Monday, December 28.", "by"],
    ["Diane will make a photo shoot checklist for Monday, December 28.", "by"],
    ["Diane will make sure the showing goes ahead on Monday, December 28 at 2 PM.", "by"],
    ["Diane will make the open house flyers for Monday, December 28.", "by"],
    ["Diane will make the meeting agenda for Monday, December 28.", "by"],
    ["Diane will confirm the inspection repairs on Monday, December 28.", "by"],
    ["Diane will request the inspection invoice for Monday, December 28.", "by"],
    ["Diane will confirm the open house hours on Monday, December 28.", "by"],
    ["Diane will put the walkthrough video online on Monday, December 28.", "by"],
    ["Diane will clean the house before the showing for the Parkers on Monday, December 28 at 3 PM.", "before"],
  ]);
  check("2027-01-15", [
    ["Diane will send the walk-through checklist before they close on Friday, January 15.", "before"],
    ["Diane will send the walk-through checklist before we close on Friday, January 15.", "before"],
    ["Diane will have it cleaned before the open house for brokers on Friday, January 15 at noon.", "before"],
    ["Diane will send it before close on Friday, January 15.", "by"],
  ]);
});

test("N9: the end of the day is a time of that day, and for or by end the thing the work comes before", () => {
  check("2026-12-28", [
    ["Diane will send it before EOD Monday, December 28.", "by"],
    ["Diane will send it before COB Monday, December 28.", "by"],
    ["Diane will send it before the end of business Monday, December 28.", "by"],
    ["Diane will send it before close on Monday, December 28.", "by"],
    ["Diane will send it before the morning of Monday, December 28.", "by"],
    ["Diane will book the photographer before the open house for Monday, December 28 at 10 AM.", "for 10 AM"],
    ["Diane will send the comps she pulled before for Monday, December 28.", "by"],
    ["Diane will send it before the closing on Monday, December 28.", "before"],
  ]);
});

test("the fourth check: an hour only for a deadline of this work, and the plain word for a plain deadline", () => {
  check("2026-12-28", [
    // N4: no deadline of this work.
    ["Diane will hold the open house from 1 PM until 4 PM on Monday, December 28.", "by"],
    ["Diane will host the open house until 4 PM on Monday, December 28.", "by"],
    ["Diane will be at the house until noon on Monday, December 28.", "by"],
    ["Diane will leave the lockbox on until Monday, December 28 at 5 PM.", "by"],
    ["Diane will call Connie, but not before 5 PM on Monday, December 28.", "by"],
    ["Diane will send the list by 9 AM, not by 5 PM on Monday, December 28.", "by"],
    ["Diane will remind Connie that offers are due by 5 PM on Monday, December 28.", "by"],
    ["Diane will tell Connie the lender needs the pay stubs by Monday, December 28 at 3 PM.", "by"],
    ["Diane will remind Connie to sign the disclosures by Monday, December 28 at 5 PM.", "by"],
    ["Diane will ask for an extension until Monday, December 28 at 5 PM.", "by"],
    ["Diane will review the offer that is good until Monday, December 28 at 5 PM.", "by"],
    ["Diane will drop by 14 Elm St after the inspection at 3 PM on Monday, December 28.", "by"],
    // The fifth check, P9: what she passes on is somebody else's hour.
    ["Diane will tell Connie the offer expires by 5 PM on Monday, December 28.", "by"],
    ["Diane will let Connie know the lender decides by Monday, December 28 at 5 PM.", "by"],
    ["Diane will tell Connie Tom will answer by 5 PM on Monday, December 28.", "by"],
    ["Diane will wait for the seller's answer by 5 PM on Monday, December 28.", "by"],
    ["Diane will expect the counter by 5 PM on Monday, December 28.", "by"],
    ["Diane will present the offer Connie signed by Monday, December 28 at 5 PM.", "by"],
    // Q7 of the sixth check: she checks that somebody else is there by an hour.
    ["Diane will confirm the movers arrive by 8 AM on Monday, December 28.", "by"],
    ["Diane will confirm the closing funds arrive by 2 PM on Monday, December 28.", "by"],
    ["Diane will check the inspector arrives by 9 AM on Monday, December 28.", "by"],
    ["Diane will text Connie the inspector gets there by 9 AM on Monday, December 28.", "by"],
    ["Diane will email Connie the offer expires by 5 PM on Monday, December 28.", "by"],
    ["Diane will watch for the counter by 5 PM on Monday, December 28.", "by"],
    ["Diane will look for the seller's answer by 5 PM on Monday, December 28.", "by"],
    ["Diane will text Connie the cleaners start by 8 AM on Monday, December 28.", "by"],
    ["Diane will text Connie the photographer leaves by noon on Monday, December 28.", "by"],
    ["Diane will email Connie the movers finish by 3 PM on Monday, December 28.", "by"],
    ["Diane will call Connie about the offer expiring by 5 PM on Monday, December 28.", "by"],
    // The deadline of this work keeps its hour.
    ["Diane will send the list to Connie by 5 PM on Monday, December 28.", "by 5 PM"],
    ["Diane will send the list to the lender by Monday, December 28 at 5 PM.", "by 5 PM"],
    ["Diane will get back to her by noon on Monday, December 28.", "by noon"],
    // N5: a time of that day is a plain deadline.
    ["Diane will send it before the office closes on Monday, December 28.", "by"],
    ["Diane will send it before the bank closes on Monday, December 28.", "by"],
    ["Diane will send it before the county closes on Monday, December 28.", "by"],
    ["Diane will send it before lunchtime on Monday, December 28.", "by"],
    ["Diane will send it before midday on Monday, December 28.", "by"],
    ["Diane will send it before five on Monday, December 28.", "by"],
    ["Diane will send it before the workday ends on Monday, December 28.", "by"],
    ["Diane will send it before the day is over on Monday, December 28.", "by"],
    ["Diane will send it before the two showings on Monday, December 28.", "before"],
    // N5: work she does that day is no appointment.
    ["Diane will put the open house on Facebook on Monday, December 28.", "by"],
    ["Diane will put the open house on Zillow for Monday, December 28.", "by"],
    ["Diane will make the showing, inspection and appraisal checklist for Monday, December 28.", "by"],
    ["Diane will put the open house, with address, in the newsletter on Monday, December 28.", "by"],
    ["Diane will put the inspection on hold for Monday, December 28.", "by"],
    ["Diane will put a virtual walkthrough on the site on Monday, December 28.", "by"],
    // And what is arranged for a day still is.
    ["Diane will request a showing of 14 Elm St for Monday, December 28 at 2 PM.", "for 2 PM"],
    ["Diane will confirm the home inspection for Monday, December 28 at 9 AM.", "for 9 AM"],
    ["Diane will make an appointment with the lender for Monday, December 28 at 3 PM.", "for 3 PM"],
    ["Diane will put the open house on the calendar for Monday, December 28.", "for"],
  ]);
});

test("agreeing to meet, to show or to visit is an appointment and no promise of work", () => {
  for (const yes of [
    "Barbara will meet Carl and Joan at the rambler on 104th Ave NE on Saturday, December 26 at 11 AM.",
    "Barbara will meet Denise at the Market St condo on Tuesday, December 29 at 4 PM.",
    "Joyce will show Dale the condo on Market St at 4 PM on Tuesday, December 29.",
    "Marian will show Camille 2207 Alder Ct on Monday, December 21 at 2 PM.",
    "Barbara will meet Carl and Joan and tour the house.",
    "Barbara will meet Carl to go over the offer.",
    "Barbara and Denise will visit the townhouse on Slater Ave.",
    "Morgan will be at the open house.",
    // rv-3: the appointment comes first.
    "Tour of the Pier Road townhouse on Saturday, January 2 at 10 AM, which Ina Frost agreed to.",
    "Second showing of the Wolcott bungalow for Sunday, December 27 at 2 PM.",
    "Walk through at 14 Elm St on Monday, December 28 at 9 AM.",
    "Open house on Sunday, December 27 at 1 PM.",
    "Home inspection is set for Monday, December 28 at 9 AM.",
    "Meeting with Ina about the offer on Saturday, December 26 at noon.",
    "Tour of three homes on Saturday, December 26, still at 10 AM, which Ina promised.",
    "Home inspection is set for Monday, December 28 at 9 AM, which Dale needs to attend.",
  ]) assert.ok(attends(yes), yes);
  // Other work in the sentence, or another sense of the word: it stays a promise with its ticket.
  for (const no of [
    "Barbara will meet Carl with the comps on Saturday.",
    "Barbara will meet Carl and send him the list.",
    "Barbara will meet Carl at the house. She will send the address first.",
    "Barbara will show Dale the numbers.",
    "Barbara will show Dale how the house compares.",
    "Barbara will see if the house is open.",
    "Barbara will meet the deadline.",
    "Barbara will visit the county website.",
    "Barbara will set up a showing of the condo.",
    "Barbara will bring the disclosures and meet Joan.",
    "Barbara will tell Carl that the stager will be there.",
    "Barbara asked for the tax record.",
    // rs-7: she will have or bring something, and a price is nobody to meet.
    "Barbara will meet Dale Saturday, and she'll have the numbers.",
    "Barbara will meet Dale Saturday and she will bring the keys.",
    "Barbara will meet Dale with the numbers on Saturday.",
    "Barbara will meet Dale's price.",
    "Barbara will meet Dale's asking price.",
    "Barbara will meet the seller's price.",
    // rv-3: an appointment with work in it, one that is still to be made, and a thing named after one.
    "Tour of the Pier Road townhouse on Saturday, January 2 at 10 AM, and Hal will send Ina the address.",
    "Showing of the Pier Road townhouse, which Hal will book for Saturday, January 2.",
    "Meeting with Ina on Saturday, January 2, with the comps.",
    "Inspection report for 14 Elm St by Friday, January 1.",
    "Tour schedule for Saturday, January 2.",
    // anew A2: the work hangs on the appointment, and sales are nothing to visit.
    "Tour of the Pier Road townhouse on Saturday, for which Hal promised the disclosures by Friday.",
    "Tour of the condo on Saturday, Hal to email the address.",
    "Open house on Sunday that Hal still has to advertise.",
    "Showing of the condo on Saturday, once Hal gets the lockbox code.",
    "Barbara will show Dale the sales near his house.",
  ]) assert.equal(attends(no), false, no);
  check("2026-12-26", [
    ["Barbara will meet Carl and Joan at the rambler on 104th Ave NE on Saturday, December 26 at 11 AM.", "for 11 AM"],
    ["Barbara will meet Carl and Joan at the rambler at 11 AM on Saturday, December 26.", "for 11 AM"],
    ["Barbara will meet Carl by noon on Saturday, December 26.", "by noon"],
  ]);
});

test("ub2s-1: somebody who comes by keeps an appointment, and an errand stays work", () => {
  for (const visit of [
    "Donna will come by the house on Tuesday, December 29 at 4 PM to go over the seller disclosures with Raymond and Carol.",
    "Donna will come by the house at 4 PM on Tuesday, December 29, to go over the seller disclosures.",
    "Donna will stop by the house on Tuesday, December 29.",
    "Donna will drop by Raymond's on Tuesday at noon.",
    "Donna will swing by Raymond's office tomorrow to talk about the price.",
    "Donna will come by on Tuesday, December 29 at 4 PM.",
    "Donna will come over to the house on Tuesday to meet Raymond and Carol.",
    "Donna will come over.",
    "Donna will stop in on Friday for a quick chat.",
    "Pat will come to 418 Quillfeather Lane on Tuesday, December 29 at 4 PM.",
    "Pat will come to 418 Quillfeather Lane Tuesday with her husband.",
    "Pat will come to 418 Quillfeather Lane on Wednesday, December 30 at 2 PM to sign the listing agreement with Harold and Linda, who will both be home.",
    "Pat will come by at 10 for the walk-through on Wednesday, December 30, which Dale wants to attend.",
    "Pat will go by the open house on Sunday.",
    "Pat will come to the inspection on Tuesday, December 29.",
    "Donna will come by the house on Tuesday, December 29 at 4 PM to review the seller disclosures with Orla.",
    "Donna will come by the house on Tuesday, December 29, to review the seller disclosures.",
    "Donna will come by the house on Tuesday to explain the seller disclosures.",
    "Donna will come by the house on Tuesday to check on Marlene.",
    "Donna will stop by the house on Tuesday to say hello.",
    "Donna will come by Orla and Finn's house on Tuesday, December 29 at 4 PM.",
    "Donna will come by Orla Dunn and Finn's on Tuesday.",
    "Donna will come by the house on Tuesday for the listing appointment.",
    "Donna will come out on Tuesday to see the house.",
    "Donna will be by the house on Tuesday.",
    "Donna will come by the house later this week.",
    "Donna will come by first thing on Tuesday.",
    "Donna will come by early Tuesday morning.",
    "Donna will come by the house December 29 at 4 PM.",
    "Ruth will come by for a walk-through of 14 Cedar Lane on a day still to be picked.",
  ]) assert.ok(attends(visit), visit);
  // Each of these was work before.
  for (const work of [
    "Donna will stop by the title company to drop off the check on Tuesday, December 29.",
    "Donna will stop by the title company on Tuesday, December 29.",
    "Donna will stop by the property management company on Tuesday.",
    "Donna will come by the house to drop off the check.",
    "Donna will come by the house on Tuesday to pick up the keys.",
    "Donna will come by on Tuesday to take photos.",
    "Donna will come by the house on Tuesday and pick up the keys.",
    "Donna will come by the house on Tuesday and leave the sign.",
    "Donna will come by the house on Tuesday with the check.",
    "Donna will come by the house on Tuesday with Raymond's check.",
    "Donna will come by the house on Tuesday with the disclosures.",
    "Donna will come by the house on Tuesday, and will send the disclosures before.",
    "Donna will come by the house on Tuesday. She will prepare the disclosures.",
    "Donna will come by the house for the signed papers.",
    "Donna will come by the house so she can measure the rooms.",
    "Donna will stop by with the keys.",
    "Donna will come by, bringing the flyers.",
    "Donna will go over the seller disclosures with Raymond on Tuesday.",
    "Donna will go over the house plans with Raymond.",
    "Donna will go to the county office on Tuesday.",
    "Donna will come to an agreement with the seller by Tuesday.",
    "Donna will come by the numbers she needs.",
    "Donna will drop off the disclosures at the house on Tuesday.",
    "Donna will go through the listing photos.",
    "Donna will stop by the house on Tuesday, December 29, dropping off the disclosures.",
    "Donna will stop by the house on Tuesday, picking up the keys.",
    "Donna will stop by the house on Tuesday & drop off the check.",
    "Donna will come by the house on Tuesday to review the disclosures and send the lender a copy.",
    "Donna will come by the house on Tuesday to review the comps she will pull.",
    "Donna will come by Orla and pick up the house keys.",
    "Donna will come by Orla and Finn's house to drop off the check.",
    "Donna will come by Orla and Finn's house on Tuesday with the check.",
    "Donna will come out with a new price on Tuesday.",
    "Donna will come by later with the flyers.",
    "Donna will come by December 29 to pick up the keys.",
    "Donna will be by the phone on Tuesday.",
    "Donna will come by the house on Tuesday to look up the meter number.",
  ]) assert.equal(attends(work), false, work);
  // It opens no work, and what its day is stays as it was.
  check("2026-12-28", [["Diane will drop by 14 Elm St after the inspection at 3 PM on Monday, December 28.", "by"]]);
});

test("the hour of a deadline stands behind a word on which things she sends", () => {
  check("2026-12-25", [
    ["Barbara will email Dale four homes that fit by noon on Friday, December 25.", "by noon"],
    ["Barbara will email Dale and Connie four homes that fit their needs by noon on Friday, December 25.", "by noon"],
    ["Barbara will email Dale four homes that match by Friday, December 25 at noon.", "by noon"],
    ["Barbara will email Dale four homes by noon on Friday, December 25.", "by noon"],
    ["Barbara will tell Dale that he leaves by noon on Friday, December 25.", "by"],
    ["Barbara will email Dale that they must sign by noon on Friday, December 25.", "by"],
  ]);
});

test("rv-3: the note that begins with the tour is for that day and hour", () => {
  check("2027-01-02", [["Tour of the Pier Road townhouse on Saturday, January 2 at 10 AM, which Ina Frost agreed to.", "for 10 AM"]]);
});

test("rs2-9: an appointment she has to prepare something for is work", () => {
  for (const work of [
    "Ina will meet Hal on Saturday, January 9 with three homes picked out.",
    "Ina will meet Hal on Saturday, January 9 with the pre-approval letter ready.",
    "Ina will be at the open house on Saturday, January 9 with new photos.",
    "Ina will show Hal a listing plan on Saturday, January 9.",
    "Ina will attend to the repair list by Saturday, January 9.",
    "Open house on Saturday, January 9, for which Ina prepares flyers.",
  ]) assert.ok(!attends(work), work);
  for (const plain of [
    "Ina will meet with Hal about the letter on Saturday, January 9.",
    "Ina will attend the open house on Saturday, January 9.",
    "Ina will tour three homes with Hal on Saturday, January 9.",
    "Ina will show Hal the listing on Pine St on Saturday, January 9.",
    "Ina will meet Hal and his wife at the condo on Saturday, January 9 with their agent.",
    "Ina will meet the photographer at the house on Saturday, January 9.",
  ]) assert.ok(attends(plain), plain);
});
