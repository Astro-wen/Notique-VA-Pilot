"use client";
import { useId, useState } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { AskContact, useContact } from "@/components/AskContact";
import { Authed, useLeave, useSession } from "@/components/Session";
import { TaskFormDialog } from "@/components/agent/TaskCard";
import { Button, Card, cx, Fold, Logo, PageHeader, SectionTitle, Spinner, useLoad, useToast } from "@/components/ui";
import { rpc } from "@/lib/client/api";
import { phoneText } from "@/lib/client/format";
import { deviceWord, fromIcon, onApplePhone, shareStep, useNotices, type Here } from "@/lib/client/push";
import { firstName, sentTo } from "@/lib/client/who";
import type { MeResult, NotiqueContact, ProjectListItem } from "@/lib/types";

type QA = [question: string, answer: string];
interface Topic {
  title?: string;
  steps?: QA[];
  questions?: QA[];
}

/** The way a notice comes to her, as the server sends it: her phones first, then email, then text. Null when none does. */
function howTold(me: MeResult | null, here: Here): string | null {
  const ways = me?.notices;
  if (ways?.phone) return here === "on" ? `This ${deviceWord()} shows a notice.` : "You get a notice where you turned notices on.";
  if (ways?.email) return `You get an email at ${me?.profile.email}.`;
  return ways?.text && ways.number ? `You get a text at ${phoneText(ways.number)}.` : null;
}

/** By the phone she holds. On a computer, and once she opened it from there, nobody asks. */
function homeScreen(): string | null {
  if (fromIcon()) return null;
  if (onApplePhone()) return shareStep();
  return /Android/.test(navigator.userAgent) ? "In Chrome, open the menu and tap Add to Home screen." : null;
}

/** What a User asks. Their assistant is named, because that is who they know. Without one, nothing is promised in that name. */
function forUser(assistant: string | null, mail: boolean, address: string | null, me: MeResult | null, here: Here, contact: string | undefined): Topic {
  const told = howTold(me, here);
  const icon = homeScreen();
  // What always works comes first.
  const email = `Tap Add conversation, then Email or transcript, and paste it.${mail && assistant ? ` Or ask ${assistant} to connect your mailbox. Only email with your clients is kept.` : assistant && address ? ` Or forward it to ${assistant} at ${address}.` : ""}`;
  return {
    questions: [
      ["When are my notes ready?", `In a few minutes.${assistant ? ` ${assistant} checks them by 9:00 AM the next business day.` : ""}`],
      ["Are my notes checked?", `${assistant ? `${assistant} checks every note` : "Every note is checked"} against what was said. Until then the page says "Not checked yet". After that it says "Verified${assistant ? ` by ${assistant}` : ""}".`],
      ["Why is there a request I did not send?", `It came from a conversation, or you asked ${assistant ? `${assistant} another way` : "for it another way"}. Cancel it if you do not need it.`],
      [`Does ${assistant ?? "Notique"} contact my clients?`, "Never. You send everything yourself."],
      ...(assistant ? [["How do I get an update to send to a client?", `Tap New request and ask ${assistant} to write it. You send it yourself.`] satisfies QA] : []),
      ["Do I have to ask before I record?", "Yes. Ask everyone first. Record only if they all agree."],
      ["How do I add an email?", email],
      ...(told ? [["How will I know when something waits on me?", told] satisfies QA] : []),
      ["Who can see what I add?", `${assistant ? `${assistant} and the` : "The"} Notique team. Other agents cannot. ${assistant ? `${assistant} or the` : "The"} team can share one client's checked notes by a link that ends after 14 days. We use outside services to turn recordings into text and to write the first notes.`],
      ...(contact ? [["How do I stop, or get a copy of my notes and files?", `Tell ${contact}. You get your clients, notes and files, and we delete everything here if you ask.`] satisfies QA] : []),
      ...(icon ? [["How do I put Notique on my home screen?", icon] satisfies QA] : []),
    ],
  };
}

/** Who does what, in order. A VA reads "you", an admin reads "the VA". */
function howItWorks(you: boolean): Topic {
  const who = you ? "You" : "The VA";
  const s = you ? "" : "s";
  return {
    steps: [
      ["The User adds a conversation", "A recording, a text thread or a note."],
      [`${who} check${s} every note`, "Approve it, fix it, decline it or ask the User."],
      [`${who} work${s} the tickets`, "Set the ETA, finish it, deliver it."],
      ["The User sends it to the client", `${who} never contact${s} a client.`],
    ],
  };
}

const FOR_VA: Topic[] = [
  {
    title: "Checking notes",
    questions: [
      ["When is a conversation due?", "9:00 AM the next business day, in the User's time zone."],
      ["What does the User see before I submit?", "Every note, marked Not checked yet. Open questions come after you submit. Fix or decline wrong ones first."],
      ["When do I decline, and when do I ask the User?", "Decline a note that is wrong. Ask the User when you cannot tell."],
      ["Why can I not approve some notes as they are?", "They need better wording. Choose Edit and approve."],
      ["What do I tick under Did this settle or change anything earlier?", "Each earlier note that is answered or no longer true."],
      ["Can I approve personal details such as family or health?", "Yes, when the client said it and it matters to the deal. Never approve a guess."],
      ["The User told me the answer to an open question.", "Choose Mark resolved on the question in Deal status. Then add the User's answer."],
      ["The recording has no consent notice.", "Do not submit. Escalate it and choose Not everyone agreed to be recorded."],
      ["Why is there already a ticket for a conversation I have not checked?", "The User promised it. If that is wrong, decline the note before anyone starts the ticket, and the ticket goes too."],
    ],
  },
  {
    title: "Tickets",
    questions: [
      ["Can I send the first draft as it is?", "No. Fill in every blank in brackets and check each fact."],
      ["The User answered me by text.", "Open the ticket and log what they said."],
      ["The User asked for something by text, email or phone.", "Open Tickets and log the request."],
      ["Can I contact a client, a lender or another agent?", "No. You prepare, and the User sends."],
    ],
  },
];

