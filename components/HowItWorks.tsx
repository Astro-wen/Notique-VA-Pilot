"use client";
import Link from "next/link";
import { Card, cx } from "./ui";
import { useSession } from "./Session";

interface Step {
  title: string;
  body: string;
  /** Where this step is done, for the people who do it in the console. */
  href?: string;
  open?: string;
}
interface Part {
  who: string;
  steps: Step[];
}

/** What the User does and what their assistant does, in the order it happens. */
function userParts(assistant: string | null): Part[] {
  const name = assistant ?? "your assistant";
  const Name = assistant ?? "Your assistant";
  return [
    {
      who: "You",
      steps: [
        { title: "Add a conversation", body: "After you meet a client, add the recording, a text thread, or a note." },
        { title: "Glance at the notes", body: "They are ready in a few minutes. Check the numbers and the dates." },
      ],
    },
    {
      who: `Then ${name}`,
      steps: [
        { title: "Checks every note", body: "Against what was actually said, by 9:00 AM the next business day." },
        { title: "Does the follow-up work", body: "What you promised your client starts on its own. Ask for anything else you need." },
      ],
    },
    {
      who: "Back to you",
      steps: [
        { title: "Answer a question", body: `${Name} asks only when something is missing.` },
        { title: "Send it to your client", body: `Read the finished work and send it yourself. ${Name} never contacts your clients.` },
      ],
    },
  ];
}

/** The same six steps for the people who do the work. A VA reads "you", an admin reads "the VA". */
function staffParts(you: boolean): { flow: Part[]; daily: Step[] } {
  return {
    flow: [
      {
        who: "The User",
        steps: [
          { title: "Adds a conversation", body: `A recording, a text thread, or a note. ${you ? "You" : "The VA"} can add one they send by text or email.` },
          { title: "Sees the notes in minutes", body: `Marked Unverified until ${you ? "you have" : "the VA has"} checked them.` },
        ],
      },
      {
        who: you ? "Then you" : "Then the VA",
        steps: [
          { title: you ? "Check every note" : "Checks every note", body: "Next to what was said. Approve it, fix it, decline it, or ask the User. Due 9:00 AM the next business day in the User's time zone.", href: "/va?view=queue", open: "Open Queue" },
          { title: you ? "Do the follow-up work" : "Does the follow-up work", body: "What the User promised their client opens as a ticket on its own, with a first draft to start from. Set the ETA, finish it, deliver it.", href: "/va?view=tasks", open: "Open Tickets" },
          { title: you ? "Ask when something is missing" : "Asks when something is missing", body: "The ticket waits until the User answers." },
        ],
      },
      {
        who: "Back to the User",
        steps: [{ title: "Sends it to the client", body: `They read it, send it themselves, and say whether they used it. ${you ? "You never contact" : "The VA never contacts"} a client.` }],
      },
    ],
    daily: [
      { title: you ? "Check in" : "Checks in", body: "Send the User the note on what is still open, and offer to take it on.", href: "/va?view=checkin", open: "Open Check-in" },
      { title: you ? "Watch the market" : "Watches the market", body: "On a project, set a condition such as a mortgage rate. A ticket opens when it happens.", href: "/va?view=projects", open: "Open Projects" },
    ],
  };
}

function Row({ n, step }: { n?: number; step: Step }) {
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 sm:flex-nowrap">
      {n ? <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold tabular-nums text-white">{n}</span> : null}
      <div className="min-w-0 flex-1">
        <div className="font-medium">{step.title}</div>
        <p className="mt-0.5 text-sm text-ink-2">{step.body}</p>
      </div>
      {step.href ? (
        <Link href={step.href} className={cx("shrink-0 basis-full whitespace-nowrap text-[13px] font-medium text-accent hover:underline sm:basis-auto sm:self-center", n ? "pl-9 sm:pl-0" : "")}>
          {step.open}
        </Link>
      ) : null}
    </li>
  );
}

/** Who does what, in order. A User reads about themselves and their assistant, by name. */
export function HowItWorks({ role }: { role: "agent" | "va" | "admin" }) {
  const { me } = useSession();
  const assistant = me?.assistant?.trim().split(/\s+/)[0] || null;
  const { flow, daily } = role === "agent" ? { flow: userParts(assistant), daily: [] } : staffParts(role === "va");
  // The steps count on from one part to the next.
  const starts = flow.map((_, i) => 1 + flow.slice(0, i).reduce((sum, part) => sum + part.steps.length, 0));
  return (
    <div className="max-w-2xl">
      {flow.map((part, i) => {
        const start = starts[i];
        return (
          <section key={i} className="mt-6 first:mt-0">
            <h2 className="text-[15px] font-semibold">{part.who}</h2>
            <Card className="mt-2">
              <ol start={start} className="divide-y divide-line">
                {part.steps.map((step, k) => (
                  <Row key={step.title} n={start + k} step={step} />
                ))}
              </ol>
            </Card>
          </section>
        );
      })}
      {daily.length ? (
        <section className="mt-6">
          <h2 className="text-[15px] font-semibold">Every day</h2>
          <Card className="mt-2">
            <ul className="divide-y divide-line">
              {daily.map((step) => (
                <Row key={step.title} step={step} />
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
