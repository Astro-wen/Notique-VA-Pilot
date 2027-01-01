"use client";
import { ChevronRight, Plus } from "lucide-react";
import { notStarted, withBack } from "@/lib/client/back";
import { untold } from "@/lib/client/filesLeft";
import { dueOrder, expected } from "@/lib/client/format";
import type { NotSent as Lost } from "@/lib/client/notSent";
import { OWN_CARD, clientsOnly } from "@/lib/ownCard";
import type { ProjectListItem, Task } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { useAnswered } from "../InPlace";
import { useSession } from "../Session";
import { Button, Card, Fold, SectionTitle, cx } from "../ui";
import { useStays } from "../wayBack";
import { Clients, NotRead, Offers, notReadShown, offering, withNotRead } from "./Clients";
import { ComingUp } from "./ComingUp";
import { Finished } from "./Finished";
import { NewAssistantCard } from "./NewAssistant";
import { NotSent } from "./NotSent";
import { NoticesCard } from "./Notices";
import { FilesNotThrough } from "./RequestFiles";
import { StillNeeded, type Doubt } from "./StillNeeded";
import { Waiting, waitingClients } from "./Waiting";
import { ZoneCard } from "./ZoneCard";

/** Requests shown before "Show all". */
const WITH_SHOWN = 3;

const row = "btn row-press flex w-full items-center gap-3 px-4 py-3 text-left";

/** What home shows of these clients. The page holds it, so what was answered or opened there stays so after a look at a client. */
export function useHome(projects: ProjectListItem[] | null, tz: string | undefined, /** Requests sent on this visit, newest first. */ sent: string[] = []) {
  const { me } = useSession();
  const [allWith, setAllWith] = useStays("all requests", false);
  const waiting = waitingClients(projects ?? []);
  const place = (id: string) => (sent.includes(id) ? sent.indexOf(id) : sent.length);
  const requests = (projects ?? []).flatMap((p) => (p.with_assistant ?? []).map((t) => ({ ...t, project_id: p.id, client: p.is_own ? "" : p.client_name }))).sort((a, b) => place(a.id) - place(b.id) || dueOrder(a, tz).localeCompare(dueOrder(b, tz)));
  // What she has not opened yet stands above, and joins the others once she did.
  const news = new Set(waiting.flatMap((p) => (p.waiting ?? []).map((r) => r.id)));
  // One that may be off is a question to her, so it is asked above and joins the others once she keeps it.
  const doubts = useAnswered<Doubt>(requests.filter((t) => t.maybe_dropped).map(({ id, title, status, maybe_dropped, client, project_id }) => ({ id, title, status, after: maybe_dropped, client, project_id })));
  const asked = new Set(doubts.open.map((d) => d.id));
  const withVa = requests.filter((t) => !asked.has(t.id) && !news.has(t.id));
  // One whose file did not go is never behind "Show all".
  const withShown = allWith || withVa.length <= WITH_SHOWN + 1 ? withVa : withVa.filter((t, i) => i < WITH_SHOWN || untold(me?.profile.id ?? "", t.id).length);
  return { waiting, doubts, withVa, withShown, showAll: () => setAllWith(true) };
}

