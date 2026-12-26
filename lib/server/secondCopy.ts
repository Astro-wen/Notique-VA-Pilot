/** A conversation that could not be read, and the copy of it that was added after it. */
interface Talk {
  title: string;
  status: string;
  created_at: string;
}

const READ = ["ready", "in_review", "submitted", "escalated"];
/** What a second conversation with the same title has behind it, see titleWithDay: ", Dec 25" or ", Dec 25, 5:52 PM". */
const DAY_BEHIND = /, [A-Z][a-z]{2} \d{1,2}(?:, \d{1,2}:\d{2} [AP]M)?$/;
/** What a computer puts behind the name of a file that is there already: " (1)". */
const COPY_BEHIND = /\s*\(\d{1,2}\)$/;
/** The titles the product gives by itself, see titleFor in components/AddEventDialog.tsx. Two of them can be two conversations. */
const NO_NAME = /^(?:voice memo|recording|texts|conversation|note) (?:about|with) /;

/** Of these conversations of one client, those that could not be read, without the ones a later conversation with the same title stands for. */
export function stillUnread<T extends Talk>(talks: T[]): T[] {
  const named = (title: string) => (title.trim().replace(COPY_BEHIND, "") || title.trim()).toLowerCase();
  const titles = new Set(talks.map((t) => named(t.title)));
  const titleOf = (t: Talk) => {
    const alone = named(t.title.trim().replace(COPY_BEHIND, "").replace(DAY_BEHIND, ""));
    return titles.has(alone) ? alone : named(t.title);
  };
  return talks.filter((t) => t.status === "failed" && (NO_NAME.test(titleOf(t)) || !talks.some((x) => READ.includes(x.status) && Date.parse(x.created_at) > Date.parse(t.created_at) && titleOf(x) === titleOf(t))));
}