/** Only where a mailbox can be connected. */
const VA_EMAIL: Topic = {
  title: "Email",
  questions: [["Which email does Notique keep?", "Only email with a client's saved address. Other senders with a client's name wait for you to decide."]],
};

const forAdmin = (notices: boolean): Topic => ({
  title: "Accounts",
  questions: [
    ["Someone forgot their password.", "Choose Reset password on their row. Send them the new one yourself."],
    ["A VA sees no Users.", "Tick their Users under Who serves whom."],
    ["How do I change someone's role?", "Choose Edit on their row. The role is at the bottom."],
    ["Someone leaves.", "Choose Edit on their row. The button to close the account is at the bottom. Everything stays, and you can open it again."],
    ...(notices ? [["How do I turn on notices by email or text?", "Choose Edit on the User's row."] satisfies QA] : []),
  ],
});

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
        <p id={id} className="px-4 pb-3.5 text-read text-ink-2 [overflow-wrap:anywhere]">
          {a}
        </p>
      </Fold>
    </li>
  );
}

function Section({ topic }: { topic: Topic }) {
  return (
    <section className={topic.title ? "mt-6" : "mt-4"}>
      {topic.title ? <SectionTitle>{topic.title}</SectionTitle> : null}
      {topic.steps ? (
        <Card className="mt-2">
          <ol className="divide-y divide-line">
            {topic.steps.map(([title, body], k) => (
              <li key={title} className="flex items-start gap-3 px-4 py-3">
                <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-note-sm font-semibold tabular-nums text-white">{k + 1}</span>
                <div className="min-w-0">
                  <div className="font-medium">{title}</div>
                  <p className="mt-0.5 text-read text-ink-2">{body}</p>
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
  );
}

/** What the VAs ask, under one row of the admin's page. */
function ForVAs({ topics }: { topics: Topic[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-6">
      <Card className="overflow-hidden">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left font-medium hover:bg-page/60">
          <span className="min-w-0 flex-1">For your VAs</span>
          <ChevronDown aria-hidden className={cx("h-4 w-4 shrink-0 text-ink-3", open && "rotate-180")} />
        </button>
      </Card>
      <Fold open={open} enter>
        <div id={id}>
          {topics.map((topic) => (
            <Section key={topic.title} topic={topic} />
          ))}
        </div>
      </Fold>
    </div>
  );
}

/** What Help does not answer goes to the assistant as a request, in the dialog of the home page. */
function Ask({ assistant }: { assistant: string }) {
  const toast = useToast();
  const { data: projects } = useLoad(() => rpc<ProjectListItem[]>("listProjects"), []);
  const [open, setOpen] = useState(false);
  if (!projects) return null;
  return (
    <>
      <p className="mt-2 flex flex-wrap items-center gap-x-1 px-1 text-read text-ink-2">
        Need something done?
        <Button variant="link" className="pointer-coarse:!h-11" onClick={() => setOpen(true)}>
          Send {assistant} a request
        </Button>
      </p>
      <TaskFormDialog open={open} onClose={() => setOpen(false)} projectId="" projects={projects} onSaved={() => toast(sentTo(assistant))} />
    </>
  );
}

/** The way past the assistant, once the admin has named somebody. */
function Unhappy({ contact }: { contact: NotiqueContact | null | undefined }) {
  return contact ? (
    // On a phone the row above ends 24 px higher, so its tap area and the one of "Text" do not meet.
    <p className="mt-2 px-1 text-read text-ink-2 pointer-coarse:mt-6">
      Not happy with something? <AskContact contact={contact} />
    </p>
  ) : null;
}

function Help() {
  const leave = useLeave();
  const { me } = useSession();
  const role = me?.profile.role ?? "agent";
  const assistant = firstName(me?.assistant);
  const mail = !!me?.mail;
  const here = useNotices(me);
  const contact = useContact();
  const vaTopics = mail ? [...FOR_VA, VA_EMAIL] : FOR_VA;
  // Only an admin turns on notices, and only where they can go out.
  const reach = useLoad(async () => (role === "admin" ? rpc<{ email: boolean; sms: boolean }>("reachStatus").catch(() => null) : null), [role]);
  const topics = role === "agent" ? [forUser(assistant, mail, me?.assistant_email ?? null, me, here, contact?.name)] : role === "admin" ? [howItWorks(false), forAdmin(!!reach.data && (reach.data.email || reach.data.sms))] : [howItWorks(true), ...vaTopics];
  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-white px-4">
        <Logo />
        <Button size="sm" className="ml-auto" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={leave}>
          Back
        </Button>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-6 pb-16">
        <PageHeader title="Help" />
        {role === "admin" && reach.loading ? (
          <Spinner />
        ) : (
          <>
            {topics.map((topic, i) => (
              <Section key={i} topic={topic} />
            ))}
            {role === "agent" ? assistant ? <Ask assistant={assistant} /> : null : role === "admin" ? <ForVAs topics={vaTopics} /> : null}
            {role === "agent" ? <Unhappy contact={contact} /> : null}
          </>
        )}
      </main>
    </div>
  );
}

export default function HelpPage() {
  return (
    <div data-user-screen className="contents">
      <Authed roles={["admin", "va", "agent"]}>
        <Help />
      </Authed>
    </div>
  );
}
