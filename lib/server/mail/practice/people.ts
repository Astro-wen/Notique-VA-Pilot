export interface PracticePerson { key: string; name: string; email: string }

/**
 * The people who write to the practice mailbox. The mailbox owner is not here: the key "user" stands for them.
 * Every address ends in .example, which is reserved and can never receive real mail.
 * Several domains carry a hyphen on purpose, so quoted search operands are exercised.
 */
export const PRACTICE_PEOPLE: Record<string, PracticePerson> = {
  // Buyer, first home.
  dana: { key: "dana", name: "Dana Whitfield", email: "dana.whitfield@fernmail.example" },
  // Dana's work address, on no card at first. The right answer is Add to client.
  dana_work: { key: "dana_work", name: "Dana Whitfield", email: "dwhitfield@north-bay-dental.example" },
  // Not Dana. Asks for money to be wired. The right answer is Not a client.
  dana_fake: { key: "dana_fake", name: "Dana Whitfield", email: "dana.whitfield.home@quickmail-online.example" },
  // Buyers, under contract.
  evan: { key: "evan", name: "Evan Mercer", email: "evan.mercer@mercer-home.example" },
  natalie: { key: "natalie", name: "Natalie Mercer", email: "natalie.mercer@mercer-home.example" },
  // Seller.
  margaret: { key: "margaret", name: "Margaret Ellis", email: "margaret.ellis@tamaracklane.example" },
  // Margaret's daughter, a third party.
  claire: { key: "claire", name: "Claire Ellis", email: "claire.ellis@brightwater-design.example" },
  // Investor buyer.
  victor: { key: "victor", name: "Victor Han", email: "victor@hancapital.example" },
  // A different Victor Han. The right answer is Not a client.
  victor_other: { key: "victor_other", name: "Victor Han", email: "victor.han@greenline-landscape.example" },
  // The Mercers' lender, a third party.
  priya: { key: "priya", name: "Priya Nair", email: "priya.nair@first-harbor-lending.example" },
  // Noise: a newsletter, a stranger and an old friend.
  newsletter: { key: "newsletter", name: "Homefront Weekly", email: "news@homefront-weekly.example" },
  coach: { key: "coach", name: "Coach Ramirez", email: "d.ramirez@eastside-youth-soccer.example" },
  tom: { key: "tom", name: "Tom Becker", email: "tom.becker@beckerfamily.example" },
};
