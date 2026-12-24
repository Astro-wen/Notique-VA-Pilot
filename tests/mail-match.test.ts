import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCardIndex, buildLabelBook, matchByAddress, matchByName, personNames, suggestFor } from "@/lib/server/mail/match";
import type { MailMessage, MailParty } from "@/lib/server/mail/model";

const MAILBOX = "jarvis@cole-homes.example";
const PROFILE = "jarvis.cole@notique-test.example";

const USER: MailParty = { email: MAILBOX, name: "Jarvis Cole" };
const DANA: MailParty = { email: "dana.whitfield@fernmail.example", name: "Dana Whitfield" };
const EVAN: MailParty = { email: "evan.mercer@mercer-home.example", name: "Evan Mercer" };
const NATALIE: MailParty = { email: "natalie.mercer@mercer-home.example", name: "Natalie Mercer" };
const MARGARET: MailParty = { email: "margaret.ellis@tamaracklane.example", name: "Margaret Ellis" };
const PRIYA: MailParty = { email: "priya.nair@first-harbor-lending.example", name: "Priya Nair" };
const DANA_WORK: MailParty = { email: "dwhitfield@north-bay-dental.example", name: "Dana Whitfield" };

const CARDS = [
  { id: "card-dana", client_name: "Dana Whitfield" },
  { id: "card-mercer", client_name: "Evan and Natalie Mercer" },
  { id: "card-ellis", client_name: "Margaret Ellis" },
  { id: "card-han", client_name: "Victor Han" },
];

const CONTACTS = [
  { project_id: "card-dana", value: DANA.email, person: null },
  { project_id: "card-mercer", value: EVAN.email, person: "Evan Mercer" },
  { project_id: "card-mercer", value: NATALIE.email, person: "Natalie Mercer" },
  { project_id: "card-ellis", value: MARGARET.email, person: null },
];

const index = buildCardIndex(CARDS, CONTACTS, [MAILBOX, PROFILE]);

/** A message from a client to the user, unless the parts say otherwise. */
function mail(parts: Partial<MailMessage>): MailMessage {
  return {
    id: "m1",
    threadId: "t1",
    from: DANA,
    to: [USER],
    cc: [],
    bcc: [],
    sentAt: new Date("2026-12-20T02:40:00Z"),
    labelIds: ["INBOX", "UNREAD"],
    subject: "",
    body: "",
    ...parts,
  };
}

test("personNames reads the people from a card name", () => {
  assert.deepEqual(personNames("Dana Whitfield", []), ["Dana Whitfield"]);
  assert.deepEqual(personNames("Evan and Natalie Mercer", []), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Evan & Natalie Mercer", []), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Evan&Natalie Mercer", []), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Evan AND Natalie Mercer", []), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Evan, Natalie and Ruth Mercer", []), ["Evan Mercer", "Natalie Mercer", "Ruth Mercer"]);
  assert.deepEqual(personNames("Evan Mercer / Natalie Chen", []), ["Evan Mercer", "Natalie Chen"]);
  assert.deepEqual(personNames("Evan Mercer + Natalie Chen", []), ["Evan Mercer", "Natalie Chen"]);
  assert.deepEqual(personNames("  Margaret   Anne  Ellis ", []), ["Margaret Anne Ellis"]);
});

test("personNames does not split a name that only holds the letters of and", () => {
  assert.deepEqual(personNames("Sandy Anderson", []), ["Sandy Anderson"]);
  assert.deepEqual(personNames("Andy Brand and Wanda Holland", []), ["Andy Brand", "Wanda Holland"]);
});

test("personNames gives nothing when the card names no person", () => {
  assert.deepEqual(personNames("The Mercer Family", []), []);
  assert.deepEqual(personNames("Mercer", []), []);
  assert.deepEqual(personNames("Mr. and Mrs. Mercer", []), []);
  assert.deepEqual(personNames("The Ellis Trust", []), []);
  assert.deepEqual(personNames("", []), []);
  assert.deepEqual(personNames("   ", [null, "", "  "]), []);
});

