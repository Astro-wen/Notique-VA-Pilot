@AGENTS.md

# Notique VA Pilot: working notes for Claude Code

Read `docs/handoff/2026-12-23-handoff.md` before starting work. It carries the product direction, what is built, what is open, and the links.

## Who you are working for

Aaron Wen leads Notique. Eric Tsai is the boss, Kevin is the engineering lead. Aaron gives direction in Chinese, often dictated. Product UI and anything customer-facing is in English.

## Rules Aaron has set

- Do every step you can yourself. Aaron has limited energy for back-and-forth, so ask only when a decision is really his.
- No dashes in replies or in product copy. In product UI also avoid the middle dot, arrows and explanation text nobody needs. It should read like a mature commercial product.
- No mock data in the product. Test with simulated but realistic conversations, clearly kept in test projects.
- In the VA Console the real estate agent role is called "User", not "Agent".
- AI calls go through OpenRouter exactly as `lib/server` already does (cheap model first, fallback second). Do not add new paid model calls or switch to pricier models without asking. Cost matters.
- Chinese for Eric is simplified, first person, short. Use listed points where a list helps. Describe a flow with the ➡️ emoji, not prose. Traditional Chinese for Kevin and Lisa.
- Explanations are short and plain. Show evidence (screenshots, numbers) instead of long text.
- Edits are surgical. Do not rewrite a file or a doc that only needs one change, and never overwrite edits Aaron made by hand.

## Design rules Aaron has set (2026-12-23)

An ugly screen is a bug. So is a clumsy animation or an interaction that feels unnatural.

Visual
- No decorative small text. No explanatory copy. No slogans on working screens.
- Do not pack a page full. Do not wrap cards in cards.
- Every color, shadow and gradient needs a reason to be there.
- Dense is fine when the hierarchy is clear.

Interaction
- Keep the complexity underneath. The screen stays as simple as possible.
- An animation shows where a thing comes from and where it goes.
- Every action gets immediate feedback.
- Secondary functions open on demand, not all at once.
- Everyday actions stay quiet. A key moment may have some ceremony.

Copy
- Plain words. One sentence, one idea.
- No spec voice, engineer voice or consulting voice.
- Never explain internal architecture or how something is built to an ordinary user.
- If 30% of the copy can go, keep cutting.
- People want the result. Background processing should go unnoticed.

Product
- Working is the minimum.
- Demos use the real product interaction wherever possible.
- Even an onboarding seen once in a lifetime deserves four or five rounds of polish.
- One design language across the whole product.
- AI builds. Product judgment and taste are decided by a person.

## Things you must not do

- Never write keys, passwords or tokens into the repo, a commit, a log or a reply. `.env.local` stays local. Ask Aaron for a value when you need one.
- Do not add a passwordless or backdoor sign-in for testing. This was proposed once and rejected.
- Commit and push only when Aaron asks.

## Build and check

```bash
npm install
npm run dev        # local
npm run lint
```

Automated click-through of the User screens, against a stand-in backend:

```bash
npx next build && npx next start -p 3111
python3 tests/user_screens_test.py    # in a second terminal, once the server is up
```

Deploys go to Vercel from `main`. Live site: https://notiqueva.vercel.app
