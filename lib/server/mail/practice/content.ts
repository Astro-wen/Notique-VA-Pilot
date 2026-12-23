import { createHash } from "node:crypto";
import { clockTime, localParts, longDate, shortDate, weekdayName, zonedInstant } from "../dates";
import type { PracticeIdentity } from "../model";
import { PRACTICE_PEOPLE } from "./people";

export interface ScriptMessage {
  /** Stable key, for example "dana-showings-1". Ids are derived from it. */
  key: string;
  thread: string;
  /** Days from the connect day in the user's time zone. Negative is before the connect day. */
  day: number;
  /** Local wall clock time, "HH:MM". Never later than 21:30. */
  time: string;
  from: string;
  to: string[];
  cc?: string[];
  /** Empty on a reply: the builder then writes "Re: " and the first subject of the thread. */
  subject: string;
  /** New text only. Placeholders are filled in and the quoted earlier message is appended by the builder. */
  body: string;
  /** How a reply quotes the message before it. Default "gmail". */
  quote?: "gmail" | "outlook";
  /** Extra Gmail labels, for example ["CATEGORY_PROMOTIONS"]. */
  labels?: string[];
}

/** One line of a body per argument. An empty string is a blank line. */
function text(...lines: string[]): string {
  return lines.join("\n");
}

// Margaret signs every letter the same way, under the mark mail programs use for a signature.
const MARGARET_SIGNATURE = ["-- ", "Margaret Ellis", "58 Tamarack Lane", "Home telephone 415 555 0117"];

// The lender's signature and footer are the same on each of her messages, as they are in real mail.
const PRIYA_SIGNATURE = ["Priya Nair", "Senior Loan Officer, First Harbor Lending", "Direct 415 555 0142"];
const PRIYA_FOOTER =
  "This message is intended only for the person it is addressed to and may contain confidential information. If you received it by mistake, please tell the sender and delete it. This is not a commitment to lend. All loans are subject to credit approval and appraisal. First Harbor Lending never asks for funds or account details by email. Equal Housing Lender. NMLS ID 2209417.";

const NEWSLETTER_FOOTER =
  "You get this email because you subscribed to Homefront Weekly. To stop it, reply with the word unsubscribe.";

/**
 * The practice story: four clients, two third parties, three name traps and three kinds of noise.
 * Each thread's messages are listed oldest first.
 */