test("personNames drops a first name that stands alone", () => {
  // Nobody on the card has a family name to lend.
  assert.deepEqual(personNames("Evan and Natalie", []), []);
  assert.deepEqual(personNames("Evan Mercer and Natalie", []), ["Evan Mercer"]);
  assert.deepEqual(personNames("Dana Whitfield", ["Renee", "Mom", null]), ["Dana Whitfield"]);
});

test("personNames leaves out titles and notes in brackets", () => {
  assert.deepEqual(personNames("Dr. Dana Whitfield", []), ["Dana Whitfield"]);
  assert.deepEqual(personNames("Dana Whitfield (run test)", []), ["Dana Whitfield"]);
  assert.deepEqual(personNames("Evan and Natalie Mercer (buyers)", ["Mrs. Natalie Mercer"]), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Sean O'Neil-Reyes Jr.", []), ["Sean O'Neil-Reyes"]);
});

test("personNames adds the people named on the contacts", () => {
  assert.deepEqual(personNames("The Mercer Family", ["Evan Mercer", "Natalie Mercer"]), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Margaret Ellis", ["Claire Ellis", null, "Claire"]), ["Margaret Ellis", "Claire Ellis"]);
  assert.deepEqual(personNames("Dana Whitfield", [" Renee\nWhitfield "]), ["Dana Whitfield", "Renee Whitfield"]);
});

test("personNames removes duplicates without regard to case", () => {
  assert.deepEqual(personNames("Evan and Natalie Mercer", ["evan mercer", "NATALIE MERCER", "Natalie  Mercer", "Evan Mercer"]), ["Evan Mercer", "Natalie Mercer"]);
  assert.deepEqual(personNames("Dana Whitfield and dana whitfield", []), ["Dana Whitfield"]);
});

test("buildCardIndex maps every address and every person to a card", () => {
  assert.deepEqual([...index.byEmail], [
    [DANA.email, { projectId: "card-dana", person: null }],
    [EVAN.email, { projectId: "card-mercer", person: "Evan Mercer" }],
    [NATALIE.email, { projectId: "card-mercer", person: "Natalie Mercer" }],
    [MARGARET.email, { projectId: "card-ellis", person: null }],
  ]);
  assert.deepEqual(index.names, [
    { name: "Dana Whitfield", projectId: "card-dana" },
    { name: "Evan Mercer", projectId: "card-mercer" },
    { name: "Natalie Mercer", projectId: "card-mercer" },
    { name: "Margaret Ellis", projectId: "card-ellis" },
    { name: "Victor Han", projectId: "card-han" },
  ]);
  assert.deepEqual(index.projects.get("card-mercer"), { id: "card-mercer", clientName: "Evan and Natalie Mercer" });
  assert.equal(index.projects.size, 4);
  assert.deepEqual([...index.own].sort(), [PROFILE, MAILBOX].sort());
});

test("buildCardIndex stores addresses in lower case and cleans person names", () => {
  const built = buildCardIndex(
    [{ id: "card-dana", client_name: "The Whitfield Household" }],
    [
      { project_id: "card-dana", value: "  Dana.Whitfield@FernMail.Example ", person: "  Dana\nWhitfield " },
      { project_id: "card-dana", value: "<Renee@fernmail.example>", person: "   " },
    ],
    ["Jarvis@Cole-Homes.Example ", null],
  );
  assert.deepEqual([...built.byEmail], [
    ["dana.whitfield@fernmail.example", { projectId: "card-dana", person: "Dana Whitfield" }],
    ["renee@fernmail.example", { projectId: "card-dana", person: null }],
  ]);
  // The card name gives nobody, the contact does.
  assert.deepEqual(built.names, [{ name: "Dana Whitfield", projectId: "card-dana" }]);
  assert.deepEqual([...built.own], ["jarvis@cole-homes.example"]);
});

test("buildCardIndex leaves out what must never match", () => {
  const built = buildCardIndex(
    [{ id: "card-dana", client_name: "Dana Whitfield" }],
    [
      // The user's own addresses, should they ever get onto a card.
      { project_id: "card-dana", value: MAILBOX, person: "Jarvis Cole" },
      { project_id: "card-dana", value: "Jarvis.Cole@Notique-Test.example", person: null },
      // A contact of a card that is archived, so it is not in the list of cards.
      { project_id: "card-archived", value: "old.client@fernmail.example", person: "Old Client" },
      // Not an address.
      { project_id: "card-dana", value: "+13105550123", person: null },
      { project_id: "card-dana", value: "dana at fernmail", person: null },
      { project_id: "card-dana", value: DANA.email, person: null },
    ],
    [MAILBOX, PROFILE],
  );
  assert.deepEqual([...built.byEmail.keys()], [DANA.email]);
  assert.deepEqual(built.names, [{ name: "Dana Whitfield", projectId: "card-dana" }]);
});

test("buildCardIndex keeps an address on the first card that holds it", () => {
  const built = buildCardIndex(
    [{ id: "card-a", client_name: "Dana Whitfield" }, { id: "card-b", client_name: "Renee Whitfield" }],
    [
      { project_id: "card-a", value: DANA.email, person: null },
      { project_id: "card-b", value: DANA.email.toUpperCase(), person: "Somebody Else" },
    ],
    [],
  );
  assert.deepEqual([...built.byEmail], [[DANA.email, { projectId: "card-a", person: null }]]);
  // The contact that lost the address brings no person to the second card either.
  assert.deepEqual(built.names, [{ name: "Dana Whitfield", projectId: "card-a" }, { name: "Renee Whitfield", projectId: "card-b" }]);
});

test("matchByAddress finds the card by the sender, then by who was addressed", () => {
  assert.equal(matchByAddress(mail({ from: DANA }), index), "card-dana");
  assert.equal(matchByAddress(mail({ from: USER, to: [EVAN], labelIds: ["SENT"] }), index), "card-mercer");
  // The lender writes to the user with the clients copied.
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [USER], cc: [EVAN, NATALIE] }), index), "card-mercer");
  assert.equal(matchByAddress(mail({ from: USER, to: [PRIYA], bcc: [MARGARET], labelIds: ["SENT"] }), index), "card-ellis");
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [USER] }), index), null);
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [], cc: [], bcc: [] }), index), null);
});

