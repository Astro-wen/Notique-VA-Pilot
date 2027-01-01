"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { agoWords } from "@/lib/client/format";
import { bySpoken, currentClients } from "@/lib/ownCard";
import { offerLine } from "@/lib/client/offer";
import { MANY, hasWords } from "@/lib/client/words";
import type { ProjectListItem } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { Button, Card, Fold, Input, cx } from "../ui";
import { useStays } from "../wayBack";

/** Offers shown before "Show all". */
const OFFERS = 3;

/** Clients with a conversation that could not be read, shown before "Show all". */
const NOT_READ = 3;

/** The clients the assistant has offers for that wait for a yes. Those on a past one stay on its row. */
export const offering = (projects: ProjectListItem[]): ProjectListItem[] => currentClients(projects).filter((p) => p.suggested);

/** What the assistant can do for this client. */
function Offer({ client: { offer, suggested = 1 }, va, user }: { client: ProjectListItem; va: string | null; user?: string }) {
  return offer ? <RowTitle title="" parts={offerLine(va, offer, suggested, user)} /> : null;
}

/** What the assistant offers, by client, right under the heading that says nothing waits. Each opens the client at the offers. */
export function Offers({ clients, va, user, onOpen }: { clients: ProjectListItem[]; /** Her assistant's first name. */ va: string | null; /** The first name of the User. */ user?: string; onOpen: (id: string) => void }) {
  const [all, setAll] = useStays("all offers", false);
  const shown = all || clients.length <= OFFERS + 1 ? clients : clients.slice(0, OFFERS);
  return (
    <Card className="mt-3 overflow-hidden" data-tour="home-offers">
      <ul className="divide-y divide-line">
        {shown.map((p) => (
          <li key={p.id}>
            <button className="btn row-press flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => onOpen(p.id)}>
              <span className="min-w-0 flex-1">
                <span className="mb-0.5 block [overflow-wrap:anywhere] text-read-lg font-semibold">{p.client_name}</span>
                <span className="block [overflow-wrap:anywhere] text-read tabular-nums text-ink-2"><Offer client={p} va={va} user={user} /></span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {shown.length < clients.length ? (
        <div className="border-t border-line px-4 py-1.5">
          <Button variant="link" size="sm" onClick={() => setAll(true)}>
            Show all {clients.length}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/** The clients with a conversation that could not be read and that does not wait on the User. */
export const withNotRead = (projects: ProjectListItem[]): ProjectListItem[] => currentClients(projects).filter((p) => p.not_read?.length);

/** Those of them who have a line at the top of home. The others are behind "Show all" and keep the line on their row. */
export const notReadShown = (clients: ProjectListItem[], all: boolean): ProjectListItem[] => (all || clients.length <= NOT_READ + 1 ? clients : clients.slice(0, NOT_READ));

/** What could not be read, by client, in the words of the client's page. Each opens the client there. */
export function NotRead({ clients, shown, alone, va, className, onAll, onOpen }: { clients: ProjectListItem[]; shown: ProjectListItem[]; /** The User has one client, so nobody has to be told whose it is. */ alone: boolean; /** Her assistant's first name. */ va: string | null; className?: string; onAll: () => void; onOpen: (id: string, conversation: string) => void }) {
  return (
    <div className={cx("space-y-2.5", className)} data-tour="home-not-read">
      {shown.map((p) => {
        const failed = p.not_read ?? [];
        const what = failed.length > 1 ? `${failed.length} conversations with ${p.client_name}` : alone ? `"${failed[0].title}"` : `a conversation with ${p.client_name}`;
        return (
          <div key={p.id} className="flex">
            <button className="btn row-press -mx-2 -my-1 flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1 text-left text-read-sm-up text-ink-2 hover:text-ink" onClick={() => onOpen(p.id, failed[0].id)}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {/* A second try is promised only where each of them gets one. */}
                We could not read {what}.{failed.some((f) => f.unreadable) ? null : ` ${va ?? "We"} will try again.`}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
            </button>
          </div>
        );
      })}
      {shown.length < clients.length ? (
        <Button variant="link" size="sm" onClick={onAll}>
          Show all {clients.length}
        </Button>
      ) : null}
    </div>
  );
}

/** All clients of the User, the one spoken to last first, with the past ones folded at the end. A search looks through both. */
export function Clients({ clients, offered = [], notRead = [], va, user, tz, onOpen }: { clients: ProjectListItem[]; /** Those whose offers stand at the top of home already. */ offered?: ProjectListItem[]; /** Those whose conversation that could not be read stands there. */ notRead?: ProjectListItem[]; /** Her assistant's first name. */ va: string | null; /** The first name of the User. */ user?: string; tz?: string; onOpen: (id: string, at?: { show: string }) => void }) {
  const [find, setFind] = useStays("find a client", "");
  const [all, setAll] = useStays("all clients", false);
  const [showPast, setShowPast] = useStays("past clients", false);
  // On a phone the keyboard covers the lower half, where the results would be. So a touch brings the field up under the header.
  const field = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(0);
  useLayoutEffect(() => {
    if (touched) field.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [touched]);
  const current = [...currentClients(clients)].sort(bySpoken);
  const past = clients.filter((p) => p.archived_at);
  const many = clients.length >= MANY;
  const words = many ? find.trim() : "";
  const found = words ? [...current, ...past].filter((p) => hasWords(p.client_name, words)) : all ? current : current.slice(0, MANY);
  if (clients.length === 0) return <p className="mt-1 text-read-sm-up text-ink-2">No clients yet.</p>;
  // The row of a client with an offer opens the client there.
  const names = (p: ProjectListItem) => !!p.offer && !offered.includes(p);
  const rows = (list: ProjectListItem[]) => list.map((p) => <Row key={p.id} client={p} offers={names(p)} failTold={notRead.includes(p)} va={va} user={user} tz={tz} marked={!!words && !!p.archived_at} onOpen={() => (names(p) ? onOpen(p.id, { show: "offers" }) : onOpen(p.id))} />);
  return (
    <>
      {many ? (
        <Input
          ref={field}
          type="search"
          className="mt-2 scroll-mt-16"
          aria-label="Find a client"
          placeholder="Find a client"
          autoComplete="off"
          enterKeyHint="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onFocus={() => window.matchMedia("(pointer: coarse)").matches && setTouched((n) => n + 1)}
          // Left empty, the page gets its own height back. A moment later, so the row under the finger is still there for the tap.
          onBlur={() => window.setTimeout(() => document.activeElement !== field.current && !field.current?.value.trim() && setTouched(0), 300)}
        />
      ) : null}
      {/* It stays up there when one client is left: the header and its gap, the field and the foot of the page take 172px. */}
      <div className={touched ? "min-h-[calc(100lvh-172px)]" : undefined}>
        {words && found.length === 0 ? (
          <p className="mt-3 text-read text-ink-2 [overflow-wrap:anywhere]" role="status">
            No client named &quot;{words}&quot;.
          </p>
        ) : (
          <Card className="mt-2 overflow-hidden" data-tour="project-list">
            {found.length ? <ul className="divide-y divide-line">{rows(found)}</ul> : null}
            {!words && found.length < current.length ? (
              <div className="border-t border-line px-4 py-1.5">
                <Button variant="link" size="sm" onClick={() => setAll(true)}>
                  Show all {current.length}
                </Button>
              </div>
            ) : null}
            {!words && past.length ? (
              <div className={cx(current.length > 0 && "border-t border-line")}>
                <button className="btn row-press flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
                  <span className="min-w-0 flex-1 text-read-up font-medium">
                    Past clients<span className="ml-2 text-note font-normal tabular-nums text-ink-3">{past.length}</span>
                  </span>
                  <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 turn", showPast && "rotate-180")} aria-hidden />
                </button>
                <Fold open={showPast} enter>
                  <ul className="divide-y divide-line border-t border-line">{rows(past)}</ul>
                </Fold>
              </div>
            ) : null}
          </Card>
        )}
      </div>
    </>
  );
}

function Row({ client: p, offers, failTold, va, user, tz, marked, onOpen }: { client: ProjectListItem; /** It says what the assistant offers. */ offers: boolean; failTold: boolean; va: string | null; user?: string; tz?: string; marked: boolean; onOpen: () => void }) {
  const small = "mt-0.5 block text-note-up tabular-nums text-ink-3";
  // What waits on her is said above.
  const failed = (p.failed_events ?? 0) - (p.waiting ?? []).filter((r) => r.kind === "unread").length;
  return (
    <li>
      <button className="btn row-press flex w-full items-center gap-3 px-4 py-3 text-left" onClick={onOpen}>
        <span className="min-w-0 flex-1">
          <span className="block [overflow-wrap:anywhere] text-read-up font-medium">{p.client_name}</span>
          {marked ? <span className={small}>Past client</span> : null}
          <span className={small}>{p.last_activity ? `Last conversation ${agoWords(p.last_activity, tz)}` : "No conversations yet"}</span>
          {failed > 0 && !failTold ? <span className={small}>Could not read {failed === 1 ? "a conversation" : `${failed} conversations`}</span> : null}
          {offers ? <span className="mt-0.5 block [overflow-wrap:anywhere] text-read-sm-up tabular-nums text-accent"><Offer client={p} va={va} user={user} /></span> : null}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
      </button>
    </li>
  );
}