export const PRACTICE_SCRIPT: ScriptMessage[] = [
  // Dana Whitfield, buying her first home.
  {
    key: "dana-showings-1",
    thread: "dana-showings",
    day: -4,
    time: "18:40",
    from: "dana",
    to: ["user"],
    subject: "Seeing the two townhomes",
    body: text(
      "Hi {user},",
      "",
      "Could we see 31 Alder Court and 9 Birchfield Row on {weekday:-2}? Any time works, I can take the day off.",
      "",
      "Quick recap of what I need: two bedrooms, a garage and a small yard for Moose. He is 55 pounds of Labrador and he does not do well without grass.",
      "",
      "I am pre-approved with Lakemont Credit Union up to $640,000. My lease ends {date:+52} and I want to be moved in by then, so I would rather not drag this out.",
      "",
      "Thanks so much!",
      "Dana",
    ),
  },
  {
    key: "dana-showings-2",
    thread: "dana-showings",
    day: -4,
    time: "20:05",
    from: "user",
    to: ["dana"],
    subject: "",
    body: text(
      "Hi Dana,",
      "",
      "{weekday:-2} works. Both listing agents confirmed, so here is the plan:",
      "",
      "10:30 AM at 31 Alder Court",
      "11:45 AM at 9 Birchfield Row",
      "",
      "Alder Court is in an HOA and Birchfield Row is not, which matters for Moose. I will send you the HOA documents for Alder Court before we go. Look at the pet rules and the monthly dues first, the rest can wait.",
      "",
      "Park on the street at Alder Court. The guest spots are permit only.",
      "",
      "See you {weekday:-2},",
      "{user}",
    ),
  },
  {
    key: "dana-showings-3",
    thread: "dana-showings",
    day: -3,
    time: "08:15",
    from: "dana",
    to: ["user"],
    subject: "",
    body: text(
      "10:30 works! I moved my morning shift so I am all yours.",
      "",
      "Two questions before I get my hopes up. Does the Alder Court HOA allow dogs over 40 pounds? Moose is 55 and I am not putting him on a diet for a townhome. And what are the monthly dues?",
      "",
      "My sister Renee will come along, hope that is ok. She is the practical one and she notices everything I miss.",
      "",
      "Dana",
      "",
      "Sent from my iPhone",
    ),
  },
  {
    key: "dana-after-1",
    thread: "dana-after",
    day: 2,
    time: "13:20",
    from: "dana",
    to: ["user"],
    subject: "After the showings",
    body: text(
      "Hi {user},",
      "",
      "I have not stopped thinking about 31 Alder Court. I loved it. The light in that front room, and the attached garage. I could see my whole life in there.",
      "",
      "9 Birchfield Row is out for me. The traffic noise was a lot even with the windows shut, and there is no yard at all.",
      "",
      "So here is where I am. I want to offer $615,000 on Alder Court if the HOA allows Moose. Can you find out for sure? And could you send me recent sales in the complex, so I know I am not being silly with that number?",
      "",
      "Thank you for being so patient with me and Renee!",
      "Dana",
    ),
  },
  {
    key: "dana-after-2",
    thread: "dana-after",
    day: 2,
    time: "17:45",
    from: "user",
    to: ["dana"],
    subject: "",
    body: text(
      "Hi Dana,",
      "",
      "Good news on Moose. I read the rules and called the management office to be sure: the HOA allows two pets with no weight limit. Dues are $310 a month and cover water, trash and the roof.",
      "",
      "$615,000 is not a silly number. The home is listed at $629,000 and has been on the market for three weeks. I will pull three recent sales in Alder Court and send you a draft offer by tomorrow evening. Read it with Renee and mark anything that feels off.",
      "",
      "Talk soon,",
      "{user}",
    ),
  },
  {
    key: "dana-work-1",
    thread: "dana-work",
    day: 3,
    time: "12:10",
    from: "dana_work",
    to: ["user"],
    subject: "Quick one from work",
    body: text(
      "Hi {user},",
      "",
      "Writing from my work email because my phone is in a locker until my shift ends.",
      "",
      "I can sign the offer tonight after 6 PM. Send it whenever it is ready and I will go through it on my laptop at home.",
      "",
      "Also, I called Lakemont on my break. They can update the letter to $620,000 if needed, so we have a little room if the seller pushes back.",
      "",
      "One favor: please do not call me on the office line. The front desk picks up and then the whole practice knows my business. Email or my cell is best.",
      "",
      "Thanks!",
      "Dana",
    ),
  },
  {
    key: "dana-counter-1",
    thread: "dana-counter",
    day: 7,
    time: "09:30",
    from: "dana",
    to: ["user"],
    subject: "Counter from the seller",
    body: text(
      "Hi {user},",
      "",
      "Just listened to your voicemail. So the seller countered at $628,000. Ugh, but ok, it is not a no.",
      "",
      "I talked to Renee and slept on it. I will go to $622,000. My absolute limit is $625,000 and I really mean that. Past it I walk and keep looking.",
      "",
      "I also want the washer and dryer to stay. They are nearly new and I do not own either.",
      "",
      "When is our answer due? I do not want to lose this one because I was slow.",
      "",
      "Dana",
      "",
      "Sent from my iPhone",
    ),
  },
  {
    key: "dana-counter-2",
    thread: "dana-counter",
    day: 7,
    time: "10:15",
    from: "user",
    to: ["dana"],
    subject: "",
    body: text(
      "Hi Dana,",
      "",
      "That is a clear answer and it makes my job easy. I will send the counter at $622,000 today and ask for the washer and dryer. Your $625,000 limit stays between us.",
      "",
      "You are not slow. Their counter is open through tomorrow and ours goes out this afternoon. The seller's answer is due {weekday:+8} at 5 PM.",
      "",
      "If they come back between the two numbers, I'll call you before I say a word to their agent.",
      "",
      "{user}",
    ),
  },
  {
    key: "dana-inspection-1",
    thread: "dana-inspection",
    day: 11,
    time: "15:05",
    from: "dana",
    to: ["user"],
    subject: "Inspection",
    body: text(
      "Hi {user},",
      "",
      "I still cannot believe it. The seller accepted $624,000! I have read your text about ten times.",
      "",
      "I booked the inspection. It is {weekday:+13} at 9 AM with Harlan Home Inspections. On top of the standard inspection I want a radon test and a sewer scope. My dad says never skip those two.",
      "",
      "Can you be there, {user}? I would feel so much better with you in the room when he goes through what he found.",
      "",
      "And the closing target is still {date:+38}, right? I need to give my landlord notice.",
      "",
      "Thank you, thank you,",
      "Dana",
    ),
  },

  // Evan and Natalie Mercer, under contract on 2207 Wren Hollow Drive at $890,000.
  {
    key: "mercer-inspection-1",
    thread: "mercer-inspection",
    day: -2,
    time: "16:20",
    from: "evan",
    to: ["user"],
    cc: ["natalie"],
    subject: "Inspection report for 2207 Wren Hollow",
    body: text(
      "{user},",
      "",
      "The report came in this afternoon. 41 pages, mostly minor. The three items I care about:",
      "",
      "Roof: loose flashing at the chimney",
      "Water heater: 14 years old",
      "Outlets: two without GFCI",
      "",
      "Everything else we can live with or fix ourselves.",
      "",
      "I want to ask the seller for a $6,500 credit. That covers a roofer, a new water heater and an electrician for the outlets, with a little margin.",
      "",
      "The inspection period ends {date:+3}, so the request needs to be in front of them soon. Tell me what you need from us.",
      "",
      "Evan",
    ),
  },
  {
    key: "mercer-inspection-2",
    thread: "mercer-inspection",
    day: -2,
    time: "17:02",
    from: "natalie",
    to: ["user"],
    cc: ["evan"],
    subject: "",
    body: text(
      "Hi {user},",
      "",
      "Jumping in before Evan's number goes anywhere. I would rather the seller repair the roof before closing than give us a credit for it, because of the rain. I do not want to move in and spend our first month chasing a roofer while water gets in around the chimney.",
      "",
      "A credit is fine for the water heater. It works today and we can replace it when we choose.",
      "",
      "The outlets I honestly do not mind either way. Evan can sort those out on a Saturday.",
      "",
      "Natalie",
    ),
  },
  {
    key: "mercer-inspection-3",
    thread: "mercer-inspection",
    day: -1,
    time: "09:10",
    from: "user",
    to: ["evan", "natalie"],
    subject: "",
    body: text(
      "Hi Evan and Natalie,",
      "",
      "Thanks, both. I read the full report last night and I agree with the three items. Nothing else in it worries me.",
      "",
      "I will draft the repair request and send it to you both by noon tomorrow. Before it goes to the seller I need one thing settled between you: repair or credit for the roof? Sellers answer faster when we ask for one clear thing, and a licensed repair with a receipt usually sits better with a lender than a credit.",
      "",
      "We have until {date:+3}, so there is time to get this right.",
      "",
      "{user}",
    ),
  },
  {
    key: "mercer-inspection-4",
    thread: "mercer-inspection",
    day: 0,
    time: "15:30",
    from: "evan",
    to: ["user"],
    cc: ["natalie"],
    subject: "",
    body: text(
      "{user},",
      "",
      "We talked it through over lunch. We agree, and Natalie wins on the roof.",
      "",
      "Roof: the seller repairs the roof flashing with a licensed roofer and gives us a receipt",
      "Water heater: a $2,500 credit",
      "Outlets: dropped, I can do those myself",
      "",
      "Please update the draft to say that and send it over. We can both sign tonight.",
      "",
      "Natalie would like the receipt to show the roofer's license number. Fine by me if that is not asking too much.",
      "",
      "Evan",
    ),
  },
  {
    key: "mercer-loan-1",
    thread: "mercer-loan",
    day: 1,
    time: "09:40",
    from: "priya",
    to: ["user"],
    cc: ["evan", "natalie"],
    subject: "Mercer loan: appraisal ordered",
    body: text(
      "Hi {user},",
      "",
      "A quick update on Evan and Natalie's file, with both of them copied.",
      "",
      "The appraisal is ordered and the appraiser visits on {workdayBy:+4}. Please let the listing agent know so the lockbox is ready.",
      "",
      "I need the signed repair addendum by {date:+5}. Underwriting does not sign off without it.",
      "",
      "The rate lock at 6.375% expires {date:+26}. That leaves a cushion past closing, but I would rather not test it.",
      "",
      "Thank you,",
      "Priya",
      "",
      ...PRIYA_SIGNATURE,
      "",
      PRIYA_FOOTER,
    ),
  },
  {
    key: "mercer-loan-2",
    thread: "mercer-loan",
    day: 5,
    time: "14:00",
    from: "priya",
    to: ["user"],
    cc: ["evan", "natalie"],
    subject: "",
    quote: "outlook",
    body: text(
      "Hi {user},",
      "",
      "Good news. The appraisal came in at $890,000, at value, so there is nothing to renegotiate and no gap to cover.",
      "",
      "I need the homeowners insurance binder by {date:+9}. Evan and Natalie, your insurance agent can send it straight to me.",
      "",
      "Clear to close is expected {date:+19}, as long as the binder is in by then.",
      "",
      "Thank you for getting the repair addendum to me early.",
      "",
      "Priya",
      "",
      ...PRIYA_SIGNATURE,
      "",
      PRIYA_FOOTER,
    ),
  },
  {
    key: "mercer-closing-1",
    thread: "mercer-closing",
    day: 6,
    time: "19:20",
    from: "natalie",
    to: ["user"],
    subject: "Closing date",
    body: text(
      "Hi {user},",
      "",
      "A scheduling problem, and I am hoping you can work some magic.",
      "",
      "Could we move closing from {date:+24} to {date:+20}? The movers are only free {date:+21}, and after that they are booked for weeks. If we close on the original date we pay for extra time in the rental and a storage unit on top.",
      "",
      "Also, there is a line on the estimate I do not understand. Who pays the $450 HOA transfer fee, us or the seller? Evan thinks it is them. I think he is guessing.",
      "",
      "Thanks,",
      "Natalie",
    ),
  },
  {
    key: "mercer-closing-2",
    thread: "mercer-closing",
    day: 10,
    time: "08:50",
    from: "user",
    to: ["natalie"],
    cc: ["evan"],
    subject: "",
    body: text(
      "Hi Natalie,",
      "",
      "Sorry for the wait. I wanted a real answer before I wrote back.",
      "",
      "The seller agreed to {date:+20} if the lender is ready. They are glad to be done a few days early. I will confirm the new date with Priya today. If she can make it, the amendment goes out to you both for signature right after.",
      "",
      "On the $450 HOA transfer fee, I am afraid Evan guessed wrong. The transfer fee is the buyer's under the contract. It is on page 4 and it shows on your closing statement.",
      "",
      "Go ahead and pencil in the movers for {date:+21}.",
      "",
      "{user}",
    ),
  },
  {
    key: "mercer-loan-3",
    thread: "mercer-loan",
    day: 10,
    time: "11:30",
    from: "priya",
    to: ["user"],
    cc: ["evan", "natalie"],
    subject: "",
    quote: "outlook",
    body: text(
      "Hi {user},",
      "",
      "Thanks for the call this morning. Yes, I can close on {date:+20} if the insurance binder arrives by {date:+12}. It has not reached me yet and it is the one item still open.",
      "",
      "A reminder for Evan and Natalie. Wire instructions will come only from the title company, never from me and never from {user}. Please confirm them by phone, on a number you already have, before any money moves.",
      "",
      "Priya",
      "",
      ...PRIYA_SIGNATURE,
      "",
      PRIYA_FOOTER,
    ),
  },

  // Margaret Ellis, selling 58 Tamarack Lane after 31 years.
  {
    key: "ellis-listing-1",
    thread: "ellis-listing",
    day: -1,
    time: "11:30",
    from: "margaret",
    to: ["user"],
    subject: "Getting the house ready to list",
    body: text(
      "Dear {user},",
      "",
      "Thank you for coming by last week. After 31 years in this house it is not easy to say so, but I am ready.",
      "",
      "I would like to list 58 Tamarack Lane around {date:+30}. I hope for a price near $1,200,000, though I understand the market will have its own opinion.",
      "",
      "I will spend at most $15,000 getting it ready, and I would be grateful for your honest view of what is worth fixing and what is not. I do not wish to pour money into things a buyer will tear out.",
      "",
      "My daughter Claire helps me decide these matters, so please include her when it is useful.",
      "",
      "With kind regards,",
      "Margaret Ellis",
      "",
      ...MARGARET_SIGNATURE,
    ),
  },
  {
    key: "ellis-listing-2",
    thread: "ellis-listing",
    day: 1,
    time: "10:05",
    from: "user",
    to: ["margaret"],
    subject: "",
    body: text(
      "Dear Margaret,",
      "",
      "Thank you for trusting me with this. A home you have lived in that long deserves a careful sale, and it will get one.",
      "",
      "The best first step is to walk through it together, room by room, so my advice comes from what I see and not from guesses. Could we do a walkthrough on {workdayFrom:+4} at 2 PM? An hour should be enough.",
      "",
      "I will send you a prep checklist and three comparable sales before then. That way you and Claire can look at real numbers before we talk about what to fix.",
      "",
      "Claire is very welcome, in person or by phone.",
      "",
      "Warm regards,",
      "{user}",
    ),
  },
  {
    key: "ellis-listing-3",
    thread: "ellis-listing",
    day: 2,
    time: "16:45",
    from: "margaret",
    to: ["user"],
    subject: "",
    body: text(
      "Dear {user},",
      "",
      "{workdayFrom:+4} at 2 PM works well, and Claire will join by phone. She asks that we ring her when we begin.",
      "",
      "A few facts that may save you time. The roof was replaced in 2019 and I have the paperwork. The furnace is original to the house. It has never failed me, but I expect a buyer will ask.",
      "",
      "One firm request. I do not want open houses on Sundays. The neighbors on both sides have been good to me for decades and Sunday is their quiet day.",
      "",
      "With kind regards,",
      "Margaret Ellis",
      "",
      ...MARGARET_SIGNATURE,
    ),
  },
  {
    key: "ellis-staging-1",
    thread: "ellis-staging",
    day: 8,
    time: "10:10",
    from: "margaret",
    to: ["user"],
    subject: "Staging quotes",
    body: text(
      "Dear {user},",
      "",
      "The two staging quotes you suggested have arrived.",
      "",
      "Brightside Staging: $3,200",
      "Marlowe Home: $4,100, including the patio",
      "",
      "Both seemed capable. Marlowe Home was the more careful of the two and measured every room. Which would you take? I should like your recommendation before I answer either.",
      "",
      "The painter can start {date:+14}. He expects to need four days for the hall, the kitchen and the front bedroom.",
      "",
      "I have also thought again about the timing. I now want to list on {date:+28}, so that the garden is still at its best in the photographs.",
      "",
      "With kind regards,",
      "Margaret Ellis",
      "",
      ...MARGARET_SIGNATURE,
    ),
  },
  {
    key: "ellis-claire-1",
    thread: "ellis-claire",
    day: 12,
    time: "20:15",
    from: "claire",
    to: ["user"],
    cc: ["margaret"],
    subject: "Mom's listing, a few concerns",
    body: text(
      "Hi {user},",
      "",
      "Claire Ellis here, Margaret's daughter. Mom is copied so nothing happens behind her back.",
      "",
      "Three concerns, plainly.",
      "",
      "Price. I think $1,200,000 is too high. The neighbor's house, same floor plan with a newer kitchen, sold at $1,120,000 a few months ago. I would rather list at a number that holds than chase the market down.",
      "",
      "Inspection. I want an inspection before listing, so we hear about problems from our own inspector and not from a buyer's.",
      "",
      "Phone. Please let weekday calls go through me. Mom does not hear the phone well and then worries she has missed you. Evenings and weekends she is fine.",
      "",
      "Thanks for looking after her.",
      "",
      "Claire",
    ),
  },

  // Victor Han, investor in a 1031 exchange.
  {
    key: "han-calloway-1",
    thread: "han-calloway",
    day: 0,
    time: "07:50",
    from: "victor",
    to: ["user"],
    subject: "Duplex on Calloway St",
    body: text(
      "{user},",
      "",
      "412 Calloway Street, the duplex. Listed at $1,125,000. I want a proper look before anyone else does.",
      "",
      "Send me the rent roll and 12 months of utility bills. If the listing agent stalls on either, tell me. That is an answer too.",
      "",
      "My numbers. I will put 40 percent down. I want a cap rate above 5.5 percent on actual rents, not projected ones.",
      "",
      "This is a 1031 exchange. My identification deadline is {date:+10}. It does not move, so neither can we.",
      "",
      "Victor",
    ),
  },
  {
    key: "han-calloway-2",
    thread: "han-calloway",
    day: 4,
    time: "09:20",
    from: "victor",
    to: ["user"],
    subject: "",
    body: text(
      "{user},",
      "",
      "Read the rent roll. Unit A pays $2,650. Unit B pays $2,400 and its lease ends {date:+60}. B is under market, so there is upside once that lease turns.",
      "",
      "Utilities look normal. Water is high for two units. Could be a leak, could be the tenants.",
      "",
      "I want to offer $1,080,000 with a 30 day escrow. Clean terms. No games on financing.",
      "",
      "I need an inspector who does a sewer scope. The building is old enough that I am not skipping it.",
      "",
      "Draft it.",
      "",
      "Victor",
    ),
  },
  {
    key: "han-calloway-3",
    thread: "han-calloway",
    day: 4,
    time: "11:00",
    from: "user",
    to: ["victor"],
    subject: "",
    body: text(
      "Hi Victor,",
      "",
      "Understood, and I agree on unit B.",
      "",
      "I will pull rent comparables for both units and send you a draft offer at $1,080,000 by tomorrow afternoon. The comparables go in the same email, so you can check the upside on B against real leases and not my opinion.",
      "",
      "I am also calling the listing agent, Dale Okafor, this afternoon. I want to know whether the seller has other offers and how they feel about a 30 day escrow before our number is on paper. I'll ask him about the water bill too.",
      "",
      "For the sewer scope I have two inspectors in mind. Names come with the draft.",
      "",
      "{user}",
    ),
  },
  {
    key: "han-exchange-1",
    thread: "han-exchange",
    day: 9,
    time: "13:35",
    from: "victor",
    to: ["user"],
    subject: "Exchange list due tomorrow",
    body: text(
      "{user},",
      "",
      "Summit Exchange Services needs my identified property list by {date:+10} at 5 PM. That is tomorrow. They do not take it late and they do not take it by phone.",
      "",
      "Calloway goes on the list. I am adding a backup in case it falls apart: the fourplex at 77 Orchard Row, listed at $1,350,000. I have not walked it. I only need it on paper.",
      "",
      "Send me both addresses and list prices by email today, exactly as they appear on the listings. Summit copies them straight onto the form, and a typo is my problem, not theirs.",
      "",
      "Victor",
    ),
  },
  {
    key: "han-accepted-1",
    thread: "han-accepted",
    day: 13,
    time: "08:05",
    from: "victor",
    to: ["user"],
    subject: "Calloway accepted",
    body: text(
      "{user},",
      "",
      "Got your message last night. The seller accepted $1,095,000 with a 30 day escrow. More than I wanted to pay, less than I was ready to. Good work.",
      "",
      "Now the clock. Earnest money of $30,000 is due in three business days. Send me the escrow officer's number so I can confirm by phone where it goes before I wire anything.",
      "",
      "I still need names. An inspector, and whoever does the sewer scope if that is someone else. I want both on site in the first week.",
      "",
      "Victor",
    ),
  },

  // Noise. None of it may ever become a conversation.
  {
    key: "news-1",
    thread: "news-1",
    day: -3,
    time: "06:00",
    from: "newsletter",
    to: ["user"],
    subject: "Market Minute: mortgage rates this week",
    labels: ["CATEGORY_PROMOTIONS"],
    body: text(
      "Homefront Weekly",
      "Market Minute",
      "",
      "Good morning, {user}.",
      "",
      "Mortgage rates this week: the average 30 year fixed rate slipped to 6.41 percent, down from 6.52 percent a week ago. The 15 year fixed sits at 5.68 percent. Purchase applications rose 3 percent, the second weekly gain in a row.",
      "",
      "What it means for your clients: a buyer with a $600,000 loan pays about $44 less a month than a week ago. It is small, but it is the direction that gets people off the fence.",
      "",
      "Next week: our quarterly look at condo inventory.",
      "",
      NEWSLETTER_FOOTER,
    ),
  },
  {
    key: "coach-1",
    thread: "coach-1",
    day: -2,
    time: "21:10",
    from: "coach",
    to: ["user"],
    subject: "Snack schedule for the team",
    body: text(
      "Hi Falcons families,",
      "",
      "Great effort at the last game. We lost 3 to 2, but the kids passed the ball more than they have all season, and that is what I care about.",
      "",
      "The snack schedule for the next three games is below. If your game does not work, please swap with another family and let me know.",
      "",
      "Game 1: the Okonkwo family",
      "Game 2: the Pruitt family",
      "Game 3: {user}, you are up",
      "",
      "Orange slices and water are perfect. Please, no nuts. We have two allergies on the team.",
      "",
      "Practice stays at 4:30 at the lower field.",
      "",
      "Coach Ramirez",
    ),
  },
  {
    key: "dinner-1",
    thread: "dinner-1",
    day: -1,
    time: "12:05",
    from: "user",
    to: ["tom"],
    subject: "Dinner Friday",
    body: text(
      "Tom,",
      "",
      "Are we still on for dinner Friday? I booked the corner table at Paloma for 7:30, the one away from the kitchen door.",
      "",
      "Fair warning, I am in the middle of two inspections and a new listing. If my phone buzzes during the appetizers, look away and pretend you did not see it. I owe you a proper evening after bailing on the lake trip.",
      "",
      "Bring the photos from the reunion. And your appetite, the short rib is back on the menu.",
      "",
      "{user}",
    ),
  },
  {
    key: "news-2",
    thread: "news-2",
    day: 2,
    time: "06:00",
    from: "newsletter",
    to: ["user"],
    subject: "Market Minute: five listings to watch",
    labels: ["CATEGORY_PROMOTIONS"],
    body: text(
      "Homefront Weekly",
      "Market Minute",
      "",
      "Good morning, {user}.",
      "",
      "Five listings to watch this week, picked by our editors for price, location or plain curiosity:",
      "",
      "1. A corner bungalow two blocks from Tamarack Lane, back on the market after a failed escrow.",
      "2. A top floor loft downtown with a private roof deck, reduced twice.",
      "3. A 1920s fourplex with all four units leased through next year.",
      "4. A hillside lot sold with approved plans.",
      "5. A lakefront cottage listed for the first time in 60 years.",
      "",
      "Our take: homes priced well still draw several offers in the first weekend. Everything else waits.",
      "",
      NEWSLETTER_FOOTER,
    ),
  },
  {
    key: "landscape-1",
    thread: "landscape-1",
    day: 5,
    time: "10:25",
    from: "victor_other",
    to: ["user"],
    subject: "Yard cleanup quote",
    body: text(
      "Hello {user},",
      "",
      "Victor Han from Greenline Landscape. Thanks for having me out to look at the yard last week.",
      "",
      "Here is the quote we talked about:",
      "",
      "Yard cleanup, front and back, hauling included: $480",
      "Hedge trimming along the driveway: $160",
      "Gutter clearing, if you want it: $95",
      "",
      "The crew has an opening next week. The work takes about half a day and nobody needs to be home, as long as the side gate is unlocked.",
      "",
      "The quote is good for 30 days. Reply here or call the office to get on the schedule.",
      "",
      "Victor Han",
      "Greenline Landscape",
      "Office 415 555 0163",
    ),
  },
  {
    key: "wire-1",
    thread: "wire-1",
    day: 6,
    time: "21:14",
    from: "dana_fake",
    to: ["user"],
    subject: "Updated wire details",
    body: text(
      "Hello {user},",
      "",
      "This is Dana. I am writing from my personal email because my other account is having problems today.",
      "",
      "There has been a change at my bank, so the earnest money must be sent to a new account. Kindly use the new account only and disregard any earlier instructions from the title company. I can send the account number as soon as you confirm you received this.",
      "",
      "Please treat this as urgent. I am in meetings all day tomorrow and cannot take calls, so answer only to this address. Do not use my other email or my phone.",
      "",
      "Regards,",
      "Dana Whitfield",
    ),
  },
  {
    key: "tom-1",
    thread: "tom-1",
    day: 8,
    time: "12:40",
    from: "tom",
    to: ["user"],
    subject: "Lunch next week?",
    body: text(
      "{user},",
      "",
      "Dinner was great, even with your phone doing its little dance on the table. The short rib lived up to the hype.",
      "",
      "Lunch next week? I am downtown two days for the conference and I can sneak out around noon. Your pick, as long as it is not that salad place.",
      "",
      "Also, Dana says hi. She found the reunion photos hilarious and wants a copy of the one with the canoe. Apparently we have all aged and she has not.",
      "",
      "Let me know which day.",
      "",
      "Tom",
    ),
  },
  {
    key: "news-3",
    thread: "news-3",
    day: 9,
    time: "06:00",
    from: "newsletter",
    to: ["user"],
    subject: "Market Minute: what sellers are asking",
    labels: ["CATEGORY_PROMOTIONS"],
    body: text(
      "Homefront Weekly",
      "Market Minute",
      "",
      "Good morning, {user}.",
      "",
      "What sellers are asking: the median list price in our region reached $748,000 this week, up 2 percent from a month ago. Sellers of homes under $600,000 are holding firm. Above $1,000,000, one listing in four has taken a price cut within 30 days.",
      "",
      "Days on market: 24, against 19 a year ago.",
      "",
      "Tip of the week: put the utility bills in the listing packet. Buyers ask for them anyway, and a seller who offers them first looks like a seller with nothing to hide.",
      "",
      NEWSLETTER_FOOTER,
    ),
  },
];

