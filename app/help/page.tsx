"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { Authed, homeFor, useSession } from "@/components/Session";
import { Button, Card, cx, Fold, Logo } from "@/components/ui";

type QA = [question: string, answer: string];
interface Topic {
  title?: string;
  steps?: QA[];
  questions?: QA[];
}

/** What a User asks. Their assistant is named, because that is who they know. */
function forUser(assistant: string | null): Topic[] {
  const name = assistant ?? "your assistant";
  const Name = assistant ?? "Your assistant";
  return [
    {
      questions: [
        ["What can I add?", `A recording of a meeting or a call, a transcript, screenshots of a text thread, or a note you type afterwards. You can also add a file ${name} should have, such as a showing schedule.`],
        ["When are my notes ready?", `In a few minutes. ${Name} then checks each one by 9:00 AM the next business day in your time zone.`],
        ["What do Unverified and Verified mean?", `Unverified means ${name} has not checked that note yet. Verified means it was checked against what was actually said. Open the source under a note to read the exact words.`],
        ["What is Can you confirm?", `Things ${name} could not tell for sure from the conversation. Say yes, fix the wording, or say it is not true.`],
        ["Why is there a request I did not send?", "When you promise your client something in a conversation, such as sending comparable sales, a request opens on its own so the work starts at once. Cancel any you do not need."],
        ["How do I change a request after sending it?", `Edit it until work starts. After that, open the request and send ${name} a message.`],
        [`Does ${name} contact my clients?`, `Never. ${Name} prepares research and drafts for you. You decide what goes out, and you send it.`],
        ["How does email reach my projects?", `${Name} can connect a mailbox for you. Email you exchange with a client is then filed on that client's project, using the addresses saved there. Other email is not kept.`],
      ],
    },
  ];
}

const FOR_VA: Topic[] = [
  {
    title: "Checking notes",
    questions: [
      ["When is a conversation due?", "9:00 AM on the next business day in the User's time zone."],
      ["What does the User see before I submit?", "Every note, within minutes, marked Unverified. When you submit, what you approved or edited reads Verified, and what you declined disappears from their screen. So fix or decline wrong notes first."],
      ["When do I decline, and when do I ask the User?", "Decline a note that is wrong. It is thrown away. Ask the User when it might be true but nobody said it in the conversation. They answer yes, fix it, or not true, and until then it stays out of the deal status."],
      ["Why can I not approve some notes as they are?", "Notique was not sure about them. Read the quote, fix the wording so it says exactly what was said, then approve."],
      ["Can I approve several notes at once?", "Yes, the ones rated high confidence, with one button under the notes. Skim them first and fix any that are off."],
      ["What is the list of earlier open items?", "Open questions, concerns and next steps from earlier conversations with the same client. Tick the ones this conversation settled, so the deal status stays current."],
      ["Can I approve personal details such as family or health?", "Yes, when the client said it and it bears on the deal: why they are moving, who decides, who pays, what the home has to do for them. Never approve a guess."],
      ["The recording has no consent notice.", "Do not submit. Escalate it and choose No recording consent heard. The conversation stays out of the User's view."],
      ["Why is there already a ticket for a conversation I have not checked?", "When the User promises their client something, a ticket opens on its own so the work can start. If you decline that note and nobody has started the ticket, it is cancelled for you."],
    ],
  },
  {
    title: "Tickets",
    questions: [
      ["Can I send the first draft as it is?", "No. It is a starting point. Fill in every [ADD: ...], check each fact against the deal status, and save your own version."],
      ["The User answered me by text, not in Notique.", "Open the ticket and log what they said, and how they said it. The ticket stops waiting on its own."],
      ["The User asked for something by text, email or phone.", "Open Tickets and log the request: the client, what they asked, how they asked, and a screenshot if you have one. It is tracked like any other request and its deadline counts."],
      ["Can I contact the User's client or a lender?", "No. You research and draft. The User decides what goes out and sends it."],
      ["How do I work for another User?", "The name at the top of the console is the User whose work you see. Choose another one there."],
    ],
  },
  {
    title: "Email",
    questions: [["Which email does Notique keep?", "Only email to or from an address saved on a client's project, from the mailbox connected under Data sources. A sender whose name matches a client but whose address is not saved waits under Senders that need a client. For those, Notique keeps the name, the address, the number of emails and the date, never the subject or the text."]],
  },
];