/** The home of the User. Without `acts` it is staff who look at it: the same page, with nothing that changes anything. */
export function Home({
  projects,
  home,
  va,
  user,
  tz,
  sent = [],
  newAssistant,
  acts,
  onOpen,
  onChanged,
}: {
  projects: ProjectListItem[];
  home: ReturnType<typeof useHome>;
  /** Her assistant's first name. */
  va: string | null;
  /** The first name of the User whose home it is. */
  user?: string;
  tz?: string;
  sent?: string[];
  /** For staff: the assistant who is news to her. She reads it from her own session. */
  newAssistant?: string;
  acts?: { addConversation: (again?: Lost) => void; newRequest: () => void; newClient: () => void };
  /** Opens a client, at a request or at a note. */
  onOpen: (projectId: string, at?: { request: string } | { show: string }) => void;
  onChanged: () => Promise<unknown>;
}) {
  const preview = !acts;
  const own = projects.find((p) => p.is_own);
  const { waiting, doubts, withVa, withShown } = home;
  const calm = !waiting.length && !doubts.open.length;
  // With nothing waiting, what the assistant offers is the next thing to read, so it stands up here and not on the rows of the clients.
  const offered = calm ? offering(projects) : [];
  const notRead = withNotRead(projects);
  const [allNotRead, setAllNotRead] = useStays("all not read", false);
  const notReadTold = notReadShown(notRead, allNotRead);
  // A heading with nothing under it is not drawn.
  const nothingWith = !!va && !withVa.length && !own && !projects.some((p) => p.finished?.length);
  const newRequest = acts ? (
    <Button size="sm" onClick={acts.newRequest}>
      New request
    </Button>
  ) : null;
  return (
    <>
      <NewAssistantCard shown={preview ? { name: newAssistant } : undefined} />
      {/* What a phone asks about itself is known on that phone alone. */}
      {preview ? null : <ZoneCard />}
      {/* The one thing the user comes to do is at the top. Below it the heading is followed by what waits. */}
      {projects.length === 0 ? <h1 className="mb-3 text-balance text-title font-semibold">{va ? `Tell your assistant ${va} about a client` : "Start with your first client"}</h1> : null}
      {acts ? (
        <div className="flex flex-wrap gap-2">
          <Button data-tour="add-conversation" variant="primary" size="lg" className="grow sm:grow-0" icon={<Plus className="h-4 w-4" />} onClick={() => acts.addConversation()}>
            Add conversation
          </Button>
          {projects.length === 0 ? (
            <Button size="lg" onClick={acts.newRequest}>
              New request
            </Button>
          ) : null}
        </div>
      ) : null}
      {acts ? <NotSent className="mt-4" nameOf={(id) => projects.find((p) => p.id === id)?.client_name} onAgain={acts.addConversation} /> : null}
      {notRead.length ? <NotRead className={acts && "mt-4"} clients={notRead} shown={notReadTold} alone={clientsOnly(projects).length === 1} va={va} onAll={() => setAllNotRead(true)} onOpen={(id, conversation) => onOpen(id, { show: conversation })} /> : null}
      {projects.length ? <h1 className={cx("text-title font-semibold", (acts || notRead.length > 0) && "mt-5")}>{calm ? "Nothing is waiting on you" : "Waiting on you"}</h1> : null}
      {projects.length ? (
        <>
          <Fold as="div" open={!!waiting.length || doubts.live} onGone={doubts.sweep}>
            <Card className="mt-3 overflow-hidden" data-tour="home-waiting">
              <ul className="divide-y divide-line">
                {waiting.map((p) => (
                  <Waiting key={p.id} project={p} vaName={va} tz={tz} onRequest={(id) => onOpen(p.id, { request: id })} onNotes={(id) => onOpen(p.id, { show: id ?? "notes" })} />
                ))}
                <StillNeeded answered={doubts} vaName={va} className="px-4" preview={preview} onOpen={(d) => onOpen(d.project_id ?? "", { request: d.id })} onChanged={onChanged} />
              </ul>
            </Card>
          </Fold>

          {offered.length ? <Offers clients={offered} va={va} user={user} onOpen={(id) => onOpen(id, { show: "offers" })} /> : null}

          <ComingUp projects={projects} tz={tz} onOpen={(project, note) => onOpen(project, { show: note })} />

          {preview ? null : <NoticesCard />}

          {/* Everything the assistant has, across clients, soonest first. */}
          {nothingWith && preview ? null : <section className="mt-7" data-tour="home-with">
            {nothingWith ? newRequest : (
              <SectionTitle right={newRequest}>
                {!va ? "Your requests" : withVa.length || projects.some((p) => p.finished?.length) ? `With ${va}` : "Requests"}
              </SectionTitle>
            )}
            {!va ? <p className="mt-1 text-read-sm-up text-ink-2">You do not have an assistant yet.</p> : null}
            {withVa.length ? (
              <Card className="mt-2 overflow-hidden">
                <ul className="divide-y divide-line">
                  {withShown.map((t) => {
                    const when = expected(t, tz);
                    return (
                    <Fold as="li" key={t.id} open enter={sent.includes(t.id)}>
                      <button className={row} onClick={() => onOpen(t.project_id, { request: t.id })}>
                        <span className="min-w-0 flex-1">
                          <span className="block text-read-up font-medium"><RowTitle title={t.title} parts={t.title_parts} /></span>
                          {/* On the phone, and for who looks at it, the day has a line of its own. */}
                          <span className="mt-0.5 block text-note-up tabular-nums text-ink-2">
                            {t.client ? (
                              <span className={cx("block", acts && "sm:inline")}>
                                {t.client}
                                <span className={cx("hidden", acts && "sm:inline")}>, </span>
                              </span>
                            ) : null}
                            <span className={cx("block first-letter:uppercase", t.client && acts && "sm:inline", when?.late && "text-warn")}>{when ? withBack(when.text[0].toLowerCase() + when.text.slice(1), { ...t, eta: t.eta, status: t.status as Task["status"] }, va, tz) : t.status === "in_progress" ? "in progress" : t.seen_by ? notStarted(t) : "not started yet"}</span>
                          </span>
                          <FilesNotThrough taskId={t.id} />
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                      </button>
                    </Fold>
                    );
                  })}
                </ul>
                {withShown.length < withVa.length ? (
                  <div className="border-t border-line px-4 py-1.5">
                    <Button variant="link" size="sm" onClick={home.showAll}>
                      Show all {withVa.length}
                    </Button>
                  </div>
                ) : null}
              </Card>
            ) : null}
            <Finished projects={projects} tz={tz} onOpen={(project, request) => onOpen(project, { request })} />
            {/* What is finished there has no other way in. */}
            {own ? (
              <Button variant="link" size="sm" className="mt-3" onClick={() => onOpen(own.id)}>
                {OWN_CARD}
              </Button>
            ) : null}
          </section>}

          <section className="mt-7">
            <SectionTitle
              right={
                acts ? (
                  <Button size="sm" onClick={acts.newClient}>
                    New client
                  </Button>
                ) : null
              }
            >
              All clients
            </SectionTitle>
            <Clients clients={clientsOnly(projects)} offered={offered} notRead={notReadTold} va={va} user={user} tz={tz} onOpen={onOpen} />
          </section>
        </>
      ) : null}
    </>
  );
}
