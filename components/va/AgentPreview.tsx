"use client";
import { ArrowLeft } from "lucide-react";
import { AgentProject } from "../agent/Project";
import { Button } from "../ui";
import type { VaNav } from "./Console";

export function AgentPreview({ nav, projectId }: { nav: VaNav; projectId: string }) {
  return (
    <div className="mx-auto max-w-md">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <Button size="sm" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={() => nav.go("project", { id: projectId })}>
          Back to project
        </Button>
        <span className="text-[13px] text-ink-3">What {nav.agent.name.split(" ")[0]} sees</span>
      </div>
      <div className="rounded-[28px] border border-line-strong bg-page p-4">
        <AgentProject projectId={projectId} preview />
      </div>
    </div>
  );
}