const FOR_ADMIN: Topic[] = [
  {
    title: "Setting up a pilot",
    steps: [
      ["Add the VA", "On Admin, choose Add person, then VA."],
      ["Add each User", "Choose Add person, then User. Pick their time zone with care, because their 9:00 AM deadlines follow it. Choose their assistant in the same step."],
      ["Send the sign-in details", "Copy them when the account is created and send them yourself. Notique does not send them."],
      ["Check it worked", "Each User's row names their assistant. A User without one is marked No assistant yet."],
    ],
  },
  {
    title: "Accounts",
    questions: [
      ["Someone forgot their password.", "Choose Reset password on their row, set a new one, and send it to them yourself."],
      ["A VA sees no Users.", "Under Who serves whom, tick the box where the VA's row meets the User's column."],
      ["How do I turn on emails or texts to a User?", "Choose Edit on their row. Add their mobile number and choose what they get. Do this only once they have agreed."],
      ["How do I change someone's role?", "Choose Edit on their row and pick the role at the bottom. They are taken off Who serves whom."],
      ["Why can I not delete an account?", "A User with projects cannot be deleted, because that would delete their client data. Neither can anyone with work history. Reset the password to cut off access."],
    ],
  },
];

/** One question. The answer opens under it and closes again. */
function Question({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left font-medium hover:bg-page/60">
        <span className="min-w-0 flex-1">{q}</span>
        <ChevronDown aria-hidden className={cx("h-4 w-4 shrink-0 text-ink-3", open && "rotate-180")} />
      </button>
      <Fold open={open} enter>
        <p id={id} className="px-4 pb-3.5 text-sm text-ink-2">
          {a}
        </p>
      </Fold>
    </li>
  );
}

function Help() {
  const router = useRouter();
  const { me } = useSession();
  const role = me?.profile.role ?? "agent";
  const assistant = me?.assistant?.trim().split(/\s+/)[0] || null;
  const topics = role === "agent" ? forUser(assistant) : role === "admin" ? [...FOR_ADMIN, ...FOR_VA] : FOR_VA;
  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-white px-4">
        <Logo />
        <Button size="sm" className="ml-auto" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={() => router.push(homeFor(role))}>
          Back to work
        </Button>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-6 pb-16">
        <h1 className="text-xl font-semibold">Help</h1>
        {topics.map((topic, i) => (
          <section key={topic.title ?? i} className={topic.title ? "mt-6" : "mt-4"}>
            {topic.title ? <h2 className="text-[15px] font-semibold">{topic.title}</h2> : null}
            {topic.steps ? (
              <Card className="mt-2">
                <ol className="divide-y divide-line">
                  {topic.steps.map(([title, body], k) => (
                    <li key={title} className="flex items-start gap-3 px-4 py-3">
                      <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold tabular-nums text-white">{k + 1}</span>
                      <div className="min-w-0">
                        <div className="font-medium">{title}</div>
                        <p className="mt-0.5 text-sm text-ink-2">{body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>
            ) : null}
            {topic.questions ? (
              <Card className="mt-2 overflow-hidden">
                <ul className="divide-y divide-line">
                  {topic.questions.map(([q, a]) => (
                    <Question key={q} q={q} a={a} />
                  ))}
                </ul>
              </Card>
            ) : null}
          </section>
        ))}
        {role === "agent" ? <p className="mt-4 px-1 text-sm text-ink-2">Something else? Ask {assistant ?? "your assistant"}.</p> : null}
      </main>
    </div>
  );
}

export default function HelpPage() {
  return (
    <Authed roles={["admin", "va", "agent"]}>
      <Help />
    </Authed>
  );
}