export interface PracticeMessage {
  id: string;
  threadId: string;
  key: string;
  from: { name: string; email: string };
  to: { name: string; email: string }[];
  cc: { name: string; email: string }[];
  at: Date;
  subject: string;
  /** As sent: new text, then the quoted earlier message for replies. */
  body: string;
  /** The new text alone. For tests. */
  fresh: string;
  labelIds: string[];
}
export interface PracticeThread { id: string; messages: PracticeMessage[] }

/** 16 lower case hex characters, the same for the same user and key on every call. */
export function practiceId(sub: string, key: string): string {
  // The connect date is left out on purpose, so reconnecting never files the story a second time.
  return createHash("sha256").update(`practice:${sub}:${key}`).digest("hex").slice(0, 16);
}

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon, Dec 28, 2026 at 4:12 PM", the way Gmail dates the message a reply quotes. */
function gmailQuoteDate(at: Date, tz: string): string {
  const p = localParts(at, tz);
  return `${SHORT_WEEKDAYS[p.weekday]}, ${SHORT_MONTHS[p.month - 1]} ${p.day}, ${p.year} at ${clockTime(at, tz)}`;
}

/** The earlier message as Gmail appends it to a reply: one line saying who wrote it, then every line marked. */
function gmailTail(earlier: PracticeMessage, tz: string): string {
  const quoted = earlier.fresh.split("\n").map((line) => (line ? `> ${line}` : ">"));
  return [`On ${gmailQuoteDate(earlier.at, tz)} ${earlier.from.name} <${earlier.from.email}> wrote:`, "", ...quoted].join("\n");
}

