"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { firstName } from "@/lib/client/who";
import type { HomePreview } from "@/lib/types";
import { Home, useHome } from "../agent/Home";
import { AgentProject } from "../agent/Project";
import { Button, ErrorNote, Spinner, useLoad } from "../ui";
import type { VaNav } from "./Console";

/**
 * What the User sees on the phone: a client, or without one the home. client: where the VA came from. Its tab and its
 * ticket go along, for the way back.
 */
export function AgentPreview({ nav }: { nav: VaNav }) {
  const router = useRouter();
  const params = useSearchParams();
  const at = (key: string) => params.get(key) ?? undefined;
  const projectId = at("id");
  const client = projectId ?? at("client");
  // Back to the tab and the ticket the VA left, and from there to where the day's work was.
  const left = { tab: at("tab"), task: at("task"), from: at("from") };
  const userId = at("agent") ?? nav.agent.id;
  return (
    <div className="mx-auto max-w-md">
      <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {client ? (
          <Button size="sm" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={() => nav.go("project", { id: client, ...left })}>
            {left.task ? "Back to ticket" : "Back to client"}
          </Button>
        ) : null}
        {/* The User in the address may be closed, or served by somebody else. Then the page says that instead. */}
        {userId === nav.agent.id ? <span className="ml-auto text-[13px] text-ink-3">What {nav.agent.name.split(" ")[0]} sees</span> : null}
      </div>
      <div className="rounded-[28px] border border-line-strong bg-page p-4">
        {projectId ? (
          <AgentProject
            key={projectId}
            projectId={projectId}
            preview
            openRequest={at("request")}
            show={at("show")}
            onBack={() => nav.go("preview", { client: projectId, ...left })}
            onRequestClosed={() => {
              const rest = new URLSearchParams(params);
              rest.delete("request");
              router.replace(`/va?${rest}`, { scroll: false });
            }}
          />
        ) : (
          <HomeOf key={userId} userId={userId} user={userId === nav.agent.id ? firstName(nav.agent.name) ?? undefined : undefined} onOpen={(id, on) => nav.go("preview", { id, ...on, ...(id === client ? left : { from: left.from }) })} />
        )}
      </div>
    </div>
  );
}

/** The home of this User, from what the User's own phone reads. */
function HomeOf({ userId, user, onOpen }: { userId: string; user?: string; onOpen: (projectId: string, at?: { request: string } | { show: string }) => void }) {
  const { data, error, reload } = useLoad(() => rpc<HomePreview>("previewHome", { agent_id: userId }), [userId], { refreshMs: 30000 });
  const home = useHome(data?.projects ?? null, data?.timezone);
  if (!data) return error ? <ErrorNote message={error} onRetry={() => reload()} /> : <Spinner />;
  return <Home projects={data.projects} home={home} va={firstName(data.assistant)} user={user} tz={data.timezone} newAssistant={data.new_assistant} onOpen={onOpen} onChanged={() => reload(true)} />;
}
