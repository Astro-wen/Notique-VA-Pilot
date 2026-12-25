"use client";
import Link from "next/link";
import { Card, cx, SectionTitle } from "./ui";
import { useSession } from "./Session";

interface Step {
  title: string;
  body: string;
  /** Where this step is done, for the people who do it in the console. */
  href?: string;
  open?: string;
}

/** What the User does, and what comes back. */
function userSteps(assistant: string | null): Step[] {
  return [
    { title: "Add a conversation", body: "A recording, a text thread or a note." },
    { title: "Check the numbers and dates", body: "They are ready in a few minutes." },
    { title: `${assistant ?? "Your assistant"} does the rest`, body: "You send the finished work to your client." },
  ];
}

/** The same flow for the people who do the work. A VA reads "you", an admin reads "the VA". */
function staffSteps(you: boolean): { flow: Step[]; daily: Step[] } {
  return {
    flow: [
      { title: "The User adds a conversation", body: "A recording, a text thread or a note." },
      { title: you ? "You check every note" : "The VA checks every note", body: "Approve it, fix it, decline it or ask the User.", href: "/va?view=queue", open: "Open Conversations" },
      { title: you ? "You work the tickets" : "The VA works the tickets", body: "Set the ETA, finish it, deliver it.", href: "/va?view=tasks", open: "Open Tickets" },
      { title: "The User sends it to the client", body: you ? "You never contact a client." : "The VA never contacts a client." },
    ],
    daily: [
      { title: "Check in", body: "Ask the User about what is still open.", href: "/va?view=checkin", open: "Open Check-in" },
      { title: "Watch the market", body: "Add a rate or a listing to watch.", href: "/va?view=projects", open: "Open Clients" },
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
  const { flow, daily } = role === "agent" ? { flow: userSteps(assistant), daily: [] } : staffSteps(role === "va");
  return (
    <div className="max-w-2xl">
      <Card>
        <ol className="divide-y divide-line">
          {flow.map((step, i) => (
            <Row key={step.title} n={i + 1} step={step} />
          ))}
        </ol>
      </Card>
      {daily.length ? (
        <section className="mt-6">
          <SectionTitle>Every day</SectionTitle>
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