test("matchByAddress matches whatever the case of the address", () => {
  const upper = buildCardIndex(CARDS, [{ project_id: "card-dana", value: "Dana.Whitfield@FernMail.Example", person: null }], [MAILBOX]);
  assert.equal(matchByAddress(mail({ from: DANA }), upper), "card-dana");
  assert.equal(matchByAddress(mail({ from: { email: "DANA.WHITFIELD@FERNMAIL.EXAMPLE", name: "" } }), index), "card-dana");
  assert.equal(matchByAddress(mail({ from: PRIYA, cc: [{ email: " Evan.Mercer@Mercer-Home.example ", name: "" }] }), index), "card-mercer");
});

test("matchByAddress matches the exact address only", () => {
  for (const email of ["danawhitfield@fernmail.example", "dana.whitfield+home@fernmail.example", "dana.whitfield@mail.fernmail.example", "whitfield@fernmail.example", "dana.whitfield@fernmail.example.evil.example"]) {
    assert.equal(matchByAddress(mail({ from: { email, name: "Dana Whitfield" }, to: [USER] }), index), null, email);
  }
});

test("matchByAddress never matches an address of the user", () => {
  // Even when the address sits in the contacts handed to buildCardIndex.
  const poisoned = buildCardIndex(CARDS, [...CONTACTS, { project_id: "card-han", value: MAILBOX, person: null }, { project_id: "card-han", value: PROFILE, person: null }], [MAILBOX, PROFILE]);
  assert.equal(poisoned.byEmail.has(MAILBOX), false);
  assert.equal(poisoned.byEmail.has(PROFILE), false);
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [USER] }), poisoned), null);
  assert.equal(matchByAddress(mail({ from: USER, to: [{ email: "tom.becker@beckerfamily.example", name: "Tom Becker" }], labelIds: ["SENT"] }), poisoned), null);
  assert.equal(matchByAddress(mail({ from: { email: PROFILE, name: "Jarvis Cole" }, to: [USER] }), poisoned), null);

  // And even when an index was put together by hand with the address in it.
  const byHand = { ...index, byEmail: new Map([...index.byEmail, [MAILBOX, { projectId: "card-han", person: null }]]) };
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [USER] }), byHand), null);
  assert.equal(matchByAddress(mail({ from: USER, to: [DANA], labelIds: ["SENT"] }), byHand), "card-dana");
});

