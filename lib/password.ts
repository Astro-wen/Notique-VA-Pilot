/** The words tried first by whoever guesses, as far as they are long enough to pass the length. */
const EASY = new Set("password password1 password12 password123 passw0rd 12345678 123456789 1234567890 11111111 00000000 87654321 qwertyuiop qwerty12 qwerty123 iloveyou sunshine princess football baseball superman trustno1 letmein1 welcome1 abcd1234 abc12345 1q2w3e4r".split(" "));

/** What is wrong with a new password, in the words under its field, or null. The sign in service takes 72 bytes at most: an accented letter counts as two. */
export function passwordProblem(value: string): string | null {
  if (value.length < 8) return "Use at least 8 characters.";
  if (value.length > 72) return "Use at most 72 characters.";
  if (new TextEncoder().encode(value).length > 72) return "This password is too long. Use a shorter one.";
  if (EASY.has(value.toLowerCase())) return "This password is too easy to guess. Choose another one.";
  return null;
}

/** 256 short everyday words, one for every value of a byte. */
const WORDS = `
acorn alley amber anchor apple april arch arrow aspen atlas autumn badge bagel baker banjo barley
barn basil basket beach beacon bean bell berry birch bird boat bonnet book boot border bottle
bowl branch bread breeze brick bridge bright brook brush bucket butter button cabin cactus cake camel
camera candle canoe canvas canyon carbon carpet carrot castle cedar chair cherry chess cider circle clam
clay cliff clock cloud clover coast cocoa coin comet copper coral corn corner cotton cove cradle
crane cream creek cup daisy dart dawn deck dime dish door drum duck dune eagle east
echo ember engine fabric falcon farm fern ferry fiddle field fig finch flag flute forest fork
fox garden garlic gate ginger glass globe goat grape green grove guitar hall hammer harbor hazel
hedge heron hill honey hood iron island ivory jacket jar jungle kettle kite ladder lake lamp
lane lantern lark leaf lemon letter lilac linen lion lobby log lotus magnet mango maple marble
market mask meadow melon mint mirror mist mitten moon moss muffin mug needle nest net north
oak oat ocean olive onion opal orange orbit otter oven owl paddle palm pan panda paper
parade park peach pearl pebble pencil pepper piano picnic pillow pilot pine planet plaza plum pocket
pond poplar porch pot prairie puzzle quilt rabbit radio raft rain raven ribbon ridge river robin
rocket rose sage sail salmon sand scarf shell silver sky sock spring spruce star stone summer
sunset table tiger timber tulip tunnel valley velvet violet walnut water willow window winter yellow zebra
`
  .trim()
  .split(/\s+/);

/** A password to give to somebody: three words and three digits, lower case, easy to read out and to type on a phone. */
export function newPassword(): string {
  const words = Array.from(crypto.getRandomValues(new Uint8Array(3)), (n) => WORDS[n]).join("");
  return words + String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000).padStart(3, "0");
}