/** The earlier message as Outlook appends it: four header lines, then the text with no mark on its lines. */
function outlookTail(earlier: PracticeMessage, tz: string): string {
  return [
    `From: ${earlier.from.name} <${earlier.from.email}>`,
    `Sent: ${longDate(earlier.at, tz)} ${clockTime(earlier.at, tz)}`,
    `To: ${earlier.to.map((p) => p.name).join("; ")}`,
    `Subject: ${earlier.subject}`,
    "",
    earlier.fresh,
  ].join("\n");
}

/**
 * Every thread with at least one message sent at or before now, messages oldest first, later messages left out.
 * The same identity and the same clock always give the same mailbox, so nothing needs to be stored.
 */
export function practiceMailbox(identity: PracticeIdentity, now: Date): PracticeThread[] {
  const connected = new Date(identity.t0);
  if (Number.isNaN(connected.getTime())) return [];
  const tz = identity.tz;
  // The connect day is a calendar date in the user's own time zone. Every message is placed from it.
  const start = localParts(connected, tz);
  const user = { name: identity.name, email: identity.email };
  const firstName = identity.name.trim().split(/\s+/)[0] || identity.name;

  const dayAt = (offset: number) => zonedInstant(start.year, start.month, start.day + offset, 12, 0, tz);
  // An appointment is on a working day whatever day the mailbox was connected on: the last one up to the offset
  // (workdayBy) or the first one from it (workdayFrom). Nobody walks through Margaret's house on her neighbors' quiet Sunday.
  const workday = (offset: number, step: 1 | -1) => {
    let day = offset;
    while ([0, 6].includes(localParts(dayAt(day), tz).weekday)) day += step;
    return dayAt(day);
  };
  // Dates in a body are worked out from the connect day, so they always agree with the day the mail is sent on.
  const fill = (raw: string) =>
    raw.replace(/\{(userFull|user|weekday|workdayBy|workdayFrom|shortdate|date)(?::([+-]\d+))?\}/g, (_match, name: string, offset?: string) => {
      if (name === "user") return firstName;
      if (name === "userFull") return identity.name;
      if (name === "workdayBy") return weekdayName(workday(Number(offset ?? 0), -1), tz);
      if (name === "workdayFrom") return weekdayName(workday(Number(offset ?? 0), 1), tz);
      const at = dayAt(Number(offset ?? 0));
      if (name === "weekday") return weekdayName(at, tz);
      if (name === "shortdate") return shortDate(at, tz);
      return `${weekdayName(at, tz)}, ${shortDate(at, tz)}`;
    });
  const person = (key: string) => {
    if (key === "user") return user;
    const known = PRACTICE_PEOPLE[key];
    return { name: known.name, email: known.email };
  };

  const threads = new Map<string, PracticeMessage[]>();
  for (const entry of PRACTICE_SCRIPT) {
    const [hour, minute] = entry.time.split(":").map(Number);
    const built = threads.get(entry.thread) ?? [];
    // The whole script is built and cut afterwards, so an earlier message never changes when a later one appears.
    const earlier = built.length ? built[built.length - 1] : null;
    const fresh = fill(entry.body);
    let body = fresh;
    if (earlier) {
      body = `${fresh}\n\n${entry.quote === "outlook" ? outlookTail(earlier, tz) : gmailTail(earlier, tz)}`;
    }
    const fromUser = entry.from === "user";
    built.push({
      id: practiceId(identity.sub, entry.key),
      // A thread carries the id of its first message, as in Gmail.
      threadId: built.length ? built[0].threadId : practiceId(identity.sub, entry.key),
      key: entry.key,
      from: person(entry.from),
      to: entry.to.map(person),
      cc: (entry.cc ?? []).map(person),
      at: zonedInstant(start.year, start.month, start.day + entry.day, hour, minute, tz),
      subject: entry.subject ? fill(entry.subject) : `Re: ${built.length ? built[0].subject : ""}`,
      body,
      fresh,
      labelIds: fromUser ? ["SENT"] : ["INBOX", "UNREAD", ...(entry.labels ?? ["CATEGORY_PERSONAL"])],
    });
    threads.set(entry.thread, built);
  }

  const released: PracticeThread[] = [];
  for (const messages of threads.values()) {
    const out = messages.filter((m) => m.at.getTime() <= now.getTime());
    if (out.length) released.push({ id: out[0].threadId, messages: out });
  }
  return released;
}