test("matchByAddress is not moved by a display name", () => {
  assert.equal(matchByAddress(mail({ from: DANA_WORK, to: [USER] }), index), null);
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [USER], cc: [{ email: "someone@quickmail-online.example", name: "Evan Mercer" }] }), index), null);
});

test("matchByAddress files mail between two clients on the sender's card", () => {
  assert.equal(matchByAddress(mail({ from: MARGARET, to: [USER, DANA] }), index), "card-ellis");
  assert.equal(matchByAddress(mail({ from: DANA, to: [MARGARET], cc: [EVAN] }), index), "card-dana");
  // From nobody we know: the first client addressed, and To comes before Cc.
  assert.equal(matchByAddress(mail({ from: PRIYA, to: [USER, MARGARET], cc: [DANA] }), index), "card-ellis");
  assert.equal(matchByAddress(mail({ from: USER, to: [PRIYA], cc: [EVAN], bcc: [DANA], labelIds: ["SENT"] }), index), "card-mercer");
});

test("matchByName finds a person in the forms mail programs write a name", () => {
  for (const name of ["Dana Whitfield", "Whitfield, Dana", "Dana M. Whitfield", "DANA WHITFIELD", "dana whitfield", "Dana  Whitfield (Fernmail)", "\"Dana Whitfield\"", "Dana_Whitfield", "Dana Whitfield via DocuSign"]) {
    assert.deepEqual(matchByName(name, index), ["card-dana"], name);
  }
  assert.deepEqual(matchByName("Natalie Mercer", index), ["card-mercer"]);
  assert.deepEqual(matchByName("Victor Han", index), ["card-han"]);
});

test("matchByName needs every word of the person", () => {
  for (const name of ["Dana White", "Dana", "Whitfield", "D. Whitfield", "Danae Whitfield", "Dana Whitfields", "DanaWhitfield", "Priya Nair", "", "   ", "12345"]) {
    assert.deepEqual(matchByName(name, index), [], name);
  }
});

test("matchByName never matches on a single word or on nothing", () => {
  // An index put together by hand. A first name alone is too weak, and an empty name must not match everybody.
  const weak = { ...index, names: [{ name: "Dana", projectId: "card-dana" }, { name: "", projectId: "card-han" }, { name: "2207 !", projectId: "card-mercer" }] };
  assert.deepEqual(matchByName("Dana Whitfield", weak), []);
  assert.deepEqual(matchByName("Priya Nair", weak), []);
});

test("matchByName gives each card once", () => {
  // Evan and Natalie are both on the Mercer card.
  assert.deepEqual(matchByName("Evan and Natalie Mercer", index), ["card-mercer"]);
  // The same person on two cards: both come back, so nobody picks one by guessing.
  const twice = buildCardIndex([...CARDS, { id: "card-dana-sale", client_name: "Dana Whitfield (sale)" }], CONTACTS, [MAILBOX]);
  assert.deepEqual(matchByName("Dana Whitfield", twice), ["card-dana", "card-dana-sale"]);
  assert.deepEqual(matchByName("Dana Whitfield and Victor Han", twice), ["card-dana", "card-han", "card-dana-sale"]);
});

test("matchByName reads accents and wide letters as plain letters", () => {
  const built = buildCardIndex([{ id: "card-jose", client_name: "José Álvarez" }, { id: "card-renee", client_name: "Renée Whitfield" }], [], []);
  assert.deepEqual(matchByName("Jose Alvarez", built), ["card-jose"]);
  assert.deepEqual(matchByName("JOSE\u0301 A\u0301LVAREZ", built), ["card-jose"]);
  assert.deepEqual(matchByName("Renee Whitfield", built), ["card-renee"]);
  assert.deepEqual(matchByName("\uff24\uff41\uff4e\uff41 \uff37\uff48\uff49\uff54\uff46\uff49\uff45\uff4c\uff44", index), ["card-dana"]);
});

test("suggestFor gives the card for an unknown address with a matching name", () => {
  assert.deepEqual(suggestFor(mail({ from: DANA_WORK }), index), ["card-dana"]);
  assert.deepEqual(suggestFor(mail({ from: { email: "victor.han@greenline-landscape.example", name: "Victor Han" } }), index), ["card-han"]);
  assert.deepEqual(suggestFor(mail({ from: { email: "n.mercer@quickmail-online.example", name: "Mercer, Natalie" } }), index), ["card-mercer"]);
});

test("suggestFor is empty for the user, for a card address and for sent mail", () => {
  // The mailbox address and the profile address, whatever name they carry.
  assert.deepEqual(suggestFor(mail({ from: { email: MAILBOX, name: "Dana Whitfield" } }), index), []);
  assert.deepEqual(suggestFor(mail({ from: { email: PROFILE, name: "Dana Whitfield" } }), index), []);
  // Already on a card. That mail files by address.
  assert.deepEqual(suggestFor(mail({ from: DANA }), index), []);
  assert.deepEqual(suggestFor(mail({ from: { email: EVAN.email, name: "Dana Whitfield" } }), index), []);
  // Sent mail, even from an address that is not the mailbox.
  assert.deepEqual(suggestFor(mail({ from: DANA_WORK, labelIds: ["SENT"] }), index), []);
  assert.deepEqual(suggestFor(mail({ from: USER, to: [DANA_WORK], labelIds: ["SENT"] }), index), []);
});

test("suggestFor is empty when the name matches no client", () => {
  assert.deepEqual(suggestFor(mail({ from: PRIYA }), index), []);
  assert.deepEqual(suggestFor(mail({ from: { email: "news@homefront-weekly.example", name: "Homefront Weekly" } }), index), []);
  assert.deepEqual(suggestFor(mail({ from: { email: "tom.becker@beckerfamily.example", name: "Dana" } }), index), []);
  assert.deepEqual(suggestFor(mail({ from: { email: DANA_WORK.email, name: "" } }), index), []);
  // A client named among the recipients says nothing about the sender.
  assert.deepEqual(suggestFor(mail({ from: PRIYA, to: [DANA_WORK] }), index), []);
});

test("buildLabelBook knows every card address by its person, else by the card", () => {
  const book = buildLabelBook(index, "Jarvis Cole", " Jarvis@Cole-Homes.example ");
  assert.equal(book.userName, "Jarvis Cole");
  assert.equal(book.mailboxAddress, MAILBOX);
  assert.deepEqual([...book.known], [
    [DANA.email, "Dana Whitfield"],
    [EVAN.email, "Evan Mercer"],
    [NATALIE.email, "Natalie Mercer"],
    [MARGARET.email, "Margaret Ellis"],
  ]);
  const shared = buildCardIndex(CARDS, [{ project_id: "card-mercer", value: "mercers@mercer-home.example", person: null }], [MAILBOX]);
  assert.deepEqual([...buildLabelBook(shared, "Jarvis Cole", MAILBOX).known], [["mercers@mercer-home.example", "Evan and Natalie Mercer"]]);
  // The user's own address is never a known client address.
  assert.equal(book.known.has(MAILBOX), false);
});

test("refuse turns down a name that reads like the user", () => {
  const book = buildLabelBook(index, "Jarvis Cole", MAILBOX);
  for (const name of ["Jarvis Cole", "jarvis cole", "JARVIS COLE", "Jarvis", "jarvis", "Cole, Jarvis", "Jarvis M. Cole", "Jarvis Cole Realty", "Jarvis C.", "Jarvis_Cole", "\uff2a\uff41\uff52\uff56\uff49\uff53"]) {
    assert.equal(book.refuse(name), true, name);
  }
});

test("refuse turns down a name that reads like a client", () => {
  const book = buildLabelBook(index, "Jarvis Cole", MAILBOX);
  for (const name of ["Dana Whitfield", "Whitfield, Dana", "Dana M. Whitfield", "Evan Mercer", "Natalie Mercer", "Evan and Natalie Mercer", "Margaret Ellis", "Victor Han"]) {
    assert.equal(book.refuse(name), true, name);
  }
});

test("refuse turns down a label the extraction step may rename", () => {
  const book = buildLabelBook(index, "Jarvis Cole", MAILBOX);
  for (const name of ["agent", "Agent Smith", "speaker 2", "Speaker", "Me", "note", "Unknown", "unknown caller", "Client Services", "Email", "email", " Agent", "-Agent Smith", "'Client'"]) {
    assert.equal(book.refuse(name), true, name);
  }
});

test("refuse lets an ordinary outsider keep their name", () => {
  const book = buildLabelBook(index, "Jarvis Cole", MAILBOX);
  for (const name of ["Priya Nair", "Claire Ellis", "Meredith Jones", "Tom Becker", "Coach Ramirez", "Homefront Weekly", "Dana White", "Cole Harper", "Notes Team", "Emailer", "Agentic Lending", ""]) {
    assert.equal(book.refuse(name), false, name);
  }
});

test("refuse works without a user name", () => {
  const book = buildLabelBook(index, "", MAILBOX);
  assert.equal(book.refuse("Priya Nair"), false);
  assert.equal(book.refuse(""), false);
  assert.equal(book.refuse("Dana Whitfield"), true);
  assert.equal(book.refuse("Agent"), true);
});

test("refuse turns down the user's or a client's name written as one word", () => {
  const book = buildLabelBook(index, "Jarvis Cole", MAILBOX);
  const joined = [
    // The whole name with nothing between its words, in either order and any case.
    "JarvisCole", "jarviscole", "JARVISCOLE", "ColeJarvis", "colejarvis", "Mr JarvisCole", "jarviscole.realty",
    "DanaWhitfield", "danawhitfield", "WhitfieldDana", "DANAWHITFIELD", "EvanMercer", "mercernatalie", "VictorHan", "xdanawhitfieldx",
    // A capital in the middle of a word starts a new word.
    "JarvisRealty", "TeamJarvis", "JarvisC", "DanaWhitfieldHome", "DanaM Whitfield",
  ];
  for (const name of joined) assert.equal(book.refuse(name), true, name);
});

test("refuse does not take part of an ordinary name for the user's first name", () => {
  // A short first name sits inside many other names. Those people keep their names.
  const ed = buildLabelBook(index, "Ed Cole", MAILBOX);
  for (const name of ["Meredith Jones", "Fred Stone", "Edward Park", "Reed Lending", "Cole Harper", "Coleman Title", "Mcdonald Roofing", "Leann Price"]) {
    assert.equal(ed.refuse(name), false, name);
  }
  for (const name of ["Ed", "Ed Stone", "Cole, Ed", "EdCole", "edcole", "ColeEd", "EdStone"]) assert.equal(ed.refuse(name), true, name);
  const dan = buildLabelBook(index, "Dan Wu", MAILBOX);
  for (const name of ["Jordan Lee", "Daniel Smith", "Brendan Wu", "Danwu Imports"]) assert.equal(dan.refuse(name), false, name);
  for (const name of ["Dan Lee", "DanWu", "WuDan"]) assert.equal(dan.refuse(name), true, name);
  // A client is still recognised by every word of the name, however the words are cased.
  const book = buildLabelBook(buildCardIndex([{ id: "card-ron", client_name: "Ronald Mcdonald" }], [], [MAILBOX]), "Jarvis Cole", MAILBOX);
  for (const name of ["Ronald McDonald", "RONALD MCDONALD", "McDonald, Ronald", "RonaldMcdonald"]) assert.equal(book.refuse(name), true, name);
});
