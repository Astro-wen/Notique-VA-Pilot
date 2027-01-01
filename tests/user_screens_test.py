"""
Clicks through the user's screens in a real browser, against a stand-in backend.

No account, password or live data is involved: the page runs locally, the browser is given a made-up
session, and every /api/rpc call is answered from the small in-memory state below. The data shapes were
copied from real responses. Each step checks two things: the page sent the right call, and the screen
then shows the right thing.

Run:  npx next build && npx next start -p 3111 &   then   python3 tests/user_screens_test.py
"""
import base64, copy, json, os, sys, time
from playwright.sync_api import Locator, Page, sync_playwright

BASE = os.environ.get("BASE", "http://localhost:3111")
PID = "b608a951-0000-4000-8000-000000000001"
UID = "a7082b6f-0000-4000-8000-000000000002"
EV1, EV2 = "e0000001-0000-4000-8000-000000000001", "e0000002-0000-4000-8000-000000000002"
NOW = "2026-12-14T17:10:28.245+00:00"
HOLDS = "Dana asked Jarvis to add Irvine to the home search."
SUMMARY = HOLDS + " He will send the list on Thursday, December 17."


def fact(i, section, tag, subject, statement, unverified=False, due=None, task=None):
    return {
        "id": f"f000000{i}-0000-4000-8000-00000000000{i}", "event_id": EV2 if unverified else EV1, "project_id": PID, "section": section,
        "statement": statement, "ai_statement": None, "confidence": None, "verdict": "pending" if unverified else "approved",
        "change_type": "new", "changed_from": None, "supersedes_id": None, "follow_up_date": due, "follow_up_condition": None,
        "evidence": [{"idx": 1, "quote": "Sure. I'll send you the list.", "line_id": "l1", "speaker": "Jarvis", "start_ms": None}],
        "suggested_task": task, "origin": "ai", "resolved_at": None, "verified_by": None if unverified else "va1", "verified_at": None if unverified else NOW,
        "position": i, "created_at": NOW, "tag": tag, "subject": subject, "verified_by_name": None if unverified else "Aaron Wen",
        "unverified": unverified, "unsure": False, "event_title": "Texts: add Irvine to the list" if unverified else "Office meeting", "event_occurred_at": NOW,
    }


def task(i, status, via, title):
    return {
        "id": f"t000000{i}-0000-4000-8000-00000000000{i}", "number": 100 + i, "project_id": PID, "agent_id": UID, "title": title,
        "description": "Details for " + title, "category": "Research", "status": status, "origin_fact_id": None, "origin_event_id": EV2,
        "requested_via": via, "eta": None, "est_minutes": 60, "logged_ms": 0, "timer_started_at": None, "assigned_at": NOW if status != "suggested" else None,
        "delivered_at": None, "agent_feedback": None, "created_by": None, "created_at": NOW, "project_name": "Dana Whitfield (run test)",
        "origin_event_title": "Texts: add Irvine to the list", "promised": None,
    }


def fresh_state():
    return {
        "facts": [
            fact(1, "next_steps", "User", "Jarvis", "Jarvis will send Dana the Tustin and Irvine list on Thursday, December 17.", True, "2026-12-17"),
            fact(2, "needs", "Must have", None, "Dana wants homes in Irvine as well as Tustin.", True),
            fact(3, "next_steps", "User", "Jarvis", "Jarvis will draft a note to Linda Park about the settlement money."),
            fact(4, "next_steps", "Client", "Dana", "Dana will send Jarvis her pre-approval letter tonight.", False, "2026-12-14"),
            fact(5, "needs", "Must have", None, "The home needs three bedrooms."),
            fact(6, "properties", "Ruled out", "55 Alder Court", "Dana ruled out 55 Alder Court because of the steps."),
            fact(7, "people", "Influences", "Dana's mother", "Dana's mother: moving in with Dana's sister in February."),
        ],
        "confirm": [dict(fact(8, "questions", None, None, "Would Dana consider a condo instead of a single-family home?"), verdict="insufficient"),
                    dict(fact(9, "budget", "Budget", None, "Dana can go up to $900,000."), verdict="insufficient")],
        "tasks": [
            task(1, "received", "auto", "Look up property tax rates for each shortlisted home"),
            dict(task(2, "received", "auto", "Build the Tustin and Irvine shortlist for Thursday"), origin_fact_id="f0000001-0000-4000-8000-000000000001"),
            task(3, "suggested", None, "Prepare a call sheet for the listing agent"),
        ],
        "calls": [],
    }


S = fresh_state()
PROJECT = {"id": PID, "agent_id": UID, "client_name": "Dana Whitfield (run test)", "deal_type": "buyer", "area": None, "budget": None, "created_by": UID, "created_at": NOW, "archived_at": None}
ME = {"profile": {"id": UID, "email": "jarvis@example.test", "name": "Jarvis Lin", "role": "agent", "company": None, "timezone": "America/Los_Angeles", "onboarded_at": NOW, "created_at": NOW}, "agents": [], "assistant": "VA1"}


def event(eid, title, status):
    return {"id": eid, "project_id": PID, "agent_id": UID, "title": title, "event_type": "text", "source": "text_upload", "occurred_at": NOW, "duration_sec": None, "status": status,
            "status_changed_at": NOW, "error": None, "due_at": "2026-12-15T17:00:00+00:00", "audio_path": None, "source_name": None, "summary": SUMMARY,
            "checks": {}, "speaker_map": {}, "review_ms": 0, "escalation_note": None, "submitted_at": NOW if status == "submitted" else None, "created_at": NOW, "settles": []}


def visible_tasks():
    return [t for t in S["tasks"] if t["status"] not in ("dismissed", "cancelled")]


def promised(t):
    """The day the user promised, read from the note the request came from, as on the server."""
    return t.get("needed_by") or next((f["follow_up_date"] for f in S["facts"] if f["id"] == t["origin_fact_id"]), None)


def waiting_rows():
    """What waits on the user, as the server orders it: questions first, then the news she has not opened, then finished work."""
    asked = [{"kind": "question", "id": S["question"]["task_id"], "text": S["question"]["text"], "by": "VA1", "request": S["question"].get("request")}] if S.get("question") else []
    return asked + [{"kind": "note", "id": f["id"], "text": f["statement"], "by": "VA1"} for f in S["confirm"] if f["section"] == "questions"] + S.get("news", [])


def handle(fn, a):
    S["calls"].append((fn, a))
    by = lambda rows, key: next(r for r in rows if r["id"] == a[key])
    if fn == "me":
        return ME
    if fn == "notiqueContact":
        return S.get("contact")
    if fn == "updateMe":
        ME.update(phone=a.get("phone", ME.get("phone")), profile=dict(ME["profile"], name=a["name"]))
        return {"ok": True}
    if fn == "saveMyTimezone":
        ME.update(timezone_answered=a.get("chosen", False) or a["timezone"] == ME["profile"]["timezone"], profile=dict(ME["profile"], timezone=a["timezone"]))
        return ME["profile"]
    if fn == "listProjects":
        ts = visible_tasks()
        return [dict(PROJECT, event_count=2, pending_events=1, open_tasks=len(ts), needs_answer=int(bool(S.get("question"))), waiting=waiting_rows(),
                     suggested=sum(t["status"] == "suggested" for t in ts), offer=next(({"title": t["title"]} for t in ts if t["status"] == "suggested"), None), in_progress=sum(t["status"] == "received" for t in ts),
                     with_assistant=[{"id": t["id"], "title": t["title"], "title_parts": t.get("title_parts"), "eta": t["eta"], "status": t["status"], "promised": promised(t), "day_kind": t.get("day_kind"), "day_time": t.get("day_time"), "is_request": bool(t.get("is_request")), "seen_by": t.get("seen_by"), "description": t["description"].split("\n")[0], "maybe_dropped": t.get("maybe_dropped")} for t in ts if t["status"] == "received"],
                     failed_events=len(S.get("not_read", [])), not_read=S.get("not_read", []), to_confirm=sum(f["section"] != "questions" for f in S["confirm"]), last_activity=NOW)]
    if fn == "getProject":
        return {"project": dict(PROJECT, **S.get("own", {})), "agent": {"id": UID, "name": "Jarvis Lin", "timezone": "America/Los_Angeles"}, "va": {"id": "va1", "name": "VA1"},
                "events": [e for e in (event(EV2, "Texts: add Irvine to the list", "ready"), dict(event(EV1, "Office meeting", "submitted"), verified_by="Aaron Wen"), *S.get("earlier", [])) if e["id"] != S.get("moved")], "processingEvents": 0,
                "facts": [f for f in S["facts"] if not f["resolved_at"]], "historyFacts": [], "needsInput": S["confirm"], "userDeclined": [], "tasks": [dict(t, promised=promised(t)) for t in visible_tasks()], "cancelled": [t for t in S["tasks"] if t["status"] == "cancelled"], "files": S.get("files", []),
                "shareLink": None, "pendingEvents": 1, "pendingDue": "2026-12-15T17:00:00+00:00", "pendingList": [], "lastVerified": {"at": NOW, "by": "Aaron Wen"}, "watches": [], "failedUploads": []}
    if fn == "moveEvent":
        S["moved"] = a["event_id"]
        return {"project_id": "p2", "client_name": a["client_name"]}
    if fn == "deleteRefused":
        return {"why": None, "cancels": 0 if a.get("event_id") == "u3" else 2}
    if fn == "pollProject":
        return {"working": 0, "changed": False}
    if fn == "getTask":
        t = by(S["tasks"], "task_id")
        return {"task": dict(t, promised=promised(t)), "project": PROJECT, "messages": [], "files": [], "contextEvents": []}
    if fn == "answerFact":
        if a["answer"] == "undo":
            f = S.pop("answered")
            S["facts"] = [x for x in S["facts"] if x["id"] != f["id"]]
            S["confirm"].append(f)
            return {"ok": True}
        f = by(S["confirm"], "fact_id")
        S["confirm"].remove(f)
        S["answered"] = copy.deepcopy(f)
        if a["answer"] == "answer":
            return {"ok": True}
        if a["answer"] != "no":
            # A note put right carries what it said before, as on the server. One only confirmed does not.
            before = {"corrected_from": f["statement"], "corrected_from_day": f["follow_up_date"]} if a["answer"] == "fix" else {}
            S["facts"].append(dict(f, verdict="approved", statement=a.get("statement") or f["statement"], confirmed_by_user=True, verified_by_name="Jarvis Lin", **before))
        return {"ok": True, "verdict": "declined" if a["answer"] == "no" else "approved", "suggested_tasks": 0}
    if fn == "correctFact":
        f = by(S["facts"], "fact_id")
        # The request that came from this note carries the correction too, as on the server.
        requests = sum(t["origin_fact_id"] == f["id"] and t["status"] in ("suggested", "received", "in_progress", "waiting") for t in S["tasks"])
        if a.get("undo"):
            f.update(S.pop("corrected"))
        elif "statement" in a or "follow_up_date" in a:
            S["corrected"] = {k: f.get(k) for k in ("statement", "follow_up_date", "confirmed_by_user", "corrected_from", "corrected_from_day")}
            if not f.get("confirmed_by_user"):
                f.update(corrected_from=f["statement"], corrected_from_day=f["follow_up_date"])
            f.update(statement=a.get("statement", f["statement"]), confirmed_by_user=True)
            if "follow_up_date" in a:
                f["follow_up_date"] = a["follow_up_date"]
        return {"ok": True, "changed": True, "requests": requests}
    if fn == "createTask":
        t = dict(task(4, "received", "in_app", a["title"]), description=a.get("description") or "", needed_by=a.get("needed_by"), is_request=True)
        S["tasks"].append(t)
        return t
    if fn == "cancelTask":
        by(S["tasks"], "task_id")["status"] = "cancelled"
        return {"ok": True}
    if fn == "keepTask":
        by(S["tasks"], "task_id")["maybe_dropped"] = None
        return {"ok": True}
    if fn == "assignTask":
        t = by(S["tasks"], "task_id")
        t.update(status="received", requested_via="in_app", assigned_at=NOW)
        return t
    if fn == "dismissTask":
        by(S["tasks"], "task_id")["status"] = "suggested" if a.get("undo") else "dismissed"
        return {"ok": True}
    if fn == "resolveFact":
        by(S["facts"], "fact_id")["resolved_at"] = None if a.get("undo") else NOW
        return {"ok": True}
    return {}


def last_call(fn):
    return next((a for f, a in reversed(S["calls"]) if f == fn), None)


RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


# Two presses within half a second at one place are a double press, and the second one does nothing to what moved there. A person
# has to see the new button first, so these presses wait for that long. The checks of a double tap press by place, and do not wait.
LAST = {"at": 0.0, "place": None}


def paced(press, spot):
    def run(self, *args, **kw):
        target = spot(self, args)
        try:
            box = target.bounding_box(timeout=300)
        except Exception:
            box = None
        place = box and (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        left = 0.55 - (time.monotonic() - LAST["at"])
        # What stands lower now may still be on its way up.
        near = not place or not LAST["place"] or (abs(place[0] - LAST["place"][0]) < 60 and abs(place[1] - LAST["place"][1]) < 240)
        if left > 0 and near:
            time.sleep(left)
        try:
            return press(self, *args, **kw)
        finally:
            LAST.update(at=time.monotonic(), place=place)

    return run


Page.click = paced(Page.click, lambda page, args: page.locator(args[0]).first)
Locator.click = paced(Locator.click, lambda it, args: it.first)
Locator.tap = paced(Locator.tap, lambda it, args: it.first)


def main():
    jwt = ".".join(base64.urlsafe_b64encode(json.dumps(p).encode()).decode().rstrip("=") for p in ({"alg": "HS256", "typ": "JWT"}, {"sub": UID, "exp": int(time.time()) + 31536000, "role": "authenticated"})) + ".sig"
    session = {"access_token": jwt, "refresh_token": "made-up", "token_type": "bearer", "expires_in": 31536000, "expires_at": int(time.time()) + 31536000,
               "user": {"id": UID, "aud": "authenticated", "role": "authenticated", "email": "jarvis@example.test", "app_metadata": {}, "user_metadata": {}, "created_at": NOW}}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1280, "height": 900}, timezone_id="America/Los_Angeles")
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        # The stand-in data is written around NOW. Without this the "Check due" banner goes stale once that day has passed.
        page.clock.set_fixed_time(NOW)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        broken = {"listProjects"}

        def rpc_route(route):
            body = json.loads(route.request.post_data or "{}")
            if body.get("fn") in broken:
                return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": handle(body.get("fn"), body.get("args") or {})}))

        page.route("**/api/rpc", rpc_route)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        text = lambda: page.inner_text("body")
        low = lambda: text().lower()
        receipt = lambda words: page.locator("[role=status]", has_text=words)

        def undo(words):
            """Takes back the answer whose line says `words`, and waits until that line has left the page.
            While it folds away it can still be read, and the next answer often says the same words: a step
            that waited for those words found the old line and looked before the new answer was there."""
            receipt(words).locator("button:has-text('Undo')").click()
            receipt(words).wait_for(state="detached")

        groups = page.locator("section h3 button")

        def open_groups():
            while page.locator("section h3 button[aria-expanded=false]").count():
                page.locator("section h3 button[aria-expanded=false]").first.click()

        # 1. Home
        page.goto(f"{BASE}/agent")
        page.wait_for_selector("main [role=alert]")
        check("A home that cannot load says so and offers another try", page.locator("main button:has-text('Try again')").count() == 1, page.inner_text("main"))
        broken.clear()
        page.click("main button:has-text('Try again')")
        page.wait_for_selector("text=Dana Whitfield (run test)")
        if page.locator("button:has-text('Skip tour')").count():
            page.click("button:has-text('Skip tour')")
        t = text()
        top = page.inner_text("[data-tour='home-waiting']")
        check("Home reads out the question on a note, and counts only the other note", "VA1 has a question" in top and "Would Dana consider a condo" in top and "1 note to confirm" in top, top)
        check("A suggestion waits on nobody. It stands quietly on the client's row", "VA1 can" not in top and "VA1 can prepare a call sheet for the listing agent" in page.inner_text("[data-tour='project-list']"), t[:300])
        check("The heading is followed by what waits, and the button stands above it", page.locator("[data-tour='add-conversation']").bounding_box()["y"] < page.locator("h1").bounding_box()["y"] < page.locator("[data-tour='home-waiting']").bounding_box()["y"])
        check("Home shows the requests already with the assistant", "Build the Tustin and Irvine shortlist" in t)
        first = page.locator("[data-tour='home-with'] li").first.inner_text()
        check("The request with a promised day comes first and names the day", "Build the Tustin" in first and "promised for Thu, Dec 17" in first, first)
        moved = next(t for t in S["tasks"] if t["title"].startswith("Build the Tustin"))
        words = moved["description"]
        # A showing says its day and time, a question can be read from home, and a doubt says where it comes from
        other = next(t for t in S["tasks"] if t["title"].startswith("Look up property tax"))
        moved.update(day_kind="for", day_time="10:30 AM")
        other.update(maybe_dropped="Dana called back")
        S["question"] = {"task_id": moved["id"], "text": "Do you want the $225 sweep or the $450 sample?"}
        page.goto(f"{BASE}/agent")
        page.locator("[data-tour='home-waiting'] >> text=$225 sweep").wait_for()
        wait = page.inner_text("[data-tour='home-waiting']")
        S["question"]["request"] = dict(moved, status="waiting", promised="2026-12-17", eta="2026-12-18T18:00:00Z")
        page.goto(f"{BASE}/agent")
        page.locator("[data-tour='home-waiting'] >> text=$225 sweep").wait_for()
        asks = page.locator("[data-tour='home-waiting'] button", has_text="$225 sweep").inner_text()
        check("A time that misses the promised day is said under the question", "Finished work expected Fri, Dec 18, 10:00 AM. For Thu, Dec 17 at 10:30 AM." in asks, asks)
        S["question"]["request"].update(eta="2026-12-16T18:00:00Z")
        page.goto(f"{BASE}/agent")
        page.locator("[data-tour='home-waiting'] >> text=$225 sweep").wait_for()
        asks = page.locator("[data-tour='home-waiting'] button", has_text="$225 sweep").inner_text()
        check("A question says when the work is expected, also in time", "Finished work expected Wed, Dec 16, 10:00 AM" in asks, asks)
        S["question"].pop("request")
        check("Home reads the question out, and says which conversation raised a doubt", "VA1 has a question" in wait and "$225 sweep or the $450 sample?" in wait and 'After "Dana called back"' in wait, wait)
        check("A request that asks is one row, and not a second one with the assistant", "Build the Tustin" not in page.inner_text("[data-tour='home-with']"))
        page.click("[data-tour='home-waiting'] button:has-text('$225 sweep')")
        page.wait_for_selector("[data-modal] >> text=Build the Tustin and Irvine shortlist")
        check("One tap on the question opens that request, with the day of the showing", "request=t0000002" in page.url and "For Thu, Dec 17 at 10:30 AM" in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
        moved.update(day_kind=None, day_time=None)
        other.update(maybe_dropped=None)
        S.pop("question")
        # What another VA wrote and cancelled carries her name on home, finished work is named, and one tap opens it
        S["news"] = [{"kind": "wrote", "id": other["id"], "text": "The county sent two rates.", "by": "Bea"}, {"kind": "cancelled", "id": moved["id"], "text": "Order the sign", "by": "Bea"}] + [{"kind": "ready", "id": f"{n}-{moved['id']}", "text": f"Email number {n}"} for n in range(1, 6)]
        page.goto(f"{BASE}/agent")
        page.wait_for_selector("text=Bea wrote")
        wait = page.inner_text("[data-tour='home-waiting']")
        check("Home says what Bea wrote and cancelled, and names finished work", all(x in wait for x in ("The county sent two rates.", "Bea cancelled: Order the sign", "Ready: Email number 1", "Ready: Email number 3", "Show all 5")) and "Email number 4" not in wait, wait)
        page.click("text=Show all 5")
        check("Show all shows the rest", "Ready: Email number 5" in page.inner_text("[data-tour='home-waiting']"))
        page.click("[data-tour='home-waiting'] button:has-text('Bea wrote')")
        page.wait_for_selector("[data-modal] >> text=Look up property tax rates")
        check("One tap on what Bea wrote opens that request", "request=t0000001" in page.url)
        S.pop("news")
        moved.update(title=moved["title"] + " up to $790,000", description=f"Jarvis changed the day from Wednesday, December 16 to Thursday, December 17.\n\n{words} up to $790,000", changed_since=[{"statement": "Dana can pay $815,000.", "before": "Dana can pay $790,000.", "at": NOW, "checked": False, "by_user": False}, {"statement": "Dana wants a yard.", "before": None, "at": NOW, "checked": False, "by_user": True}])
        moved.update(title_parts=[{"text": moved["title"][:-8]}, {"text": "$790,000", "now": "$815,000"}])
        page.goto(f"{BASE}/agent")
        page.locator("[data-tour='home-with'] li", has_text="now promised for Thu, Dec 17").wait_for()
        check("A request whose day was changed says so on home", "Build the Tustin" in page.locator("[data-tour='home-with'] li", has_text="now promised for Thu, Dec 17").inner_text())
        row = page.locator("[data-tour='home-with'] button", has_text="Build the Tustin and Irvine shortlist")
        check("An old amount in a title is struck on home, with the new one behind it", row.locator("s").all_inner_texts() == ["$790,000"] and "up to $790,000 $815,000" in row.inner_text(), row.inner_text())
        check("Home leaves out that something changed. The opened request says what", "Changed since" not in page.inner_text("[data-tour='home-with']"))
        row.click()
        page.wait_for_selector("[data-modal] >> text=Changed since you promised this")
        sheet = page.inner_text("[data-modal]")
        check("The request tells the change once, and marks what nobody checked", sheet.count("changed the day") == 1 and "You changed the day from" in sheet and sheet.count("Not checked yet") == 1, sheet)
        check("A change she corrected herself says so", sheet.count("Corrected by you") == 1, sheet)
        check("An amount in the name that changed since is struck through, with the new one behind it", page.locator("[data-modal] h2 s").all_inner_texts() == ["$790,000"] and "up to $790,000 $815,000" in sheet, sheet)
        check("The request says where it came from, and not what was written for the assistant", sheet.count('From a promise you made in "Texts: add Irvine to the list".') == 1 and "Details for" not in sheet, sheet)
        was, late = dict(moved), {"statement": "Dana can pay $830,000.", "before": "Dana can pay $815,000.", "at": NOW, "checked": True, "by_user": False}
        moved.update(status="delivered", delivered_at=NOW, changed_after=[late])
        page.reload()
        page.wait_for_selector("[data-modal] >> text=The request")
        sheet = page.inner_text("[data-modal]")
        check("Finished work lists what changed after it, and not what changed before", "Changed since you promised this" not in sheet and "Dana wants a yard." not in sheet, sheet)
        moved.clear()
        moved.update(was)
        page.reload()
        page.wait_for_selector("[data-modal] >> text=Changed since you promised this")
        moved.update(title=moved["title"].replace(" up to $790,000", ""), description=words, changed_since=[], title_parts=None)
        page.wait_for_selector("[data-modal] >> text=Build the Tustin and Irvine shortlist")
        check("A request on home opens that request", "request=t0000002" in page.url)
        page.click("[data-modal] button[aria-label='Close']")
        page.wait_for_selector("[data-modal]", state="detached")
        page.wait_for_url(lambda u: "request=" not in u)
        check("Closing it stays on Requests", page.locator("[role=tab][aria-selected=true]").inner_text().startswith("Requests"))
        page.click("button:has-text('All clients')")
        page.click("button:has-text('New request')")
        page.wait_for_selector("[data-modal] textarea")
        check("With one client, a new request is already for that client", page.locator("[data-modal] select").input_value() == PID)
        page.locator("[data-modal] textarea").first.fill("Find a sitter for Saturday's showings")
        check("A new request does not ask for a day", page.locator("[data-modal] input[type=date]").count() == 0)
        page.click("[data-modal] button:has-text('Add a day you need it by')")
        page.fill("[data-modal] input[type=date]", "2026-12-18")
        page.click("[data-modal] button:has-text('Send to VA1')")
        page.wait_for_selector("[data-tour='home-with'] li >> text=Find a sitter")
        first = page.locator("[data-tour='home-with'] li").first.inner_text()
        check("The day she needs it by goes with it and shows on its row", (last_call("createTask") or {}).get("needed_by") == "2026-12-18" and "needed by Fri, Dec 18" in first, first)
        check("A request sent from home stays in view, at the top", last_call("createTask") is not None and "Find a sitter" in first and "project=" not in page.url, first)
        S["tasks"] = [t for t in S["tasks"] if not t["title"].startswith("Find a sitter")]
        page.locator("button:has-text('Dana Whitfield (run test)')").first.click()
        page.wait_for_selector("text=Can you confirm?")
        page.wait_for_timeout(600)
        if page.locator("button:has-text('Skip tour')").count():
            page.click("button:has-text('Skip tour')")

        # 2. Deal status
        closed = groups.count() and groups.evaluate_all("(all) => all.every((b) => b.getAttribute('aria-expanded') === 'false')")
        check("The groups of notes start closed", closed)
        open_groups()
        page.wait_for_timeout(600)
        t = text()
        check("The newest conversation says when the assistant checks its notes", "Not checked yet. VA1 checks the notes by 9:00 AM tomorrow." in t)
        check("A suggestion alone opens no Waiting on you. It stands as one quiet line", page.locator("[data-tour='waiting']").count() == 0 and "Waiting on you" not in t and page.locator("p:has-text('VA1 can do 1 thing for you') button:has-text('See')").count() == 1)
        check("Promises are the first group", groups.first.inner_text().startswith("Promises"), groups.first.inner_text())
        check("The note to confirm is asked on the page itself", "Would Dana consider a condo" in page.locator("#to-confirm").inner_text())
        check("With checked and unchecked notes side by side, only the unchecked ones are marked, and the numbers of an unchecked conversation too", t.count("Not checked yet") == 4 and page.locator("div:has(> h3:text-is('Numbers and dates'))").inner_text().split("\n") == ["Numbers and dates", "Not checked yet"] and "Verified by" not in t, str(t.count("Not checked yet")))
        check("Under Criteria a note says how firm it is, in the line with its date", t.count("Must have") == 2 and page.locator("#section-needs span:text-is('Must have')").count() == 2 and t.count("Must have") == page.locator("#section-needs").inner_text().count("Must have"), str(t.count("Must have")))
        check("No other note carries a label", not any(x in t for x in ("Ruled out", "You promised", "Dana promised", "Open question")))
        done_buttons = page.locator("button:visible", has_text="Mark done").count()
        check("Mark done is offered on verified promises only (2 of 3)", done_buttons == 2, f"{done_buttons} buttons")

        # 3. A question gets an answer in the user's own words
        row = page.locator("#to-confirm .divide-y > div").filter(has_text="Would Dana consider a condo")
        check("A question offers a box and no Yes, Correct it or Not true", row.locator("textarea").count() == 1 and row.locator("button:has-text('Send answer')").count() == 1 and row.locator("button:has-text('That is right'), button:has-text('Correct it'), button:has-text('Not true')").count() == 0)
        row.locator("button:has-text('Send answer')").click()
        page.wait_for_selector("text=Write your answer first.")
        check("An empty answer is not sent", last_call("answerFact") is None)
        box = page.locator("textarea[aria-label^='Your answer: Would Dana']")
        box.fill("Only in Irvine.")
        box.dispatch_event("keydown", {"key": "Enter", "keyCode": 229, "isComposing": True, "bubbles": True})
        page.wait_for_timeout(300)
        check("Enter does not send while a Chinese input method is composing", last_call("answerFact") is None)
        box.press("Enter")
        receipt("Sent to VA1.").wait_for()
        c = last_call("answerFact") or {}
        check("Enter sends the answer in the user's own words", c.get("answer") == "answer" and c.get("words") == "Only in Irvine." and c.get("asked") is None, str(c))
        undo("Sent to VA1.")
        box.wait_for()
        check("Undo brings the question back with the words in the box", (last_call("answerFact") or {}).get("answer") == "undo" and box.input_value() == "Only in Irvine.")
        row.locator("button:has-text('Send answer')").click()
        receipt("Sent to VA1.").wait_for()
        receipt("Sent to VA1.").wait_for(state="detached", timeout=15000)

        # 3. Can you confirm?
        page.click("button:has-text('That is right')")
        receipt("Added.").wait_for()
        check("That is right sends the answer", (last_call("answerFact") or {}).get("answer") == "yes")
        open_groups()
        check("The confirmed item moves into the profile as Confirmed by you", "Confirmed by you" in text() and "Corrected by you" not in text() and page.locator("#to-confirm").count() == 0)
        undo("Added.")
        page.wait_for_selector("#to-confirm")
        check("Undo brings the item back", (last_call("answerFact") or {}).get("answer") == "undo")
        page.click("#to-confirm button:has-text('Correct it')")
        page.wait_for_selector("textarea")
        page.fill("textarea", "Dana can go up to $950,000.")
        page.click("button:has-text('Save')")
        receipt("Added.").wait_for()
        c = last_call("answerFact") or {}
        check("Correct it sends the corrected wording", c.get("answer") == "fix" and c.get("statement") == "Dana can go up to $950,000.")
        open_groups()
        check("The corrected wording shows in the profile", "Dana can go up to $950,000." in text())
        check("ra4-2: a note put right under Can you confirm says Corrected by you", "Corrected by you" in text() and "Confirmed by you" not in text())
        undo("Added.")
        page.wait_for_selector("#to-confirm")
        page.click("button:has-text('Not true')")
        receipt("Removed.").wait_for()
        page.locator("#to-confirm, p", has_text="Dana can go up to $900,000").last.wait_for(state="detached")
        check("Not true removes the item and says so", (last_call("answerFact") or {}).get("answer") == "no" and "Dana can go up to $900,000" not in text())

        # A date put right in the newest conversation
        before = SUMMARY in text()
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the Tustin and Irvine list on Friday, December 18.")
        check("The day under the words follows them", page.input_value("input[type=date]") == "2026-12-18", page.input_value("input[type=date]"))
        page.click("button:has-text('Save')")
        receipt("Corrected by you").wait_for()
        c = last_call("correctFact") or {}
        check("A corrected date sends the wording and the day", c.get("statement", "").endswith("Friday, December 18.") and c.get("follow_up_date") == "2026-12-18", str(c))
        check("The correction says the assistant has it", "Corrected by you. VA1 has the change." in text())
        check("The new day stands in the corrected sentence, and not once more under it", "list on Friday, December 18." in text() and "Due Fri, Dec 18" not in text() and "Dec 17" not in text(), text()[:600])
        check("The summary strikes the older day, with the new one behind it", before and SUMMARY.replace("December 17.", "December 17 Friday, December 18.") in text() and "Thursday, December 17" in page.locator("s").all_inner_texts() and "Written before your correction." not in text(), str(page.locator("s").all_inner_texts()))
        undo("Corrected by you")
        check("Undo brings the old day back", (last_call("correctFact") or {}).get("undo") is True and "list on Thursday, December 17" in text() and SUMMARY in text())

        # Words for a day that count from today, and words that name none
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the list tomorrow.")
        check("Tomorrow moves the day", page.input_value("input[type=date]") == "2026-12-15", page.input_value("input[type=date]"))
        page.fill("textarea", "Jarvis will send Dana the list by December 18, not Thursday, December 17.")
        check("The deadline counts and not the day it no longer is", page.input_value("input[type=date]") == "2026-12-18" and "When is it due?" not in text(), page.input_value("input[type=date]"))
        page.fill("textarea", "Jarvis will send Dana the list by December 18 or 19.")
        check("Two days in the sentence ask which one it is", "When is it due?" in text() and page.locator("button:has-text('Keep Thu, Dec 17')").count() == 1 and page.input_value("input[type=date]") == "", page.input_value("input[type=date]"))
        for words in ("by next Tuesday", "after Monday", "by Friday"):
            page.fill("textarea", f"Jarvis will send Dana the list {words}.")
            check(f"A day that is not a full date is asked for: {words}", "When is it due?" in text() and page.input_value("input[type=date]") == "")
        page.fill("textarea", "Jarvis will send Dana the list.")
        calls = len(S["calls"])
        page.click("button:has-text('Save')")
        check("Words that name no day ask for it and save nothing", "When is it due?" in text() and page.input_value("input[type=date]") == "" and not any(f == "correctFact" for f, _ in S["calls"][calls:]))
        page.click("button:has-text('No due day')")
        receipt("Corrected by you").wait_for()
        c = last_call("correctFact") or {}
        check("Her answer to the question saves at once", c.get("statement") == "Jarvis will send Dana the list." and c.get("follow_up_date", "") is None and page.locator("textarea").count() == 0, str(c))
        page.locator("p", has_text="Written before your correction.").wait_for()
        check("Where nothing can be struck the summary says that it is older", SUMMARY in text())
        undo("Corrected by you")
        page.locator("p", has_text="Written before your correction.").wait_for(state="detached")
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the Tustin and Irvine list on Thursday, December 17, after lunch.")
        page.click("button:has-text('Save')")
        receipt("Corrected by you").wait_for()
        check("A day that was not moved in the box is not sent", "follow_up_date" not in (last_call("correctFact") or {}), str(last_call("correctFact")))
        undo("Corrected by you")
        # Asked about the day of a showing
        showing = next(f for f in S["facts"] if f["statement"].startswith("Jarvis will send Dana"))
        showing.update(day_kind="for", day_time=None)
        page.reload()
        page.wait_for_selector("button[aria-label^='Change: Jarvis will send Dana']")
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        check("The day of a showing is not called due", page.locator("label:has(input[type=date])").inner_text().strip() == "Day: Thu, Dec 17", page.locator("label:has(input[type=date])").inner_text())
        page.fill("textarea", "Jarvis will send Dana the list on Saturday.")
        page.click("button:has-text('Save')")
        page.wait_for_selector("text=Which day?")
        check("The question about a showing does not say due", page.locator("button:text-is('No day')").count() == 1 and "When is it due?" not in text() and "Set the day." in text())
        page.fill("input[type=date]", "2026-12-19")
        receipt("Corrected by you").wait_for()
        check("A day picked as the answer saves at once", (last_call("correctFact") or {}).get("follow_up_date") == "2026-12-19", str(last_call("correctFact")))
        undo("Corrected by you")
        showing.update(day_kind=None)
        page.reload()
        page.wait_for_selector("button[aria-label^='Change: Jarvis will send Dana']")
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the list tomorrow.")
        page.click("button:has-text('Save')")
        receipt("Corrected by you").wait_for()
        c = last_call("correctFact") or {}
        check("Her words are saved as she typed them, with the day beside them", c.get("statement") == "Jarvis will send Dana the list tomorrow." and c.get("follow_up_date") == "2026-12-15", str(c))
        undo("Corrected by you")

        # Only the day is changed. The sentence follows, and Save saves.
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("input[type=date]", "2026-12-19")
        check("A date that is not a deadline in the sentence stays, and nothing is asked", page.input_value("textarea").endswith("list on Thursday, December 17.") and "The sentence now says" not in text() and "When is it due?" not in text(), page.input_value("textarea"))
        page.click("button:has-text('Cancel')")
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the list by Thursday, December 17.")
        page.fill("input[type=date]", "2026-12-19")
        page.locator("p", has_text='The sentence now says "by Saturday, December 19".').wait_for()
        check("Another day by hand moves the deadline in the sentence, in the box", page.input_value("textarea") == "Jarvis will send Dana the list by Saturday, December 19.", page.input_value("textarea"))
        page.click("button:has-text('Requests')")
        page.click("button:has-text('Deal status')")
        check("A look at another tab keeps what is being typed", page.input_value("textarea") == "Jarvis will send Dana the list by Saturday, December 19." and page.input_value("input[type=date]") == "2026-12-19")
        page.click("button:has-text('All clients')")
        page.locator("[data-tour='project-list'] button").first.click()
        page.wait_for_selector("textarea")
        check("A look at another client keeps it too", page.input_value("textarea") == "Jarvis will send Dana the list by Saturday, December 19." and page.input_value("input[type=date]") == "2026-12-19", page.input_value("textarea"))
        page.click("button:has-text('Save')")
        receipt("Corrected by you").wait_for()
        c = last_call("correctFact") or {}
        check("Save saves both", c.get("statement", "").endswith("by Saturday, December 19.") and c.get("follow_up_date") == "2026-12-19", str(c))
        undo("Corrected by you")
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the list by Thursday, December 17.")
        page.fill("input[type=date]", "2026-12-21")
        page.click("button:has-text('Keep my words')")
        check("Keep my words puts her sentence back", page.input_value("textarea").endswith("by Thursday, December 17.") and page.input_value("input[type=date]") == "2026-12-21", page.input_value("textarea"))
        page.click("button:has-text('Save')")
        receipt("Corrected by you").wait_for()
        c = last_call("correctFact") or {}
        check("Her words and the picked day are saved as they stand", c.get("statement", "").endswith("by Thursday, December 17.") and c.get("follow_up_date") == "2026-12-21", str(c))
        check("The old day in her words is struck through, and the new one stands under it", "Thursday, December 17" in page.locator("s").all_inner_texts() and "Now due Mon, Dec 21" in text(), str(page.locator("s").all_inner_texts()))
        undo("Corrected by you")

        # The same correction once more, seen from the request that came from the note
        page.click("button[aria-label^='Change: Jarvis will send Dana']")
        page.fill("textarea", "Jarvis will send Dana the Tustin and Irvine list on Friday, December 18.")
        page.click("button:has-text('Save')")
        receipt("Corrected by you").wait_for()
        page.click("button:has-text('Requests')")
        with_her = page.locator("section", has=page.locator("h2:text-is('With VA1')"))
        with_her.wait_for()
        check("The request shows the new day too", "Promised for Fri, Dec 18" in with_her.inner_text(), with_her.inner_text())
        page.click("button:has-text('Deal status')")
        open_groups()

        # 4. Mark done
        page.locator("button:visible", has_text="Mark done").first.click()
        receipt("Marked done.").wait_for()
        page.wait_for_timeout(600)  # the handled row fades and folds away before it is gone
        check("Mark done closes a promise", last_call("resolveFact") is not None and page.locator("button:visible", has_text="Mark done").count() == 1)

        # 5. Requests
        page.click("button:has-text('Requests')")
        with_her.wait_for()
        rows = with_her.locator("li")
        check("Requests lists everything with the assistant in one group, by day, with no button on a row", rows.count() == 2 and with_her.locator("button").count() == 2 and page.locator("text=Promised to your client").count() == 0, with_her.inner_text())
        check("The Requests tab carries no number", page.locator("[role=tab][aria-selected=true]").inner_text().strip() == "Requests")
        rows.first.locator("button").click()
        page.click("[data-modal] button:has-text('Cancel request')")
        page.wait_for_selector("[data-modal] h2:text-is('Cancel this request?')")
        check("Cancel asks first", last_call("cancelTask") is None)
        check("Nobody has started, so nobody will stop", "will stop working on it" not in text())
        page.locator("[data-modal] button:has-text('Cancel request')").last.click()
        page.wait_for_selector("[data-modal] >> text=Cancelled")
        page.locator("[data-modal] button[aria-label='Close']").last.click()
        page.wait_for_selector("[data-modal]", state="detached")
        rows.nth(1).wait_for(state="detached")
        check("Cancel in the opened request cancels it", last_call("cancelTask") is not None and rows.count() == 1, with_her.inner_text())
        rows.first.locator("button").click()
        page.click("[data-modal] button:has-text('Edit request')")
        page.wait_for_timeout(600)
        check("Edit opens the request editor, with the name and the day and nothing written for the assistant", page.locator("[data-modal] input").count() >= 1 and page.locator("[data-modal] textarea:has-text('Details for')").count() == 0)
        page.locator("[data-modal]").last.locator("button:text-is('Cancel')").click()
        page.wait_for_function("document.querySelectorAll('[data-modal]').length === 1")
        page.click("[data-modal] button[aria-label='Close']")
        page.wait_for_selector("[data-modal]", state="detached")
        page.click("button:has-text('Dismiss')")
        receipt("Suggestion dismissed.").wait_for()
        check("Dismiss removes a suggestion", last_call("dismissTask") is not None and "va1 can do this for you" not in low())
        undo("Suggestion dismissed.")
        page.wait_for_selector("h2:has-text('VA1 can do this for you')")
        check("Undo brings the suggestion back", (last_call("dismissTask") or {}).get("undo") is True)
        # The same from inside the open request: the card closes and the line stands where the row was.
        page.locator("button:has-text('Prepare a call sheet for the listing agent')").first.click()
        page.wait_for_selector("[data-modal] >> text=Suggested follow-up")
        page.click("[data-modal] button:has-text('Dismiss')")
        receipt("Suggestion dismissed.").wait_for()
        page.wait_for_selector("[data-modal]", state="detached")
        undo("Suggestion dismissed.")
        page.wait_for_selector("button:has-text('Prepare a call sheet for the listing agent')")
        check("Dismiss inside the open request answers in the list, with Undo", (last_call("dismissTask") or {}).get("undo") is True)
        page.click("button:has-text('Send to VA1')")
        receipt("Sent to VA1.").wait_for()
        check("Send turns a suggestion into a request", last_call("assignTask") is not None and "va1 can do this for you" not in low())

        # Somebody else was first
        def too_late(route):
            if json.loads(route.request.post_data or "{}").get("fn") not in ("assignTask", "dismissTask"):
                return route.fallback()
            late_task["status"] = then
            route.fulfill(status=409, content_type="application/json", body=json.dumps({"error": "This suggestion was already sent or dismissed."}))

        page.route("**/api/rpc", too_late)
        for press, then, line in (("Send to VA1", "dismissed", "This was dismissed, not sent."), ("Send to VA1", "received", "Already sent to VA1."), ("Dismiss", "received", "Already sent to VA1.")):
            late_task = task(20, "suggested", None, "Compare two title companies")
            S["tasks"].append(late_task)
            page.goto(f"{BASE}/agent?project={PID}")
            page.click("[role=tab]:has-text('Requests')")
            page.locator("section", has=page.locator("h2:has-text('VA1 can do this for you')")).locator(f"button:has-text('{press}')").click()
            receipt(line).wait_for()
            page.wait_for_timeout(600)
            check(f"hu2-06: {press} on one that was {then} meanwhile says what is true in the place of the row", page.locator("main button:has-text('Send to VA1')").count() == 0 and "already sent or dismissed" not in low(), low()[:300])
            S["tasks"].remove(late_task)
        page.unroute("**/api/rpc", too_late)

        # 6. Phone width
        page.set_viewport_size({"width": 390, "height": 844})
        S["confirm"] = [dict(fact(9, "budget", "Budget", None, "Dana can go up to $900,000."), verdict="insufficient")]
        S["tasks"] += [task(6, "suggested", None, "List three title companies"), dict(task(7, "received", "auto", "Order the sign"), needed_by="2026-12-11")]
        page.goto(f"{BASE}/agent")
        late = page.locator("[data-tour='home-with'] li", has_text="Order the sign")
        late.wait_for()
        check("A day that has passed says so in words", "Was promised for Fri, Dec 11" in late.inner_text(), late.inner_text())
        page.click("[data-tour='home-waiting'] button:has-text('1 note to confirm')")
        page.wait_for_selector("#to-confirm")
        box = page.locator("#to-confirm").bounding_box()
        check("A note on home opens the client page at that card", page.locator("[role=tab][aria-selected=true]").inner_text() == "Deal status" and 56 <= box["y"] < 700, str(box))
        page.click("p:has-text('for you') button:has-text('See')")
        idea = page.locator("button:has-text('List three title companies')")
        idea.wait_for()
        box = idea.bounding_box()
        check("See opens the requests at the suggestions", page.locator("[role=tab][aria-selected=true]").inner_text().startswith("Requests") and 56 <= box["y"] < 700, str(box))
        S["confirm"] = [dict(fact(8, "questions", None, None, words), verdict="insufficient", id=f"question-{n}") for n, words in enumerate(("Is it her mother who may help?", "Will the piano come along?", "Which Wednesday is the walk through?"))]
        page.goto(f"{BASE}/agent")
        page.click("[data-tour='home-waiting'] button:has-text('Which Wednesday')")
        page.wait_for_selector("#to-confirm textarea")
        first = page.locator("#to-confirm textarea").first
        box = first.bounding_box()
        check("The question she tapped on home is the first one, with its answer box in view", "Which Wednesday" in first.get_attribute("aria-label") and page.locator("#to-confirm textarea").count() == 3 and 56 <= box["y"] < 500, str(box))
        older = dict(fact(5, "budget", "Budget", None, "Dana has $430,000 for the purchase.", True), id="older", event_id="earlier")
        S["facts"].append(older)
        S["earlier"] = [dict(event("earlier", "Dana called from work", "in_review"), occurred_at="2026-12-10T18:00:00+00:00")]
        page.goto(f"{BASE}/agent?project={PID}")
        page.click("button[aria-label='Change: Dana has $430,000 for the purchase.']")
        page.fill("textarea[aria-label='Correct this note'], label:has-text('Correct this note') textarea", "Dana has $425,000 for the purchase.")
        page.click("main button:text-is('Save')")
        page.wait_for_selector("main li:has-text('Dana has $425,000') >> text=Corrected by you")
        check("A number in an earlier conversation nobody has checked can be fixed too", (last_call("correctFact") or {}).get("fact_id") == "older" and text().count("Latest conversation") == 1)
        S["facts"].remove(older)
        S.pop("earlier")
        S.pop("corrected", None)
        S["confirm"] = []
        S["tasks"] = [t for t in S["tasks"] if t["title"] not in ("List three title companies", "Order the sign")]
        page.reload()
        page.wait_for_selector("text=All clients")
        page.click("button:has-text('Deal status')")
        page.wait_for_timeout(500)
        overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check("Nothing spills off the side at phone width", overflow <= 1, f"overflow {overflow}px")
        page.screenshot(path="/tmp/user_screens_phone.png")

        # 7. An account on another clock than the phone
        ME.update(timezone_answered=False, profile=dict(ME["profile"], timezone="America/Chicago"))
        S["tasks"].append(dict(task(5, "received", "auto", "Find two house cleaners"), maybe_dropped="Dana called"))
        page.goto(f"{BASE}/agent")
        page.click("button:has-text('Use Pacific time')")
        page.locator("button:has-text('Use Pacific time')").wait_for(state="detached")
        check("A phone on another clock is asked about once, and the answer is saved", (last_call("saveMyTimezone") or {}).get("timezone") == "America/Los_Angeles")
        page.reload()
        page.wait_for_selector("text=Dana Whitfield (run test)")
        check("It is not asked again", "Keep Central time" not in text())
        asks = page.locator("[data-tour='home-waiting'] li", has_text="Still need this?")
        asks.first.wait_for()
        check("d45: the question is always the same, with the name of the request under it", "Still need this?\nFind two house cleaners" in asks.first.inner_text(), asks.first.inner_text())
        check("A request that may be off is a question under Waiting on you", "Find two house cleaners" not in page.locator("[data-tour='home-with']").inner_text() and "Nothing is waiting on you" not in text())
        page.click("button:has-text('Still need it')")
        receipt("Still with VA1.").wait_for()
        check("Still need it puts the request back with the assistant", "Find two house cleaners" in page.locator("[data-tour='home-with']").inner_text())
        undo("Still with VA1.")
        asks.first.wait_for()
        check("Undo asks again, and nothing was sent", last_call("keepTask") is None)
        page.click("button:has-text('Still need it')")
        receipt("Still with VA1.").wait_for()
        receipt("Still with VA1.").wait_for(state="detached")
        check("Without Undo the answer is sent once and the question is gone", sum(f == "keepTask" for f, _ in S["calls"]) == 1 and "Still need" not in text())
        S["tasks"][-1]["maybe_dropped"] = "Dana called"
        page.reload()
        page.click("button:has-text('Still need it')")
        page.locator("[data-tour='project-list'] button").first.click()
        page.wait_for_selector("text=All clients")
        page.wait_for_timeout(500)
        check("Leaving the page sends the answer at once", sum(f == "keepTask" for f, _ in S["calls"]) == 2)
        S["tasks"][-1]["maybe_dropped"] = "Dana called"
        page.goto(f"{BASE}/agent")
        asks.first.wait_for()
        asks.first.locator("button:has-text('Cancel request')").click()
        page.click("[data-modal] button:has-text('Cancel request')")
        receipt("Request cancelled.").wait_for()
        check("Cancel request asks once and cancels it", S["tasks"][-1]["status"] == "cancelled")

        # 8. Back on the phone, and words not sent yet
        page.locator("[data-tour='project-list'] button").first.click()
        page.click("button:has-text('Requests')")
        row = page.locator("button:has-text('Prepare a call sheet for the listing agent')").first
        row.click()
        page.locator("[data-modal] textarea").fill("Call after 3 PM, please")
        page.go_back()
        page.wait_for_selector("[data-modal]", state="detached")
        check("Back closes a request and stays with the client", "project=" in page.url and page.locator("[role=tab][aria-selected=true]").inner_text().startswith("Requests"))
        row.click()
        page.wait_for_selector("[data-modal] textarea")
        check("Words not sent yet are still in the box", page.input_value("[data-modal] textarea") == "Call after 3 PM, please")
        page.click("[data-modal] button[aria-label='Close']")
        page.wait_for_selector("[data-modal]", state="detached")
        page.click("button:text-is('New request')")
        page.wait_for_selector("[data-modal]")
        page.go_back()
        page.wait_for_selector("[data-modal]", state="detached")
        check("uc3j-2: Back closes a window nobody typed in and stays with the client", "project=" in page.url and page.locator("[role=tab]").count() > 0, page.url)

        # A conversation on the wrong client
        page.click("[role=tab]:has-text('Conversations')")
        wrong = page.locator("main button:text-matches('^(Wrong client|Move or delete)$')")
        wrong.first.wait_for()
        check("A verified conversation somebody else added cannot be moved by the User", wrong.count() == 1)
        S["earlier"] = [dict(event("e0000007-0000-4000-8000-000000000007", "Her own verified call", "submitted"), verified_by="Aaron Wen", by_user=True)]
        page.reload()
        page.click("[role=tab]:has-text('Conversations')")
        page.wait_for_selector("text=Her own verified call")
        check("A verified one she added herself can", wrong.count() == 2)
        check("The button says Delete only where it can be deleted", wrong.all_inner_texts() == ["Wrong client", "Move or delete"], str(wrong.all_inner_texts()))
        wrong.nth(1).click()
        page.wait_for_selector("[data-modal] select")
        check("The window says who checks it again", "VA1 checks it again." in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
        page.click("[data-modal] button:text-is('Delete')")
        page.wait_for_selector("[data-modal] button:text-is('Keep')")
        check("Deleting says that it is for good", "are deleted for good." in page.inner_text("[data-modal]"))
        page.wait_for_selector("[data-modal] >> text=2 requests that came from it are deleted too.")
        page.click("[data-modal] button:text-is('Keep')")
        page.click("[data-modal] button:text-is('Cancel')")
        S.pop("earlier")
        page.reload()
        page.click("[role=tab]:has-text('Conversations')")
        page.wait_for_selector("text=Her own verified call", state="detached")
        wrong.first.click()
        page.select_option("[data-modal] select", "new")
        page.click("[data-modal] button:text-is('Move')")
        check("A new client needs a name", last_call("moveEvent") is None and "Enter the client name." in page.inner_text("[data-modal]"))
        check("What she did not add herself has no Delete", page.locator("[data-modal] button:text-is('Delete')").count() == 0)
        page.fill("[data-modal] input", "Ona Reyes")
        page.click("[data-modal] button:text-is('Move')")
        page.wait_for_selector("text=Moved to Ona Reyes.")
        page.wait_for_selector("text=Texts: add Irvine to the list", state="detached")
        check("Moved, it leaves the list", last_call("moveEvent") == {"event_id": EV2, "client_name": "Ona Reyes"}, str(last_call("moveEvent")))

        # 9. Help asks the assistant, and a day that falls before the assistant is back is said
        page.clock.set_fixed_time("2026-12-25T02:00:00Z")
        page.goto(f"{BASE}/help")
        page.click("button:has-text('Send VA1 a request')")
        page.wait_for_selector("[data-modal] >> text=New request")
        page.locator("[data-modal] textarea").first.fill("Shortlist of three condos")
        page.click("button:has-text('Add a day you need it by')")
        page.fill("[data-modal] input[type=date]", "2026-12-28")
        check("A day the assistant is there for needs no line", "is back" not in page.inner_text("[data-modal]"))
        page.fill("[data-modal] input[type=date]", "2026-12-27")
        page.wait_for_selector("[data-modal] >> text=VA1 is back Monday.")
        # hd-7: last January is a slip of the year, and the words stay
        sent = sum(f == "createTask" for f, _ in S["calls"])
        page.fill("[data-modal] input[type=date]", "2026-01-02")
        page.click("button:has-text('Send to VA1')")
        page.wait_for_selector("[data-modal] >> text=That day has passed. Choose another one.")
        check("A day that has passed is not sent", sum(f == "createTask" for f, _ in S["calls"]) == sent and page.locator("[data-modal] textarea").first.input_value() == "Shortlist of three condos")
        # hu-05: a reload loses nothing of it
        page.fill("[data-modal] input[type=date]", "2026-12-27")
        page.reload()
        page.click("button:has-text('Send VA1 a request')")
        page.wait_for_selector("[data-modal] >> text=Restored from earlier.")
        check("The words and the day of a request are there again after a reload", (page.locator("[data-modal] textarea").first.input_value(), page.input_value("[data-modal] input[type=date]")) == ("Shortlist of three condos", "2026-12-27"))
        # hd-1: too long for the details is said, never cut
        page.locator("[data-modal] textarea").nth(1).fill("word " * 401)
        page.click("button:has-text('Send to VA1')")
        page.wait_for_selector("[data-modal] >> text=This is too long. Put the rest in a file or a message.")
        page.locator("[data-modal] textarea").nth(1).fill("")
        page.click("button:has-text('Send to VA1')")
        page.wait_for_selector("text=Sent to VA1.")
        check("Ask in Help sends a request with its day", (last_call("createTask") or {}).get("needed_by") == "2026-12-27")
        blank = lambda: page.locator("[data-modal] textarea").first.input_value() == "" and page.locator("[data-modal] >> text=Restored from earlier.").count() == 0
        page.click("button:has-text('Send VA1 a request')")
        check("Sent, the next one starts empty", blank())
        page.locator("[data-modal] textarea").first.fill("Not this one")
        page.click("[data-modal] button:text-is('Cancel')")
        page.click("button:has-text('Send VA1 a request')")
        check("Cancelled, nothing of it comes back", blank())
        page.locator("[data-modal] textarea").first.fill("A slip of the finger")
        page.click("[data-modal] button[aria-label='Close']")
        page.click("button:has-text('Send VA1 a request')")
        check("Closed with the X, the words wait", page.locator("[data-modal] textarea").first.input_value() == "A slip of the finger")
        page.click("[data-modal] button:text-is('Clear text')")
        check("Clear text empties the form", blank())
        page.click("[data-modal] button:text-is('Cancel')")
        page.goto(f"{BASE}/agent")
        page.wait_for_selector("[data-tour='home-with'] >> text=Shortlist of three condos")
        check("Home does not say that VA1 is away", "is back" not in text())
        S["tasks"][-1].update(eta="2026-12-29T01:00:00Z")
        page.goto(f"{BASE}/agent")
        late = page.locator("[data-tour='home-with'] li", has_text="Shortlist of three condos")
        late.wait_for()
        check("A time after the day she needs it says both", "Expected Mon, Dec 28, 5:00 PM. Needed by Sun, Dec 27." in " ".join(late.inner_text().split()), late.inner_text())

        # 10. Whom she can reach, and her own details
        page.goto(f"{BASE}/help")
        page.wait_for_selector("text=Who can see what I add?")
        page.click("text=Are my notes checked?")
        check("Help says who checks the notes", "VA1 checks every note against what was said. Until then" in " ".join(text().split()), text())
        ME.update(assistant=None)
        page.reload()
        page.click("text=Are my notes checked?")
        page.wait_for_selector("text=Every note is checked against what was said.")
        check("ra-4: with nobody assigned Help speaks of no assistant there", "Your assistant checks" not in text(), text())
        ME.update(assistant="VA1")
        page.reload()
        page.wait_for_selector("text=Who can see what I add?")
        check("Help names nobody until the admin has", "Not happy with something?" not in text() and "How do I stop" not in text())
        S["contact"] = {"name": "Dora", "phone": "+13105550123", "email": None}
        ME.update(assistant_phone="+13105550147")
        page.goto(f"{BASE}/help")
        page.wait_for_selector("text=Not happy with something?")
        check("Help says whom to text or call", "Text or call Dora at (310) 555 0123." in " ".join(text().split()))
        page.click("text=How do I stop, or get a copy of my notes and files?")
        check("Help says how she stops and takes a copy", "Tell Dora. You get your clients, notes and files, and we delete everything here if you ask." in " ".join(text().split()), text())
        page.goto(f"{BASE}/agent")
        page.click("[aria-label='Account menu']")
        check("The menu texts and calls the assistant", [page.locator(f"[role=menuitem]:has-text('{w} VA1')").get_attribute("href") for w in ("Text", "Call")] == ["sms:+13105550147", "tel:+13105550147"])
        page.click("[role=menuitem]:has-text('Your details')")
        page.wait_for_selector("[data-modal] >> text=Dora can change it.")
        page.locator("[data-modal] input").nth(1).fill("310 555 0188")
        page.click("[data-modal] button:text-is('Save')")
        page.wait_for_selector("text=Saved.")
        check("She saves her name and her number", last_call("updateMe") == {"name": "Jarvis Lin", "phone": "310 555 0188"}, str(last_call("updateMe")))
        zones = lambda: [a["timezone"] for f, a in S["calls"] if f == "saveMyTimezone"]
        before = zones()
        for zone, sent, line in [("America/New_York", ["America/New_York"], "Times now show in Eastern time."), ("America/New_York", ["America/New_York"], "Saved."), ("America/Los_Angeles", ["America/New_York", "America/Los_Angeles"], "Times now show in Pacific time.")]:
            page.wait_for_selector(f"text={line}", state="detached", timeout=15000)
            page.click("[aria-label='Account menu']")
            page.click("[role=menuitem]:has-text('Your details')")
            page.locator("[data-modal] select").select_option(zone)
            page.click("[data-modal] button:text-is('Save')")
            page.wait_for_selector(f"text={line}")
            check(f"ud2j-5: {zone} is an answer when this computer is elsewhere", last_call("saveMyTimezone").get("chosen") is (True if len(sent) == 1 else None), str(last_call("saveMyTimezone")))
            check(f"udj-2: she changes her time zone, and one that stays is not sent ({zone}, {len(sent)})", zones()[len(before):] == sent, str(zones()))

        # 11. A request about no client, with an hour and a file that does not go through, and one note about several clients
        S["tasks"][-1].update(status="cancelled")
        page.goto(f"{BASE}/agent")
        page.click("button:has-text('New request')")
        choice = page.locator("[data-modal] select").first
        choice.select_option(label="No client")
        page.locator("[data-modal] textarea").first.fill("Flyer for the open house")
        page.click("button:has-text('Add a day you need it by')")
        check("The hour is asked for only once there is a day", page.locator("[data-modal] input[type=time]").count() == 0)
        page.fill("[data-modal] input[type=date]", "2026-12-28")
        page.fill("[data-modal] input[type=time]", "15:00")
        page.set_input_files("[data-modal] input[type=file]", {"name": "report.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4"})
        before = sum(f == "createTask" for f, _ in S["calls"])
        page.click("button:has-text('Send to VA1')")
        page.wait_for_selector('[data-modal] >> text=Your request was sent. "report.pdf" did not go through.')
        sent = last_call("createTask")
        check("It goes with no client, its day and its hour", (sent["project_id"], sent["needed_by"], sent["needed_time"]) == ("none", "2026-12-28", "15:00"), str(sent))
        page.click("[data-modal] button:text-is('Try again')")
        page.wait_for_timeout(800)
        check("Trying the file again makes no second request", sum(f == "createTask" for f, _ in S["calls"]) == before + 1)
        page.locator("[data-modal] button:text-is('Close')").last.click()
        # hu2-01: the row and the request say it, also after the page was away. Opened, the row is quiet again.
        page.reload()
        row = page.locator("[data-tour='home-with'] li", has_text="Flyer for the open house")
        row.wait_for()
        check("A file that did not go is said on the row of its request", '"report.pdf" did not go through.' in row.inner_text(), row.inner_text())
        # The stand in gives every request that is made one id. The cancelled one goes.
        S["tasks"] = [t for t in S["tasks"] if t["id"] != S["tasks"][-1]["id"] or t is S["tasks"][-1]]
        page.goto(f"{BASE}/agent?project={PID}&request={S['tasks'][-1]['id']}")
        page.wait_for_selector("[data-modal] p[role=alert]:has-text('did not go through.')")
        check("A request nobody started says what comes next", "VA1 will give you a time and send the finished work here." in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
        page.goto(f"{BASE}/agent")
        row.wait_for()
        check("Once the request was opened the row says it no more", "did not go through" not in row.inner_text(), row.inner_text())
        S["tasks"][-1].update(seen_by="VA1", needed_by=None)
        page.goto(f"{BASE}/agent")
        seen = page.locator("[data-tour='home-with'] li", has_text="Flyer for the open house")
        seen.wait_for()
        check("A request the assistant opened says so", "VA1 has seen it" in seen.inner_text(), seen.inner_text())
        S["own"] = {"client_name": "Other requests", "is_own": True}
        page.goto(f"{BASE}/agent?project={PID}")
        page.wait_for_selector("h1:has-text('Other requests')")
        check("The page of requests about no client has its requests and files, and nothing of a client", page.get_by_role("tab").all_inner_texts() == ["Requests", "Files"] and page.locator("text=Flyer for the open house").count() == 1 and page.locator("text=Latest conversation").count() == 0, text())
        del S["own"]
        page.goto(f"{BASE}/agent")
        page.click("[data-tour='add-conversation']")
        page.click("[data-modal] button:has-text('Note')")
        options = page.locator("[data-modal] select option").all_inner_texts()
        check("Several clients stands just before New client", options[-2:] == ["Several clients", "New client"], str(options))
        # es-es-4, ep-ep3: before a recording is chosen, and not where nobody else is in it
        page.click("[data-modal] button:text-is('Back')")
        page.click("[data-modal] button:has-text('Recording')")
        rule = page.locator("[data-modal] >> text=Everyone in the conversation must agree to be recorded.")
        check("The form for a recording says that everyone must agree", rule.count() == 1)
        page.set_input_files("[data-modal] input[type=file]", {"name": "walk.m4a", "mimeType": "audio/mp4", "buffer": b"abc"})
        page.click("[data-modal] >> text=Just me talking after the meeting")
        check("Talking alone, nobody has to be asked", rule.count() == 0)
        page.click("[data-modal] button:text-is('Back')")
        page.click("[data-modal] button:has-text('Note')")
        check("A note says nothing of it", rule.count() == 0)
        # ua3j-4: also with one client the note can be about a new one
        check("On home no client is chosen beforehand", page.locator("[data-modal] select").input_value() == "")
        page.fill("[data-modal] textarea", "Kyle Renner wants to see the condo on Birch Street.")
        page.click("button:has-text('Send to VA1')")
        page.wait_for_selector("[data-modal] >> text=Choose a client.")
        check("Nothing is sent without a client", last_call("createEvent") is None)
        page.locator("[data-modal] select").select_option(label="Several clients")
        page.fill("[data-modal] textarea", "Nora wants an estimate. The Jensens want a second visit.")
        page.click("button:has-text('Send to VA1')")
        page.wait_for_selector("[data-modal] >> text=VA1 puts each part with its client.")
        sent = last_call("createTask")
        check("Notes about several clients become one request, and no conversation", last_call("createEvent") is None and (sent["project_id"], sent["title"], sent.get("several"), sent["description"]) == ("none", "Notes about several clients", True, "Nora wants an estimate. The Jensens want a second visit."), str(sent))
        page.click("[data-modal] button:text-is('Done')")
        # hu3-02: the page went away while a recording was on its way
        lost = [dict(id="m1", user=ME["profile"]["id"], kind="audio", pid=PID, client="Dana Whitfield (run test)", left=[dict(name="walk.m4a", size=3)])]
        page.evaluate("(m) => localStorage.setItem('notique.add.files', JSON.stringify(m.map((x) => ({ ...x, at: Date.now() }))))", lost)
        page.goto(f"{BASE}/agent")
        line = page.locator('text="walk.m4a" for Dana Whitfield (run test) did not go through.')
        line.wait_for()
        page.click("button:text-is('Add again')")
        page.wait_for_selector("[data-modal] h2:text-is('Recording')")
        check("Add again opens at the recording, for the same client", page.locator("[data-modal] h2:text-is('Recording')").count() == 1 and page.locator("[data-modal] select").input_value() == PID)
        page.click("[data-modal] button:text-is('Cancel')")
        page.locator("[data-modal]").wait_for(state="detached")
        check("The line stays until it is added or removed", line.count() == 1)
        page.click("button:text-is('Remove')")
        line.wait_for(state="detached")
        page.reload()
        page.wait_for_selector("[data-tour='add-conversation']")
        check("Removed, it is gone for good", line.count() == 0 and page.evaluate("localStorage.getItem('notique.add.files')") is None)
        # beside-4: a note that was begun waits while a photo is sent from the same place
        page.route("**/storage/v1/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
        page.click("[data-tour='add-conversation']")
        page.click("[data-modal] button:has-text('Note')")
        page.fill("[data-modal] textarea", "Conrad will come down if they close before March.")
        page.click("[data-modal] button:text-is('Back')")
        page.click("[data-modal] button:has-text('File or photo')")
        page.set_input_files("[data-modal] input[type=file]", {"name": "house.png", "mimeType": "image/png", "buffer": b"photo"})
        page.locator("[data-modal] select").select_option(PID)
        page.click("button:has-text('Send to VA1')")
        page.click("[data-modal] button:text-is('Add another')")
        waits = lambda: (page.locator("[data-modal] textarea").input_value(), page.locator("[data-modal] select").input_value())
        page.wait_for_selector("[data-modal] >> text=Restored from earlier.")
        check("beside-4: Add another brings the note back, without the client of the photo", waits() == ("Conrad will come down if they close before March.", ""), str(waits()))
        page.goto(f"{BASE}/agent")
        page.click("[data-tour='add-conversation']")
        page.wait_for_selector("[data-modal] >> text=Restored from earlier.")
        check("beside-4: and it is still there the next time", waits() == ("Conrad will come down if they close before March.", ""), str(waits()))
        page.click("[data-modal] button:text-is('Clear text')")
        page.click("[data-modal] button[aria-label='Close']")
        page.locator("[data-modal]").wait_for(state="detached")
        check("beside-4: cleared, nothing of it is kept", page.evaluate("[localStorage.getItem('notique.add.draft'), localStorage.getItem('notique.add.files')]") == [None, None])
        check("No script errors on the page", not errors, "; ".join(errors)[:300])
        notices(browser, session)
        clients(browser, session)
        small_words(browser, session)
        her_requests(browser, session)
        one_client(browser, session)
        staff_look(browser, session)
        strip_fits(browser, session)
        presses(browser, session)
        whose_sections(browser, session)
        soft_lines(browser, session)
        at_once(browser, session)
        long_list(browser, session)
        eta_choices(browser, session)
        time_left(browser, session)
        kept_numbers(browser, session)
        one_clock(browser, session)
        desk_lists(browser, session)
        home_field(browser, session)
        leaving(browser, session)
        second_tap(browser, session)
        way_back(browser, session)
        browser.close()
        repairs(pw, session)
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)} of {len(RESULTS)} passed")
    sys.exit(1 if failed else 0)


# What the browser asks its maker's push service for is answered here. The service worker, the notice and its tap are real.
PUSH_STAND_IN = """
const made = { endpoint: "https://push.example.test/1", toJSON: () => ({ endpoint: "https://push.example.test/1", keys: { p256dh: "made-up", auth: "made-up" } }),
               unsubscribe: async () => { localStorage.removeItem("test.sub"); return true; } };
PushManager.prototype.subscribe = async (o) => { window.asked = o; localStorage.setItem("test.sub", "1"); return made; };
PushManager.prototype.getSubscription = async () => (localStorage.getItem("test.sub") ? made : null);
"""
# A made up tap may not bring a page to the front, so that one answer is written down instead.
TAP = """async (tag) => {
  const said = [];
  WindowClient.prototype.focus = async function () { said.push(["focus", this.url]); return this; };
  self.sent = self.sent ?? WindowClient.prototype.navigate;
  WindowClient.prototype.navigate = function (u) { said.push(["navigate", u]); return self.sent.call(this, u); };
  clients.openWindow = async (u) => { said.push(["open", u]); };
  const notification = (await registration.getNotifications()).find((n) => n.tag === tag);
  self.dispatchEvent(new NotificationEvent("notificationclick", { notification }));
  await new Promise((r) => setTimeout(r, 600));
  return said;
}"""
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"


def notices(browser, session):
    """The notice to the User: on her phone, and what the VA reads about it."""
    signed_in = f"if (!sessionStorage.left) localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});"
    title = "Build the Tustin and Irvine shortlist for Thursday"
    before = copy.deepcopy(ME)
    errors, extra = [], {}
    S.update(fresh_state())

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        data = handle(fn, args)
        if fn in extra:
            data = extra[fn](data, args)
        if isinstance(data, Exception):
            return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": str(data)}))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    def opened(allowed=(), start="", **more):
        ctx = browser.new_context(**{"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True, "timezone_id": "America/Los_Angeles", "permissions": list(allowed), **more})
        ctx.add_init_script(signed_in + PUSH_STAND_IN + start)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        return ctx, page

    def window(page):
        page.click("[aria-label='Account menu']")
        page.click("[role=menuitem]:text-is('Notice settings')")
        page.wait_for_selector("[data-modal] [role=status]")
        return " ".join(page.inner_text("[data-modal] [role=status]").split())

    saved = lambda: [a for f, a in S["calls"] if f == "savePushDevice"]
    CARD = "text=Know when VA1 needs you"

    # Off for the whole product: no trace of it.
    ctx, page = opened()
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    page.click("[aria-label='Account menu']")
    check("Where the site sends no notices there is no card and no window", page.locator(CARD).count() == 0 and page.locator("[role=menuitem]:text-is('Notice settings')").count() == 0)
    ctx.close()

    # "Not now", then off in the phone's own settings
    ME.update(push_key="BPdj", notices={"phone": 0, "email": False, "text": False}, timezone_answered=True)
    ctx, page = opened(["notifications"])
    page.goto(f"{BASE}/agent")
    page.wait_for_selector(CARD)
    page.click("button:text-is('Not now')")
    page.wait_for_selector(CARD, state="detached")
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    check("Not now holds on this phone", page.locator(CARD).count() == 0 and not saved())
    check("Notices can still be turned on from the account menu", window(page) == "Notices are off for this phone." and page.locator("[data-modal] button:text-is('Turn on notices')").count() == 1)
    ctx.close()
    S.pop("contact", None)
    ctx, page = opened(start="Object.defineProperty(Notification, 'permission', { get: () => 'denied', configurable: true });")
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    check("Turned off in the phone's settings there is no card, and the window says so", page.locator(CARD).count() == 0 and window(page) == "Notices are turned off in this phone's settings." and page.locator("[data-modal] button:has-text('Turn')").count() == 0)
    check("udj-1: and it names the steps to allow them again", page.locator("[data-modal] li").all_inner_texts() == ["Find the web address at the top of the screen, outside Notique. Tap the icon to the left of it.", "Tap Permissions, then Notifications, and allow them.", "Come back here. The button Turn on notices is then in this window."] and "Get a notice on this phone when there is a question or finished work." in page.inner_text("[data-modal]"))
    check("ud3j-1: with nobody named at Notique it names nobody", "Does that not work?" not in page.inner_text("[data-modal]"))
    S["contact"] = {"name": "Aaron", "phone": "+12065550199", "email": None}
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    window(page)
    page.wait_for_selector("[data-modal] a[href='tel:+12065550199']")
    check("ud3j-1: after the steps it names the person to text or call", "Does that not work? Text or call Aaron at " in " ".join(page.inner_text("[data-modal]").split()), page.inner_text("[data-modal]"))
    S.pop("contact")
    page.evaluate("Object.defineProperty(Notification, 'permission', { get: () => 'default', configurable: true }); window.dispatchEvent(new Event('focus'))")
    page.wait_for_selector("[data-modal] button:text-is('Turn on notices')")
    check("udj-1: once allowed, the button is there by itself", page.locator("[data-modal] li").count() == 0)
    ctx.close()
    ctx, page = opened(is_mobile=False, has_touch=False, viewport={"width": 1280, "height": 800}, start="Object.defineProperty(Notification, 'permission', { get: () => 'denied' });")
    page.goto(f"{BASE}/agent")
    window(page)
    check("udj-1: on a computer the steps are those of a computer", page.locator("[data-modal] li").first.inner_text() == "Click the icon to the left of the web address.")
    ctx.close()
    ctx, page = opened(user_agent=IPHONE, start="Object.defineProperty(navigator, 'standalone', { value: true }); Object.defineProperty(Notification, 'permission', { get: () => 'denied' });")
    page.goto(f"{BASE}/agent")
    window(page)
    check("udj-1: on an iPhone they are those of its settings", page.locator("[data-modal] li").first.inner_text() == "Open Settings, then Notifications.")
    ctx.close()

    ctx, page = opened(start="let said = 'default'; Object.defineProperty(Notification, 'permission', { get: () => said }); Notification.requestPermission = async () => (said = 'denied');")
    page.goto(f"{BASE}/agent")
    page.wait_for_selector(CARD)
    page.click("button:text-is('Turn on notices')")
    page.wait_for_selector(CARD, state="detached")
    check("After a no to the phone's own question the card is gone, and the window says why", window(page) == "Notices are turned off in this phone's settings." and not saved())
    # Back in front, home is read again at once, and not twice
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_timeout(2100)
    lists = lambda: sum(f == "listProjects" for f, _ in S["calls"])
    count = lists()
    page.evaluate("document.querySelector('[data-tour=project-list]').kept = 1; document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(500)
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(500)
    check("Back in front, home is read again once, and stands as it was", lists() == count + 1 and page.evaluate("document.querySelector('[data-tour=project-list]').kept") == 1, f"{lists() - count}")
    ctx.close()

    # Turned on, a notice comes, and a tap on it opens the request
    ctx, page = opened(["notifications"])
    page.goto(f"{BASE}/agent")
    page.wait_for_selector(CARD)
    extra["savePushDevice"] = lambda data, args: RuntimeError("Something went wrong. Try again in a moment.")
    page.click("button:text-is('Turn on notices')")
    page.wait_for_selector("[data-tour=notices] [role=alert]")
    check("What went wrong is said on the card, and nothing is on", "Something went wrong." in page.inner_text("[data-tour=notices]") and page.locator(CARD).count() == 1)
    del extra["savePushDevice"]
    page.click("button:text-is('Turn on notices')")
    page.wait_for_selector(CARD, state="detached")
    check("Turning notices on saves this phone", saved()[-1].get("endpoint") == "https://push.example.test/1" and not saved()[-1].get("quiet"), str(saved()))
    check("The phone is asked with the site's own key", page.evaluate("[asked.userVisibleOnly, asked.applicationServerKey]") == [True, "BPdj"])
    request = next(t["id"] for t in S["tasks"] if t["title"] == title)
    to = f"/agent?project={PID}&request={request}"
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    cdp = ctx.new_cdp_session(page)
    found = []
    cdp.on("ServiceWorker.workerRegistrationUpdated", lambda e: found.extend(e["registrations"]))
    cdp.send("ServiceWorker.enable")

    def deliver(tag):
        while not found:
            page.wait_for_timeout(50)
        cdp.send("ServiceWorker.deliverPushMessage", {"origin": BASE, "registrationId": found[0]["registrationId"], "data": json.dumps({"web_push": 8030, "notification": {"title": "VA1 has a question", "body": title, "navigate": "https://notique.example.test" + to, "tag": tag}})})
        page.wait_for_timeout(600)

    deliver("a")
    here = worker.evaluate("async () => (await registration.getNotifications()).map((n) => [n.title, n.body])")
    check("The notice says who and what", here == [["VA1 has a question", title]], str(here))
    said = worker.evaluate(TAP, "a")
    page.wait_for_selector(f"[data-modal] >> text={title}")
    check("A tap opens the request in the page that is open", [w for w, _ in said] == ["focus", "navigate"] and said[1][1] == BASE + to, str(said))
    page.reload()
    page.wait_for_selector(f"[data-modal] >> text={title}")
    page.wait_for_timeout(400)
    check("Every opening saves the phone again, without a first notice", saved()[-1].get("quiet") is True)
    deliver("b")
    said = worker.evaluate(TAP, "b")
    check("Already there, the page only comes to the front", page.url == BASE + to and said == [["focus", BASE + to]], str(said))
    page.wait_for_timeout(2100)
    count = sum(f == "getTask" for f, _ in S["calls"])
    deliver("c")
    worker.evaluate(TAP, "c")
    check("And it reads the request again at once", sum(f == "getTask" for f, _ in S["calls"]) == count + 1)

    # Help, the window, and signing out
    ME["notices"] = {"phone": 1, "email": False, "text": False}
    page.goto(f"{BASE}/help")
    page.click("button:has-text('How will I know when something waits on me?')")
    check("Help says how she is told", "This phone shows a notice" in page.inner_text("main"), page.inner_text("main")[:400])
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    check("On, the card does not come back", page.locator(CARD).count() == 0)
    check("The window says they are on", window(page) == "Notices are on for this phone.")
    check("R93: the menu names what it opens", page.inner_text("[data-modal] h2") == "Notice settings", page.inner_text("[data-modal] h2"))
    page.click("[data-modal] button:text-is('Turn off')")
    page.wait_for_selector("[data-modal] >> text=Notices are off for this phone.")
    check("Turn off takes this phone off the list", last_call("removePushDevice") == {"endpoint": "https://push.example.test/1"})
    page.click("[data-modal] button:text-is('Turn on notices')")
    page.wait_for_selector("[data-modal] >> text=Notices are on for this phone.")
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    count = sum(f == "removePushDevice" for f, _ in S["calls"])
    page.evaluate("sessionStorage.left = 1")
    page.click("[aria-label='Account menu']")
    page.click("[role=menuitem]:has-text('Sign out')")
    page.wait_for_url("**/login**")
    check("Signing out takes this phone off the list", sum(f == "removePushDevice" for f, _ in S["calls"]) == count + 1 and page.evaluate("localStorage.getItem('test.sub')") is None)
    page.click("main button:has-text('Sign in')")
    page.wait_for_selector("text=Enter your email.")
    check("eu-F9: empty, the sign in form answers under its fields", page.evaluate("document.querySelector('form').noValidate") and "Enter your password." in page.inner_text("main") and page.evaluate("document.activeElement.type") == "email")
    page.fill("input[type=email]", "ada@example.com")
    check("eu-F9: the line goes while typing", "Enter your email." not in page.inner_text("main"))
    page.keyboard.press("Enter")
    check("eu-F9: Enter leads to the field that is still empty", page.evaluate("document.activeElement.type") == "password" and "Enter your email." not in page.inner_text("main"))
    ctx.close()

    # An iPhone shows them only from the icon on its home screen
    ME["notices"] = {"phone": 0, "email": False, "text": False}
    ctx, page = opened(user_agent=IPHONE)
    page.goto(f"{BASE}/agent")
    page.wait_for_selector(CARD)
    steps = page.locator("[data-tour=notices] li").all_inner_texts()
    check("On an iPhone the card gives three steps and no button that cannot work", steps == ["Tap the menu button in Safari, then Share, then Add to Home Screen.", "Open Notique from there and sign in.", "Tap Turn on notices."] and page.locator("[data-tour=notices] button").all_inner_texts() == ["Not now"], str(steps))
    page.goto(f"{BASE}/help")
    page.wait_for_selector("text=When are my notes ready?")
    check("With no notice on, Help does not say how she is told", page.locator("text=How will I know").count() == 0)
    check("Help says how to put Notique on the home screen", page.locator("button:has-text('How do I put Notique on my home screen?')").count() == 1)
    page.click("button:has-text('How do I put Notique on my home screen?')")
    check("Help has the same first step as the card", steps[0] in page.inner_text("main"))
    ctx.close()
    ctx, page = opened(user_agent=IPHONE.replace("Version/26.0", "Version/18.6"))
    page.goto(f"{BASE}/agent")
    page.wait_for_selector(CARD)
    check("Before Safari 26 the first step starts at Share", page.locator("[data-tour=notices] li").first.inner_text() == "Tap Share, then Add to Home Screen.")
    ctx.close()
    ctx, page = opened(["notifications"], "Object.defineProperty(navigator, 'standalone', { value: true });", user_agent=IPHONE)
    page.goto(f"{BASE}/agent")
    page.wait_for_selector(CARD)
    check("Opened from the icon, the iPhone has the button", page.locator("[data-tour=notices] button").all_inner_texts() == ["Turn on notices", "Not now"])
    ctx.close()

    # What the VA reads on the ticket
    for k in ("push_key", "notices"):
        ME.pop(k, None)
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    told, words = {}, f"Patrick needs your answer: {title}. Answer in Notique: https://notique.example.test{to}"

    def ticket(data, args):
        t = dict(data["task"], title=title, status="waiting", corrected=None, new_message=None, changed_since=[], agent_name="Jarvis Lin", eta_older=False, maybe_dropped=None)
        asked = {"id": "m1", "task_id": t["id"], "sender_id": "va1", "sender_role": "va", "channel": "in_app", "body": "Which part of Irvine?", "created_at": NOW, "sender_name": "Patrick Reyes"}
        return dict(data, task=t, messages=[asked], draft=None, notice={"kind": "question", "by": None, "who": None, "at": None, "words": None, **told})

    def mark(data, args):
        told.update(state="hand", at=NOW, who="Patrick", words=None)
        return {"ok": True}

    extra.update(getTask=ticket, markTold=mark, clientQuestions=lambda d, a: {"questions": []}, vaCounts=lambda d, a: {"queue": 0, "tasks": 1, "checkin": 0, "mail": 0}, vaMessages=lambda d, a: {"waiting": 0},
                 vaTasks=lambda d, a: [ticket({"task": t}, a)["task"] for t in S["tasks"][1:2]])
    COPY = "Copy a text to send Jarvis"

    def read(page, state, **more):
        told.clear()
        told.update(state=state, given_at=NOW, **more)
        page.goto(f"{BASE}/va?view=project&agent={UID}&id={PID}&tab=tickets&task={request}")
        page.wait_for_selector("text=Which part of Irvine?")
        page.wait_for_timeout(300)
        # The coach marks of a first visit lie over the ticket.
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)

    for size in ({"width": 1440, "height": 900}, {"width": 390, "height": 844}):
        wide = size["width"] == 1440
        ctx, page = opened(["clipboard-read", "clipboard-write"], viewport=size, is_mobile=not wide, has_touch=not wide)
        page.clock.set_fixed_time(NOW)
        for state, more, line, copies in (
            ("soon", {}, "Jarvis gets a notice in a minute or two.", False),
            ("due", {}, "Jarvis gets a notice soon.", False),
            ("held", {"at": "2026-12-15T16:00:00Z", "words": words}, "Jarvis gets a notice at 8:00 AM PST.", True),
            ("sent", {"at": NOW, "by": "phone"}, "Notice sent to Jarvis at 9:10 AM.", False),
            ("sent", {"at": "2026-12-14T13:00:00Z", "by": "phone", "words": words}, "Notice sent to Jarvis at 5:00 AM.", True),
            ("hand", {"at": NOW, "who": "Patrick"}, "Patrick texted Jarvis at 9:10 AM.", False),
            ("opened", {"at": NOW}, "Jarvis opened this at 9:10 AM.", False),
            ("none", {"words": words}, "Jarvis will see this in Notique. If it is urgent, send a text.", True),
        ):
            if not wide and state != "none":
                continue
            read(page, state, **more)
            body = " ".join(page.inner_text("main").split())
            check(f"{size['width']} wide, the ticket: {line}{' Copy a text' if copies else ''}", line in body and page.locator(f"button:text-is('{COPY}')").count() == int(copies) and page.locator("button:text-is('I texted Jarvis')").count() == 0, body[-500:])
        spot = page.locator(f"button:text-is('{COPY}')")
        spot.scroll_into_view_if_needed()
        box = spot.bounding_box()
        where = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        count = sum(f == "markTold" for f, _ in S["calls"])
        page.mouse.click(*where)
        page.wait_for_timeout(300)
        page.mouse.click(*where)
        held = page.locator("button:text-is('I texted Jarvis')").is_disabled()
        check(f"{size['width']} wide, pressed twice 300 ms apart the copy press stands still and nothing says that he texted", spot.bounding_box() == box and held and sum(f == "markTold" for f, _ in S["calls"]) == count, str([box, spot.bounding_box(), held]))
        check(f"{size['width']} wide, the copied text names the request and carries its link", page.evaluate("navigator.clipboard.readText()") == words)
        check(f"{size['width']} wide, nothing on the ticket reaches past the side", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.click("button:text-is('I texted Jarvis')")
        page.wait_for_selector("text=Patrick texted Jarvis at 9:10 AM.")
        check(f"{size['width']} wide, I texted Jarvis writes it on the ticket", last_call("markTold") == {"task_id": request} and page.locator(f"button:text-is('{COPY}')").count() == 0)
        ctx.close()
    check("No script errors in the notices", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def clients(browser, session):
    """Many clients on home: the past ones, the search, the days that come up, what was finished, and a name that is there already."""
    before = copy.deepcopy(ME)
    ME.update(new_assistant="Nell")
    errors = []
    S.update(fresh_state())
    names = ["Walt Jensen", "Nora Beck", "Lena Duarte", "Irene Sato", "Hugo Marchetti", "Emil Fontaine", "Dora Lindqvist", "Ben Okafor", "Adele Novak", "Kim Aoki", "Olga Ruiz"]
    rows = [dict(PROJECT, id=f"c{i}", client_name=n, event_count=1, pending_events=0, open_tasks=0, waiting=[], with_assistant=[], failed_events=0, to_confirm=0, last_activity=NOW, coming=[], finished=[]) for i, n in enumerate(names)]
    rows.append(dict(rows[0], id="old", client_name="Jonas Pike", archived_at=NOW, suggested=1, offer={"title": "Report on the roof"}))
    rows[2].update(suggested=2, offer={"title": "Compare lenders for a $540,000 purchase.", "title_parts": [{"text": "Compare lenders for a "}, {"text": "$540,000", "now": "$560,000"}, {"text": " purchase."}]})
    days = ["2026-12-14", "2026-12-15", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-21"]
    rows[0]["coming"] = [{"id": "f0000004-0000-4000-8000-000000000004" if i == 1 else f"n{i}", "day": d, "text": f"Something on day {i}.", "unverified": i == 2} for i, d in enumerate(days)]
    rows[1]["finished"] = [{"id": "d1", "title": "Pull the tax record", "delivered_at": "2026-12-10T18:00:00Z", "by": "Toby"}]
    card = {"empty": False, "archived_at": None, "client_name": "Walt Jensen"}
    kept = {"on": False, "refuse": False, "held": []}

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        data = handle(fn, args)
        if fn == "listProjects":
            if kept["on"]:
                return kept["held"].append(route)
            data = rows
        if fn == "updateProject" and kept["refuse"]:
            return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
        if fn == "seenAssistant":
            ME.pop("new_assistant", None)
        if fn == "createProject":
            return route.fulfill(status=409, content_type="application/json", body=json.dumps({"error": "You already have a client named Walt Jensen.", "client": {"id": "c0", "client_name": "Walt Jensen"}}))
        if fn == "updateProject" and "archive" in args:
            card["archived_at"] = NOW if args["archive"] else None
        if fn == "getProject":
            data = dict(data, project=dict(PROJECT, id=args["project_id"], client_name=card["client_name"], archived_at=card["archived_at"]), contacts=[], empty=card["empty"], historyFacts=[dict(fact(8, "budget", "Budget", None, "Dana will not go above $800,000."), id="earlier", evidence=[{"idx": 1, "quote": "The roof scares me.", "line_id": "l1", "speaker": "Dana", "start_ms": None}])])
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="America/Los_Angeles")
    ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
    page = ctx.new_page()
    page.clock.set_fixed_time(NOW)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/api/rpc", answer)
    page.route("**://*.supabase.co/**", lambda r: r.abort())
    main = lambda: " ".join(page.inner_text("main").split())
    listed = lambda: page.locator("[data-tour='project-list'] li")

    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    check("Another assistant is said at the top of home", main().startswith("Nell is your assistant now. Your clients, notes and files are all here. Got it"), main()[:200])
    page.locator("main button:text-is('Got it')").first.click()
    page.wait_for_selector("text=Nell is your assistant now.", state="detached")
    check("Got it is kept with the account", last_call("seenAssistant") is not None)
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    check("Read once, it does not come back", page.locator("text=is your assistant now").count() == 0)
    while page.locator("button:text-is('Got it'), button:text-is('Skip')").count():
        page.locator("button:text-is('Got it'), button:text-is('Skip')").first.click()
        page.wait_for_timeout(300)

    top = page.locator("[data-tour='home-offers']")
    check("ud2j-3: with nothing waiting an offer stands right under the heading, once, and one on a past client does not", " ".join(top.inner_text().split()) == "Lena Duarte VA1 can compare lenders for a $540,000 $560,000 purchase and do 1 other thing" and main().count("VA1 can") == 1 and page.locator("h1").bounding_box()["y"] < top.bounding_box()["y"] < page.locator("h2").first.bounding_box()["y"], main()[:300])
    check("R89: the older amount in an offer is struck there, and a number stays with the word after it", top.locator("s").all_inner_texts() == ["$540,000"] and "$560,000\u00a0purchase and do 1\u00a0other thing" in top.inner_text(), top.inner_text())
    top.locator("button").click()
    page.wait_for_selector("h2:text-is('VA1 can do this for you')")
    page.wait_for_timeout(300)
    at = page.locator("h2:text-is('VA1 can do this for you')").bounding_box()["y"]
    check("ud3j-2: a tap on the offers opens Requests at them", page.locator("[role=tab][aria-selected=true]").inner_text().startswith("Requests") and 56 <= at < 700 and page.locator("main button:text-is('Send to VA1')").count() == 1, f"{at} {main()[:300]}")
    page.click("[role=tab]:has-text('Deal status')")
    page.wait_for_selector("text=Latest conversation")
    check("ud3j-2: the other tabs are one tap away", page.locator("[role=tab][aria-selected=true]").inner_text() == "Deal status")
    page.click("button:has-text('All clients')")
    page.wait_for_selector("[data-tour='project-list']")
    soon = page.locator("section", has=page.locator("h2:text-is('Coming up')"))
    said = " ".join(soon.inner_text().split())
    check("Coming up has five days, the first ones by name", all(w in said for w in ("Today Walt Jensen Something on day 0.", "Tomorrow Walt Jensen", "Thu, Dec 17 Walt Jensen Something on day 2. Not checked yet", "Show all 6")) and "day 5" not in said, said)
    soon.locator("button:text-is('Show all 6')").click()
    check("Show all has the rest", "Mon, Dec 21" in soon.inner_text())
    done = page.locator("button:has-text('Finished in the last 14 days')")
    check("What was finished is one closed row with its count", " ".join(done.inner_text().split()).replace(" ", "") == "Finishedinthelast14days1" and page.locator("text=Pull the tax record").count() == 0)
    done.click()
    check("Opened it has the title, the client, who and when", page.locator("li", has_text="Pull the tax record").inner_text().split("\n") == ["Pull the tax record", "Nora Beck", "Toby, Thu, Dec 10"], page.locator("li", has_text="Pull the tax record").inner_text())

    check("Ten clients stand, and the past one is folded", listed().count() == 10 and "Show all 11" in main() and "Jonas Pike" not in main(), str(listed().count()))
    page.click("button:has-text('Past clients')")
    page.wait_for_selector("text=Jonas Pike")
    page.fill("[aria-label='Find a client']", "ruIZ")
    check("Find looks through all of them", listed().count() == 1 and "Olga Ruiz" in listed().first.inner_text())
    page.fill("[aria-label='Find a client']", "pike")
    check("Also through the past ones, and says so", "Past client" in listed().first.inner_text())
    check("A follow-up suggested on a past client stands on its row, and a title that cannot follow can stands behind a colon", "VA1 can do this for you: Report on the roof" in listed().first.inner_text(), listed().first.inner_text())
    listed().first.locator("button").click()
    page.wait_for_selector("h2:text-is('VA1 can do this for you')")
    page.wait_for_timeout(300)
    at = page.locator("h2:text-is('VA1 can do this for you')").bounding_box()["y"]
    check("R89: a row that says what is offered opens Requests at the offers", page.locator("[role=tab][aria-selected=true]").inner_text().startswith("Requests") and 56 <= at < 700, f"{at} {main()[:300]}")
    page.click("button:has-text('All clients')")
    page.fill("[aria-label='Find a client']", "Beck")
    listed().first.locator("button").click()
    page.wait_for_selector("[role=tab][aria-selected=true]")
    check("R89: a row without an offer opens Deal status", page.locator("[role=tab][aria-selected=true]").inner_text() == "Deal status")
    page.click("button:has-text('All clients')")
    rows[2].update(suggested=3, offer={"title": "Report on the roof"})
    page.goto(f"{BASE}/agent")
    top.wait_for()
    check("R89: several offers whose first cannot follow can are counted", " ".join(top.inner_text().split()) == "Lena Duarte VA1 can do 3 things for you", top.inner_text())
    page.fill("[aria-label='Find a client']", "Ward")
    check("Nobody by that name is said in one sentence", 'No client named "Ward".' in main())
    page.fill("[aria-label='Find a client']", "")

    page.click("[data-tour='add-conversation']")
    page.click("[data-modal] button:has-text('Note')")
    options = page.locator("[data-modal] select option").all_inner_texts()
    people = options[1:-2]
    check("The choice of a client goes from A to Z, without the past one", people == sorted(names), str(options))
    page.locator("[data-modal] select").select_option("new")
    page.locator("[data-modal] input").first.fill("walt jensen")
    page.fill("[data-modal] textarea", "Walt called about the inspection on Tuesday.")
    page.click("[data-modal] button:has-text('Send to VA1')")
    page.wait_for_selector("text=You already have a client named Walt Jensen.")
    page.click("button:has-text('Use Walt Jensen')")
    check("Use picks that client and keeps what was typed", page.locator("[data-modal] select").input_value() == "c0" and page.input_value("[data-modal] textarea") == "Walt called about the inspection on Tuesday.")
    page.click("[data-modal] button:has-text('Send to VA1')")
    page.wait_for_function("() => true")
    page.wait_for_timeout(500)
    check("The note goes to that client", (last_call("createEvent") or {}).get("project_id") == "c0")
    page.goto(f"{BASE}/agent")
    page.click("button:text-is('New client')")
    page.fill("[data-modal] input", "Walt Jensen")
    page.click("[data-modal] button:text-is('Add client')")
    page.click("button:has-text('Open Walt Jensen')")
    page.wait_for_selector("h1:text-is('Walt Jensen')")
    check("Open goes to the client with that name", "project=c0" in page.url, page.url)

    page.goto(f"{BASE}/agent?project=c0&show=f0000004-0000-4000-8000-000000000004")
    row = page.locator("#note-f0000004-0000-4000-8000-000000000004")
    row.wait_for()
    check("A day on home opens the client at its note", row.is_visible() and row.evaluate("(e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }"))
    page.fill("[aria-label='Find in the notes']", "MOTHER sister")
    check("Find in the notes needs every word, in any case", page.locator("h3:text-is('People and roles')").count() == 1 and page.locator("text=moving in with Dana's sister").is_visible() and not row.is_visible())
    page.fill("[aria-label='Find in the notes']", "roof")
    check("It finds an earlier note by its quote, and opens it", page.locator("text=Earlier note").is_visible() and page.locator("text=The roof scares me.").is_visible())
    page.fill("[aria-label='Find in the notes']", "lake")
    check("Nothing found is one sentence", 'Nothing in the notes about "lake".' in main())
    page.fill("[aria-label='Find in the notes']", "")
    check("Emptied, the sections stand as they were", row.is_visible())

    page.click("[aria-label='Edit client']")
    page.wait_for_selector("[data-modal]")
    check("The pencil opens Edit client with the cursor in the name", page.evaluate("document.activeElement.value") == "Walt Jensen" and page.locator("[aria-label='Edit client']").count() == 1)
    page.click("button:text-is('Move to past clients')")
    page.wait_for_selector("button:text-is('Move back to your clients')")
    check("Moved to past clients, the page says so", last_call("updateProject") == {"project_id": "c0", "archive": True} and page.locator("p:text-is('Past client')").count() == 1)
    page.wait_for_selector("[data-modal]", state="detached")
    # The list from before the move is still on the screen while the next one is on its way.
    kept["on"] = True
    page.click("main button:has-text('All clients')")
    page.wait_for_selector("[data-tour='project-list']")
    in_list = lambda: [n.split("\n")[0] for n in listed().all_inner_texts()]
    check("uc2j-5: a client just moved is off the list at once, and among the past ones", "Walt Jensen" not in in_list() and page.locator("button:has-text('Past clients')").inner_text().split()[-1].endswith("2"), str(in_list()))
    rows[0]["archived_at"] = NOW
    kept["on"] = False
    for route in kept["held"]:
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": rows}))
    kept["held"].clear()
    page.go_back()
    page.wait_for_selector("button:text-is('Move back to your clients')")
    page.click("button:text-is('Move back to your clients')")
    page.wait_for_selector("button:text-is('Move back to your clients')", state="detached")
    check("Moved back, it does not", last_call("updateProject") == {"project_id": "c0", "archive": False})
    kept["on"] = kept["refuse"] = True
    page.click("[aria-label='Edit client']")
    page.click("button:text-is('Move to past clients')")
    page.wait_for_selector("text=Something went wrong.")
    page.click("[data-modal] button[aria-label='Close']")
    page.click("main button:has-text('All clients')")
    page.wait_for_selector("[data-tour='project-list']")
    page.wait_for_timeout(300)
    check("uc2j-5: a move that failed leaves the client on the list, also one that was just moved back", "Walt Jensen" in in_list(), str(in_list()))
    rows[0]["archived_at"] = None
    kept["on"] = kept["refuse"] = False
    for route in kept["held"]:
        route.abort()
    card["empty"] = True
    page.goto(f"{BASE}/agent")
    page.locator("[data-tour='project-list'] button", has_text="Walt Jensen").click()
    page.click("[aria-label='Edit client']")
    page.click("button:text-is('Delete client')")
    page.wait_for_selector("h2:text-is('Delete Walt Jensen?')")
    check("An empty client can be deleted, and is asked about first", "This cannot be undone." in page.inner_text("[data-modal]") and last_call("deleteProject") is None)
    page.click("[data-modal] button:text-is('Delete')")
    page.wait_for_selector("[data-tour='project-list']")
    page.wait_for_url(f"{BASE}/agent")
    check("Deleted, she is back on her list", last_call("deleteProject") == {"project_id": "c0"} and page.url == f"{BASE}/agent", page.url)
    rows[1]["finished"] = []
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    check("ub2j-2: with no request there is the button and no heading over nothing", page.locator("[data-tour='home-with']").inner_text().strip() == "New request" and page.locator("h2:text-is('Requests')").count() == 0, page.locator("[data-tour='home-with']").inner_text())
    page.go_back()
    page.wait_for_timeout(800)
    check("Back does not lead to the client that is gone", page.url == f"{BASE}/agent" and page.locator("[data-tour='project-list']").count() == 1, page.url)

    # What could not be read, above the heading. rows[1] is Nora Beck, rows[2] Lena Duarte, rows[3] Irene Sato.
    slip = lambda i, title, **more: {"id": f"u{i}", "title": title, **more}
    rows[1].update(failed_events=1, not_read=[slip(4, "Walk through")])
    rows[2].update(failed_events=3, not_read=[slip(5, "Kitchen talk"), slip(6, "Porch talk")], waiting=[{"kind": "unread", "id": "u3", "text": "broken.docx"}])
    rows[3].update(failed_events=1, not_read=[slip(7, "From the VA", unreadable=True)])
    rows[4].update(failed_events=1, not_read=[], waiting=[{"kind": "unread", "id": "u8", "text": "Offer letter.docx"}])
    rows[-1].update(failed_events=1, not_read=[])
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    lines = page.locator("[data-tour='home-not-read'] button")
    said = [" ".join(t.split()) for t in lines.all_inner_texts()]
    check("R71: home says for each client what could not be read, and promises a second try only where one comes", said == ["We could not read a conversation with Nora Beck. VA1 will try again.", "We could not read 2 conversations with Lena Duarte. VA1 will try again.", "We could not read a conversation with Irene Sato."], str(said))
    check("R71: it stands between Add conversation and the heading", said and page.locator("[data-tour='add-conversation']").bounding_box()["y"] < lines.first.bounding_box()["y"] < lines.last.bounding_box()["y"] < page.locator("h1").bounding_box()["y"])
    check("R71: what the User has to add again is said once, in what waits", main().count("Offer letter.docx") == 1 and main().count("broken.docx") == 1 and "Hugo Marchetti" not in " ".join(said) and "Offer letter.docx" in page.inner_text("[data-tour='home-waiting']"), main()[:400])
    check("R71: nothing of it is said again on the rows of the clients", "Could not read" not in page.inner_text("[data-tour='project-list']"))
    page.click("button:has-text('Past clients')")
    check("R71: a past client keeps its line, as nothing else says it", "Could not read a conversation" in page.locator("[data-tour='project-list'] li", has_text="Jonas Pike").inner_text())
    if said:
        lines.first.tap()
        page.wait_for_url(lambda u: "project=c1" in u)
        check("R71: a tap opens that client at the conversation", "show=u4" in page.url, page.url)
    # Many at once, as when the reading service is down.
    more = page.locator("[data-tour='home-not-read'] button:text-is('Show all 5')")
    for count in (4, 5):
        for i, r in enumerate(rows):
            r.update(failed_events=int(1 <= i <= count), not_read=[slip(i, "Walk through")] if 1 <= i <= count else [], waiting=[])
        page.goto(f"{BASE}/agent")
        page.wait_for_selector("[data-tour='project-list']")
        if count == 4:
            check("R71: four lines stand without a fold", lines.count() == 4 and "Show all 4" not in page.inner_text("[data-tour='home-not-read']"), page.inner_text("[data-tour='home-not-read']"))
    check("R71: of more, three stand above the heading, and the rest behind Show all", lines.count() == 4 and more.count() == 1 and lines.last.bounding_box()["y"] < page.locator("h1").bounding_box()["y"], page.inner_text("[data-tour='home-not-read']"))
    grey = lambda: [r["client_name"] for r in rows[1:6] if "Could not read a conversation" in page.locator("[data-tour='project-list'] li", has_text=r["client_name"]).inner_text()]
    check("R73: a client whose line is folded away keeps it on its own row", grey() == [r["client_name"] for r in rows[4:6]], str(grey()))
    if more.count():
        more.tap()
        page.wait_for_timeout(300)
        check("R71: Show all brings them all, and goes", lines.count() == 5 and more.count() == 0, page.inner_text("[data-tour='home-not-read']"))
        check("R73: with the fold opened no row says it a second time", grey() == [], str(grey()))
    for r in rows:
        r.update(failed_events=0, not_read=[], waiting=[])
    rows[1].update(failed_events=1)
    rows[1].pop("not_read")
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    check("R71: where the top does not say it, the row does", lines.count() == 0 and page.inner_text("h1") == "Nothing is waiting on you" and "Could not read a conversation" in page.locator("[data-tour='project-list'] li", has_text="Nora Beck").inner_text(), main()[:300])
    alone = [dict(rows[1], not_read=[slip(4, "Note about Nora Beck")])]
    everyone, rows[:] = rows[:], alone
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    check("R71: with one client the conversation has its name, as on the page of the client", 'We could not read "Note about Nora Beck". VA1 will try again. Nothing is waiting on you' in main() and main().lower().count("could not read") == 1, main()[:300])
    ME.pop("assistant")
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    check("R71: without an assistant it is Notique that tries again", 'We could not read "Note about Nora Beck". We will try again.' in main(), main()[:300])
    ME["assistant"] = "VA1"
    rows[:] = [dict(r, failed_events=0, not_read=[]) for r in everyone]
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    check("R71: once it is read, nothing of it is left", "ould not read" not in main(), main()[:300])
    check("Nothing on home reaches past the side", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    check("No script errors with many clients", not errors, "; ".join(errors)[:300])
    ctx.close()
    ME.clear()
    ME.update(before)


def her_requests(browser, session):
    """What a client's page says of requests that were cancelled, written on, answered with a file or delivered, and of a client that is not there."""
    S.update(fresh_state())
    done = lambda i, name: {"id": f"file{i}", "project_id": PID, "task_id": S["tasks"][i]["id"], "event_id": None, "kind": "deliverable", "status": "delivered", "name": name, "path": f"a/b/{i}-deliverable.txt", "url": None, "size": 60, "mime": "text/plain", "note": None,
                            "uploaded_by": "va1", "uploaded_role": "va", "uploaded_by_name": "VA1 Reyes", "delivered_by": "VA1 Reyes", "created_at": NOW}
    S["tasks"] = [dict(task(i, status, "in_app", title), delivered_at=NOW if status == "delivered" else None) for i, (status, title) in enumerate((("cancelled", "Find a stager"), ("delivered", "Find the HOA dues"), ("delivered", "Email the lender")))]
    S["files"] = [done(1, "Find the HOA dues.txt"), done(2, "Lender email.txt")]
    cancelled, email = S["tasks"][0], S["tasks"][2]

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn == "getProject" and args["project_id"] != PID:
            return route.fulfill(status=404, content_type="application/json", body=json.dumps({"error": "Client not found."}))
        data = handle(fn, args)
        if fn == "getTask":
            data["files"] = [f for f in S["files"] if f["task_id"] == args["task_id"]]
            data["messages"] = [m for m in S.get("said", []) if m["task_id"] == args["task_id"]]
            if data["task"].pop("wrote", None):
                next(t for t in S["tasks"] if t["id"] == args["task_id"]).pop("wrote")
        if fn == "sendTaskMessage":
            said = S.setdefault("said", [])
            data = {"id": args.get("id") or f"said{len(said)}", "task_id": args["task_id"], "sender_id": UID, "sender_role": "agent", "body": args["body"], "created_at": f"2026-12-15T23:{len(said):02d}:00+00:00"}
            said.append(data)
        if fn == "fileUrl":
            data = {"url": f"{BASE}/made-up.txt"}
        if fn == "createUpload":
            data = {"path": "a/b/photo.png", "token": "made-up"}
        if fn == "addFile":
            next(t for t in S["tasks"] if t["id"] == args["task_id"])["status"] = "in_progress"
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="America/Los_Angeles")
    ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))}); window.shared = []; navigator.share = async (d) => {{ window.shared.push(d); }};")
    page = ctx.new_page()
    page.clock.set_fixed_time(NOW)
    page.route("**/api/rpc", answer)
    page.route("**/made-up.txt", lambda r: r.fulfill(status=200, content_type="text/plain", body="Subject: Lender contact\n\nHi Dana,\n\nPriya can call you."))
    page.route("**://*.supabase.co/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}") if r.request.method in ("PUT", "POST") else r.abort())
    main = lambda: " ".join(page.inner_text("main").split())

    # hu2-02: what should change waits until it is sent or cancelled
    page.goto(f"{BASE}/agent?project={PID}&request={email['id']}")
    for leave, stays in (("[data-modal] button[aria-label='Close']", "Shorter, please."), ("[data-modal] button:text-is('Cancel')", "")):
        page.click("button:text-is('Ask for changes')")
        page.fill("[data-modal] textarea:below(:text('What should change?'))", "Shorter, please.")
        page.locator(leave).last.click()
        page.reload()
        page.click("button:text-is('Ask for changes')")
        page.wait_for_selector("text=What should change?")
        kept = page.locator("[data-modal] textarea").last.input_value()
        check(f"hu2-02: Ask for changes left with {'the X' if stays else 'Cancel'}", kept == stays, kept)
        page.locator("[data-modal] button:text-is('Cancel')").last.click()
    page.click("button:text-is('Ask for changes')")
    page.fill("[data-modal] textarea:below(:text('What should change?'))", "Shorter, please.")
    page.locator("[data-modal] button[aria-label='Close']").last.click()
    first_version = email["delivered_at"]
    email["delivered_at"] = "2026-12-14T23:00:00+00:00"
    page.reload()
    page.click("button:text-is('Ask for changes')")
    page.wait_for_selector("text=What should change?")
    check("hu2-02: words for one version are not offered for the next", page.locator("[data-modal] textarea").last.input_value() == "")
    page.locator("[data-modal] button:text-is('Cancel')").last.click()
    email["delivered_at"] = first_version
    page.reload()
    page.click("button:has-text('Send to Dana')")
    page.wait_for_function("window.shared.length")
    check("c4: the subject of an email is the title of what is shared", page.evaluate("window.shared") == [{"title": "Lender contact", "text": "Hi Dana,\n\nPriya can call you."}], str(page.evaluate("window.shared")))
    # eu4-F3: a thank you asks for nothing, and takes nothing back that was asked before it
    offered = lambda: page.locator("[data-modal] p:has-text('Need this changed?')")
    for words, there in (("Thank you", 0), ("The day is wrong, please make it Monday", 1), ("Thank you", 1)):
        page.locator("[data-modal] textarea").last.fill(words)
        page.locator("[data-modal] button:text-is('Send')").last.click()
        page.wait_for_selector(f"[data-modal] >> text={words}")
        page.wait_for_timeout(1000)
        check(f"eu4-F3: after {len(S['said'])} messages the way to ask for changes {'stands' if there else 'does not stand'} under them", offered().count() == there, page.inner_text("[data-modal]"))
    offered().locator("button").click()
    page.wait_for_selector("text=What should change?")
    check("eu4-F3: and it starts from the words of the change", page.locator("[data-modal] textarea").last.input_value() == "The day is wrong, please make it Monday")
    page.locator("[data-modal] button:text-is('Cancel')").last.click()
    page.reload()
    page.wait_for_selector("[data-modal] >> text=Priya can call you.")
    check("eu4-F3: opened again, it does not stand there", offered().count() == 0)
    S.pop("said")
    page.goto(f"{BASE}/agent?project={PID}")
    page.click("[role=tab]:has-text('Files')")
    page.wait_for_selector("text=Lender email")
    check("c22: a file named as its request says it once", main().count("Find the HOA dues") == 1 and main().count("Email the lender") == 1, main())
    S["files"][1].update(changed=True, changed_after=[{"statement": "The call with the lender is on Monday, January 11", "before": None, "at": "2026-12-14T20:00:00+00:00", "checked": True, "by_user": False, "event_title": "Dana called"}])
    page.reload()
    page.click("[role=tab]:has-text('Files')")
    page.wait_for_selector("text=Lender email")
    check("e25: only the file of finished work that something changed for says so", main().count("Changed since this was finished") == 1 and page.locator("li", has_text="Lender email").inner_text().count("Changed since this was finished") == 1, main())
    for name, there in (("Lender email", True), ("Find the HOA dues", False)):
        page.locator("li button", has_text=name).first.click()
        page.wait_for_selector("[data-modal] >> text=Priya can call you.")
        said = " ".join(page.inner_text("[data-modal]").split())
        box = said.find("Changed since this was finished The call with the lender is on Monday, January 11")
        check(f"eu4-F1: {name} opened from Files {'says above the text what changed' if there else 'says nothing of a change'}", 0 <= box < said.find("Hi Dana") if there else "Changed since" not in said, said)
        page.click("[data-modal] button[aria-label='Close']")
        page.wait_for_selector("[data-modal]", state="detached")

    # hu2-04: a second tap on the same place does not stop the photo
    held = []
    hold = lambda r: held.append(r)
    page.route("**/storage/v1/**", hold)
    page.goto(f"{BASE}/agent?project={PID}")
    page.click("button:text-is('New request')")
    page.locator("[data-modal] textarea").first.fill("Look at the leak")
    page.set_input_files("[data-modal] input[type=file]", {"name": "leak.png", "mimeType": "image/png", "buffer": b"photo"})
    page.wait_for_timeout(600)
    spot = page.locator("[data-modal] button:text-is('Send to VA1')").bounding_box()
    tap = lambda: page.touchscreen.tap(spot["x"] + spot["width"] / 2, spot["y"] + spot["height"] / 2)
    tap()
    page.wait_for_selector("[data-modal] >> text=Your request was sent.")
    tap()
    page.wait_for_timeout(500)
    check("hu2-04: a second tap on Send leaves the photo on its way", "Sending leak.png" in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
    page.unroute("**/storage/v1/**", hold)
    for r in held:
        r.fulfill(status=200, content_type="application/json", body="{}")
    page.wait_for_selector("text=Keep this screen open until it finishes.", state="detached")
    check("hu2-04: and then it is on the request", (last_call("addFile") or {}).get("name") == "leak.png" and "did not go through" not in page.inner_text("body"), str(last_call("addFile")))

    # hu3-01: a photo added to the open request, the card closed, and then the upload fails
    page.route("**/storage/v1/**", hold)
    held.clear()
    page.set_input_files("[data-modal] input[type=file]", {"name": "roof.png", "mimeType": "image/png", "buffer": b"photo"})
    page.wait_for_timeout(600)
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    for r in held:
        r.abort("connectionreset")
    page.wait_for_selector(".toast:has-text('\"roof.png\" did not go through.')")
    page.wait_for_selector("main button:has-text('\"roof.png\" did not go through.')")
    check("hu3-01: a photo that fails after the request was closed is told, and stands on its row", True)
    page.unroute("**/storage/v1/**", hold)
    page.evaluate("localStorage.removeItem('notique.request.added')")

    # hu4-01: the same in Add conversation, and Cancel beside it still cancels
    held.clear()
    page.route("**/storage/v1/**", hold)
    page.goto(f"{BASE}/agent?project={PID}")
    page.click("button:text-is('Add conversation')")
    page.click("[data-modal] button:has-text('File or photo')")
    page.set_input_files("[data-modal] input[type=file]", {"name": "porch.png", "mimeType": "image/png", "buffer": b"photo"})
    page.wait_for_timeout(600)
    spot = page.locator("[data-modal] button:text-is('Send to VA1')").bounding_box()
    tap()
    page.wait_for_selector("[data-modal] >> text=Sending to VA1")
    page.wait_for_timeout(200)
    tap()
    page.wait_for_timeout(500)
    check("hu4-01: a second tap on Send in Add conversation leaves the upload on its way", "Sending to VA1" in page.inner_text("[data-modal]") and len(held) == 1, page.inner_text("[data-modal]"))
    spot = page.locator("[data-modal] button:text-is('Cancel')").bounding_box()
    tap()
    page.wait_for_selector("[data-modal] >> text=porch.png")
    tap()
    page.wait_for_timeout(500)
    check("hu4-01: Cancel stops it, and a second tap there does not drop the file", "porch.png" in page.inner_text("[data-modal]") and "Sending to VA1" not in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
    for r in held:
        r.abort()
    page.unroute("**/storage/v1/**", hold)
    # After "Try again" the wider Send comes back under Cancel
    page.wait_for_timeout(600)
    drop = lambda r: r.abort("connectionreset")
    page.route("**/storage/v1/**", drop)
    page.click("[data-modal] button:text-is('Send to VA1')")
    page.wait_for_selector("[data-modal] button:text-is('Try again')", timeout=40000)
    page.wait_for_selector("[data-modal] button:text-is('Back')")
    page.unroute("**/storage/v1/**", drop)
    held.clear()
    page.route("**/storage/v1/**", hold)
    page.wait_for_timeout(900)
    page.click("[data-modal] button:text-is('Try again')")
    page.wait_for_selector("[data-modal] >> text=Sending to VA1")
    page.wait_for_timeout(600)
    # The clock of this test stands still. Moved on by hand, the busy button lets go at once, as on a phone.
    page.clock.set_fixed_time(NOW.replace("17:10:28", "17:10:38"))
    spot = page.locator("[data-modal] button:text-is('Cancel')").bounding_box()
    edge = lambda: page.touchscreen.tap(spot["x"] + spot["width"] - 3, spot["y"] + spot["height"] / 2)
    edge()
    page.wait_for_selector("[data-modal] >> text=porch.png")
    page.wait_for_timeout(150)
    under = page.evaluate("([x, y]) => { const b = document.elementFromPoint(x, y)?.closest('button'); return b && !b.ariaBusy ? b.innerText : null }", [spot["x"] + spot["width"] - 3, spot["y"] + spot["height"] / 2])
    edge()
    page.wait_for_timeout(500)
    check("hu4-01: after Try again a second tap on Cancel meets Send and sends nothing", under == "Send to VA1" and "porch.png" in page.inner_text("[data-modal]") and "Sending to VA1" not in page.inner_text("[data-modal]") and len(held) == 1, f"{under} {len(held)} {page.inner_text('[data-modal]')}")
    for r in held:
        r.abort()
    page.unroute("**/storage/v1/**", hold)
    page.clock.set_fixed_time(NOW)
    page.wait_for_timeout(600)
    page.click("[data-modal] button:text-is('Back')")
    page.wait_for_selector("[data-modal] button:has-text('Recording')")
    page.click("[data-modal] button[aria-label='Close']")
    # The photo is still held behind the step back, so leaving asks first.
    page.wait_for_selector("[data-modal] >> text=The file you chose will be lost.")
    page.wait_for_timeout(450)
    page.click("[data-modal] button:text-is('Discard')")
    page.wait_for_selector("[data-modal]", state="detached")

    # hu2-03: an edit of one request is not the end of the words kept for another. The day is sent only when the User changed it.
    sign = dict(task(5, "received", "in_app", "Order the sign"), needed_by="2027-01-07", is_request=True)
    S["tasks"].append(sign)
    page.goto(f"{BASE}/agent?project={PID}")
    page.click("button:text-is('New request')")
    page.locator("[data-modal] textarea").first.fill("A long letter about the fence")
    page.click("[data-modal] button[aria-label='Close']")
    for end in ("Cancel", "Save"):
        page.goto(f"{BASE}/agent?project={PID}&request={sign['id']}")
        page.click("button:text-is('Edit request')")
        page.locator("[data-modal] textarea").last.wait_for()
        if end == "Save":
            sign["needed_by"] = "2027-01-12"
            page.clock.set_fixed_time("2026-12-15T23:59:00Z")
            page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            page.wait_for_selector("[data-modal] >> text=Tue, Jan 12")
            check("The field keeps the day it was opened with", page.input_value("[data-modal] input[type=date]") == "2027-01-07")
        page.locator(f"[data-modal] button:text-is('{end}')").last.click()
        page.wait_for_function("document.querySelectorAll('[data-modal]').length === 1")
        page.goto(f"{BASE}/agent?project={PID}")
        page.click("button:text-is('New request')")
        check(f"hu2-03: the words of New request are there after an edit, {end}", page.locator("[data-modal] textarea").first.input_value() == "A long letter about the fence")
        page.click("[data-modal] button[aria-label='Close']")
    check("A day the VA moved meanwhile is not put back", last_call("updateTask") is not None and "needed_by" not in last_call("updateTask"), str(last_call("updateTask")))
    page.clock.set_fixed_time(NOW)

    # hu2-01: with many requests, the one whose photo did not go is not behind "Show all"
    S["tasks"] = [dict(task(i, "received", "in_app", f"Request number {i}"), is_request=True) for i in range(1, 8)]
    page.evaluate("([user, id]) => localStorage.setItem('notique.request.files', JSON.stringify({ [`${user}:${id}`]: { left: [{ name: 'leak.png' }], here: [], at: Date.now() } }))", [UID, S["tasks"][6]["id"]])
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("text=Show all 7")
    rows = page.locator("[data-tour='home-with'] li").all_inner_texts()
    check("hu2-01: a request whose photo did not go stands on home however many there are", len(rows) == 4 and "Request number 7" in rows[-1] and '"leak.png" did not go through.' in rows[-1], str(rows))

    S["tasks"], S["files"] = [cancelled], []
    cancelled["changed_since"] = [{"statement": "The inspection is Thursday, December 31.", "before": None, "at": NOW, "checked": True, "by_user": False}]
    page.goto(f"{BASE}/agent?project={PID}&request={cancelled['id']}")
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[role=dialog]", state="detached")
    check("c38: a client whose request was cancelled had some", "No open requests" in main() and "No requests yet" not in main() and "Find a stager" not in main(), main())
    page.click("button:has-text('Cancelled')")
    page.locator("li button", has_text="Find a stager").click()
    page.wait_for_selector("[data-modal] h2:has-text('Find a stager')")
    check("c57: it opens again from the folded row", (last_call("getTask") or {}).get("task_id") == cancelled["id"])
    page.wait_for_selector("[data-modal] >> text=Cancelled")
    check("e59: a cancelled request says nothing of what changed", "Changed since" not in page.inner_text("[data-modal]") and "December 31" not in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
    S["tasks"] = []
    page.goto(f"{BASE}/agent?project={PID}")
    page.click("[role=tab]:has-text('Requests')")
    page.wait_for_selector("text=No requests yet")
    check("Without any there is no folded row", "cancelled request" not in main())

    S["tasks"] = [dict(task(1, "in_progress", "in_app", "Pull recent sales"), wrote="VA1"), dict(task(2, "waiting", "in_app", "Order the yard sign"), asked_by="Toby Finch")]
    page.goto(f"{BASE}/agent?project={PID}")
    page.click("[role=tab]:has-text('Requests')")
    row = page.locator("li", has_text="Pull recent sales")
    row.wait_for()
    check("c42: a request with a message she has not opened says who wrote", "VA1 wrote" in row.inner_text(), row.inner_text())
    row.locator("button").click()
    page.wait_for_selector("main >> text=VA1 wrote", state="detached")
    check("Opened, it no longer does", "Pull recent sales" in main())
    page.click("[data-modal] button:has-text('Cancel request')")
    page.wait_for_selector("[data-modal] >> text=VA1 will stop working on it.")
    check("c23: cancelling work that has begun says that it stops", last_call("cancelTask") is None)
    page.click("button:text-is('Keep request')")
    page.wait_for_function("document.querySelectorAll('[data-modal]').length === 1")
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    page.locator("li button", has_text="Order the yard sign").click()
    field = page.locator("[data-modal] textarea").last
    field.wait_for()
    check("e44: the answer goes to the assistant of today, whoever asked", field.get_attribute("placeholder") == "Answer VA1", str(field.get_attribute("placeholder")))
    page.set_input_files("[data-modal] input[type=file]", {"name": "photo.png", "mimeType": "image/png", "buffer": b"photo"})
    page.wait_for_selector("[data-modal] >> text=In progress")
    page.wait_for_timeout(500)
    check("c46: the list behind knows that a file answered the question", last_call("addFile") is not None and "Needs your answer" not in main(), main())

    page.goto(f"{BASE}/agent?project=c0000009-0000-4000-8000-000000000009")
    page.wait_for_selector("main [role=alert]")
    check("c61: a client that is not there offers All clients and no second try", "Client not found." in main() and page.locator("button:has-text('Try again')").count() == 0, main())
    page.click("main button:has-text('All clients')")
    page.wait_for_selector("[data-tour='project-list']")
    check("All clients leads home", page.url == f"{BASE}/agent", page.url)

    # A checked conversation whose summary is left out, as the newest one
    talk = "e0000008-0000-4000-8000-000000000008"
    S["moved"] = EV2
    S["earlier"] = [dict(event(talk, "Price call", "submitted"), occurred_at="2026-12-14T23:00:00+00:00", summary=None, verified_by="VA1")]
    S["facts"] = [dict(fact(9, "budget", "Budget", None, "Dana can go up to $640,000."), event_id=talk)]
    page.goto(f"{BASE}/agent?project={PID}")
    page.wait_for_selector("h3:has-text('Numbers and dates')")
    check("d83: without its summary a checked conversation shows its numbers and dates", "Price call Numbers and dates Dana can go up to $640,000. Verified by VA1" in main() and page.locator("button[aria-label^='Change:']").count() == 0, main())
    S["facts"] = [dict(fact(9, "needs", "Must have", None, "Dana wants a quiet street."), event_id=talk)]
    page.goto(f"{BASE}/agent?project={PID}")
    page.wait_for_selector("text=Criteria")
    check("d12: with neither a summary nor numbers the card is left out", "Latest conversation" not in main() and "Verified by VA1" not in main(), main())
    S.pop("earlier")
    S.pop("moved")
    S.pop("files")
    ctx.close()


def small_words(browser, session):
    """What her phone says of finished, cancelled, deleted and unreadable things, and what the pages before sign in say."""
    S.update(fresh_state())
    before = copy.deepcopy(ME)
    slow = {"list": False}
    named = {"name": "Aaron", "phone": "+13105550123", "email": None}
    state = {}
    S["tasks"] = [dict(task(1, "delivered", "several", "Notes about several clients"), delivered_at=NOW, no_file=True, agent_feedback="used_as_is"), dict(task(2, "delivered", "in_app", "Find the HOA dues"), delivered_at=NOW, agent_feedback="used_as_is"),
                  dict(task(3, "cancelled", "in_app", "Order a sign rider"), promised="2026-12-20", needed_by="2026-12-20", cancelled_at=NOW)]
    S["news"] = [{"kind": "ready", "id": S["tasks"][0]["id"], "text": "Notes about several clients", "no_file": True}, {"kind": "ready", "id": S["tasks"][1]["id"], "text": "Find the HOA dues"}]
    S["confirm"] = [dict(fact(9, "questions", None, None, "Whether Dana signs is open."), verdict="insufficient", question="Will Dana sign?", asked_by="Wade Cole")]
    S["facts"] = [dict(fact(5, "needs", "Must have", None, "The home needs three bedrooms."), verdict="insufficient")]
    S["said"] = {"text": "The home needs four bedroms.", "question": None, "at": NOW, "not_right": "words"}
    card = {"gone": False}

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn == "answerFact" and args["answer"] == "not_right":
            S["calls"].append((fn, args))
            S["said"] = None if args.get("statement") == S["facts"][0]["statement"] else dict(S["said"], text=args["statement"])
            data = {"ok": True, **({} if S["said"] else {"back": True})}
        elif fn == "answerFact" and args.get("answer_at"):
            S["calls"].append((fn, args))
            S["said"] = dict(S["said"], text=args["words"])
            data = {"ok": True}
        else:
            data = handle(fn, args)
        if fn == "setupStatus":
            data = {"needsSetup": state.get("setup", False), "problem": None}
        if fn == "notiqueContact":
            data = named
        if fn == "listProjects":
            data = [] if card["gone"] else data
            if slow["list"]:
                S.setdefault("held", []).append(route)
                return None
        if fn == "deleteProject":
            card["gone"] = slow["list"] = True
        if fn == "getProject":
            data["failedUploads"] = [{"id": "u1", "title": "Offer letter.docx", "unreadable": True}, {"id": "u2", "title": "Walk through"}, {"id": "u3", "title": "broken.docx", "unreadable": True, "by_user": True}]
            data["facts"], data["userAnswered"] = ([], [dict(S["facts"][0], answer=S["said"])]) if S["said"] else ([dict(S["facts"][0], verdict="approved")], [])
            data["contacts"] = []
            if state.get("bare"):
                data.update(empty=True, events=[], userAnswered=[], needsInput=[], tasks=[], cancelled=[], failedUploads=[], pendingEvents=0)
        if fn == "me" and state.get("out"):
            return route.fulfill(status=401, content_type="application/json", body=json.dumps({"error": "This account is closed.", "code": "closed"}))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="America/Los_Angeles")
    ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
    page = ctx.new_page()
    page.clock.set_fixed_time(NOW)
    page.route("**/api/rpc", answer)
    # The sign in still holds: it is the account that is closed.
    page.route("**://*.supabase.co/**", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(session["user"])) if "/auth/v1/user" in r.request.url else r.abort())
    main = lambda: " ".join(page.inner_text("main").split())

    ME.update(timezone_answered=False, profile=dict(ME["profile"], timezone="America/New_York"))
    page.goto(f"{BASE}/agent")
    page.click("button:has-text('Use Pacific time')")
    page.locator("button:has-text('Use Pacific time')").wait_for(state="detached")
    check("udj-3: it says that the times changed", page.locator("text=Times now show in Pacific time.").count() == 1)
    ME["profile"]["timezone"] = "America/Chicago"
    page.goto(f"{BASE}/agent")
    page.click("button:has-text('Keep Central time')")
    page.locator("button:has-text('Keep Central time')").wait_for(state="detached")
    check("udj-3: kept, nothing changed and nothing is said", page.locator("text=Times now show").count() == 0)
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='home-waiting']")
    check("d2: after Use it asks again on another clock, and after Keep it does not", "Central time" not in main() and sum(f == "saveMyTimezone" for f, _ in S["calls"]) == 2)
    check("d5: work finished without a file is done, and a file is ready", "Done: Notes about several clients" in main() and "Ready: Find the HOA dues" in main(), main())

    page.goto(f"{BASE}/agent?project={PID}")
    page.wait_for_selector("text=We could not read")
    check("d64: each conversation that could not be read has its name and what to do", 'We could not read "Offer letter.docx". Add another copy.' in main() and 'We could not read "Walk through". VA1 will try again.' in main(), main())
    mine = page.locator("#note-u3")
    check("eu-F4: one she added herself can be added again or removed", 'We could not read "broken.docx".' in mine.inner_text() and "Add another copy" not in mine.inner_text() and mine.locator("button").all_inner_texts() == ["Add again", "Remove"] and page.locator("#note-u1 button").count() == 0, mine.inner_text())
    mine.locator("button:text-is('Remove')").click()
    page.wait_for_selector("[data-modal] button:text-is('Remove'):enabled")
    asks = page.inner_text("[data-modal]")
    check("eu2-F6: the question names the file and speaks of no conversation and no notes", 'Remove "broken.docx"?' in asks and "onversation" not in asks and "notes" not in asks and "Delete" not in asks, asks)
    check("eu3-F7: nothing stands between the title and the buttons", not page.locator("[data-modal] div.overflow-y-auto").is_visible())
    page.click("[data-modal] button:text-is('Remove')")
    page.wait_for_selector("text=Removed.")
    page.locator("[data-modal]").wait_for(state="detached")
    check("eu-F4: Remove deletes that conversation", (last_call("deleteEvent") or {}).get("event_id") == "u3", str(last_call("deleteEvent")))
    page.fill("textarea", "Yes, on Monday.")
    page.click("button:text-is('Send answer')")
    page.locator("[role=status]", has_text="Sent to").wait_for()
    check("d79: an answer goes to the assistant she has now", "Sent to VA1." in main() and "Sent to Wade" not in main(), main())

    page.click("section h3 button")
    note = page.locator("[id^='note-']", has_text="You said: The home needs four bedroms.")
    note.locator("button[aria-expanded=false]").click()
    note.locator("button:text-is('Not right')").click()
    check("d25: her own words stand in the box", page.locator("[id^='note-'] textarea").input_value() == "The home needs four bedroms.")
    page.fill("[id^='note-'] textarea", "The home needs four bedrooms.")
    page.click("[id^='note-'] button:text-is('Save')")
    page.wait_for_selector("text=You said: The home needs four bedrooms.")
    sent = last_call("answerFact")
    check("d25: the note keeps its sentence and gets the new words", sent.get("from_statement") == "The home needs three bedrooms." and sent.get("statement") == "The home needs four bedrooms.", str(sent))

    # Back to the words of the note.
    note = page.locator("[id^='note-']", has_text="The home needs three bedrooms.")
    if note.locator("button:text-is('Not right')").count() == 0:
        note.locator("button[aria-expanded=false]").click()
    note.locator("button:text-is('Not right')").click()
    page.fill("[id^='note-'] textarea", "The home needs three bedrooms.")
    page.click("[id^='note-'] button:text-is('Save')")
    page.wait_for_selector("text=You said:", state="detached")
    page.wait_for_timeout(300)
    check("e8: her correction taken back leaves the note without a line", "The home needs three bedrooms." in main() and "Sent to" not in note.inner_text(), note.inner_text())

    S["said"] = {"text": "No, only two.", "question": "Are three enough?", "at": NOW}
    page.goto(f"{BASE}/agent?project={PID}")
    page.wait_for_selector("text=We could not read")
    page.click("section h3 button")
    note.locator("button[aria-expanded=false]").click()
    note.locator("button:text-is('Not right')").click()
    check("e48: her answer stands in the box, under its question", note.locator("textarea").input_value() == "No, only two." and "Are three enough?" in note.inner_text() and "Not true" not in note.inner_text(), note.inner_text())
    note.locator("textarea").fill("Yes, three.")
    note.locator("button:text-is('Save')").click()
    page.wait_for_selector("text=You answered: Yes, three.")
    sent = last_call("answerFact")
    check("e48: another answer is sent in place of the first", (sent.get("answer"), sent.get("words"), sent.get("answer_at")) == ("answer", "Yes, three.", NOW), str(sent))
    S["said"]["settled"] = True
    page.goto(f"{BASE}/agent?project={PID}")
    page.wait_for_selector("text=We could not read")
    page.click("section h3 button")
    note.locator("button[aria-expanded=false]").click()
    check("e48: once it is settled it cannot be changed", note.locator("button:text-is('Not right')").count() == 0, note.inner_text())

    page.click("[role=tab]:has-text('Requests')")
    row = lambda name: page.locator("li button", has_text=name).inner_text()
    check("d5: her list says Finished without a file and Delivered with one", "Finished today at 9:10 AM" in row("several clients") and "Delivered today at 9:10 AM" in row("HOA dues"), main())
    page.click("button:has-text('Cancelled')")
    page.locator("li button", has_text="Order a sign rider").wait_for()
    check("d6: a cancelled request says when, and no promised day", "Cancelled today at 9:10 AM" in row("sign rider") and "Dec 20" not in row("sign rider"), row("sign rider"))

    state["bare"] = True
    page.goto(f"{BASE}/agent")
    page.locator("[data-tour='project-list'] button", has_text="Dana Whitfield").click()
    page.click("[aria-label='Edit client']")
    page.click("button:text-is('Delete client')")
    page.click("[data-modal] button:text-is('Delete')")
    page.wait_for_url(f"{BASE}/agent")
    page.wait_for_timeout(600)
    check("d46: a deleted client is gone from home before the list is loaded again", "held" in S and "Dana Whitfield" not in main() and "Notes about several clients" not in main(), main())
    slow["list"] = False
    for route in S.pop("held"):
        route.abort()

    state["out"] = True
    page.goto(f"{BASE}/login")
    page.wait_for_selector("text=This account is closed.")
    page.wait_for_selector("a[href='tel:+13105550123']")
    check("d10: a closed account says whom to ask once, with links", main().count("(310) 555 0123") == 1 and "Forgot your password?" not in main() and page.locator("[role=alert] a[href='sms:+13105550123']").count() == 1, main())

    state.clear()
    state["setup"] = True
    page.goto(f"{BASE}/setup")
    page.wait_for_selector("button:has-text('Create admin account')")
    page.locator("input").nth(0).fill("Ada")
    page.fill("input[type=email]", "ada@example.com")
    page.fill("input[type=password]", "abcde")
    page.click("button:has-text('Create admin account')")
    page.wait_for_selector("text=Use at least 8 characters.")
    check("d9: a short password is said under its field, and nothing is sent", page.evaluate("document.querySelector('form').noValidate") and last_call("setupAdmin") is None and "Enter a" not in main(), main())
    page.fill("input[type=password]", "abcdefgh")
    check("d9: the line goes once the password is long enough", "Use at least" not in main(), main())
    for k in ("news", "said"):
        S.pop(k)
    ctx.close()
    ME.clear()
    ME.update(before)


def one_client(browser, session):
    """The page of one client on a phone: asking for an update, what was said, numbers that call, the last talk, past clients, and a note checked while she fixes it."""
    S.update(fresh_state())
    for k in ("moved", "own", "earlier", "files"):
        S.pop(k, None)
    S["confirm"] = []
    S["facts"] += [dict(fact(8, "people", None, "Ray", "Ray Holcomb is the inspector, 206-555-0184."), id="ray")]
    page_of = {}  # what getProject says beside the usual
    slow, refuse, hang, held, slow_save, lose = [], [], [], [], [], []

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn in refuse:
            S["calls"].append((fn, args))
            submit()
            return route.fulfill(status=409, content_type="application/json", body=json.dumps({"error": "Someone just changed this note. Check it again."}))
        if fn == "answerFact" and args["answer"] == "not_right":
            S["calls"].append((fn, args))
            data = {"ok": True}
        elif fn == "addClientContact":
            S["calls"].append((fn, args))
            if lose:
                lose.clear()
                return route.abort()
            page_of["contacts"] = [{"id": "k1", "project_id": PID, "kind": args["kind"], "value": "+12065550184", "person": args["person"]}]
            slow.append(1) if not hang else None
            data = page_of["contacts"]
        else:
            data = handle(fn, args)
        if fn == "correctFact" and slow_save:
            slow_save.clear()
            return held.append(route)
        if fn == "updateProject" and "archive" in args:
            page_of["archived_at"] = NOW if args["archive"] else None
        if fn == "getProject":
            if hang:
                return held.append(route)
            if slow:
                slow.clear()
                time.sleep(0.8)
            more = dict(page_of)
            data = dict(data, project=dict(data["project"], archived_at=more.pop("archived_at", None)), **more)
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    def submit():
        """The assistant submits the conversation."""
        for f in S["facts"]:
            if f["event_id"] == EV2:
                f.update(unverified=False, verdict="approved", verified_by_name="Aaron Wen")
        page_of["events"] = [dict(event(EV2, "Texts: add Irvine to the list", "submitted"), verified_by="Aaron Wen")]

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="America/Los_Angeles")
    ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.clock.set_fixed_time(NOW)
    page.route("**/api/rpc", answer)
    page.route("**://*.supabase.co/**", lambda r: r.abort())
    main = lambda: " ".join(page.inner_text("main").split())
    tab = lambda name: page.click(f"[role=tab]:has-text('{name}')")
    calls = lambda fn: sum(f == fn for f, _ in S["calls"])

    def opened():
        page.goto(f"{BASE}/agent?project={PID}")
        page.wait_for_selector("h1:has-text('Dana Whitfield')")
        page.wait_for_selector("section h3 button")

    # An update to send
    opened()
    tab("Requests")
    page.click("button:text-is('Ask VA1 for an update to send')")
    page.wait_for_selector("[data-modal] textarea")
    asked = "Write an update on where things stand that I can send to Dana Whitfield (run test)"
    check("ucj-1: the link opens a new request that says what it asks for", page.locator("[data-modal] textarea").first.input_value() == asked, page.locator("[data-modal] textarea").first.input_value())
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    page.click("button:text-is('New request')")
    page.wait_for_selector("[data-modal] textarea")
    check("ucj-1: New request opens empty", page.locator("[data-modal] textarea").first.input_value() == "")
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    page.click("button:text-is('Ask VA1 for an update to send')")
    page.click("[data-modal] button:has-text('Send to VA1')")
    page.wait_for_selector("[data-modal] h2:has-text('Write an update')")
    check("ucj-1: it goes once, for this client", calls("createTask") == 1 and (last_call("createTask")["title"], last_call("createTask")["project_id"]) == (asked, PID))

    # What was said
    page_of["events"] = [event(EV2, "Texts: add Irvine to the list", "ready"), dict(event(EV1, "Office meeting", "submitted"), source="transcript_upload")]
    opened()
    tab("Conversations")
    card = page.locator("main div", has=page.locator("button:has-text('Show')"), has_text="Office meeting").last
    card.locator("button:has-text('Show')").click()
    said = card.locator("button:text-is('Show what was said')").first
    check("ucj-2: a card of notes is not called a transcript", "Transcript" not in main() and "Today at 9:10 AM" in card.inner_text(), card.inner_text())
    said.click()
    check("uc2j-1: Show what was said opens the words, and then reads Hide", card.locator("blockquote").first.is_visible() and card.locator("button:text-is('Hide what was said')").count() == 1 and card.locator("button:text-is('Quote')").count() == 0)
    card.locator("button:text-is('Hide what was said')").click()
    page.wait_for_function("!document.querySelector('main blockquote')")
    check("uc2j-1: Hide what was said closes them", card.locator("button:text-is('Hide what was said')").count() == 0)
    del page_of["events"]

    # A number that calls, and a section opened low on the screen
    opened()
    people = page.locator("section h3 button", has_text="People and roles")
    people.evaluate("(e) => window.scrollBy(0, e.getBoundingClientRect().top - innerHeight * 0.8)")
    page.wait_for_timeout(200)
    was = people.bounding_box()["y"]
    people.click()
    page.wait_for_timeout(1200)
    ray = page.locator("[id='note-ray']")
    check("ucj-9: a section opened low comes up, with its notes in sight", people.bounding_box()["y"] < was - 20 and ray.bounding_box()["y"] + ray.bounding_box()["height"] < 844, f"{was} {people.bounding_box()} {ray.bounding_box()}")
    check("ucj-10: a phone number in a note calls, and the sentence reads the same", ray.locator("a[href='tel:2065550184']").inner_text() == "206-555-0184" and "Ray Holcomb is the inspector, 206-555-0184." in ray.inner_text(), ray.inner_text())

    # A contact
    page_of["contacts"] = []
    opened()
    page.click("button:text-is('Add contact')")
    check("uc2j-2: Add contact opens a window of that name with only the contact fields", page.locator("[data-modal] h2").inner_text() == "Add contact" and page.locator("[data-modal] input").count() == 2 and page.locator("[data-modal] button:text-is('Move to past clients')").count() == 0, page.inner_text("[data-modal]"))
    whose = lambda: page.locator("[data-modal] [role=radio][aria-checked=true]").all_inner_texts()
    ray_name = page.locator("[data-modal] label:has-text('Name') input")
    check("uc3j-1: it asks whose the contact is, and the client is chosen", whose() == ["Dana Whitfield (run test)"] and page.locator("[data-modal] [role=radio]").all_inner_texts() == ["Dana Whitfield (run test)", "Someone else"], page.inner_text("[data-modal]"))
    page.click("[data-modal] [role=radio]:text-is('Someone else')")
    ray_name.fill("Ray Holcomb")
    page.click("[data-modal] button:text-is('Save')")
    page.wait_for_selector("[data-modal] :text-is('Enter an email or a phone number.')")
    check("uc3j-1: a name alone is not dropped, the window stays and says what is missing", ray_name.input_value() == "Ray Holcomb" and calls("addClientContact") == 0)
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    page.click("button:text-is('Add contact')")
    check("uc3j-1: closed and opened again, the name is still there", whose() == ["Someone else"] and ray_name.input_value() == "Ray Holcomb")
    ray_name.fill("")
    ray_name.press("Enter")
    page.wait_for_selector("[data-modal] :text-is('Enter the name.')")
    page.fill("[data-modal] [aria-label='Phone number']", "206 555 0184")
    page.press("[data-modal] [aria-label='Phone number']", "Enter")
    page.wait_for_selector("[data-modal] :text-is('Enter the name.')")
    check("uc3j-1: a number of somebody else is not saved without a name", calls("addClientContact") == 0)
    ray_name.fill("Ray Holcomb")
    page.click("[data-modal] button:text-is('Save')")
    page.wait_for_selector("[data-modal]", state="detached")
    check("ubj-1: once the window is closed the page has the number", page.locator("main a[href='tel:+12065550184']").count() == 1 and calls("addClientContact") == 1 and last_call("addClientContact")["person"] == "Ray Holcomb", main()[:300])
    page.click("[aria-label='Edit client']")
    check("uc2j-2: the pencil still opens Edit client with the name and the way to past clients", page.locator("[data-modal] h2").inner_text() == "Edit client" and page.locator("[data-modal] input").count() == 3 and page.locator("[data-modal] button:text-is('Move to past clients')").count() == 1, page.inner_text("[data-modal]"))
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")
    page.click("main button:text-is('Add contact')")
    check("uc2j-2: the next contact is added the same way", page.locator("[data-modal] h2").inner_text() == "Add contact" and "(Ray Holcomb)" in " ".join(page.inner_text("[data-modal]").split()), page.inner_text("[data-modal]"))
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")

    page_of["contacts"] = []
    opened()
    page.click("button:text-is('Add contact')")
    page.fill("[data-modal] [aria-label='Phone number']", "206 555 0184")
    hang.append(1)
    check("uc3j-1: the next one starts with the client", whose() == ["Dana Whitfield (run test)"] and page.locator("[data-modal] input").count() == 2)
    page.click("[data-modal] button:text-is('Save')")
    page.wait_for_selector("[data-modal]", state="detached", timeout=6000)
    check("hu2-07: a page behind that does not answer keeps the window for a moment only", calls("addClientContact") == 2 and last_call("addClientContact")["person"] is None)
    hang.clear()
    for route in held:
        route.abort()

    held.clear()
    page_of["contacts"] = []
    # Back with something typed: the window closes without a word, and the words are in it when it opens again
    opened()
    phone = page.locator("[data-modal] [aria-label='Phone number']")
    reload_warned = "() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"
    page.click("button:text-is('Add contact')")
    page.click("[data-modal] [role=radio]:text-is('Someone else')")
    ray_name.fill("Dale Voss")
    phone.fill("206 555 0144")
    check("ra4-1: a reload with a contact typed is still asked about first", page.evaluate(reload_warned) is True)
    page.go_back()
    page.wait_for_selector("[data-modal]", state="detached")
    check("ra4-1: Back does not say that typed words are lost, and stays on the client", "Leave without saving?" not in page.inner_text("body") and page.url.endswith(f"/agent?project={PID}"), page.url)
    page.click("button:text-is('Add contact')")
    check("ra4-1: the name and the number are there again", whose() == ["Someone else"] and (ray_name.input_value(), phone.input_value()) == ("Dale Voss", "206 555 0144"))
    ray_name.fill("")
    phone.fill("")
    page.go_back()
    page.wait_for_selector("[data-modal]", state="detached")
    page.click("[aria-label='Edit client']")
    page.fill("[data-modal] label:has-text('Client name') input", "Dana Whitfeld")
    page.go_back()
    page.wait_for_selector("text=Leave without saving? What you typed here will be lost.")
    check("ra4-1: a changed name of the client is not kept, so Back still asks", page.locator("[data-modal]").count() == 1)
    page.click("[data-modal] button:text-is('Discard')")
    page.wait_for_selector("[data-modal]", state="detached")

    opened()
    page.click("button:text-is('Add contact')")
    page.fill("[data-modal] [aria-label='Phone number']", "206 555 0184")
    lose.append(1)
    page.click("[data-modal] button:text-is('Save')")
    page.wait_for_selector("[data-modal] [role=alert]")
    lost = last_call("addClientContact")
    page.click("[data-modal] button:text-is('Save')")
    page.wait_for_selector("[data-modal]", state="detached")
    check("uc3j-1: Save again after a lost answer is the same try", bool(lost["id"]) and last_call("addClientContact") == lost and calls("addClientContact") == 4, str(S["calls"][-4:]))
    page.click("button:text-is('Add contact')")
    page.click("[data-modal] [role=radio]:text-is('Someone else')")
    ray_name.fill("Omar Reyes")
    page.click("[data-modal] [role=radio]:has-text('Dana Whitfield')")
    page.fill("[data-modal] [aria-label='Phone number']", "206 555 0184")
    page.click("[data-modal] button:text-is('Save')")
    page.wait_for_selector("[data-modal]", state="detached")
    page.click("button:text-is('Add contact')")
    page.click("[data-modal] [role=radio]:text-is('Someone else')")
    check("uc3j-1: a name typed before the client was chosen does not come back in the next window", last_call("addClientContact")["person"] is None and ray_name.input_value() == "")
    page.click("[data-modal] button[aria-label='Close']")
    page.wait_for_selector("[data-modal]", state="detached")

    # A conversation that is open again: a note she only confirmed, and one she corrected
    swing = dict(fact(9, "needs", None, None, "The porch swing does not stay.", True), id="swing", confirmed_by_user=True)
    offer = dict(fact(9, "budget", "Budget", None, "Dana can go up to $720,000.", True), id="offer", confirmed_by_user=True, corrected_from="Dana can go up to $700,000.", corrected_from_day=None)
    S["facts"] += [swing, offer]
    opened()
    figures = page.locator("main div:has(> div > h3:text-is('Numbers and dates'))").last
    check("eu3-F5: a note she only confirmed is not said to be corrected, and one without a figure does not stand there", "porch swing" not in figures.inner_text() and figures.inner_text().count("Corrected by you") == 1 and "$720,000" in figures.inner_text(), figures.inner_text())
    # Corrected, and then put back to its first words
    offer.update(statement=offer["corrected_from"])
    opened()
    check("eu3-F5: one she changed back to its first words still says that she corrected it", figures.inner_text().count("Corrected by you") == 1 and "$700,000" in figures.inner_text(), figures.inner_text())
    S["facts"] = [f for f in S["facts"] if f not in (swing, offer)]

    # Only a person in a note
    lone = dict(event("e-lone", "Note about the inspector", "ready"), source="note", summary="The note names the inspector.", occurred_at="2026-12-14T17:20:00+00:00")
    S["earlier"] = [lone]
    S["facts"].append(dict(fact(9, "people", None, "Lee", "Lee Park is the lender.", True), id="lee", event_id="e-lone"))
    opened()
    check("ucj-5: a note that only names a person leaves the last talk on top", "Latest conversation" in main() and "The note names the inspector" not in main() and "He will send the list" in main(), main())
    S["facts"].append(dict(fact(9, "budget", "Budget", None, "Dana can go up to $910,000.", True), id="more", event_id="e-lone"))
    opened()
    check("ucj-5: a note with a price stands on top", "The note names the inspector" in main(), main())
    S["facts"].pop()
    page_of["events"] = [lone, dict(event(EV2, "Texts: add Irvine to the list", "submitted"), summary=None), dict(event(EV1, "Office meeting", "submitted"), summary=None)]
    opened()
    check("ucj-5: without a summary behind it, the note stands on top", "The note names the inspector" in main(), main())
    del page_of["events"]
    S["facts"] = [f for f in S["facts"] if f["event_id"] != "e-lone"]
    # A note about somebody else gives no notes here
    lone.update(summary="This note does not concern Dana Whitfield. It covers Scott Averill.", by_user=True)
    opened()
    top = page.locator("main div:has(> h2:text-is('Note about the inspector'))").last
    check("ua2j-4: where the page says that a note is about somebody else, it can be moved right there", "It covers Scott Averill." in top.inner_text() and top.locator("button").all_inner_texts() == ["Move or delete"], top.inner_text())
    check("ua2j-5: a conversation without notes says too that nobody has checked it", "Not checked yet. VA1 checks the notes by 9:00 AM tomorrow." in top.inner_text(), top.inner_text())
    top.locator("button:text-is('Move or delete')").click()
    page.locator("[data-modal] select").select_option("new")
    page.fill("[data-modal] input", "Scott Averill")
    S["earlier"] = []
    page.click("[data-modal] button:text-is('Move')")
    page.wait_for_selector("text=Moved to Scott Averill.")
    page.wait_for_selector("text=It covers Scott Averill.", state="detached")
    page.wait_for_selector("text=He will send the list")
    check("ua2j-4: moved, it leaves Deal status, and the last talk stands on top without that button", last_call("moveEvent") == {"event_id": "e-lone", "client_name": "Scott Averill"} and page.locator("main button:text-is('Move or delete')").count() == 0, main()[:400])
    S.pop("moved", None)
    page_of["pendingList"] = [{"id": "sent", "title": "Note", "occurred_at": NOW, "source": "note", "text": "Inspector is Ray Holcomb, 206-555-0184."}]
    page_of["pendingEvents"] = 1 + sum(e["status"] in ("ready", "in_review") for e in handle("getProject", {"project_id": PID})["events"])
    opened()
    check("uc2j-6: Deal status shows the words of a note being read", "Reading your new conversation. The notes show here in a few minutes. Inspector is Ray Holcomb, 206-555-0184." in main(), main())
    tab("Conversations")
    page.wait_for_selector("text=Being read")
    check("ucj-4: a note being read shows its words", "Inspector is Ray Holcomb, 206-555-0184." in main(), main())
    del page_of["pendingList"], page_of["pendingEvents"]

    # Past clients
    opened()
    page.locator("main button", has_text="Buyer").first.click()
    page.click("main button:text-is('Move to past clients')")
    page.wait_for_selector("p:text-is('Past client')")
    page.wait_for_selector("main button:text-is('Move to past clients')", state="detached")
    check("ucj-6: the menu under the name moves the client", last_call("updateProject") == {"project_id": PID, "archive": True})
    check("ucj-7: the page says how many requests go on", "VA1 keeps working on 3 open requests for this client." in main(), main())
    first = next(t for t in S["tasks"] if t["status"] == "received")
    first["status"] = "waiting"
    opened()
    check("uc3j-3: while one of them waits for her answer, nobody is said to work on it", "VA1 still has 3 open requests for this client." in main() and "keeps working" not in main(), main())
    first["status"] = "received"
    opened()
    page.click("main button:text-is('See')")
    check("ucj-7: See opens Requests, and a past client has no update to ask for", page.locator("[role=tab][aria-selected=true]").inner_text() == "Requests" and "update to send" not in main().replace(asked, ""), main())
    for t in S["tasks"]:
        t["status"] = "cancelled" if t["status"] == "received" else t["status"]
    opened()
    check("ucj-7: without open requests it says nothing of them", "Past client" in main() and "open request" not in main(), main())
    tab("Requests")
    check("udj-6: the folded row says it in words", page.locator("button:has-text('3 cancelled requests')").count() == 1, main())
    page.click("button:text-is('Move back to your clients')")
    page.wait_for_selector("p:text-is('Past client')", state="detached")

    # The assistant submits while she fixes a note
    def fixing(statement, words):
        S["facts"] = fresh_state()["facts"] + [dict(fact(9, "budget", "Budget", None, "Dana can go up to $640,000.", True), id="price")]
        page_of.pop("events", None)
        opened()
        page.locator(f"button[aria-label='Change: {statement}']").click()
        if words:
            page.fill("[aria-label='Correct this note']", words)

    price, hers = "Dana can go up to $640,000.", "Dana can go up to $700,000."
    refresh = lambda: page.evaluate("window.dispatchEvent(new Event('x')); navigator.serviceWorker && navigator.serviceWorker.dispatchEvent(new MessageEvent('message'))")
    for how in ("waits", "saves"):
        fixing(price, hers)
        if how == "waits":
            submit()
            page.clock.set_fixed_time("2026-12-14T17:11:00+00:00")
            refresh()
        else:
            refuse.append("correctFact")
            page.locator("main button:text-is('Save')").click()
        box = page.locator("[id='note-price'] textarea")
        box.wait_for()
        page.wait_for_timeout(900)
        at = box.bounding_box()
        check(f"hu-10: she {how} while it is submitted, and her words stand in Not right", box.input_value() == hers and 0 < at["y"] < 700, f"{box.input_value()} {at}")
        check(f"hu-10: she {how}, and one line says they are not saved, why, and where they are", page.inner_text("body").count("Not saved, because Aaron just checked this note. Your words are still in the box.") == 1)
        page.locator("[id='note-price'] button:text-is('Save')").click()
        page.wait_for_selector("text=Sent to VA1.")
        check(f"hu-10: she {how}, and Save sends them to the assistant", last_call("answerFact") == {"fact_id": "price", "answer": "not_right", "from_statement": price, "statement": hers}, str(last_call("answerFact")))
        refuse.clear()
        page.clock.set_fixed_time(NOW)
    # Her own correction stands as hers, and the assistant is the one who checked it
    fixing(price, hers)
    S["facts"][-1].update(verified_by_name="Jarvis Lin", confirmed_by_user=True)
    for f in S["facts"]:
        if f["event_id"] == EV2:
            f.update(unverified=False, verdict="approved")
    page_of["events"] = [dict(event(EV2, "Texts: add Irvine to the list", "submitted"), verified_by="Aaron Wen")]
    page.clock.set_fixed_time("2026-12-14T17:11:00+00:00")
    refresh()
    page.wait_for_selector("text=just checked this note")
    check("hu3-05: the message does not name the User herself", "Not saved, because Aaron just checked this note." in page.inner_text("body"), page.inner_text("body")[-300:])
    page.locator("[id='note-price'] button:text-is('Cancel')").click()
    page.clock.set_fixed_time(NOW)
    # She leaves right after Save, or the answer is lost
    kept_box = page.locator("[aria-label='Correct this note']")
    done = "Corrected by you. VA1 has the change."
    held.clear()
    fixing(price, hers)
    slow_save.append(1)
    page.locator("main button:text-is('Save')").click()
    page.click("button:has-text('All clients')")
    page.wait_for_selector("[data-tour='project-list']")
    for route in held:
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": {"ok": True}}))
    held.clear()
    opened()
    page.wait_for_timeout(500)
    check("ua3j-3: she left right after Save, and the saved note is closed and says who corrected it", kept_box.count() == 0 and hers in main() and done in main(), main())
    page.reload()
    page.wait_for_selector("section h3 button")
    page.wait_for_timeout(300)
    check("ua3j-3: also after the page is loaded anew", kept_box.count() == 0 and done in main(), main())
    fixing(price, hers)
    slow_save.append(1)
    page.locator("main button:text-is('Save')").click()
    page.wait_for_timeout(300)
    held.pop().abort()
    page.wait_for_selector("main [role=alert]")
    page.clock.set_fixed_time("2026-12-14T17:11:00+00:00")
    refresh()
    kept_box.wait_for(state="detached")
    check("ua3j-3: the answer was lost and the note was saved: the box closes at the next look, and no error stands beside it", done in main() and page.locator("main [role=alert]").count() == 0, main())
    page.clock.set_fixed_time(NOW)
    # A second note is open while the first one is found saved
    fixing(price, "")
    page.click("main button:text-is('Cancel')")
    page.locator(f"button[aria-label='Change: {S['facts'][0]['statement']}']").click()
    kept_box.fill("Jarvis will send it on Friday, December 18.")
    page.locator(f"button[aria-label='Change: {price}']").click()
    kept_box.fill(hers)
    slow_save.append(1)
    page.locator("main button:text-is('Save')").click()
    page.wait_for_timeout(300)
    page.click("button:has-text('All clients')")
    page.wait_for_selector("[data-tour='project-list']")
    held.pop().abort()
    opened()
    page.get_by_text(done).wait_for()
    page.wait_for_timeout(500)
    check("ua3j-3: the box of another note stays open with its words", kept_box.count() == 1 and kept_box.input_value() == "Jarvis will send it on Friday, December 18." and done in main(), main())
    page.click("main button:text-is('Cancel')")
    # Back at the words of the note itself, she is still writing
    fixing(price, hers)
    kept_box.fill(price)
    page.clock.set_fixed_time("2026-12-14T17:12:00+00:00")
    refresh()
    page.wait_for_timeout(700)
    check("ua3j-3: a refresh closes no box she is writing in", kept_box.input_value() == price)
    page.clock.set_fixed_time(NOW)
    page.click("main button:text-is('Cancel')")
    promise = S["facts"][0]["statement"]
    fixing(promise, "Jarvis will send it on Friday, December 18.")
    refuse.append("correctFact")
    page.locator("main button:text-is('Save')").click()
    page.wait_for_selector("text=Not saved. Your words are at the top of Deal status.")
    check("hu-10: a promise has no Not right, so her words stand on their own", page.locator("main textarea").count() == 0 and "Not saved Jarvis will send it on Friday, December 18. This note was checked before you saved." in main(), main())
    refuse.clear()
    page.reload()
    page.click("button:text-is('Ask VA1 to change it')")
    box = page.locator("[data-modal] textarea")
    box.first.wait_for()
    check("hu2-09: they are still there after the page is loaded anew, and go whole into a request", [box.nth(0).input_value(), box.nth(1).input_value()] == ["Correct a note", f"The note says: {promise}\nIt should say: Jarvis will send it on Friday, December 18."], box.nth(1).input_value())
    page.click("[data-modal] button:text-is('Cancel')")
    page.click("main button:text-is('Remove')")
    page.wait_for_selector("h2:text-is('Not saved')", state="detached")
    # Two boxes begun. The words of both are found again.
    fixing(price, hers)
    page.locator(f"button[aria-label='Change: {promise}']").click()
    page.fill("[aria-label='Correct this note']", "Jarvis will send it on Friday, December 18.")
    submit()
    page.clock.set_fixed_time("2026-12-14T17:11:00+00:00")
    refresh()
    page.wait_for_selector("h2:text-is('Not saved')")
    box = page.locator("[id='note-price'] textarea")
    box.wait_for()
    check("ra-3: two notes begun when the conversation is checked, and the words of both are on the page", box.input_value() == hers and "Not saved Jarvis will send it on Friday, December 18." in main(), f"{box.input_value()} {main()}")
    page.locator("[id='note-price'] button:text-is('Cancel')").click()
    page.click("main button:text-is('Remove')")
    page.wait_for_selector("h2:text-is('Not saved')", state="detached")
    page.clock.set_fixed_time(NOW)
    fixing(price, None)
    submit()
    page.clock.set_fixed_time("2026-12-14T17:11:00+00:00")
    refresh()
    page.wait_for_selector("[aria-label='Correct this note']", state="detached")
    page.wait_for_timeout(400)
    check("hu-10: a box with nothing typed closes without a word", "Not saved" not in page.inner_text("body") and page.locator("main textarea").count() == 0)
    page.clock.set_fixed_time(NOW)
    # The note is off her page while somebody checks the conversation, and comes back
    again = ["2026-12-14T17:%d:00+00:00" % n for n in range(11, 40)]

    def later():
        page.clock.set_fixed_time(again.pop(0))
        refresh()

    box = page.locator("[aria-label='Correct this note']")
    for status, who in (("in_review", "VA1"), ("escalated", "Notique")):
        fixing(price, hers)
        note = S["facts"].pop()
        page_of["events"] = [event(EV2, "Texts: add Irvine to the list", status), event(EV1, "Office meeting", "submitted")]
        later()
        page.wait_for_selector(f"text=Not saved yet. {who} is checking this conversation. Your words are kept.")
        box.wait_for(state="detached")
        page.locator("text=Not saved yet.").wait_for(state="detached", timeout=12000)
        later()
        page.wait_for_timeout(600)
        check(f"ra-3: {status}, it is said once and not again at the next look", "Not saved" not in page.inner_text("body"))
        page.reload()
        page.wait_for_selector("section h3 button")
        S["facts"].append(note)
        page_of.pop("events")
        later()
        box.wait_for()
        check(f"ra-3: {status}, the note comes back with her words in its box, also after the page was loaded anew", box.input_value() == hers, box.input_value())
        page.click("main button:text-is('Cancel')")

    # The assistant asks about the note she is fixing
    long = "Dana can go up to $700,000, and only for a house with a second bathroom and a garden that gets the sun in the afternoon."
    fixing(price, long)
    note = S["facts"].pop()
    S["confirm"] = [dict(note, unverified=False, verdict="insufficient", question="Is that with the closing costs?", asked_by="Leo Marsh")]
    submit()
    refuse.append("correctFact")
    page.locator("main button:text-is('Save')").click()
    page.wait_for_selector("text=Not saved, because Leo has a question about this note. Your words are still in the box.")
    asked = page.locator("#to-confirm textarea")
    page.wait_for_timeout(900)
    check("hu2-09: her words stand whole in the box of the question, in sight", asked.input_value() == long and 0 < asked.bounding_box()["y"] < 700, f"{asked.input_value()} {asked.bounding_box()}")
    refuse.clear()
    page.reload()
    asked.wait_for()
    check("hu2-09: they are still there after the page is loaded anew", asked.input_value() == long, asked.input_value())
    asked.fill("")
    tab("Requests")
    tab("Deal status")
    asked.wait_for()
    check("hu2-09: words she took out do not come back", asked.input_value() == "", asked.input_value())
    page.clock.set_fixed_time(NOW)
    S["confirm"] = []
    fixing(price, long)
    note = S["facts"].pop()
    S["confirm"] = [dict(note, unverified=False, verdict="insufficient", question=None, asked_by="Leo Marsh")]
    submit()
    later()
    kept = page.locator("#to-confirm textarea[aria-label='What is true']")
    kept.wait_for()
    check("hu2-09: on a note to confirm they stand in the box that corrects it", kept.input_value() == long, kept.input_value())
    page.click("#to-confirm button:text-is('Cancel')")
    page.clock.set_fixed_time(NOW)
    S["confirm"] = []

    fixing(price, hers)
    S["facts"].pop()
    submit()
    later()
    page.wait_for_selector("h2:text-is('Not saved')")
    check("hu-10: a note that is gone is said to be gone, with her words", f"Not saved {hers} This note no longer exists." in main(), main())
    page.click("main button:text-is('Remove')")
    page.wait_for_selector("h2:text-is('Not saved')", state="detached")
    page.clock.set_fixed_time(NOW)
    check("No script errors on the page of one client", not errors, "; ".join(errors)[:300])
    ctx.close()


def staff_look(browser, session):
    """What staff see of the home of a User: the same page, and nothing on it that changes anything."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    S["tasks"][0]["maybe_dropped"] = "Call with Dana"
    S["not_read"] = [{"id": "u4", "title": "Walk through"}]
    # A request that a VA has opened, with words of everybody on it.
    asked = S["tasks"][1]
    asked["seen_by"] = "VA1"
    said = [{"id": f"said{i}", "task_id": asked["id"], "sender_id": who, "sender_role": role, "sender_name": name, "channel": "text" if role == "agent" and not who else "in_app", "body": body, "created_at": f"2026-07-30T1{i}:00:00Z"} for i, (role, who, name, body) in enumerate([("system", None, None, "Jarvis asked for changes."), ("system", None, None, "Patrick reopened this request."), ("va", "va", "Patrick Reyes", "Which side of Irvine?"), ("agent", None, None, "The north side."), ("agent", UID, "Jarvis Lin", "Any news on this?")])]
    errors = []

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        data = handle(fn, args)
        if fn == "previewHome":
            data = {"timezone": "America/Los_Angeles", "assistant": "VA1 Reyes", "new_assistant": "VA1", "projects": handle("listProjects", {})}
        if fn == "vaMessages":
            data = {"waiting": 0}
        if fn == "getTask":
            data = dict(data, messages=said, va_read={"name": "VA1", "at": "2026-07-30T15:00:00Z"})
        if fn == "getProject":
            data = dict(data, failedUploads=[{"id": "u4", "title": "Walk through"}, {"id": "u5", "title": "Offer letter.docx", "unreadable": True}, {"id": "u6", "title": "broken.docx", "unreadable": True, "by_user": True}])
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    def opened(**more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **more)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.clock.set_fixed_time(NOW)
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        return ctx, page

    words = lambda el: " ".join(el.inner_text().split())
    ME.update(new_assistant="VA1", timezone_answered=True)
    ctx, page = opened(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("text=With VA1")
    hers = words(page.locator("main"))
    page.goto(f"{BASE}/agent?project={PID}&request={asked['id']}")
    page.wait_for_selector("[role=dialog] >> text=VA1 opened this")
    read = words(page.locator("[role=dialog]"))
    # The sentences about what could not be read, and which of them the press on home marked.
    unread = lambda on: " ".join(words(on.locator(f"#note-{i}")) for i in ("u4", "u5", "u6") if on.locator(f"#note-{i}").count())
    marked = lambda on: on.evaluate("[...document.querySelectorAll('.flash')].map((e) => e.id)")
    page.goto(f"{BASE}/agent")
    page.locator("[data-tour='home-not-read'] button").tap()
    page.wait_for_selector("[role=tab]:has-text('Deal status')")
    of_user = unread(page), marked(page)
    ctx.close()

    ME.pop("new_assistant")
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    # As wide as a phone, so that the lines break as on the phone.
    ctx, page = opened(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page.goto(f"{BASE}/va?view=preview&agent={UID}&id={PID}&task={S['tasks'][1]['id']}&tab=tickets")
    page.locator("main button", has_text="All clients").wait_for()
    # The tips of a first visit lie over the page.
    page.wait_for_timeout(500)
    while page.locator("button:text-is('Got it')").count():
        page.locator("button:text-is('Got it')").first.click()
        page.wait_for_timeout(300)
    page.locator("main button", has_text="All clients").click()
    page.wait_for_selector("text=With VA1")
    frame = page.locator("main div.border-line-strong").first
    for press in ("Got it", "Add conversation", "Still need it", "Cancel request", "New request", "New client"):
        check(f"A26: the home that staff see has no {press}", press in hers and frame.locator(f"button:text-is('{press}')").count() == 0)
        hers = hers.replace(press, "")
    check("R71: staff read there too that a conversation could not be read", 'We could not read "Walk through". VA1 will try again.' in words(frame), words(frame))
    check("A26: apart from the buttons it is word for word what the User reads", words(frame) == " ".join(hers.split()), f"{words(frame)} | {hers}")
    check("A26: it says whose home it is, and leads back to the ticket", page.get_by_text("What Jarvis sees").count() == 1 and page.locator("button:text-is('Back to ticket')").count() == 1)
    reads = {"getProject", "getTask", "previewHome", "listProjects", "me", "userNote", "vaCounts", "vaMessages", "notiqueContact"}
    S["calls"].clear()
    frame.locator("button", has_text="Build the Tustin and Irvine shortlist").click()
    page.wait_for_selector("[role=dialog]")
    page.wait_for_timeout(500)
    check("A26: a request opened there is asked for as a look", last_call("getTask") == {"task_id": S["tasks"][1]["id"], "as_agent": True}, str(last_call("getTask")))
    look = page.locator("[role=dialog]")
    for press in ("Send", "Add file", "Edit request", "Cancel request"):
        check(f"B1: the request that staff look at has no {press}", read.endswith("Send Add file Edit request Cancel request") and look.locator(f"button:text-is('{press}')").count() == 0)
    check("B1: apart from the buttons the opened request is word for word what the User reads", words(look) == read.removesuffix(" Send Add file Edit request Cancel request"), f"{words(look)} | {read}")
    check("B1: it says who has seen it, and has no box to write in", "VA1 has seen it" in words(look) and "VA1 opened this" in words(look) and "You asked for changes." in words(look) and "Patrick reopened this request." in words(look) and look.locator("textarea").count() == 0, words(look))
    page.keyboard.press("Escape")
    page.wait_for_url(lambda u: "request=" not in u)
    page.locator("main button", has_text="All clients").click()
    page.locator("[data-tour='project-list'] button", has_text="Dana Whitfield").click()
    page.wait_for_selector("[role=tab]:has-text('Deal status')")
    check("A26: a client opens the page that staff knew before", f"id={PID}" in page.url and "task=" in page.url, page.url)
    page.locator("main button", has_text="All clients").click()
    page.locator("[data-tour='home-not-read'] button").click()
    page.wait_for_selector("[role=tab]:has-text('Deal status')")
    check("R73: the press of staff leads to the sentence, marked as for the User", of_user[1] == ["note-u4"] and marked(page) == of_user[1], f"{marked(page)} | {of_user}")
    check("R73: staff read there what the User reads, without the two buttons", of_user[0].endswith(" Add again Remove") and unread(page) == of_user[0].removesuffix(" Add again Remove") and page.locator("main button:text-is('Add again'), main button:text-is('Remove')").count() == 0, f"{unread(page)} | {of_user[0]}")
    check("A26: looking only reads", {f for f, _ in S["calls"]} <= reads, str(S["calls"]))
    check("No script errors where staff look", not errors, "; ".join(errors)[:300])
    ctx.close()
    ME.clear()
    ME.update(before)


def strip_fits(browser, session):
    """The strip of sections on a phone fits its words and slides only when it must. The User field and every select have one arrow."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    two = [{"id": f"user{i}", "name": name, "company": None, "timezone": "America/Los_Angeles", "pending_events": 0} for i, name in enumerate(["Jarvis Lin", "Alexandria Montgomery-Featherstonehaugh of Laguna Niguel"])]
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=two, assistant=None, mail=True)
    errors = []
    pages = {
        "vaCounts": {"queue": 3, "tasks": 12, "checkin": 1, "mail": 2},
        "vaMessages": {"waiting": 2},
        "vaWorklist": {"groups": []},
        "vaQueue": {"events": [], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []},
        "vaTasks": [],
        "userNote": {"body": "", "phone": None, "email": "user@example.test", "updated_at": None, "updated_by": None},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn = body.get("fn")
        # What the pages themselves hold is no matter here.
        if fn not in pages and fn not in ("me", "listProjects"):
            return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn] if fn in pages else handle(fn, {})}))

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **more)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(800)
        # The tips of a first visit lie over the page.
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        page.evaluate("document.fonts.ready")
        return ctx, page

    phone = dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    strip = lambda page: page.locator("nav[aria-label=Sections]:visible")
    # Name, left edge in the strip and size of every section.
    cells = lambda page: strip(page).evaluate("s => [...s.children].map((e) => { const b = e.getBoundingClientRect(); return [e.innerText.trim(), Math.round(b.left + s.scrollLeft), Math.round(b.width), b.height]; })")
    at = lambda page: strip(page).evaluate("e => e.scrollLeft")
    edges = lambda page: strip(page).locator("[aria-current=page]").evaluate("e => { const b = e.getBoundingClientRect(), s = e.parentElement; return [b.left, innerWidth - b.right, s.scrollLeft, s.scrollWidth - s.clientWidth]; }")
    # Where the strip stood in each frame after the press, each place once.
    WATCH = "() => { window.places = []; const until = performance.now() + 900; const look = () => { const s = [...document.querySelectorAll('nav[aria-label=Sections]')].at(-1).scrollLeft; if (places.at(-1) !== s) places.push(s); if (performance.now() < until) requestAnimationFrame(look); }; look(); }"

    def press(page, name):
        page.evaluate(WATCH)
        # Without a scroll of its own, which the driver would do for one that is cut.
        strip(page).get_by_role("button", name=name, exact=True).evaluate("e => e.click()")
        page.wait_for_timeout(1000)
        return page.evaluate("places")

    ctx, page = opened("/va", **phone)
    rest = cells(page)
    check("R82: at 390 five sections are whole and a part of the sixth shows that more follow", len(rest) == 7 and rest[4][1] + rest[4][2] <= 390 and 8 <= 390 - rest[5][1] < rest[5][2], str(rest))
    check("R82: no section is smaller than 64 by 56", all(w >= 64 and h == 56 for _, _, w, h in rest), str(rest))
    check("R82: each word fits in its section", strip(page).locator("button > span").evaluate_all("all => all.length === 7 && all.every((e) => e.offsetWidth + 16 <= e.parentElement.offsetWidth)"))
    moved = []
    for name, *_ in rest:
        press(page, name)
        if cells(page) != rest or strip(page).locator("[aria-current=page]").inner_text().strip() != name:
            moved.append(name)
    check("R82: no section moves when another turns bold", not moved, str(moved))
    check("R82: a section is heard by its name alone, once", all(strip(page).get_by_role("button", name=name, exact=True).count() == 1 for name, *_ in rest))
    ctx.close()

    ctx, page = opened("/va", **phone)
    seen = press(page, "Clients")
    check("R83: a section that is whole moves nothing", seen == [0], str(seen))
    seen = press(page, "Email")
    left, right, _, _ = edges(page)
    check("R83: one that is cut slides in, with a part of its neighbour", len(seen) > 3 and seen == sorted(seen) and 31 <= right <= 33.5 and left > 0, f"{seen} {right}")
    seen = press(page, "Quality review")
    left, right, now, end = edges(page)
    check("R83: at the end of the strip it stops at the end", len(seen) > 2 and right > -1 and abs(now - end) <= 1, f"{seen} {right}")
    seen = press(page, "Today")
    check("R83: and back to the start", len(seen) > 2 and seen[-1] == 0, str(seen))
    check("R83: the page does not scroll with the strip", page.evaluate("[scrollX, scrollY]") == [0, 0])
    # A conversation takes the strip away. What stands there on return is a new one.
    talk = lambda: (page.evaluate("history.pushState(null, '', '/va?view=event&agent=user0&id=e1')"), page.wait_for_timeout(600))
    press(page, "Quality review")
    stood = at(page)
    talk()
    away = strip(page).count()
    page.evaluate("() => { window.places = []; const until = performance.now() + 1200; const look = () => { const s = document.querySelector('nav[aria-label=Sections].fixed'); if (s && places.at(-1) !== s.scrollLeft) places.push(s.scrollLeft); if (performance.now() < until) requestAnimationFrame(look); }; look(); }")
    page.go_back()
    page.wait_for_timeout(1300)
    seen = page.evaluate("places")
    check("R83: back from a conversation the strip stands where it was, without a slide", away == 0 and stood > 0 and seen == [stood], f"{away} {stood} {seen}")
    press(page, "Conversations")
    talk()
    page.go_back()
    page.wait_for_timeout(600)
    seen = press(page, "Quality review")
    check("R83: back in the same section, the next press slides as before", len(seen) > 2, str(seen))
    ctx.close()
    ctx, page = opened("/va?view=qc&agent=user0", **phone)
    left, right, now, end = edges(page)
    check("R83: on a first visit the section in use is in view", right > -1 and now > 0, f"{right} {now}")
    ctx.close()
    # Turned on its side the phone has the sidebar. Turned back, the section in use is in view again. A strip moved by the finger is left alone.
    ctx, page = opened("/va", **phone)
    press(page, "Quality review")
    stood = at(page)
    page.set_viewport_size({"width": 844, "height": 390})
    page.wait_for_timeout(300)
    beside = page.locator("nav[aria-label=Sections]").last.is_visible()
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(300)
    check("R83: a phone turned on its side and back has the section in use where it was", not beside and stood > 0 and at(page) == stood, f"{beside} {stood} {at(page)}")
    strip(page).evaluate("e => e.scrollTo(0, 0)")
    page.set_viewport_size({"width": 390, "height": 760})
    page.wait_for_timeout(300)
    check("R83: a page that only gets lower leaves the strip where the finger put it", at(page) == 0, str(at(page)))
    ctx.close()
    ctx, page = opened("/va", reduced_motion="reduce", **phone)
    seen = press(page, "Email")
    check("R83: with reduced motion it is there in one step", len(seen) == 2 and 31 <= edges(page)[1] <= 33.5, str(seen))
    # R78 and R81 on the strip.
    line = strip(page).get_by_role("button", name="Clients")
    page.keyboard.press("Tab")
    line.focus()
    check("R81: the ring of the keyboard stays on its section", line.evaluate("e => [getComputedStyle(e).outlineOffset, getComputedStyle(e).outlineStyle, getComputedStyle(e).outlineWidth]") == ["-2px", "solid", "2px"] and strip(page).locator("button:not(.nav-line)").count() == 0)
    ctx.close()

    # R86: one arrow, and the User field in line with what stands around it.
    arrow = lambda field: field.evaluate("e => { const c = getComputedStyle(e); return [c.appearance, c.backgroundImage.startsWith('url('), c.backgroundPosition, c.paddingRight, c.textOverflow]; }")
    ONE = ["none", True, "calc(100% - 12px) 50%", "32px", "ellipsis"]
    ctx, page = opened("/va?view=tasks&agent=user1", viewport={"width": 1440, "height": 900})
    pick = page.get_by_role("combobox", name="User", exact=True)
    check("R86: the User field has the arrow, and the full name of one that is cut", arrow(pick) == ONE and pick.get_attribute("title") == two[1]["name"], f"{arrow(pick)}")
    place = pick.evaluate("e => { const b = e.getBoundingClientRect(), c = getComputedStyle(e), icon = document.querySelector('nav[aria-label=Sections] button svg').getBoundingClientRect(), zone = e.parentElement.lastElementChild; const z = zone.getBoundingClientRect(); return [b.left + parseFloat(c.borderLeftWidth) + parseFloat(c.paddingLeft), icon.left, z.right - parseFloat(getComputedStyle(zone).paddingRight), b.right - 1 - 12 - 4, b.width, b.height]; }")
    check("R86: the name starts where the icons do, and the time zone ends under the arrow", place == [22, 22, 211, 210, 215, 32], str(place))
    page.locator("button:text-is('Log a request from Alexandria')").first.click()
    fields = page.get_by_role("dialog").locator("select")
    fields.first.wait_for()
    seen = [arrow(field) for field in fields.all()]
    check("R86: the selects of a window have the same arrow", len(seen) >= 2 and all(s == ONE for s in seen), str(seen))
    ctx.close()
    ctx, page = opened("/va?view=tasks&agent=user0", **phone)
    check("R86: so has the field in the header of a phone", arrow(page.locator("header [data-tour=agent-select] select")) == ONE)
    ctx.close()
    ctx, page = opened("/va?view=tasks&agent=user0", viewport={"width": 1440, "height": 900}, forced_colors="active")
    drawn = page.get_by_role("combobox", name="User", exact=True).evaluate("e => [getComputedStyle(e).appearance, getComputedStyle(e).backgroundImage]")
    check("R86: where the system sets the colours the browser draws the arrow, in one of them", drawn == ["auto", "none"], str(drawn))
    ctx.close()
    ME.update(agents=two[:1])
    ctx, page = opened("/va?view=tasks", viewport={"width": 1440, "height": 900})
    whose = page.locator("[data-tour=agent-select]:visible")
    check("R86: a VA with one User has a name there and nothing to choose", whose.locator("select").count() == 0 and " ".join(whose.inner_text().split()).startswith("User Jarvis Lin"), whose.inner_text())
    ctx.close()
    check("No script errors where the strip slides", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def presses(browser, session):
    """What opens something answers a press: a row turns grey under the mouse, a key and a finger that rests or taps, and not when a scroll starts on it. Arrows turn in the time of the fold, and tabs stand still."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    errors = []
    names = [f"{a} {b}" for a in ("Walt", "Nora", "Lena", "Hugo", "Emil", "Dora") for b in ("Jensen", "Beck", "Duarte", "Novak")]
    people = [dict(PROJECT, id=f"c{i}", client_name=n, event_count=1, pending_events=0, open_tasks=0, waiting=[], failed_events=0, last_activity=NOW) for i, n in enumerate(names)]
    pages = {"listProjects": lambda: [*handle("listProjects", {}), *people]}

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn = body.get("fn")
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn]() if fn in pages else handle(fn, body.get("args") or {})}))

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1440, "height": 900}, **more})
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("main h1, main h2").first.wait_for()
        page.wait_for_timeout(800)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    PHONE = dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    PLAIN, HOVER, PRESSED = "rgba(0, 0, 0, 0)", "rgb(243, 244, 246)", "rgb(229, 231, 235)"
    ground = lambda e: e.evaluate("e => getComputedStyle(e).backgroundColor")
    # Every time a grey comes or goes from now on, wherever it is.
    WATCH = "() => { window.greys = []; window.seen?.disconnect(); window.seen = new MutationObserver((all) => all.forEach((m) => greys.push(m.target.hasAttribute('data-pressed') ? 'on' : 'off'))); seen.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-pressed'] }); }"

    # A finger.
    ctx, page = opened("/agent", **PHONE)
    if page.locator("main button", has_text="Show all 25").count():
        page.locator("main button", has_text="Show all 25").click()
    finger = ctx.new_cdp_session(page)
    touch = lambda kind, *at: finger.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in at]})
    row = lambda name: page.locator("main li button", has_text=name)

    def middle(name):
        row(name).evaluate("e => e.scrollIntoView({ block: 'center', behavior: 'instant' })")
        page.wait_for_timeout(250)
        box = row(name).bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    home = page.url
    at = middle("Lena Beck")
    touch("touchStart", at)
    page.wait_for_timeout(200)
    held = ground(row("Lena Beck")), row("Lena Beck").locator("svg").evaluate("e => getComputedStyle(e).color")
    touch("touchCancel")
    page.wait_for_timeout(400)
    check("R119: a row turns grey under a finger that rests, its quiet words turn darker, and it is plain again when the finger is gone", held == (PRESSED, "rgb(64, 64, 64)") and ground(row("Lena Beck")) == PLAIN and page.url == home, f"{held} {ground(row('Lena Beck'))}")

    x, y = middle("Lena Beck")
    page.evaluate(WATCH)
    touch("touchStart", (x, y))
    for step in range(1, 9):
        touch("touchMove", (x, y - 14 * step))
        page.wait_for_timeout(12)
    page.wait_for_timeout(150)
    touch("touchEnd")
    page.wait_for_timeout(400)
    seen = page.evaluate("greys")
    x, y = middle("Lena Beck")
    top = page.evaluate("scrollY")
    touch("touchStart", (x, y))
    page.wait_for_timeout(200)
    rested = ground(row("Lena Beck"))
    for step in range(1, 9):
        touch("touchMove", (x, y - 14 * step))
        page.wait_for_timeout(16)
    moving = ground(row("Lena Beck")), page.locator("main [data-pressed]").count(), page.evaluate("scrollY") > top
    touch("touchEnd")
    page.wait_for_timeout(400)
    check("R119: a scroll that starts on a row leaves it plain, and one that starts after a rest takes the grey away", seen == [] and rested == PRESSED and moving[1:] == (0, True) and page.url == home, f"{seen} {rested} {moving} {page.url}")

    at = middle("Lena Beck")
    page.evaluate(WATCH)
    touch("touchStart", at)
    page.wait_for_timeout(200)
    touch("touchStart", at, (at[0], at[1] + 160))
    page.wait_for_timeout(200)
    two = page.evaluate("greys")
    touch("touchCancel")
    page.wait_for_timeout(300)
    # Thrown up the page. It still runs when the finger lands again. On a slow machine it can have ended by then, and it is thrown once more.
    page.evaluate("() => { window.ran = 0; window.gap = null; addEventListener('scroll', (e) => (ran = e.timeStamp), true); addEventListener('pointerdown', (e) => (gap = e.timeStamp - ran), true); }")
    for _ in range(8):
        at = middle("Emil Duarte")
        for step in range(9):
            touch("touchMove" if step else "touchStart", (at[0], at[1] - 200 + 50 * step))
            page.wait_for_timeout(8)
        touch("touchEnd")
        page.wait_for_timeout(80)
        page.evaluate(WATCH)
        touch("touchStart", at)
        page.wait_for_timeout(200)
        stopped = page.evaluate("[greys, gap < 100]"), page.evaluate("(at) => !!document.elementFromPoint(...at)?.closest('main li button')", at)
        touch("touchCancel")
        page.wait_for_timeout(300)
        if stopped[0][1] and stopped[1]:
            break
    check("R119: a second finger ends the grey, and a finger that stops a moving page brings none", two == ["on", "off"] and stopped == ([[], True], True), f"{two} {stopped}")

    # The short grey of a tap lives through the change of the focus that the tap brings.
    at = middle("Lena Beck")
    page.keyboard.press("Tab")
    page.evaluate(WATCH)
    page.evaluate("document.addEventListener('click', (e) => e.stopPropagation(), { capture: true, once: true })")
    touch("touchStart", at)
    page.wait_for_timeout(15)
    touch("touchEnd")
    page.wait_for_timeout(500)
    seen = page.evaluate("greys")
    check("R119: a short tap turns the row grey once and leaves it plain", seen == ["on", "off"] and ground(row("Lena Beck")) == PLAIN, str(seen))
    at = middle("Lena Beck")
    touch("touchStart", at)
    touch("touchEnd")
    page.wait_for_url("**project=c9**")
    check("R119: a tap opens the row as before", True)
    ctx.close()

    # The mouse and the keys.
    ctx, page = opened("/agent")
    row = lambda name: page.locator("main li button", has_text=name)
    line = row("Walt Beck")
    line.hover()
    page.wait_for_timeout(400)
    over = ground(line)
    page.mouse.down(button="right")
    other = ground(line)
    page.mouse.up(button="right")
    page.keyboard.press("Escape")
    page.mouse.down()
    down = ground(line)
    page.mouse.move(5, 5)
    page.wait_for_timeout(300)
    left = ground(line)
    page.mouse.up()
    line.focus()
    page.keyboard.down("Space")
    key = ground(line)
    page.keyboard.up("Space")
    page.wait_for_url("**project=c1**")
    check("R119: Space turns the row grey while it is down, and opens it", key == PRESSED, key)
    check("R119: with a mouse a row has the hover grey, the darker one at once when it is pressed, and none for the other button or once the mouse has left", [over, other, down, left] == [HOVER, HOVER, PRESSED, PLAIN], f"{over} {other} {down} {left}")
    ctx.close()

    # The arrow of what folds.
    turned = {}
    for motion in ("no-preference", "reduce"):
        ctx, page = opened("/help", reduced_motion=motion)
        turned[motion] = page.locator("main li button[aria-expanded]").first.evaluate("""async (e) => { e.click(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const arrow = e.querySelector('svg'); return [arrow.getAnimations().map((a) => [a.transitionProperty, a.effect.getTiming().duration, a.effect.getTiming().easing]), getComputedStyle(arrow).rotate !== 'none']; }""")
        ctx.close()
    check("R121: the arrow of a question turns in the time of the fold, and with reduced motion it stands turned at once", turned == {"no-preference": [[["rotate", 200, "cubic-bezier(0.22, 1, 0.36, 1)"]], True], "reduce": [[], True]}, str(turned))

    # The VA's tickets, an open ticket and the clients.
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    tickets = [dict(S["tasks"][1], id=f"t{i}", number=701 + i, title=f"Order yard sign {i + 1}", status="received", origin_fact_id=None) for i in range(6)]
    whole = lambda t: dict(t, promised=None, corrected=None, new_message=None, changed_since=[], agent_name="Jarvis Lin", eta_older=False, maybe_dropped=None)
    pages.update(vaTasks=lambda: tickets, vaCounts=lambda: {"queue": 1, "tasks": 6, "checkin": 0, "mail": 0}, vaMessages=lambda: {"waiting": 0}, clientQuestions=lambda: {"questions": []},
                 getProject=lambda: dict(handle("getProject", {}), tasks=tickets, contacts=[]), getTask=lambda: {"task": whole(tickets[0]), "project": PROJECT, "messages": [], "files": [], "contextEvents": [], "draft": None},
                 vaQueue=lambda: {"events": [dict(event(EV2, "Texts: add Irvine to the list", "ready"), project_name="Dana Whitfield", fact_count=2, resolved_count=0, verify_by=None, back_from=None)], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []})

    def under_mouse(e):
        """The ground at rest, under the mouse and pressed, and whether the row and its words stand still."""
        place = lambda: e.evaluate("e => [e, ...e.children].map((x) => { const b = x.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })")
        page.mouse.move(5, 5)
        page.wait_for_timeout(400)
        seen, stood = [ground(e)], place()
        e.hover()
        page.wait_for_timeout(400)
        seen.append(ground(e))
        page.mouse.down()
        seen.append(ground(e))
        still = place() == stood
        page.mouse.move(5, 5)
        page.mouse.up()
        return seen, still

    ctx, page = opened(f"/va?view=tasks&agent={UID}")
    seen = under_mouse(page.locator("main .divide-y > button").nth(1))
    check("R120: a ticket has the same two greys as every row, and does not move", seen == ([PLAIN, HOVER, PRESSED], True), str(seen))
    ctx.close()
    ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=tickets&task=t0")
    seen = under_mouse(page.locator("main button[aria-current=true]"))
    check("R120: the open ticket stays blue under the mouse and answers the press", seen == (["rgb(237, 241, 254)"] * 2 + [PRESSED], True), str(seen))
    ctx.close()
    ctx, page = opened(f"/va?view=projects&agent={UID}")
    seen = under_mouse(page.locator("main .grid > button").first)
    check("R120: the white card of a client does not take the grey of the page, and answers the press", seen == (["rgb(255, 255, 255)", "rgb(250, 250, 250)", PRESSED], True), str(seen))
    ctx.close()
    ctx, page = opened(f"/va?view=queue&agent={UID}")
    seen = under_mouse(page.locator(f"main [id$='{EV2}']"))
    check("R120: the line of a conversation does not look as if it opened, only its title does", seen == ([PLAIN] * 3, True), str(seen))
    ctx.close()

    # Tabs. Where each word starts, to a tenth of a pixel.
    words = lambda page: page.locator("main [role=tab]").evaluate_all("""all => all.map((e) => { const text = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.selectNodeContents(text); return Math.round(r.getBoundingClientRect().left * 10) / 10; })""")
    tab = lambda page, name: page.locator("main [role=tab]", has_text=name)
    chosen = lambda page: page.locator("main [role=tab][aria-selected=true]").inner_text().split("\n")[0]
    calls = []
    held = []

    def later(route):
        body = json.loads(route.request.post_data or "{}")
        calls.append(body.get("fn"))
        if body.get("fn") == "vaTasks" and held is not None and len(held) == 0:
            held.append(route)
        else:
            answer(route)

    tickets.extend(dict(tickets[0], id=f"s{i}", number=801 + i, status="suggested") for i in range(12))
    for name, size in (("the desk", dict(viewport={"width": 1440, "height": 900})), ("a phone", PHONE)):
        held.clear()
        ctx, page = opened(f"/va?view=projects&agent={UID}", **size)
        page.route("**/api/rpc", later)
        page.goto(f"{BASE}/va?view=tasks&agent={UID}")
        tab(page, "Delivered").wait_for()
        page.wait_for_timeout(500)
        page.evaluate("document.fonts.ready")
        numbers = lambda: [t.split("\n")[1:] for t in page.locator("main [role=tab]").all_inner_texts()]
        states, said = [words(page)], [numbers()]
        answer(held[0])
        page.wait_for_function("document.querySelector('main [role=tab]').innerText.includes('6')")
        states.append(words(page))
        said.append(numbers())
        for each in ("Suggested", "Delivered", "All", "Open"):
            tab(page, each).click()
            page.wait_for_function("(name) => document.querySelector('main [role=tab][aria-selected=true]').innerText.startsWith(name)", arg=each)
            states.append(words(page))
        check(f"R122: on {name} no word of the tabs moves when the numbers come or another tab is chosen", said == [[[], [], [], []], [["6"], ["12"], [], []]] and all(s == states[0] for s in states), f"{said} {states}")
        ctx.close()
    held = None

    # A client's page. Files holds one that the VA has not seen, and opening that tab says it was seen.
    files = [{"id": "new", "project_id": PID, "task_id": None, "event_id": None, "kind": "project", "status": "delivered", "name": "Offer.txt", "path": "a/b/offer.txt", "url": None, "size": 60, "mime": "text/plain", "note": None, "uploaded_by": UID, "uploaded_role": "agent", "uploaded_by_name": "Jarvis Lin", "created_at": NOW}]
    pages["getProject"] = lambda: dict(handle("getProject", {}), tasks=tickets[:6] * 2, contacts=[], files=files, unopened=["files:new"])
    ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=profile")
    page.route("**/api/rpc", later)
    calls.clear()
    tab(page, "Deal status").focus()
    length = page.evaluate("history.length")
    on = lambda: page.evaluate("document.activeElement.getAttribute('role') === 'tab' ? document.activeElement.innerText.split('\\n')[0] : null")
    walk = []
    for key in ("ArrowRight", "ArrowRight", "Alt+ArrowUp", "End", "ArrowRight", "ArrowLeft", "Home", "ArrowRight", "ArrowRight", "ArrowRight"):
        page.keyboard.press(key)
        walk.append(on())
    page.wait_for_timeout(400)
    quiet = chosen(page), "vaOpened" in calls, page.evaluate("history.length") - length, page.locator("main [role=tab][tabindex='0']").count()
    page.keyboard.press("Enter")
    for _ in range(50):
        if chosen(page) == "Watches":
            break
        page.wait_for_timeout(100)
    opened_by_key = chosen(page), on()
    check("R122: the arrow keys, Home and End move along the tabs and open none, so a new file is still new and Back has no extra step", walk == ["Files", "Watches", "Watches", "Delivered", "Tickets", "Delivered", "Tickets", "Deal status", "Files", "Watches"] and quiet == ("Deal status", False, 0, 1), f"{walk} {quiet}")
    check("R122: Enter opens the tab the keyboard stands on", opened_by_key == ("Watches", "Watches"), str(opened_by_key))
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("Tab")
    outside = on()
    page.keyboard.press("Shift+Tab")
    check("R122: the row of tabs is one stop for the Tab key, and one comes back to the tab that is open", outside is None and on() == "Watches", f"{outside} {on()}")
    ctx.close()

    pages["getProject"] = lambda: dict(handle("getProject", {}), tasks=tickets[:6] * 2, contacts=[], needsInput=S["confirm"] + S["confirm"][:1])
    ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=tickets", **PHONE)
    seen = page.locator("main [role=tablist]").evaluate("""e => { const r = document.createRange(); r.selectNodeContents(e.lastElementChild); const b = r.getBoundingClientRect(), s = e.getBoundingClientRect(); return [e.innerText.split('\\n').filter((t) => /^[0-9]+$/.test(t)), b.right <= s.right && b.right <= innerWidth - 4, e.scrollWidth - e.clientWidth, document.documentElement.scrollWidth - innerWidth]; }""")
    check("R122: on a phone the five tabs of a client with their numbers are whole on the screen", seen == [["12", "3"], True, 0, 0], str(seen))
    clear = {}
    for name, size in (("the desk", dict(viewport={"width": 1440, "height": 900})), ("a phone", PHONE)):
        for n in (99, 1234):
            pages["getProject"] = lambda: dict(handle("getProject", {}), tasks=tickets[:1] * n, contacts=[])
            other, wide = opened(f"/va?view=project&agent={UID}&id={PID}&tab=documents", **size)
            wide.locator("main [role=tab] .tab-count").first.wait_for()
            clear[name, n] = wide.evaluate("() => { const [a, b] = document.querySelectorAll('main [role=tab]'); return Math.round(b.firstElementChild.getBoundingClientRect().left - a.querySelector('.tab-count').getBoundingClientRect().right); }")
            other.close()
    check("R122: a number of four digits stands clear of the next word", clear["the desk", 1234] >= 12 and clear["a phone", 1234] >= clear["a phone", 99], str(clear))
    finger = ctx.new_cdp_session(page)
    box = tab(page, "Files").bounding_box()
    finger.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2}]})
    page.wait_for_timeout(200)
    seen = [tab(page, "Files").evaluate("e => getComputedStyle(e, '::before').backgroundColor"), page.locator("main [role=tablist] .rounded-full").count()]
    finger.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
    check("R122: a tab answers the finger, and its number is plain", seen == [PRESSED, 0], str(seen))
    ctx.close()

    check("No script errors where rows are pressed", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def whose_sections(browser, session):
    """The sidebar of the VA names the User whose work it counts, on every page that has it. Without a sidebar the header does."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    three = [{"id": f"user{i}", "name": name, "company": None, "timezone": "America/Los_Angeles", "pending_events": i} for i, name in enumerate(["Jarvis Lin", "Alexandria Montgomery-Featherstonehaugh of Laguna Niguel", "Diane Okafor"])]
    numbers = {"user0": (12, 38, 26, 3), "user1": (1, 2, 3, 4), "user2": (5, 6, 7, 8)}
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=three, assistant=None, mail=True)
    errors, late = [], []
    hold = {"counts": None, "news": False}
    news = {"waiting": 36, "fail": False}
    pages = {
        "vaCounts": lambda a: dict(zip(("queue", "tasks", "checkin", "mail"), numbers[a["agent_id"]])),
        "vaMessages": lambda a: {"waiting": news["waiting"]},
        "vaWorklist": lambda a: {"groups": []},
        "vaQueue": lambda a: {"events": [], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []},
        "vaTasks": lambda a: [],
        "userNote": lambda a: {"body": "", "phone": None, "email": "user@example.test", "updated_at": None, "updated_by": None},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        data = pages[fn](args) if fn in pages else handle(fn, args)
        send = lambda: route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))
        if (fn == "vaCounts" and args["agent_id"] == hold["counts"]) or (fn == "vaMessages" and hold["news"]):
            return late.append(send)
        if (fn == "vaMessages" and news["fail"]) or fn == "getEvent":
            return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
        send()

    def opened(path, tips=False, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **more)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(800)
        # The tips of a first visit lie over the page.
        while not tips and page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    side = lambda page: page.locator("nav[aria-label=Sections]").first
    # What the eye reads beside a section, without the names.
    beside = lambda page: [side(page).get_by_role("button", name=n).evaluate("e => [...e.querySelectorAll('span:not(.sr-only)')].at(-1).firstChild.textContent") for n in ("Today", "Conversations", "Tickets", "Check-in", "Email")]
    shown = lambda page: page.locator("[data-tour=agent-select]:visible")
    named = lambda page: page.get_by_role("combobox", name="User", exact=True).evaluate("e => e.selectedOptions[0].textContent")

    ctx, page = opened("/va", viewport={"width": 1024, "height": 700})
    check("R69: on Today every section has its number", beside(page) == ["36", "12", "38", "26", "3"], str(beside(page)))
    top = lambda name: side(page).get_by_role("button", name=name).bounding_box()["y"]
    check("R69: the User stands under Today and over the sections", shown(page).count() == 1 and top("Today") < shown(page).bounding_box()["y"] < top("Conversations"))
    check("R69: the header does not name the User a second time", page.locator("header [data-tour=agent-select]:visible").count() == 0)
    page.evaluate("document.querySelector('main').kept = 1")
    where = (page.url, page.evaluate("history.length"))
    pick = page.get_by_role("combobox", name="User", exact=True)
    # The answer about the first one comes after the VA went on to the next.
    hold["counts"] = "user1"
    pick.select_option("user1")
    page.wait_for_timeout(300)
    check("R69: until the numbers of the new User are there, none are shown", beside(page) == ["36", "Conversations", "Tickets", "Check-in", "Email"], str(beside(page)))
    right = side(page).bounding_box()
    check("R69: a long name stays inside the sidebar", pick.bounding_box()["x"] + pick.bounding_box()["width"] <= right["x"] + right["width"] - 12 and pick.bounding_box()["height"] == 32, str(pick.bounding_box()))
    pick.select_option("user2")
    page.wait_for_timeout(300)
    held = len(late)
    for send in late:
        send()
    hold["counts"] = None
    page.wait_for_timeout(500)
    check("R69: another User on Today changes the numbers of the group", held > 0 and beside(page) == ["36", "5", "6", "7", "8"], f"{held} {beside(page)}")
    check("R69: and Today stays as it was", (page.url, page.evaluate("history.length")) == where and page.evaluate("document.querySelector('main').kept") == 1, page.url)
    page.reload()
    page.wait_for_timeout(800)
    check("R69: the choice holds after a reload", named(page) == "Diane Okafor" and beside(page)[1] == "5", named(page))
    side(page).get_by_role("button", name="Conversations").click()
    page.wait_for_url("**view=queue**")
    page.wait_for_timeout(500)
    check("R69: the numbers and the place are the same on Conversations", beside(page) == ["36", "5", "6", "7", "8"] and shown(page).count() == 1 and shown(page).bounding_box()["y"] < top("Conversations"), str(beside(page)))
    # The work goes on while the page is open.
    numbers["user2"] = (6, 6, 7, 8)
    side(page).get_by_role("button", name="Tickets").click()
    page.wait_for_url("**view=tasks**")
    page.wait_for_timeout(500)
    check("R69: another page asks for the numbers again", beside(page)[1] == "6", str(beside(page)))
    numbers["user2"] = (7, 6, 7, 8)
    hold["counts"] = "user2"
    late.clear()
    seen_again = "document.dispatchEvent(new Event('visibilitychange'))"
    page.evaluate(seen_again)
    page.wait_for_timeout(300)
    check("R69: while they are asked again the ones before stay", len(late) == 1 and beside(page)[1] == "6", f"{len(late)} {beside(page)}")
    hold["counts"] = None
    numbers["user2"] = (8, 6, 7, 8)
    page.evaluate(seen_again)
    page.wait_for_timeout(300)
    check("R69: so does the tab when it is seen again", beside(page)[1] == "8", str(beside(page)))
    for send in late:
        send()
    page.wait_for_timeout(300)
    check("R69: an older answer that comes last does not count", beside(page)[1] == "8", str(beside(page)))
    side(page).get_by_role("button", name="Conversations").click()
    page.wait_for_url("**view=queue**")
    pick.select_option("user0")
    page.wait_for_url("**agent=user0**")
    page.wait_for_timeout(500)
    check("R69: choosing there opens the page of that User", "view=queue" in page.url and beside(page)[1] == "12", page.url)
    # Taken away while Today is open.
    side(page).get_by_role("button", name="Today").click()
    page.wait_for_timeout(500)
    ME.update(agents=three[1:])
    page.reload()
    page.wait_for_timeout(800)
    check("R69: a User who was taken away gives way to the next, with that one's numbers", named(page).startswith("Alexandria") and beside(page)[1] == "1", f"{named(page)} {beside(page)}")
    ME.update(agents=[])
    page.reload()
    page.wait_for_timeout(800)
    check("R69: with no User there is no name and no number of one", shown(page).count() == 0 and beside(page)[1:] == ["Conversations", "Tickets", "Check-in", "Email"], str(beside(page)))
    ctx.close()

    ME.update(agents=three)
    # A first visit, whenever this runs.
    ME["profile"]["onboarded_at"] = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime())
    for width, height in ((1440, 900), (768, 1024)):
        ctx, page = opened("/va?view=queue", tips=True, viewport={"width": width, "height": height})
        tip = page.locator("[data-coach] [role=status]", has_text="This is Jarvis's work")
        tip.wait_for()
        page.wait_for_timeout(500)
        nav, card = side(page).bounding_box(), tip.bounding_box()
        check(f"R69: at {width} the tip about the User covers no section", card["x"] >= nav["x"] + nav["width"] and card["x"] + card["width"] <= width, str(card))
        ctx.close()

    # A phone on its side has the sidebar and little height.
    role = ME["profile"]["role"]
    ME["profile"]["role"] = "admin"
    ctx, page = opened("/va", viewport={"width": 844, "height": 390}, is_mobile=True, has_touch=True)
    last = side(page).get_by_role("link", name="People")
    last.scroll_into_view_if_needed()
    box = last.bounding_box()
    check("R69: the last section can be reached on a low screen, at its full height", box["y"] + box["height"] <= 390 and box["height"] == 36, str(box))
    ctx.close()
    ME["profile"]["role"] = role

    ctx, page = opened("/va?view=queue", viewport={"width": 1024, "height": 700})
    page.locator("[data-tour=agent-select]:visible").get_by_role("button", name="About Jarvis").click()
    page.get_by_role("dialog").get_by_role("textbox").fill("Texts in the morning")
    page.keyboard.press("Escape")
    page.get_by_role("dialog").wait_for(state="hidden")
    page.set_viewport_size({"width": 700, "height": 700})
    page.locator("header").get_by_role("button", name="About Jarvis").click()
    check("R69: words typed in About and not saved are there in the header too", page.get_by_role("dialog").get_by_role("textbox").input_value() == "Texts in the morning")
    ctx.close()

    ctx, page = opened("/va", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    check("R69: on a phone Today names no User", shown(page).count() == 0)
    page.locator("nav[aria-label=Sections]:visible").get_by_role("button", name="Conversations").click()
    page.wait_for_url("**view=queue**")
    page.wait_for_timeout(500)
    check("R69: and the other pages do, in the header", shown(page).count() == 1 and page.locator("header [data-tour=agent-select]:visible").count() == 1)
    ctx.close()

    # R76: a line answers while it is pressed, and only then.
    PLAIN, HOVER, PRESSED = "rgba(0, 0, 0, 0)", "rgb(243, 244, 246)", "rgb(229, 231, 235)"
    ground = lambda line: line.evaluate("e => getComputedStyle(e).backgroundColor")
    ME["profile"]["role"] = "admin"
    ctx, page = opened("/va", viewport={"width": 1440, "height": 900})
    for line in (side(page).get_by_role("button", name="Tickets"), side(page).get_by_role("link", name="People")):
        name = line.inner_text().split()[0]
        size = line.bounding_box()
        line.hover()
        # The ground of a hover fades in and out (R78). The press does not.
        page.wait_for_timeout(250)
        seen = [ground(line)]
        page.mouse.down()
        seen.append(ground(line))
        same = line.bounding_box() == size
        page.mouse.move(900, 600)
        page.mouse.up()
        page.wait_for_timeout(350)
        seen.append(ground(line))
        check(f"R76: {name} turns darker than its hover grey at once while it is pressed", seen == [HOVER, PRESSED, PLAIN] and same, f"{seen} {same}")
    marked = side(page).get_by_role("button", name="Today")
    marked.hover()
    page.mouse.down()
    check("R78: the line in use answers a press too", ground(marked) == PRESSED, ground(marked))
    page.mouse.up()
    page.mouse.move(900, 600)
    # A pen lifted beside the line sends its end elsewhere, so the line clears when the pen leaves it.
    line = side(page).get_by_role("button", name="Tickets")
    at = line.bounding_box()
    x, y = at["x"] + 60, at["y"] + at["height"] / 2
    pen_ = ctx.new_cdp_session(page)
    pen = lambda kind, x, down: pen_.send("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, "button": "left" if down or kind != "mouseMoved" else "none", "buttons": 1 if down else 0, "clickCount": 1, "pointerType": "pen"})
    pen("mouseMoved", x, False)
    pen("mousePressed", x, True)
    page.wait_for_timeout(100)
    seen = [ground(line)]
    for step in range(1, 6):
        pen("mouseMoved", x + 120 * step, True)
    pen("mouseReleased", x + 600, False)
    page.wait_for_timeout(300)
    seen += [ground(line), line.evaluate("e => 'pressed' in e.dataset")]
    check("R76: a pen that slides off a line and lifts beside it leaves nothing grey", seen == [PRESSED, PLAIN, False] and "view=tasks" not in page.url, f"{seen} {page.url}")
    page.mouse.move(900, 600)
    line = side(page).get_by_role("button", name="Tickets")
    line.focus()
    page.keyboard.down("Space")
    held = ground(line)
    page.keyboard.up("Space")
    page.wait_for_timeout(500)
    check("R76: Space opens a section as before and does not turn the line grey", held == PLAIN and "view=tasks" in page.url, f"{held} {page.url}")
    ctx.close()
    ME["profile"]["role"] = role

    ctx, page = opened("/va", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    strip = page.locator("nav[aria-label=Sections]:visible")
    finger = ctx.new_cdp_session(page)
    touch = lambda kind, *at: finger.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in at]})
    grey = lambda: strip.locator("button").evaluate_all(f"all => all.filter((e) => getComputedStyle(e).backgroundColor === '{PRESSED}').map((e) => e.innerText.trim())")
    coloured = lambda: strip.locator("button").evaluate_all(f"all => all.filter((e) => getComputedStyle(e).backgroundColor !== '{PLAIN}').length")

    def middle(name):
        box = strip.get_by_role("button", name=name).bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def pressed(name):
        touch("touchStart", middle(name))
        page.wait_for_timeout(200)
        under = grey()
        touch("touchEnd")
        page.wait_for_timeout(500)
        return under, coloured()

    seen = pressed("Tickets")
    check("R76: on a phone the section under the finger turns grey, and no longer when the page has changed", seen == (["Tickets"], 0) and "view=tasks" in page.url, f"{seen} {page.url}")
    line = strip.get_by_role("button", name="Check-in")
    label = lambda: line.evaluate("e => getComputedStyle(e).color")
    rest = label()
    touch("touchStart", middle("Check-in"))
    page.wait_for_timeout(200)
    held = label()
    touch("touchCancel")
    page.wait_for_timeout(200)
    check("R76: its name turns darker with the ground, so it stays easy to read", [rest, held, label()] == ["rgb(107, 107, 107)", "rgb(64, 64, 64)", "rgb(107, 107, 107)"], f"{rest} {held} {label()}")
    x, y = middle("Check-in")
    touch("touchStart", (x, y))
    for step in range(1, 13):
        touch("touchMove", (x - 18 * step, y))
        page.wait_for_timeout(16)
    touch("touchEnd")
    page.wait_for_timeout(500)
    check("R76: nothing stays grey after the strip was moved sideways", strip.evaluate("e => e.scrollLeft") > 100 and coloured() == 0 and "view=tasks" in page.url, f"{strip.evaluate('e => e.scrollLeft')} {grey()} {page.url}")
    seen = pressed("Clients")
    check("R76: and a section answers there as before", seen == (["Clients"], 0) and "view=projects" in page.url, f"{seen} {page.url}")
    seen = pressed("Clients")
    check("R78: the marked section answers the finger too, and no longer when it has lifted", seen == (["Clients"], 0), str(seen))
    ctx.close()

    # R77: a number says what it counts to whoever hears the page.
    called = lambda page, *names: [n for n in names if side(page).get_by_role("button", name=n, exact=True).count() != 1]
    numbers.update(user0=(12, 38, 26, 3), user1=(1, 1, 1, 1), user2=(0, 0, 0, 0))
    news["waiting"] = 2
    ctx, page = opened("/va?view=today&agent=user0", viewport={"width": 1440, "height": 900})
    missing = called(page, "Today 2 new messages", "Conversations 12 to verify", "Tickets 38 open", "Check-in 26 things to ask", "Clients", "Email 3 senders", "Quality review")
    check("R77: each number is heard with what it counts", not missing, str(missing))
    check("R77: the eye reads the number alone", beside(page) == ["2", "12", "38", "26", "3"] and side(page).locator("button .sr-only").evaluate_all("all => all.length === 5 && all.every((e) => e.offsetWidth === 1 && e.offsetHeight === 1)") and side(page).locator("button[title]").count() == 0, str(beside(page)))
    news["waiting"] = 1
    page.get_by_role("combobox", name="User", exact=True).select_option("user1")
    page.evaluate(seen_again)
    page.wait_for_timeout(400)
    missing = called(page, "Today 1 new message", "Conversations 1 to verify", "Tickets 1 open", "Check-in 1 thing to ask", "Email 1 sender")
    check("R77: one is heard as one", not missing, str(missing))
    news["waiting"] = 0
    page.get_by_role("combobox", name="User", exact=True).select_option("user2")
    page.evaluate(seen_again)
    page.wait_for_timeout(400)
    missing = called(page, "Today", "Conversations", "Tickets", "Check-in", "Email")
    check("R77: a line without a number has its name alone", not missing, str(missing))
    ctx.close()

    # What the console says by itself, each time it says something. It is there, and empty, before there is news.
    LISTEN = "window.said = []; new MutationObserver(() => { const now = document.querySelector('p.sr-only[role=status]')?.textContent; if (now && now !== window.last) said.push(now); window.last = now; }).observe(document, { subtree: true, childList: true, characterData: true });"
    said = lambda page: page.evaluate("said")

    def told(page, waiting, fail=False):
        news.update(waiting=waiting, fail=fail)
        page.evaluate(seen_again)
        page.wait_for_timeout(300)
        return said(page)

    def listening(path, **more):
        ctx, page = opened("/login", **more)
        page.add_init_script(LISTEN)
        page.goto(f"{BASE}{path}")
        page.wait_for_timeout(1500)
        return ctx, page

    news["waiting"] = 2
    ctx, page = listening("/va?view=queue", viewport={"width": 1440, "height": 900})
    region = page.locator("p.sr-only[role=status]")
    check("R77: at the first answer nothing is said", region.count() == 1 and region.text_content() == "" and said(page) == [], str(said(page)))
    check("R77: a new message is said, in the words of the sidebar", told(page, 3) == ["3 new messages"], str(said(page)))
    check("R77: the same number again says nothing", told(page, 3) == ["3 new messages"], str(said(page)))
    check("R77: a number that falls says nothing and leaves nothing to read", told(page, 2) == ["3 new messages"] and region.text_content() == "", str(said(page)))
    check("R77: the same sentence can be said again", told(page, 3) == ["3 new messages"] * 2, str(said(page)))
    check("R77: an answer that failed says nothing", told(page, 9, fail=True) == ["3 new messages"] * 2 and beside(page)[0] == "3", str(said(page)))
    # An answer from before the VA opened the last one comes after the newer one.
    late.clear()
    hold["news"] = True
    told(page, 3)
    hold["news"] = False
    told(page, 0)
    for send in late:
        send()
    page.wait_for_timeout(300)
    check("R77: an older answer that comes last does not count, and is not said", len(late) == 1 and said(page) == ["3 new messages"] * 2 and beside(page)[0] == "Today", f"{len(late)} {said(page)} {beside(page)}")
    check("R77: the first one is one message", told(page, 1)[-1:] == ["1 new message"], str(said(page)))
    side(page).get_by_role("button", name="Tickets").click()
    page.wait_for_url("**view=tasks**")
    page.wait_for_timeout(500)
    check("R77: another page says nothing again", len(said(page)) == 3, str(said(page)))
    ctx.close()
    news["waiting"] = 2
    ctx, page = listening("/va?view=event&id=e1", viewport={"width": 1440, "height": 900})
    check("R77: beside a conversation, without the sidebar, it is said too", not side(page).is_visible() and said(page) == [] and told(page, 3) == ["3 new messages"], str(said(page)))
    ctx.close()
    news["waiting"] = 2
    ctx, page = listening("/va", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    check("R77: and on a phone, where the strip has no numbers", said(page) == [] and told(page, 3) == ["3 new messages"] and page.locator("nav[aria-label=Sections]:visible").get_by_role("button", name="Today", exact=True).count() == 1, str(said(page)))
    ctx.close()
    ME["profile"]["role"] = "admin"
    news["waiting"] = 2
    ctx, page = listening("/va", viewport={"width": 1440, "height": 900})
    missing = called(page, "Today 2", "Conversations 12 to verify")
    check("R77: an admin's number beside Today is no message, so it is not called one, and nothing is said", not missing and told(page, 3) == [] and beside(page)[0] == "3", f"{missing} {said(page)}")
    ctx.close()
    ME["profile"]["role"] = role
    check("No script errors in the sidebar of the VA", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def soft_lines(browser, session):
    """R78, R79, R81, R84, R85: the lines of the sidebar answer softly, the mark glides to the one chosen, and a number that changed comes up once."""
    before = copy.deepcopy(ME)
    three = [{"id": f"user{i}", "name": name, "company": None, "timezone": "America/Los_Angeles", "pending_events": 0} for i, name in enumerate(["Jarvis Lin", "Naomi Sato", "Diane Okafor"])]
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="admin", onboarded_at="2026-01-05T00:00:00+00:00"), agents=three, assistant=None, mail=True)
    PLAIN, HOVER, PRESSED, SOFT = "rgba(0, 0, 0, 0)", "rgb(243, 244, 246)", "rgb(229, 231, 235)", "rgb(237, 241, 254)"
    INK_3, INK_2, BLUE, WHITE = "rgb(107, 107, 107)", "rgb(64, 64, 64)", "rgb(47, 85, 204)", "rgb(255, 255, 255)"
    errors = []
    numbers, news, late = {}, {}, {}
    pages = {
        "vaCounts": lambda a: dict(zip(("queue", "tasks", "checkin", "mail"), numbers[a["agent_id"]])),
        "vaMessages": lambda a: {"waiting": news["waiting"]},
        "vaWorklist": lambda a: {"groups": []},
        "vaQueue": lambda a: {"events": [], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []},
        "vaTasks": lambda a: [],
        "userNote": lambda a: {"body": "", "phone": None, "email": "user@example.test", "updated_at": None, "updated_by": None},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn == "vaCounts" and late:
            time.sleep(late["s"])
        # What stands beside the sidebar is not looked at here.
        if fn in ("getEvent", "vaQc", "vaCheckin", "listProjects", "mailStatus"):
            return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn](args) if fn in pages else handle(fn, args)}))

    # Every movement that is started from the page's script, and how many marks stand there in each frame.
    WATCH = """
      window.moves = [], window.marks = new Set();
      const sent = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        const run = sent.call(this, frames, timing), line = this.closest('nav button');
        if (line) moves.push({ on: line.innerText.trim().split('\\n')[0], what: this.ariaHidden ? 'mark' : this.matches('.nav-count') ? 'count' : this.matches('.rounded-full') ? 'pill' : 'digit', ms: timing.duration, easing: timing.easing, from: frames[0].transform ?? null, seen: getComputedStyle(this).transform, fades: 'opacity' in frames[0], run });
        return run;
      };
      const each = () => { const side = document.querySelector('nav[aria-label=Sections]'); if (side?.offsetParent !== undefined && side && getComputedStyle(side).display !== 'none') marks.add(side.querySelectorAll('button > span[aria-hidden]').length); requestAnimationFrame(each); };
      requestAnimationFrame(each);
    """

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1440, "height": 900}, **more})
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});" + WATCH)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(1000)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    side = lambda page: page.locator("nav[aria-label=Sections]").first
    line = lambda page, name: side(page).get_by_role("button", name=name)
    css = lambda at, name, part=None: at.evaluate("(e, [name, part]) => getComputedStyle(e, part)[name]", [name, part])
    number = lambda page, name: line(page, name).locator(".nav-count, .rounded-full")
    seen_again = "document.dispatchEvent(new Event('visibilitychange'))"

    def moved(page):
        """What was moved since the last time this was asked."""
        return page.evaluate("moves.splice(0).map(({ run, ...m }) => m)")

    def asked_again(page):
        page.evaluate(seen_again)
        page.wait_for_timeout(400)
        return moved(page)

    def marked(page):
        """The section in use, how many marks there are, and how far the mark is from the line in use."""
        return side(page).evaluate("""(nav) => {
          const all = [...nav.querySelectorAll('button > span[aria-hidden]')], line = nav.querySelector('[aria-current=page]');
          const [a, b] = [all[0]?.getBoundingClientRect(), line?.getBoundingClientRect()];
          return [line?.innerText.trim().split('\\n')[0], all.length, a && b ? Math.max(Math.abs(a.top - b.top), Math.abs(a.left - b.left), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) : null];
        }""")

    def fresh():
        numbers.update(user0=(12, 38, 26, 3), user1=(1, 2, 3, 0), user2=(5, 6, 7, 8))
        news.update(waiting=2)

    fresh()
    ctx, page = opened("/va?view=tasks&agent=user0")
    check("R84, R85: nothing moves on the first load", moved(page) == [] and marked(page) == ["Tickets", 1, 0], str(marked(page)))
    page.mouse.move(900, 700)
    page.wait_for_timeout(300)

    # R78: only the ground fades, and a press is there at once.
    people = side(page).get_by_role("link", name="People")
    for at, name in ((line(page, "Check-in"), "a line"), (people, "People")):
        times = [css(at, "transitionProperty"), css(at, "transitionDuration")]
        at.hover()
        times.append(css(at, "transitionDuration"))
        page.wait_for_timeout(250)
        grounds = [css(at, "backgroundColor")]
        page.mouse.down()
        times.append(css(at, "transitionDuration"))
        grounds.append(css(at, "backgroundColor"))
        page.mouse.move(900, 700)
        times.append(css(at, "transitionDuration"))
        page.mouse.up()
        page.wait_for_timeout(350)
        grounds.append(css(at, "backgroundColor"))
        check(f"R78: {name} fades its ground alone, in 120 ms and out in 200, and a press not at all", times == ["background-color", "0.2s", "0.12s", "0s", "0.2s"] and grounds == [HOVER, PRESSED, PLAIN], f"{times} {grounds}")
        check(f"R78: {name} pressed and left opens nothing", "view=tasks" in page.url, page.url)
    page.evaluate("document.addEventListener('pointerdown', (e) => { const line = e.target.closest('nav button'); requestAnimationFrame(() => (window.atOnce = getComputedStyle(line).backgroundColor)); }, true)")
    here = line(page, "Tickets")
    for at, name in ((line(page, "Check-in"), "a line"), (here, "the line in use")):
        at.hover()
        page.mouse.down()
        page.wait_for_function("window.atOnce")
        got = page.evaluate("[window.atOnce, window.atOnce = null][0]")
        page.mouse.move(900, 700)
        page.mouse.up()
        page.wait_for_timeout(350)
        check(f"R78: {name} is grey in the next frame after a press", got == PRESSED and css(at, "backgroundColor") == PLAIN, f"{got} {css(at, 'backgroundColor')}")
    here.hover()
    page.wait_for_timeout(250)
    check("R78: the line in use has no grey of a hover, and leaves its press to the mark", css(here, "backgroundColor") == PLAIN and [css(here, "transitionDuration"), css(here, "transitionDelay"), css(here, "transitionTimingFunction")] == ["0.12s", "0.03s", "linear"], css(here, "transition"))
    page.mouse.move(900, 700)
    gap = page.evaluate("""() => { const [a, b] = [...document.querySelectorAll('nav[aria-label=Sections] button')].filter((e) => /^(Tickets|Check-in)/.test(e.innerText.trim())).map((e) => e.getBoundingClientRect());
      return [b.top - a.bottom, a.height, ...[1, 3].map((d) => document.elementFromPoint(a.left + 60, a.bottom + d).closest('button')?.innerText.trim().split('\\n')[0])]; }""")
    check("R78: a press between two lines counts for the nearer one, and the lines stand as before", gap == [4, 36, "Tickets", "Check-in"], str(gap))

    # R79
    looks = lambda name: [css(number(page, name), k) for k in ("color", "fontWeight", "fontSize", "backgroundColor")]
    check("R79: a number is plain", looks("Conversations") == [INK_3, "400", "13px", PLAIN], str(looks("Conversations")))
    check("R79: on the line in use it is blue like the word", looks("Tickets") == [BLUE, "600", "13px", PLAIN], str(looks("Tickets")))
    check("R79: only Today is solid blue", looks("Today") == [WHITE, "400", "12px", BLUE], str(looks("Today")))
    ends = [number(page, n).evaluate("e => { const r = e.getBoundingClientRect(); return r.right - parseFloat(getComputedStyle(e).paddingRight); }") for n in ("Today", "Conversations", "Tickets", "Check-in", "Email")]
    check("R79: all the digits end at one edge", ends == [211] * 5, str(ends))
    held = {}
    for name in ("Conversations", "Tickets", "Today"):
        line(page, name).hover()
        page.mouse.down()
        held[name] = looks(name)[0]
        page.mouse.move(900, 700)
        page.mouse.up()
    check("R79: while a line is pressed its number is darker, a blue one stays", held == {"Conversations": INK_2, "Tickets": BLUE, "Today": WHITE}, str(held))
    moved(page)

    # R84
    at = lambda name: line(page, name).bounding_box()["y"]
    way = at("Tickets") - at("Quality review")
    line(page, "Quality review").click()
    page.wait_for_url("**view=qc**")
    page.wait_for_timeout(400)
    got = moved(page)
    glide = [m for m in got if m["what"] == "mark"]
    curve = [float(n) for n in glide[0]["easing"][13:-1].split(",")] if glide else None
    check("R84: the mark glides from the line before to the one pressed, in 200 ms", [(m["on"], m["ms"], m["from"]) for m in glide] == [("Quality review", 200, f"translateY({way:g}px)")] and curve == [0.22, 1, 0.36, 1], str(got))
    check("R84: it is then on that line, pale blue, under the words", marked(page) == ["Quality review", 1, 0] and css(side(page).locator("button > span[aria-hidden]"), "backgroundColor") == SOFT and css(side(page).locator("button > span[aria-hidden]"), "zIndex") == "-10", str(marked(page)))
    # Held in the middle of its way, the next press starts from there.
    page.evaluate("""() => { const sent = Element.prototype.animate; Element.prototype.animate = function (...a) { const run = sent.apply(this, a); if (this.ariaHidden && this.closest('nav')) { run.pause(); run.currentTime = 40; Element.prototype.animate = sent; } return run; }; }""")
    line(page, "Today").click()
    page.wait_for_url("**view=today**")
    page.wait_for_timeout(300)
    middle = side(page).locator("button > span[aria-hidden]").bounding_box()["y"]
    halfway = at("Today") < middle < at("Quality review")
    moved(page)
    line(page, "Clients").click()
    page.wait_for_url("**view=projects**")
    page.wait_for_timeout(400)
    got = [m for m in moved(page) if m["what"] == "mark"]
    start = float(got[0]["from"][11:-3]) + at("Clients") if len(got) == 1 else None
    check("R84: a press while it moves turns it round from where it is", halfway and start is not None and abs(start - middle) < 1, f"{halfway} {middle} {start}")
    # Ten quick presses.
    page.evaluate("marks.clear()")
    order = ["Tickets", "Today", "Quality review", "Conversations", "Email", "Check-in", "Clients", "Today", "Quality review", "Check-in"]
    places = {n: line(page, n).bounding_box() for n in order}
    for name in order:
        page.mouse.click(places[name]["x"] + 60, places[name]["y"] + 18)
        page.wait_for_timeout(50)
    page.wait_for_url("**view=checkin**")
    page.wait_for_timeout(500)
    check("R84: after ten quick presses one mark stands on the line in use, and there was never another number of them", marked(page) == ["Check-in", 1, 0] and page.evaluate("[...marks]") == [1], f"{marked(page)} {page.evaluate('[...marks]')}")
    moved(page)
    page.mouse.move(900, 700)
    # The keyboard, and the ring (R81).
    line(page, "Tickets").focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    ring = [css(line(page, "Tickets"), k) for k in ("outlineOffset", "outlineWidth", "outlineStyle", "outlineColor", "transitionDuration")]
    page.keyboard.press("Enter")
    page.wait_for_url("**view=tasks**")
    page.wait_for_timeout(300)
    check("R81: the ring stays inside its line, whole and at once", ring == ["-2px", "2px", "solid", BLUE, "0s"], str(ring))
    check("R84: opened by the keyboard the mark simply stands there", [m for m in moved(page) if m["what"] == "mark"] == [] and marked(page) == ["Tickets", 1, 0], str(marked(page)))
    people.focus()
    check("R81: so does the ring of People", css(people, "outlineOffset") == "-2px", css(people, "outlineOffset"))
    # A conversation takes the sidebar away. On return it stands there whole, on the same section or on another.
    for back, name in (("view=tasks&agent=user0", "Tickets"), ("view=today", "Today"), ("view=qc&agent=user0", "Quality review")):
        page.evaluate("window.next.router.push('/va?view=event&id=e1&agent=user0')")
        side(page).wait_for(state="hidden")
        page.wait_for_timeout(300)
        numbers["user0"] = tuple(n + 1 for n in numbers["user0"])
        news["waiting"] += 1
        page.evaluate(seen_again)
        page.wait_for_timeout(300)
        unseen = moved(page)
        page.evaluate("(to) => window.next.router.push(to)", f"/va?{back}")
        side(page).wait_for(state="visible")
        now = [marked(page), page.evaluate("document.querySelector('nav[aria-label=Sections]').getAnimations({ subtree: true }).length")]
        page.wait_for_timeout(400)
        got = moved(page)
        check(f"R84, R85: back from a conversation on {name} nothing glides, comes up or fades", now == [[name, 1, 0], 0] and unseen == got == [] and number(page, "Conversations").evaluate("e => e.innerText.split(/\\s/)[0]") == str(numbers["user0"][0]), f"{unseen} {now} {got}")
    # The same when the numbers changed there and the answer comes only after the return. The next change is one to see again.
    for back, name in (("view=tasks&agent=user0", "Tickets"), ("view=today", "Today")):
        page.evaluate("window.next.router.push('/va?view=event&id=e1&agent=user0')")
        side(page).wait_for(state="hidden")
        page.wait_for_timeout(500)
        numbers["user0"] = tuple(n - 1 for n in numbers["user0"])
        news["waiting"] -= 1
        moved(page)
        page.evaluate("(to) => window.next.router.push(to)", f"/va?{back}")
        side(page).wait_for(state="visible")
        page.wait_for_timeout(500)
        got = moved(page)
        shown = [number(page, n).evaluate("e => parseInt(e.innerText)") for n in ("Today", "Conversations", "Tickets", "Check-in", "Email")]
        check(f"R85: back on {name}, a number that the first answer changes is simply right", got == [] and shown == [news["waiting"], *numbers["user0"]], f"{got} {shown}")
        numbers["user0"] = (numbers["user0"][0], numbers["user0"][1] + 1, *numbers["user0"][2:])
        news["waiting"] += 1
        got = asked_again(page)
        check(f"R85: and the change after that comes up, back on {name}", sorted((m["on"], m["what"]) for m in got) == [("Tickets", "count"), ("Today", "digit")], str(got))
    page.mouse.move(900, 700)

    # R85
    news["waiting"] = 2
    asked_again(page)
    check("R85: an equal answer moves nothing", asked_again(page) == [])
    for change in (1, -1):
        numbers["user0"] = (numbers["user0"][0] + change, *numbers["user0"][1:])
        got = asked_again(page)
        check(f"R85: a number that {'rose' if change > 0 else 'fell'} comes up once, and no other moves", [(m["on"], m["what"], m["ms"], m["seen"], m["fades"]) for m in got] == [("Conversations", "count", 250, "matrix(1, 0, 0, 1, 0, 4)", True)], str(got))
    news["waiting"] = 3
    got = asked_again(page)
    check("R85: the pill of Today stands still and its digit comes up", [(m["on"], m["what"]) for m in got] == [("Today", "digit")], str(got))
    news["waiting"] = 0
    got = asked_again(page)
    check("R85: at nothing the pill is gone at once", got == [] and number(page, "Today").count() == 0, str(got))
    news["waiting"] = 1
    got = asked_again(page)
    check("R85: the first message brings the whole pill", [(m["on"], m["what"]) for m in got] == [("Today", "pill")], str(got))
    page.get_by_role("combobox", name="User", exact=True).select_option("user1")
    page.wait_for_timeout(700)
    got = moved(page)
    check("R80: the first numbers of a User who was chosen fade in together, without a movement", [(m["on"], m["what"], m["ms"], m["from"], m["fades"]) for m in got] == [(n, "count", 150, None, True) for n in ("Conversations", "Tickets", "Check-in")] and number(page, "Email").count() == 0, str(got))
    # Back to the first User, whose numbers are kept: they stand there with the name. Only one that the next answer corrects comes up.
    line(page, "Tickets").click()
    page.wait_for_url("**view=tasks**")
    page.wait_for_timeout(500)
    moved(page)
    was = numbers["user0"]
    numbers["user0"] = (was[0], was[1] - 1, *was[2:])
    # The answer is not there within the frame that is read.
    late["s"] = 0.15
    first = page.get_by_role("combobox", name="User", exact=True).evaluate("""(e) => new Promise((done) => {
      e.value = 'user0';
      e.dispatchEvent(new Event('change', { bubbles: true }));
      requestAnimationFrame(() => done([e.value, ...[...document.querySelectorAll('nav[aria-label=Sections] .nav-count')].flatMap((n) => [parseInt(n.innerText), getComputedStyle(n).opacity, n.getAnimations().length])]));
    })""")
    page.wait_for_timeout(700)
    late.clear()
    got = moved(page)
    check("R79, R80, R85: a User seen before has the kept numbers in the frame of the name, still and whole", first == ["user0", *(x for n in was for x in (n, "1", 0))], str(first))
    check("R80, R85: and only the number that the answer corrects comes up", [(m["on"], m["what"], m["ms"]) for m in got] == [("Tickets", "count", 250)] and number(page, "Tickets").inner_text().startswith(str(was[1] - 1)), str(got))
    ctx.close()

    # Reduced motion: no glide, no way for a number. Colours and fades stay.
    ctx, page = opened("/va?view=tasks&agent=user0", reduced_motion="reduce")
    line(page, "Quality review").click()
    page.wait_for_url("**view=qc**")
    page.wait_for_timeout(300)
    got = [m for m in moved(page) if m["what"] == "mark"]
    numbers["user0"] = (99, *numbers["user0"][1:])
    came = asked_again(page)
    check("R84, R85: with reduced motion the mark stands there and a number only fades", got == [] and marked(page) == ["Quality review", 1, 0] and [(m["what"], m["seen"], m["fades"]) for m in came] == [("count", "matrix(1, 0, 0, 1, 0, 0)", True)], f"{got} {came}")
    ctx.close()

    # A VA with one User and without Email. The first answer is that nobody wrote.
    fresh()
    news["waiting"] = 0
    ME["profile"]["role"] = "va"
    ME.update(agents=three[:1], mail=False)
    ctx, page = opened("/va")
    check("R79: one User and no Email: the numbers stand there from the start", moved(page) == [] and page.get_by_role("combobox").count() == 0 and line(page, "Email").count() == 0 and number(page, "Tickets").inner_text().startswith("38") and marked(page) == ["Today", 1, 0], str(marked(page)))
    line(page, "Clients").click()
    page.wait_for_url("**view=projects**")
    page.wait_for_timeout(300)
    check("R84: and the mark glides there too", [m["on"] for m in moved(page)] == ["Clients"] and marked(page) == ["Clients", 1, 0], str(marked(page)))
    news["waiting"] = 1
    got = asked_again(page)
    check("R85: after a first answer of none, the first message comes up as a whole pill", [(m["on"], m["what"]) for m in got] == [("Today", "pill")], str(got))
    ctx.close()
    check("No script errors in the lines of the sidebar", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def at_once(browser, session):
    """R87: a press marks its section in the next frame, also when the address waits for the server. The page behind stays until the new one is there."""
    before = copy.deepcopy(ME)
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="admin", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": "user0", "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None, mail=True)
    errors = []
    row = lambda i, title, to: {"key": f"row:{i}", "kind": "ticket", "user_id": "user0", "user_name": "Jarvis Lin", "client": None, "title": title, "reason": "New", "tone": "neutral", "when": None, "open": to}
    rows = [row(1, "Order the yard sign", {"to": "ticket", "project_id": PID, "task_id": "t1"}), row(2, "Call about the lockbox", {"to": "conversation", "event_id": "e1"})]
    pages = {
        "vaCounts": lambda a: {"queue": 12, "tasks": 38, "checkin": 26, "mail": 3},
        "vaMessages": lambda a: {"waiting": 2},
        "vaWorklist": lambda a: {"groups": [{"key": "escalated", "items": rows, "total": 2, "more": None}]},
        "vaQueue": lambda a: {"events": [], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []},
        "vaTasks": lambda a: [],
        "userNote": lambda a: {"body": "", "phone": None, "email": "user@example.test", "updated_at": None, "updated_by": None},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn in pages or fn == "me":
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn](args) if fn in pages else handle(fn, args)}))
        # What stands beside the sidebar is not looked at here.
        route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))

    # `slow` holds each request for a page that long, and `old()` makes the browser's copy of the page too old, so the next press waits for one.
    # From each press on, every frame writes down what is marked, where the address is and what the page behind says.
    WATCH = """
      window.slow = 0; window.broken = false; window.asked = []; window.glides = []; window.frames = [];
      const now = Date.now; let on = 0; Date.now = () => now() + on; window.old = () => { on += 301000; };
      const sent = window.fetch;
      window.fetch = async (u, o) => {
        const url = String(u?.url ?? u), page = url.includes('_rsc');
        if (page || url.includes('/api/rpc')) asked.push([page ? 'page' : 'rpc', Math.round(performance.now() - (window.t0 ?? 0))]);
        if (page && slow) await new Promise((r) => setTimeout(r, slow));
        if (page && broken) throw new TypeError('Failed to fetch');
        return sent(u, o);
      };
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...a) { if (this.ariaHidden && this.closest('nav button')) glides.push(this.closest('button').innerText.trim().split('\\n')[0]); return animate.apply(this, a); };
      const nav = () => [...document.querySelectorAll('nav[aria-label=Sections]')].find((n) => getComputedStyle(n).display !== 'none');
      const look = () => {
        const all = [...(nav()?.querySelectorAll('[aria-current=page]') ?? [])], line = all[0];
        return { on: all.map((l) => l.innerText.trim().split('\\n')[0]).join(), blue: line ? getComputedStyle(line).color : null, view: new URLSearchParams(location.search).get('view') ?? location.pathname, title: document.querySelector('main h1')?.innerText ?? null, glides: glides.length, at: Math.round(performance.now() - t0) };
      };
      window.start = () => { frames.length = glides.length = asked.length = 0; window.t0 = performance.now(); };
      addEventListener('click', () => { window.t0 ??= performance.now(); requestAnimationFrame(() => { const first = look(); window.first ??= first; }); }, true);
      const each = () => { if (window.t0 !== undefined && document.body) { const l = look(), was = frames.at(-1); if (!was || was.on !== l.on || was.view !== l.view || was.title !== l.title) frames.push(l); } requestAnimationFrame(each); };
      requestAnimationFrame(each);
    """

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1440, "height": 900}, **more})
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});" + WATCH)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(1000)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    BLUE = "rgb(47, 85, 204)"
    line = lambda page, name: page.locator("nav[aria-label=Sections]:visible").first.get_by_role("button", name=name)

    def waits(page, ms):
        """The next press waits this long for its page."""
        page.wait_for_timeout(700)
        page.evaluate("(ms) => { slow = ms; old(); window.first = undefined; start(); window.t0 = undefined; }", ms)

    def seen(page, wait=700):
        page.wait_for_timeout(wait)
        return page.evaluate("({ first: window.first, frames: frames.slice(), glides: glides.slice(), asked: asked.slice() })")

    marks = lambda got: [f["on"] for i, f in enumerate(got["frames"]) if i == 0 or got["frames"][i - 1]["on"] != f["on"]]
    came = lambda got, view: next((f["at"] for f in got["frames"] if f["view"] == view), None)

    ctx, page = opened("/va?view=tasks&agent=user0")
    waits(page, 300)
    line(page, "Quality review").click()
    got = seen(page)
    first = got["first"]
    check("R87: the word is blue and the mark on its way in the frame after the press, while the page waits", first["on"] == "Quality review" and first["blue"] == BLUE and first["glides"] == 1 and first["at"] < 100 and (came(got, "qc") or 0) >= 300, f"{first} {got['frames']}")
    check("R87: until then the page behind and its address stay, and nothing is asked for it", first["view"] == "tasks" and first["title"] == "Tickets" and [at for what, at in got["asked"] if what == "rpc" and at < came(got, "qc") - 20] == [], f"{first} {got['asked']}")
    check("R87: when the page comes the mark stays where it is, without a second glide", marks(got)[-1] == "Quality review" and len(marks(got)) <= 2 and got["glides"] == ["Quality review"], f"{marks(got)} {got['glides']}")

    waits(page, 900)
    line(page, "Tickets").click()
    page.wait_for_timeout(250)
    line(page, "Check-in").click()
    got = seen(page, 1800)
    check("R87: a second press while the first waits: the mark goes on to the last one and never back", [m for m in marks(got) if m != "Quality review"] == ["Tickets", "Check-in"] and got["frames"][-1]["view"] == "checkin", str(got["frames"]))

    waits(page, 900)
    line(page, "Tickets").click()
    page.wait_for_timeout(250)
    line(page, "Check-in").click()
    got = seen(page, 1800)
    check("R87: a press on the section still open takes the waiting one back", marks(got)[-2:] == ["Tickets", "Check-in"] and got["frames"][-1]["view"] == "checkin" and got["glides"] == ["Tickets", "Check-in"], str(got["frames"]))

    waits(page, 300)
    line(page, "Check-in").click()
    got = seen(page)
    check("R87: a press on the section in use moves nothing", marks(got) == ["Check-in"] and got["glides"] == [], str(got["frames"]))

    waits(page, 300)
    order = ["Tickets", "Today", "Quality review", "Conversations", "Email", "Check-in", "Clients", "Today", "Quality review", "Clients"]
    places = {n: line(page, n).bounding_box() for n in order}
    for name in order:
        page.mouse.click(places[name]["x"] + 60, places[name]["y"] + 18)
        page.wait_for_timeout(40)
    got = seen(page, 1200)
    check("R87: ten quick presses while the page waits end on the last, each marked in its turn", got["glides"] == order and marks(got)[-1] == "Clients" and got["frames"][-1]["view"] == "projects", f"{got['glides']} {got['frames'][-1]}")

    waits(page, 1200)
    line(page, "Email").click()
    page.wait_for_timeout(250)
    held = page.evaluate("document.querySelector('nav[aria-label=Sections] [aria-current]').innerText.trim().split('\\n')[0]")
    page.go_back()
    got = seen(page, 1800)
    back = got["frames"][-1]
    check("R87: Back while a press waits: the mark is that of the page that is shown", held == "Email" and back["view"] != "sources" and {"checkin": "Check-in", "today": "Today", "qc": "Quality review", "projects": "Clients"}.get(back["view"]) == back["on"], f"{held} {back}")

    # From a row of Today, by the logo and to People, each while a press on a section waits.
    def today():
        page.evaluate("slow = 0")
        page.evaluate("window.next.router.push('/va?view=today')")
        page.get_by_text("Order the yard sign").wait_for()

    today()
    waits(page, 900)
    line(page, "Tickets").click()
    page.wait_for_timeout(250)
    page.get_by_text("Order the yard sign").click()
    got = seen(page, 1800)
    check("R87: a ticket opened from Today while a press waits: Today is marked again and stays", marks(got)[-2:] == ["Tickets", "Today"] and got["frames"][-1]["view"] == "project", str(got["frames"]))
    today()
    waits(page, 600)
    page.get_by_text("Call about the lockbox").click()
    got = seen(page, 1300)
    check("R87: on the way into a conversation nothing in the sidebar moves", [m for m in marks(got) if m] == ["Today"] and got["glides"] == [] and got["frames"][-1]["view"] == "event", str(got["frames"]))
    waits(page, 600)
    page.evaluate("window.t0 = performance.now(), void window.next.router.push('/va?view=tasks&agent=user0')")
    got = seen(page, 1300)
    check("R87: back from it the sidebar stands there with its mark, without a glide", got["frames"][-1]["on"] == "Tickets" and got["glides"] == [], str(got["frames"]))
    waits(page, 900)
    line(page, "Clients").click()
    page.wait_for_timeout(250)
    page.get_by_role("link", name="Today", exact=True).click()
    got = seen(page, 1800)
    check("R87: the logo while a press waits marks Today at once", marks(got)[-2:] == ["Clients", "Today"] and got["frames"][-1]["on"] == "Today" and next(f["at"] for f in got["frames"] if f["on"] == "Today") < 700, str(got["frames"]))
    waits(page, 900)
    line(page, "Clients").click()
    page.wait_for_timeout(250)
    page.locator("nav[aria-label=Sections]").first.get_by_role("link", name="People").click()
    page.wait_for_timeout(150)
    held = page.evaluate("[frames.at(-1).on, location.pathname]")
    page.wait_for_url("**/admin")
    check("R87: People while a press waits gives the mark back to the page that is still shown", held[0] in ("Today", "") and (held[0] or held[1] == "/admin"), str(held))
    ctx.close()

    # Another User is chosen while a press waits: the VA goes where the press goes, with that User.
    one = ME["agents"]
    ME["agents"] = [*one, dict(one[0], id="user1", name="Naomi Sato")]
    for start, name, view in (("view=tasks&agent=user0", "Conversations", "queue"), ("view=today", "Tickets", "tasks"), ("view=tasks&agent=user0", "Today", "today")):
        ctx, page = opened(f"/va?{start}")
        waits(page, 900)
        line(page, name).click()
        page.wait_for_timeout(250)
        whose = page.get_by_role("combobox", name="User", exact=True)
        whose.select_option("user1")
        got = seen(page, 2200)
        address = page.evaluate("[...new URLSearchParams(location.search)].map((p) => p.join('=')).join('&')")
        check(f"R87: another User chosen while {name} waits: {name} stays marked and opens for that User", marks(got)[-1] == name and got["glides"] == [name] and whose.input_value() == "user1" and address in (f"view={view}&agent=user1", "view=today" if view == "today" else None), f"{address} {marks(got)} {got['glides']}")
        ctx.close()
    ME["agents"] = one

    # The page cannot be had: the browser loads the address anew, and the section is right.
    ctx, page = opened("/va?view=tasks&agent=user0")
    waits(page, 300)
    page.evaluate("broken = true")
    line(page, "Clients").click()
    page.wait_for_timeout(2500)
    got = page.evaluate("[location.search, document.querySelector('nav[aria-label=Sections] [aria-current]')?.innerText.trim()]")
    check("R87: when the page cannot be fetched the section and the address still agree", got == ["?view=projects&agent=user0", "Clients"] or got == ["?view=tasks&agent=user0", "Tickets"], str(got))
    ctx.close()

    ctx, page = opened("/va?view=tasks&agent=user0", reduced_motion="reduce")
    waits(page, 300)
    line(page, "Quality review").click()
    got = seen(page)
    check("R87: with reduced motion the mark stands on the pressed line in the next frame", got["first"]["on"] == "Quality review" and got["glides"] == [] and marks(got)[-1] == "Quality review" and got["first"]["view"] == "tasks", str(got["first"]))
    ctx.close()

    # The strip on a phone.
    ctx, page = opened("/va?view=tasks&agent=user0", viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    waits(page, 300)
    line(page, "Check-in").tap()
    got = seen(page)
    check("R87: the strip marks the section in the frame after the press too, and keeps it", got["first"]["on"] == "Check-in" and got["first"]["blue"] == BLUE and got["first"]["view"] == "tasks" and (came(got, "checkin") or 0) >= 300 and marks(got)[-1] == "Check-in" and len(marks(got)) <= 2, f"{got['first']} {got['frames']}")
    # The strip follows the same mark, so one that is cut slides in with the press and not a trip later.
    waits(page, 900)
    line(page, "Email").evaluate("e => e.click()")
    page.wait_for_timeout(400)
    slid = page.evaluate("(() => { const e = document.querySelector('nav.fixed [aria-current=page]'); return [e.innerText.trim(), Math.round(innerWidth - e.getBoundingClientRect().right), new URLSearchParams(location.search).get('view')]; })()")
    page.wait_for_timeout(1100)
    after = page.evaluate("Math.round(innerWidth - document.querySelector('nav.fixed [aria-current=page]').getBoundingClientRect().right)")
    check("R83, R87: a section that is cut slides in at the press, while its page still waits, and stays there", slid[0] == "Email" and 31 <= slid[1] <= 33 and slid[2] == "checkin" and after == slid[1], f"{slid} {after}")
    line(page, "Check-in").evaluate("e => e.click()")
    page.wait_for_url("**view=checkin**")
    line(page, "Quality review").scroll_into_view_if_needed()
    waits(page, 900)
    line(page, "Quality review").tap()
    page.wait_for_timeout(200)
    line(page, "Email").tap()
    got = seen(page, 1800)
    check("R87: and so with a second press there", [m for m in marks(got) if m != "Check-in"] == ["Quality review", "Email"] and got["frames"][-1]["view"] == "sources", str(got["frames"]))
    ctx.close()
    check("No script errors when a press waits", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def long_list(browser, session):
    """R88: a long list on the page behind does not hold a press back. Its days are written with the formatters it already has, so none is built between the press and the blue word."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": "user0", "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None, mail=True)
    errors = []
    base = next(t for t in S["tasks"] if t["title"].startswith("Build the Tustin"))
    hence = lambda hours: time.strftime("%Y-%m-%dT%H:%M:00Z", time.gmtime(time.time() + hours * 3600))
    # With and without an ETA, with and without a day, late, due today and later.
    tickets = [dict(base, id=f"t{i}", number=i + 1, title=f"Order yard sign {i + 1}", status="in_progress", eta=None if i % 3 else hence(i * 7 - 40), eta_older=False, promised=None if i % 4 == 1 else hence(i * 24 - 48)[:10], day_met=False, day_kind=None, day_time=None) for i in range(30)]
    pages = {
        "vaCounts": lambda a: {"queue": 0, "tasks": 30, "checkin": 0, "mail": 0},
        "vaMessages": lambda a: {"waiting": 0},
        "vaTasks": lambda a: tickets,
        "userNote": lambda a: {"body": "", "phone": None, "email": "user@example.test", "updated_at": None, "updated_by": None},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn in pages or fn == "me":
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn](args) if fn in pages else handle(fn, args)}))
        route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))

    # `built` counts every formatter from the first line of the page on, also the ones a date builds for itself. `old()` makes the
    # browser's copy of the pages too old and holds the next request for one, so only the press itself is drawn.
    WATCH = """
      window.built = 0; window.slow = 0; window.done = null;
      const own = Intl.DateTimeFormat;
      Intl.DateTimeFormat = new Proxy(own, { construct: (f, a) => (built++, Reflect.construct(f, a)), apply: (f, t, a) => (built++, Reflect.apply(f, t, a)) });
      for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) { const f = Date.prototype[name]; Date.prototype[name] = function (...a) { built++; return f.apply(this, a); }; }
      const now = Date.now; let on = 0; Date.now = () => now() + on; window.old = () => { on += 301000; slow = 900; };
      const sent = window.fetch;
      window.fetch = async (u, o) => { if (slow && String(u?.url ?? u).includes('_rsc')) await new Promise((r) => setTimeout(r, slow)); return sent(u, o); };
      window.next_press = () => {
        done = null;
        const view = () => new URLSearchParams(location.search).get('view');
        addEventListener('click', (e) => {
          const line = e.target.closest('nav button'), start = built;
          const look = () => (line.ariaCurrent === 'page' ? (done = { built: built - start, blue: getComputedStyle(line).color, view: view() }) : requestAnimationFrame(look));
          requestAnimationFrame(look);
        }, { capture: true, once: true });
      };
    """
    for size, name, more in (("at the desk", "Clients", {"viewport": {"width": 1440, "height": 900}}), ("on a phone", "Check-in", {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True})):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **more)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});" + WATCH)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}/va?view=tasks&agent=user0")
        page.get_by_text("Order yard sign 30", exact=True).wait_for()
        page.wait_for_timeout(1000)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        rows = page.get_by_text("Order yard sign").count()
        counted = page.evaluate("[built, old(), next_press()][0]")
        line = page.locator("nav[aria-label=Sections]:visible").first.get_by_role("button", name=name)
        line.tap() if more.get("has_touch") else line.click()
        page.wait_for_function("window.done", timeout=15000)
        got = page.evaluate("window.done")
        check(f"R88: {size} a press that leaves 30 tickets builds no date formatter before its word is blue", rows == 30 and counted > 0 and got["built"] == 0 and got["blue"] == "rgb(47, 85, 204)" and got["view"] == "tasks", f"{got}, {rows} rows, {counted} built before")
        ctx.close()
    check("No script errors with a long list", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def eta_choices(browser, session):
    """R70: on the VA's ticket a press on a time choice saves the ETA. A typed time waits for its button."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    errors, held, held_timer = [], [], []
    server = {"hold": False, "hold_timer": False, "fail": False, "other": None, "lost": False}
    # In the list it is a request of the User, needed by the next day.
    mine = S["tasks"][1]
    mine.update(origin_fact_id=None, needed_by="2026-12-15", is_request=True)
    asked = {"id": "m1", "task_id": mine["id"], "sender_id": UID, "sender_role": "agent", "channel": "in_app", "body": "Any news?", "created_at": NOW, "sender_name": "Jarvis Lin"}
    whole = lambda: dict(mine, promised=promised(mine), day_kind="by", corrected=None, new_message=None, changed_since=[], agent_name="Jarvis Lin", eta_older=mine.get("eta_older", False), maybe_dropped=None)

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        data = handle(fn, args)

        def send():
            if fn == "setTaskEta" and server["fail"]:
                return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
            if fn == "setTaskEta":
                mine.update(eta=server["other"] or args["eta"], status="in_progress", eta_older=False)
            if fn == "getTask" and server["lost"]:
                return route.abort()
            now = {"getTask": lambda: dict(data, task=whole(), messages=[asked], draft=None, eta_set_at=NOW if mine["eta"] else None), "vaTasks": lambda: [whole()], "setTaskEta": whole, "clientQuestions": lambda: {"questions": []},
                   "vaCounts": lambda: {"queue": 0, "tasks": 1, "checkin": 0, "mail": 0}, "vaMessages": lambda: {"waiting": 0}}
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": now[fn]() if fn in now else data}))

        if fn == "setTaskEta" and server["hold"]:
            return held.append(send)
        if fn == "taskTimer" and server["hold_timer"]:
            return held_timer.append(send)
        send()

    calls = lambda: [a for f, a in S["calls"] if f == "setTaskEta"]

    def opened(**more):
        ctx = browser.new_context(timezone_id="Asia/Manila", **more)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.clock.set_fixed_time(NOW)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}/va?view=project&agent={UID}&id={PID}&tab=tickets&task={mine['id']}")
        page.get_by_label("ETA in Jarvis's time").wait_for()
        page.wait_for_timeout(800)
        # The tips of a first visit lie over the ticket.
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    field = lambda page: page.get_by_label("ETA in Jarvis's time")
    choice = lambda page, name: page.locator("main").get_by_role("button", name=name, exact=True)
    text = lambda page: " ".join(page.inner_text("main").split())

    ctx, page = opened(viewport={"width": 1440, "height": 900})
    boxes = [choice(page, n).bounding_box() for n in ("Today 5 PM", "Tomorrow 9 AM", "Tomorrow 5 PM")]
    check("R70: the time choices are 28 high and stand 8 apart", all(b["height"] >= 28 for b in boxes) and all(abs(b["x"] - a["x"] - a["width"] - 8) < 0.1 for a, b in zip(boxes, boxes[1:])), str(boxes))

    # A typed time waits for its button.
    field(page).fill("2026-12-14T15:30")
    page.wait_for_timeout(400)
    check("R70: a typed time is not saved before the button is pressed", calls() == [] and "Jarvis will see today" in text(page) and choice(page, "Set ETA").is_enabled(), str(calls()))

    # The press on a choice does. While the answer is out nothing sends a second one.
    server["hold"] = True
    choice(page, "Tomorrow 9 AM").click()
    page.wait_for_timeout(300)
    check("R70: a press on a time choice saves it as the ETA at once, with what was on the screen", calls() == [{"task_id": mine["id"], "eta": "2026-12-15T17:00:00.000Z", "seen": "m1"}], str(calls()))
    check("R70: while it is saved the choices do not offer themselves to the mouse", choice(page, "Today 5 PM").evaluate("e => getComputedStyle(e).cursor") == "default")
    if held:
        choice(page, "Today 5 PM").click(force=True)
        page.locator("main button[aria-busy=true]").click(force=True)
        page.wait_for_timeout(200)
        check("R70: a second press while it is saved does nothing", len(calls()) == 1 and field(page).input_value() == "2026-12-15T09:00" and "Jarvis will see" not in text(page), str(calls()))
        held.pop()()
    server["hold"] = False
    page.wait_for_timeout(500)
    check("R70: a screen reader hears that the choice is saved", page.locator("main [aria-live=polite]").get_by_text("Saved", exact=True).count() == 1)
    check("R70: the button says Saved, and the ticket is in progress", choice(page, "Saved").count() == 1 and "In progress" in text(page) and field(page).input_value() == "2026-12-15T09:00", text(page)[:400])
    page.wait_for_timeout(2200)
    check("R70: then the button is Update, with nothing left to save", choice(page, "Update").count() == 1 and choice(page, "Update").is_disabled())

    # The choice that is saved already only puts the field back.
    field(page).fill("2026-12-14T15:30")
    choice(page, "Tomorrow 9 AM").click()
    page.wait_for_timeout(300)
    check("R70: the choice that is the ETA already makes no call and puts the field back", len(calls()) == 1 and field(page).input_value() == "2026-12-15T09:00" and choice(page, "Update").is_disabled(), str(calls()))

    # It fails: the time stays, the button sends it again, and nothing reads as done.
    server["fail"] = True
    choice(page, "Wed 5 PM").click()
    page.get_by_role("alert").filter(has_text="Something went wrong. Try again in a moment.").wait_for()
    check("R70: a choice that could not be saved stays in the field, and nothing says that it is saved", field(page).input_value() == "2026-12-16T17:00" and "Jarvis will see" not in text(page) and choice(page, "Update").is_enabled() and choice(page, "Saved").count() == 0, text(page)[:400])
    # Something else on the ticket takes the red line away. The time is still not saved, and that is still said.
    server["fail"] = False
    page.locator("main").get_by_role("button", name="Start", exact=True).click()
    page.wait_for_timeout(500)
    check("R70: once the red line has gone, a choice that was not saved is still said to be unsaved", field(page).input_value() == "2026-12-16T17:00" and "Jarvis will see" in text(page) and page.get_by_role("alert").filter(has_text="Something went wrong").count() == 0 and choice(page, "Update").is_enabled() and len(calls()) == 2, text(page)[:400])
    choice(page, "Update").click()
    page.wait_for_timeout(500)
    check("R70: the button sends the same time again", len(calls()) == 3 and calls()[2]["eta"] == calls()[1]["eta"] == "2026-12-17T01:00:00.000Z" and page.get_by_role("alert").filter(has_text="Something went wrong").count() == 0, str(calls()))
    check("R70: an ETA after the day it is needed by says so once it is saved, with the way to tell why", "Later than needed: tomorrow" in text(page) and page.locator("button:text-is('Tell Jarvis why it is late')").count() == 1, text(page)[:600])

    # Another VA saves another time right after, before the page has loaded the ticket again.
    server["other"] = "2026-12-17T18:00:00.000Z"
    choice(page, "Tomorrow 5 PM").click()
    page.wait_for_timeout(2500)
    check("R70: after a save the field holds the time that the ticket holds, also when another VA saved it", field(page).input_value() == "2026-12-17T10:00" and choice(page, "Update").is_disabled(), field(page).input_value())
    server["other"] = None

    # The save arrives and the load after it does not: the field differs from what the page knows, and that is said.
    server["lost"] = True
    choice(page, "Today 5 PM").click()
    page.wait_for_timeout(2500)
    check("R70: a time in the field that the page does not know as saved never stands there without a word", field(page).input_value() == "2026-12-14T17:00" and "Jarvis will see today" in text(page), text(page)[:400])
    server["lost"] = False
    ctx.close()

    # Something else on the ticket is pressed while a choice is saved, after it or before it: the ETA keeps its own sign that it is busy.
    ctx, page = opened(viewport={"width": 1440, "height": 900})
    start = page.locator("main").get_by_role("button", name="Start", exact=True)
    eta_busy = lambda: choice(page, "Today 5 PM").get_attribute("aria-disabled") == "true" and page.locator("main button[aria-busy=true]").count() == 1 and "Jarvis will see" not in text(page)
    count = len(calls())
    server["hold"] = True
    choice(page, "Wed 5 PM").click()
    page.wait_for_timeout(300)
    start.click()
    page.wait_for_timeout(800)
    check("R70: the timer pressed while a choice is saved does not make the ETA look idle", len(held) == 1 and eta_busy(), text(page)[:400])
    choice(page, "Tomorrow 9 AM").click(force=True)
    page.wait_for_timeout(200)
    while held:
        held.pop()()
    server["hold"] = False
    page.wait_for_timeout(700)
    check("R70: and the choice that was pressed first is the one that is saved", len(calls()) == count + 1 and field(page).input_value() == "2026-12-16T17:00", str(calls()[count:]))
    page.wait_for_timeout(2000)
    server["hold"], server["hold_timer"] = True, True
    start.click()
    page.wait_for_timeout(200)
    choice(page, "Tomorrow 9 AM").click()
    page.wait_for_timeout(300)
    while held_timer:
        held_timer.pop()()
    server["hold_timer"] = False
    page.wait_for_timeout(800)
    check("R70: nor does the answer of the timer that was pressed before the choice", len(held) == 1 and eta_busy(), text(page)[:400])
    while held:
        held.pop()()
    server["hold"] = False
    page.wait_for_timeout(700)
    check("R70: and that choice is saved when its own answer comes", len(calls()) == count + 2 and field(page).input_value() == "2026-12-15T09:00" and choice(page, "Saved").count() == 1, str(calls()[count:]))
    ctx.close()

    # The ETA was given for an older day: the same choice keeps it for the new one.
    mine.update(eta="2026-12-15T17:00:00.000Z", eta_older=True)
    ctx, page = opened(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    check("R70: on a touch screen the time choices keep their height", choice(page, "Tomorrow 9 AM").bounding_box()["height"] >= 34, str(choice(page, "Tomorrow 9 AM").bounding_box()))
    count = len(calls())
    choice(page, "Tomorrow 9 AM").tap()
    page.wait_for_timeout(500)
    check("R70: the choice keeps an ETA that is older than the new day", len(calls()) == count + 1 and calls()[-1]["eta"] == "2026-12-15T17:00:00.000Z" and "Keep this ETA" not in text(page), str(calls()[count:]))
    ctx.close()
    check("No script errors in the ETA of the VA", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def time_left(browser, session):
    """R75: on Today what is due in less than two hours says how long is left, in amber, and keeps its hour."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    errors = []
    # The rows as the server gives them at 9:10 AM. One that waits on the User, or goes by a promised day, has no mark.
    row = lambda i, kind, title, reason, tone, when, **more: {"key": f"{kind}:{i}", "kind": kind, "user_id": UID, "user_name": "Jarvis Lin", "client": "Dana Whitfield", "title": title, "reason": reason, "tone": tone, "when": when,
                                                              "open": {"to": "ticket", "project_id": PID, "task_id": f"t{i}"} if kind == "ticket" else {"to": "conversation", "event_id": f"e{i}"}, **more}
    soon = row(1, "ticket", "Get the HOA rules", "50 minutes left", "today", "10:00 AM PST", soon=True)
    rows = {
        "tickets": [row(2, "ticket", "Revise the offer", "Overdue by 1 day", "late", "ETA today. Promised for yesterday."), soon, row(3, "ticket", "Find three movers", "Due today", "today", "5:00 PM PST"), row(4, "ticket", "Compare the insurance quotes", "1 hour left, waiting on Jarvis", "waiting", "10:40 AM PST")],
        "conversations": [row(5, "conversation", "Call with Dana", "1 hour left", "today", "11:00 AM PST", soon=True)],
        # Past midnight where the User is.
        "dates": [row(6, "ticket", "Draft the flyer", "50 minutes left", "plain", "Tue, Dec 15, 12:00 AM PST", soon=True), row(7, "ticket", "Check the schools", "Due tomorrow", "plain", "Tue, Dec 15, 5:00 PM PST")],
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        now = {"vaWorklist": lambda: {"groups": [{"key": k, "items": v, "total": len(v), "more": None} for k, v in rows.items()]}, "vaDone": lambda: [], "vaCounts": lambda: {"queue": 1, "tasks": 4, "checkin": 0, "mail": 0}, "vaMessages": lambda: {"waiting": 0}}
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": now[fn]() if fn in now else handle(fn, args)}))

    INK, INK_2, AMBER, RED = "rgb(13, 13, 13)", "rgb(64, 64, 64)", "rgb(154, 91, 0)", "rgb(180, 35, 24)"
    for size, more in (("at the desk", {"viewport": {"width": 1440, "height": 900}}), ("on a phone", {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True})):
        ctx = browser.new_context(timezone_id="Asia/Manila", **more)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}/va")
        page.locator("main button", has_text="Get the HOA rules").wait_for()
        # The words of a row and how they are drawn: the reason, then the line under it.
        said = lambda title: page.locator("main button", has_text=title).locator("> span").last.locator("> span").evaluate_all("all => all.map(e => [e.textContent, getComputedStyle(e).color, getComputedStyle(e).fontWeight])")
        reason = lambda title: said(title)[0][:2]
        check(f"R75: {size} a ticket under two hours says how long is left in amber, in the weight of every reason", said("Get the HOA rules")[0] == ["50 minutes left", AMBER, "500"] and said("Find three movers")[0][2] == "500", str(said("Get the HOA rules")))
        check(f"R75: {size} it keeps its hour, as quiet as before", said("Get the HOA rules")[1] == ["10:00 AM PST", *said("Find three movers")[1][1:]], str(said("Get the HOA rules")))
        check(f"R75: {size} a ticket due later today still says so in black", reason("Find three movers") == ["Due today", INK], str(reason("Find three movers")))
        check(f"R75: {size} a conversation under two hours reads the same", reason("Call with Dana") == ["1 hour left", AMBER], str(reason("Call with Dana")))
        check(f"R75: {size} past midnight it is amber too, and the day after stays grey", reason("Draft the flyer") == ["50 minutes left", AMBER] and reason("Check the schools") == ["Due tomorrow", INK_2], str(reason("Draft the flyer")))
        check(f"R75: {size} what waits on the User stays grey, and what is late stays red", reason("Compare the insurance") == ["1 hour left, waiting on Jarvis", INK_2] and reason("Revise the offer") == ["Overdue by 1 day", RED], str(reason("Compare the insurance")))
        # The words are as fresh as the list.
        seen_again = "document.dispatchEvent(new Event('visibilitychange'))"
        soon.update(reason="1 minute left")
        page.evaluate(seen_again)
        page.wait_for_timeout(400)
        nearer = reason("Get the HOA rules")
        soon.update(reason="Overdue by 1 minute", tone="late", when="Today, 10:00 AM PST")
        soon.pop("soon")
        page.evaluate(seen_again)
        page.wait_for_timeout(400)
        check(f"R75: {size} the next list says the time anew, and red once it has passed", nearer == ["1 minute left", AMBER] and reason("Get the HOA rules") == ["Overdue by 1 minute", RED], f"{nearer} {reason('Get the HOA rules')}")
        check(f"R75: {size} nothing is wider than the screen", not page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        soon.update(reason="50 minutes left", tone="today", when="10:00 AM PST", soon=True)
        # Late in the evening the only thing on the list may be due past midnight.
        nothing = page.get_by_text("Nothing is due right now.", exact=True)
        whole = dict(rows)
        rows.clear()
        rows.update(tickets=[], conversations=[], dates=whole["dates"])
        page.evaluate(seen_again)
        page.wait_for_timeout(1200)
        check(f"R75: {size} nothing says that nothing is due above a row with 50 minutes left", reason("Draft the flyer") == ["50 minutes left", AMBER] and nothing.count() == 0, f"{nothing.count()}")
        rows.update(dates=whole["dates"][1:])
        page.evaluate(seen_again)
        page.wait_for_timeout(1200)
        check(f"R75: {size} it is still said when what comes up is due tomorrow", reason("Check the schools") == ["Due tomorrow", INK_2] and nothing.is_visible(), f"{nothing.count()}")
        rows.update(whole)
        ctx.close()
    check("No script errors on Today of the VA", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def kept_numbers(browser, session):
    """R80: a User served before has the last numbers and About at once. The next answer corrects them, and nothing of one User ever stands under another's name."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    three = [{"id": i, "name": name, "company": None, "timezone": "America/Los_Angeles", "pending_events": 0} for i, name in ((UID, "Jarvis Lin"), ("user1", "Naomi Castellanos"), ("user2", "Diane Okafor"))]
    first = [u["name"].split(" ")[0] for u in three]
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va"), agents=three, assistant=None, mail=True)
    errors, asked = [], []
    # Every number of the first User is in the hundreds, of the second in the two hundreds, of the third in the three hundreds. While the work moves each answer is one higher.
    more, moves, down = {u["id"]: 0 for u in three}, {"on": False}, set()
    place = lambda a: next(i for i, u in enumerate(three) if u["id"] == a["agent_id"])

    def numbers(a):
        more[a["agent_id"]] += moves["on"]
        return {k: 100 * (place(a) + 1) + 20 * n + more[a["agent_id"]] % 20 for n, k in enumerate(("queue", "tasks", "checkin", "mail"))}

    pages = {
        "vaCounts": numbers,
        "vaMessages": lambda a: {"waiting": 36},
        "vaWorklist": lambda a: {"groups": []},
        "vaQueue": lambda a: {"events": [], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []},
        "vaTasks": lambda a: [],
        "userNote": lambda a: {"body": f"Note of {first[place(a)]}, {more[a['agent_id']]}", "phone": None, "email": f"{first[place(a)].lower()}@example.test", "updated_at": NOW, "updated_by": "Patrick"},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        asked.append((fn, args.get("agent_id")))
        if fn in down:
            return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn](args) if fn in pages else handle(fn, args)}))

    # Both answers arrive as late as `waits` says, one after the other. Each frame and each change of the page is written down as it stands there.
    WATCH = """
window.waits = [0]; window.frames = [];
const go = window.fetch; let turn = 0;
window.fetch = async (...a) => {
  const late = /"fn":"(vaCounts|userNote)"/.test(a[1]?.body ?? "") ? waits[turn++ % waits.length] : 0;
  const answer = await go(...a);
  if (late) await new Promise((r) => setTimeout(r, late));
  return answer;
};
const take = () => {
  const nav = document.querySelector("nav[aria-label=Sections]");
  const blocks = [...document.querySelectorAll("[data-tour=agent-select]")];
  if (!nav || !blocks.length) return;
  const window_ = document.querySelector("[role=dialog]");
  const now = JSON.stringify({
    names: blocks.map((b) => b.querySelector("select")?.selectedOptions[0].textContent ?? b.querySelector("span").lastChild.textContent),
    about: blocks.map((b) => b.querySelector("button")?.textContent ?? null),
    numbers: ["Today", "Conversations", "Tickets", "Check-in", "Email"].map((n) => Number([...nav.querySelectorAll("button")].find((b) => b.textContent.startsWith(n))?.textContent.match(/\\d+/)?.[0] ?? 0)),
    window: window_ && [window_.querySelector("h2")?.textContent, window_.querySelector("a[href^=mailto]")?.textContent, window_.querySelector("textarea")?.value],
  });
  if (now !== frames.last) frames.push(JSON.parse((frames.last = now)));
};
new MutationObserver(take).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
const each = () => { take(); requestAnimationFrame(each); };
requestAnimationFrame(each);
"""

    def opened(path, **size):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **(size or {"viewport": {"width": 1440, "height": 900}}))
        ctx.add_init_script(f"if (!sessionStorage.getItem('left')) localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        ctx.add_init_script(WATCH)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("[data-tour=agent-select]:visible").wait_for()
        page.wait_for_timeout(800)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    pick = lambda page, i: page.get_by_role("combobox", name="User", exact=True).select_option(three[i]["id"])
    side = lambda page: page.locator("nav[aria-label=Sections]").first
    slow = lambda page, *ms: page.evaluate("(ms) => void (waits = ms)", list(ms))
    last = lambda page: page.evaluate("frames.at(-1)")
    afresh = lambda page: page.evaluate("() => { frames.length = 0; frames.last = null; }")
    calls = lambda: [c for c in asked if c[0] in ("vaCounts", "userNote")]
    has = lambda f, i: [n // 100 for n in f["numbers"][1:]] == [i + 1] * 4
    none = lambda f: f["numbers"][1:] == [0] * 4

    def faults(page):
        """Every moment in which something of one User stood under another's name, or a number went back to an older one."""
        wrong, highest = [], {}
        for f in page.evaluate("frames"):
            who = f["names"][0].split(" ")[0]
            i, w = first.index(who), f["window"]
            fine = all(n.split(" ")[0] == who for n in f["names"]) and all(a in (None, f"About {who}") for a in f["about"]) and (none(f) or has(f, i)) and (f["numbers"][0] == 36 or f["numbers"] == [0] * 5)
            fine = fine and (not w or (w[0] == f"About {who}" and w[1] == f"{who.lower()}@example.test" and w[2].startswith((f"Note of {who},", "Typed"))))
            if not fine or f["numbers"][1] < highest.get(who, 0):
                wrong.append(f)
            highest[who] = max(highest.get(who, 0), f["numbers"][1])
        return wrong

    # One after the other on Today, each for the first time, then back.
    ctx, page = opened("/va")
    slow(page, 500)
    afresh(page)
    pick(page, 1)
    page.wait_for_timeout(200)
    early = last(page)
    page.wait_for_timeout(700)
    check("R80: a User chosen for the first time has no number and no About until the server has answered", none(early) and set(early["about"]) == {None} and has(last(page), 1) and last(page)["about"][0] == "About Naomi", f"{early} {last(page)}")
    more[UID] = 3
    afresh(page)
    count = len(calls())
    pick(page, 0)
    page.wait_for_timeout(200)
    seen = page.evaluate("frames")
    check("R80: a User served before has the last numbers and About with the name, in no frame without them", all(has(f, 0) and f["numbers"][1] == 100 and f["about"][0] == "About Jarvis" for f in seen if f["names"][0] == "Jarvis Lin") and last(page)["names"][0] == "Jarvis Lin", str(seen))
    page.wait_for_timeout(700)
    check("R80: what changed meanwhile is right once the answer is there", last(page)["numbers"][1:] == [103, 123, 143, 163] and not faults(page), str(last(page)))
    check("R80: the server was asked once for the numbers and once for the note, as for a User never seen", calls()[count:] in ([("vaCounts", UID), ("userNote", UID)], [("userNote", UID), ("vaCounts", UID)]), str(calls()[count:]))

    # About opened before the new answer.
    more["user1"] = 5
    pick(page, 1)
    afresh(page)
    page.locator("[data-tour=agent-select]:visible").get_by_role("button", name="About Naomi").click()
    page.wait_for_timeout(150)
    early = last(page)["window"]
    page.wait_for_timeout(1300)
    check("R80: About opened at once holds the text read before, and then the new one", early == ["About Naomi", "naomi@example.test", "Note of Naomi, 0"] and last(page)["window"][2] == "Note of Naomi, 5" and not faults(page), f"{early} {last(page)['window']}")
    page.keyboard.press("Escape")
    page.get_by_role("dialog").wait_for(state="hidden")

    # No answer at all: what was read before is still there, and is asked for again.
    down.update(("vaCounts", "userNote"))
    pick(page, 0)
    page.wait_for_timeout(800)
    page.locator("[data-tour=agent-select]:visible").get_by_role("button", name="About Jarvis").click()
    page.wait_for_timeout(800)
    check("R80: when an answer fails the last ones of that User stay", has(last(page), 0) and last(page)["window"][2].startswith("Note of Jarvis,"), str(last(page)))
    down.clear()
    page.keyboard.press("Escape")
    page.get_by_role("dialog").wait_for(state="hidden")

    # Fast, with answers that overtake each other.
    script = [0, 1, 2, 0, 2, 1, 0, 1, 0, 2, 1, 2, 0, 1, 2, 1, 0, 2, 0, 1]
    pauses = [40, 200, 90, 20, 350, 60, 120, 30, 500, 80]
    for where, size in (("Today", {}), ("Tickets", {}), ("Tickets on a phone", {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True})):
        ctx.close()
        for k in more:
            more[k] = 0
        ctx, page = opened("/va" if where == "Today" else "/va?view=tasks", **size)
        slow(page, 800, 50, 420, 130, 640, 90, 300, 700, 60, 510, 220)
        moves["on"] = True
        count = len(calls())
        for n, i in enumerate(script[1:]):
            pick(page, i)
            page.wait_for_timeout(pauses[n % len(pauses)])
        page.wait_for_timeout(1500)
        moves["on"] = False
        went, bad = calls()[count:], faults(page)
        moments = len(page.evaluate("frames"))
        check(f"R80: {where}: fast from one User to another with slow answers, never a number or About of one under another's name", moments > 20 and not bad, f"{moments} {bad[:3]}")
        end = last(page)
        check(f"R80: {where}: the last one chosen ends with the last numbers", end["names"][0] == "Naomi Castellanos" and end["numbers"][1] == 200 + more["user1"] % 20, f"{end} {more}")
        # Beside a section the header holds a second About, which asks for itself.
        tally = [sum(c[0] == fn for c in went) for fn in ("vaCounts", "userNote")]
        check(f"R80: {where}: the server is asked once for the numbers and as often for the note as before", tally == [19, 19 if where == "Today" else 38], str(tally))
    ctx.close()

    # Another section of the same User.
    for k in more:
        more[k] = 0
    ctx, page = opened("/va?view=tasks")
    pick(page, 1)
    page.wait_for_timeout(500)
    pick(page, 0)
    page.wait_for_timeout(500)
    slow(page, 400)
    side(page).get_by_role("button", name="Today").click()
    page.wait_for_timeout(700)
    afresh(page)
    side(page).get_by_role("button", name="Tickets").click()
    page.wait_for_timeout(700)
    check("R80: from one section to another numbers and About stand still", all(has(f, 0) and set(f["about"]) == {"About Jarvis"} for f in page.evaluate("frames")), str(page.evaluate("frames"))[:600])

    # Taken away while the console is open, with About open. The next User is served.
    seen_gone = "window.dispatchEvent(new Event('notique:user-refused'))"
    page.locator("[data-tour=agent-select]:visible").get_by_role("button", name="About Jarvis").click()
    page.get_by_role("dialog").get_by_role("textbox").fill("Typed about Jarvis")
    afresh(page)
    ME.update(agents=three[1:])
    page.evaluate(seen_gone)
    page.wait_for_timeout(1500)
    after = last(page)
    notice = page.get_by_text("You no longer work with Jarvis. Everything you saved is still there.")
    check("R80: a User who is taken away gives way to the next one, with that one's numbers and About", notice.is_visible() and after["names"][0] == "Naomi Castellanos" and has(after, 1) and after["about"][0] == "About Naomi" and not faults(page), f"{after} {faults(page)[:2]}")
    check("R80: and the window about the first does not go on as one about the next", page.get_by_role("dialog").count() == 0, str(after["window"]))
    # Given back: nothing was kept.
    ME.update(agents=three)
    page.evaluate(seen_gone)
    page.wait_for_timeout(600)
    afresh(page)
    pick(page, 0)
    page.wait_for_timeout(200)
    early = last(page)
    page.wait_for_timeout(700)
    check("R80: nothing was kept of a User who was taken away", early["names"][0] == "Jarvis Lin" and none(early) and set(early["about"]) == {None} and has(last(page), 0), f"{early} {last(page)}")
    # Taken away while a client of that User is open: that page stands as it was until the VA leaves it.
    page.goto(f"{BASE}/va?view=project&id={PID}&agent={UID}")
    page.wait_for_timeout(1200)
    ME.update(agents=three[1:])
    page.evaluate(seen_gone)
    page.wait_for_timeout(700)
    stays = last(page)
    side(page).get_by_role("button", name="Tickets").click()
    page.wait_for_timeout(1200)
    check("R80: with a client open the numbers stay with the User who was taken away, and go when the VA leaves", notice.is_visible() and stays["names"][0] == "Jarvis Lin" and has(stays, 0) and last(page)["names"][0] == "Naomi Castellanos" and has(last(page), 1) and not faults(page), f"{stays} {last(page)}")
    ME.update(agents=three)

    # A reload and a sign out forget everything, and nothing was put away in the browser.
    page.goto(f"{BASE}/va")
    page.wait_for_timeout(800)
    pick(page, 1)
    page.wait_for_timeout(500)
    held = page.evaluate("JSON.stringify([{ ...localStorage }, { ...sessionStorage }])")
    check("R80: neither numbers nor note are put away in the browser", "Note of" not in held and '"queue' not in held and "tasks" not in held, held[-600:])
    page.reload()
    page.locator("[data-tour=agent-select]:visible").wait_for()
    page.wait_for_timeout(800)
    slow(page, 500)
    pick(page, 0)
    page.wait_for_timeout(200)
    check("R80: after a reload a User is there for the first time again", none(last(page)) and last(page)["about"][0] is None, str(last(page)))
    page.wait_for_timeout(700)
    pick(page, 1)
    page.wait_for_timeout(700)
    page.route("**/auth/v1/token**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*"}, body=json.dumps(session)))
    page.evaluate("sessionStorage.setItem('left', '1'); window.same = true")
    page.locator("header").get_by_role("button").last.click()
    page.get_by_text("Sign out", exact=True).click()
    page.wait_for_url("**/login**")
    page.locator("input[type=email]").fill("va@example.test")
    page.locator("input[type=password]").fill("made-up-words")
    page.evaluate("waits = [1500]")
    page.locator("main button", has_text="Sign in").click()
    page.wait_for_url("**/va**")
    page.locator("[data-tour=agent-select]:visible").wait_for()
    page.wait_for_timeout(300)
    early = last(page)
    page.wait_for_timeout(300)
    pick(page, 0)
    page.wait_for_timeout(200)
    check("R80: after a sign out nothing is kept, in the same tab without a reload", page.evaluate("window.same") is True and none(early) and none(last(page)) and set(early["about"] + last(page)["about"]) == {None}, f"{early} {last(page)}")
    ctx.close()

    # A VA with one User, and an admin.
    ME.update(agents=three[1:2])
    ctx, page = opened("/va?view=tasks")
    end = last(page)
    check("R80: with one User the numbers and About are there as before", end["names"] == ["Naomi Castellanos"] * 2 and has(end, 1) and set(end["about"]) == {"About Naomi"} and page.get_by_role("combobox", name="User", exact=True).count() == 0 and not faults(page), str(end))
    ctx.close()
    ME.update(agents=three)
    ME["profile"]["role"] = "admin"
    ctx, page = opened("/va")
    pick(page, 2)
    page.wait_for_timeout(500)
    slow(page, 500)
    afresh(page)
    pick(page, 0)
    page.wait_for_timeout(200)
    check("R80: an admin has them at once too, and the number beside Today is no part of it", all(has(f, 0) for f in page.evaluate("frames") if f["names"][0] == "Jarvis Lin") and not faults(page) and last(page)["numbers"][0] == 36, str(page.evaluate("frames"))[:600])
    ctx.close()
    check("No script errors while the VA goes from User to User", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def one_clock(browser, session):
    """R106 to R118: Undo stands under the hand, and the call behind it goes once. Then Try again, the focus, the field of a message, the category of a ticket, the account menu, and what a dialog leaves behind."""
    before = copy.deepcopy(ME)
    errors, seats = [], []

    class Seat:
        """One page with a state of its own, so several clocks can run at one time."""

        def __init__(self, path, pages=None, va=False, wait="header", **more):
            self.pages, self.calls, self.late, self.down = dict(pages or {}), [], {}, set()
            self.state = fresh_state()
            self.state["tasks"][0]["maybe_dropped"] = "Dana called"
            self.me = copy.deepcopy(before)
            self.me.pop("assistant_phone", None)
            if va:
                self.me.update(profile=dict(self.me["profile"], name="Patrick Reyes", role="va", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None, mail=True)
            self.ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1280, "height": 900}, **more})
            self.ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
            self.page = self.ctx.new_page()
            self.page.clock.set_fixed_time(NOW)
            self.page.on("pageerror", lambda e: errors.append(str(e)))
            self.page.route("**/api/rpc", self.answer)
            self.page.route("**://*.supabase.co/**", lambda r: r.abort())
            self.page.goto(f"{BASE}{path}")
            self.page.locator(wait).first.wait_for()
            self.page.wait_for_timeout(500)
            while self.page.locator("button:text-is('Got it'), button:text-is('Skip'), button:text-is('Skip tour')").count():
                self.page.locator("button:text-is('Got it'), button:text-is('Skip'), button:text-is('Skip tour')").first.click()
                self.page.wait_for_timeout(300)
            seats.append(self)

        def answer(self, route):
            global S, ME
            body = json.loads(route.request.post_data or "{}")
            fn, args = body.get("fn"), body.get("args") or {}
            self.calls.append((fn, args))

            def send(how=None):
                global S, ME
                if how == "down" or fn in self.down:
                    return route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "Something went wrong. Try again in a moment."}))
                kept = S, ME
                S, ME = self.state, self.me
                try:
                    data = self.pages[fn](args) if fn in self.pages else handle(fn, args)
                finally:
                    S, ME = kept
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

            if fn in self.late:
                return self.late[fn].append(send)
            send()

        def sent(self, fn):
            return [a for f, a in self.calls if f == fn]

        def press(self, spot, move=True):
            """A press of the mouse. The mouse then lies where it pressed."""
            spot.scroll_into_view_if_needed()
            self.page.wait_for_timeout(100)
            box = spot.bounding_box()
            if move:
                self.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=3)
            self.page.mouse.down()
            self.page.mouse.up()

        def onto(self, spot):
            """The mouse comes onto the line and lies there."""
            self.page.wait_for_timeout(500)
            box = spot.bounding_box()
            self.page.mouse.move(box["x"] + 20, box["y"] + box["height"] / 2, steps=4)

        away = lambda self: self.page.mouse.move(3, 3, steps=3)
        line = lambda self, words: self.page.locator("[role=status]:visible", has_text=words)
        on = lambda self: self.page.evaluate("(() => { const e = document.activeElement; return e.ariaLabel || e.innerText?.trim().slice(0, 40) || e.tagName; })()")
        # The focus is on a line with Undo, and not on its button.
        at_line = lambda self: self.page.evaluate("document.activeElement.matches('[data-undo-line]')")

        def forward(self):
            """The browser's Forward, and the time for the steps that may follow it."""
            self.page.evaluate("void setTimeout(() => history.forward(), 0)")
            self.page.wait_for_timeout(900)

    def until(ok, ms=9000):
        """Waits until something is so, and says whether it came."""
        end = time.monotonic() + ms / 1000
        while time.monotonic() < end:
            if ok():
                return True
            seats[-1].page.wait_for_timeout(50)
        return bool(ok())

    def tap(spot):
        if spot.count():
            spot.first.click()

    talk = lambda i, title, status="failed": dict(event(f"e{i}", title, status), project_name="Dana Whitfield", error="The file could not be read." if status == "failed" else None, escalation_note=None, no_retry=False, fact_count=0, resolved_count=0)
    queue = {"vaCounts": lambda a: {"queue": 0, "tasks": 0, "checkin": 0, "mail": 0}, "vaMessages": lambda a: {"waiting": 0}, "userNote": lambda a: None, "deleteEvent": lambda a: {"ok": True},
             "vaQueue": lambda a: {"events": [], "processing": [talk(1, "Note about a roof"), talk(2, "Call about a fence")], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []}}
    at_queue = lambda: Seat(f"/va?view=queue&agent={UID}", queue, va=True, wait="text=Note about a roof")
    delete = lambda s: s.page.get_by_role("button", name="Delete Note about a roof")
    undo = lambda s, words: s.line(words).get_by_role("button", name="Undo")
    ROOF = "Note about a roof"

    # The clocks start one after the other and run at one time. What only lies there or has gone does not hold. A hand on the line does.
    lies = at_queue()
    lies.press(delete(lies))
    typed = at_queue()
    typed.press(delete(typed))
    typed.away()
    typed.page.keyboard.press("j")
    hand = at_queue()
    hand.press(delete(hand))
    hand.onto(hand.line(ROOF))
    keys = at_queue()
    keys.page.locator("h1").first.wait_for()
    keys.page.keyboard.press("Tab")
    delete(keys).focus()
    keys.page.keyboard.press("Enter")
    keys_line = until(keys.at_line, 2000)
    # The key pressed twice, and then Tab goes to Undo.
    keys.page.keyboard.press("Enter")
    keys.page.wait_for_timeout(300)
    keys_line = keys_line and keys.at_line()
    keys.page.keyboard.press("Tab")
    left = at_queue()
    left.press(delete(left))
    left.line(ROOF).wait_for()
    left.page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide'))")
    left_at_once = until(lambda: left.sent("deleteEvent"), 1000)
    late = at_queue()
    late.press(delete(late))
    began = time.monotonic()
    # The mouse is brought to Undo now and let go of by the window, so later only the press can hold the line.
    undo(late, ROOF).wait_for()
    late.page.wait_for_timeout(500)
    box = undo(late, ROOF).bounding_box()
    late.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    late.page.evaluate("window.dispatchEvent(new Event('blur'))")

    home = Seat("/agent", wait="button:has-text('Still need it')")
    home.press(home.page.locator("button:has-text('Still need it')"))
    home.onto(home.line("Still with VA1."))
    still = Seat("/agent", wait="button:has-text('Still need it')")
    still.late["keepTask"] = []
    still.press(still.page.locator("button:has-text('Still need it')"))
    began_still = time.monotonic()

    # A press that begins in the last moment.
    until(lambda: time.monotonic() - began >= 7.4, 8000)
    late.page.mouse.down()
    late.page.wait_for_timeout(1300)
    late.page.mouse.up()
    check("R108: a press on Undo that begins in the last moment wins, and nothing is sent", until(lambda: delete(late).is_visible(), 2000) and late.sent("deleteEvent") == [], str(late.sent("deleteEvent")))

    check("R108: a mouse that only lies where it pressed holds nothing: the delete goes once, when its line goes", until(lambda: not lies.line(ROOF).count() and len(lies.sent("deleteEvent")) == 1), str(lies.sent("deleteEvent")))
    check("R108: with the mouse away a letter holds nothing either", until(lambda: not typed.line(ROOF).count() and len(typed.sent("deleteEvent")) == 1), str(typed.sent("deleteEvent")))
    check("R109: Still need it goes once, when its line goes", until(lambda: len(still.sent("keepTask")) == 1 and not still.line("Still with VA1.").count()) and time.monotonic() - began_still > 7.5, str(still.sent("keepTask")))
    still.page.wait_for_timeout(1200)
    gone = still.page.locator("button:has-text('Still need it')").count()
    for send in still.late.pop("keepTask"):
        send()
    still.page.wait_for_timeout(500)
    check("R109: and the question does not come back while its answer is on the way", gone == 0 and still.page.locator("button:has-text('Still need it')").count() == 0, str(gone))
    check("R108: leaving the page sends the delete at once, and never a second time", left_at_once and len(left.sent("deleteEvent")) == 1, f"{left_at_once} {left.sent('deleteEvent')}")

    # All of these have stood longer than eight seconds by now.
    hand.page.wait_for_timeout(max(0, int(9500 - (time.monotonic() - began_still) * 1000)))
    check("R108: the delete waits for as long as the mouse is on its line", hand.line(ROOF).is_visible() and hand.sent("deleteEvent") == [], str(hand.sent("deleteEvent")))
    check("R108: and for as long as the keyboard is on Undo, one Tab after the delete", keys.line(ROOF).is_visible() and keys.on() == "Undo" and keys.sent("deleteEvent") == [], f"{keys.on()} {keys.sent('deleteEvent')}")
    check("R109: so does Still need it", home.line("Still with VA1.").is_visible() and home.sent("keepTask") == [], str(home.sent("keepTask")))
    tap(undo(home, "Still with VA1."))
    check("R112: after the delete by key the focus is on the line, so a second Enter does not take it back", keys_line, str(keys_line))
    if keys.on() == "Undo":
        keys.page.keyboard.press("Enter")
    came = until(lambda: home.page.locator("button:has-text('Still need it')").count() and delete(keys).count(), 2000)
    # In another window nobody is at the line, also when the mouse still moves over it.
    hand.page.evaluate("Object.defineProperty(document, 'hasFocus', { value: () => false }); window.dispatchEvent(new Event('blur'))")
    box = hand.line(ROOF).bounding_box() if hand.line(ROOF).count() else {"y": 0}
    hand.page.mouse.move(700, box["y"] + 10)
    hand.page.mouse.move(701, box["y"] + 10)
    check("R108: with the VA in another window the delete goes, once", until(lambda: len(hand.sent("deleteEvent")) == 1 and not hand.line(ROOF).count()), str(hand.sent("deleteEvent")))
    check("R108: after Undo nothing was sent, not by the keyboard and not by the User", came and (keys.sent("deleteEvent"), home.sent("keepTask"), late.sent("deleteEvent")) == ([], [], []), f"{keys.sent('deleteEvent')} {home.sent('keepTask')} {late.sent('deleteEvent')}")
    for s in seats:
        s.ctx.close()
    seats.clear()

    # Answers the server has already, a removed contact, a removed file, a sender and the message at the foot of the page.
    contacts = [{"id": "k1", "project_id": PID, "kind": "email", "value": "dana@example.test", "person": None}, {"id": "k2", "project_id": PID, "kind": "email", "value": "ray@example.test", "person": "Ray"}]

    def remove_contact(a):
        contacts_left[:] = [c for c in contacts_left if c["id"] != a["contact_id"]]
        return contacts_left

    contacts_left = list(contacts)
    file = {"id": "f1", "project_id": PID, "event_id": None, "task_id": None, "kind": "project", "status": "delivered", "name": "Survey.pdf", "path": "x/survey.pdf", "url": None, "size": 900, "mime": "application/pdf", "note": None, "uploaded_role": "agent", "uploaded_by_name": "Jarvis Lin", "created_at": NOW}
    own = {"getProject": lambda a: dict(handle("getProject", a), contacts=contacts_left, files=[file]), "removeClientContact": remove_contact, "deleteFile": lambda a: {"ok": True}, "sendTaskMessage": lambda a: {}}
    at_client = lambda more="", **k: Seat(f"/agent?project={PID}{more}", own, wait="h1:has-text('Dana Whitfield')", **k)
    PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}

    card = at_client()
    card.page.get_by_role("button", name="Edit client").click()
    card.press(card.page.get_by_role("button", name="Remove dana@example.test"))
    card.onto(card.line("Removed dana@example.test."))
    began = time.monotonic()
    quick = at_client()
    quick.page.get_by_role("button", name="Edit client").click()
    quick.press(quick.page.get_by_role("button", name="Remove dana@example.test"))
    quick.away()

    # A tap, and the finger is gone.
    files = at_client(**PHONE)
    files.page.locator("[role=tab]:has-text('Files')").tap()
    files.page.get_by_role("button", name="Remove", exact=True).tap()

    # Undo by mouse gives the focus back to the button, and the mouse presses that one again: no key is in it.
    mouse = Seat(f"/agent?project={PID}", dict(own, answerFact=lambda a: {"ok": True}), wait="h1:has-text('Dana Whitfield')")
    box = mouse.page.locator("textarea[aria-label^='Your answer: Would Dana']")
    box.fill("Only in Irvine.")
    box.press("Tab")
    mouse.page.keyboard.press("Enter")
    undo(mouse, "Sent to VA1.").click()
    box.wait_for()
    until(lambda: mouse.on() == "Send answer", 1500)
    mouse.press(mouse.page.locator("button:has-text('Send answer')"))
    mouse.line("Sent to VA1.").wait_for()

    yes = at_client()
    yes.page.keyboard.press("Tab")
    yes.page.locator("button:text-is('That is right')").focus()
    yes.page.keyboard.press("Enter")
    until(yes.at_line, 2000)
    yes.page.keyboard.press("Tab")
    at_undo = yes.on()

    # Two contacts removed by key, one right after the other.
    two_left = list(contacts)
    second = Seat(f"/agent?project={PID}", dict(own, getProject=lambda a: dict(handle("getProject", a), contacts=two_left), removeClientContact=lambda a: two_left.__setitem__(slice(None), [c for c in two_left if c["id"] != a["contact_id"]]) or two_left), wait="h1:has-text('Dana Whitfield')")
    second.page.get_by_role("button", name="Edit client").click()
    second.page.wait_for_timeout(300)
    second.page.keyboard.press("Tab")
    lines = []
    for who in ("dana@example.test", "ray@example.test"):
        second.page.get_by_role("button", name=f"Remove {who}").focus()
        second.page.keyboard.press("Enter")
        until(lambda: second.line(f"Removed {who}.").count() and second.on().startswith("Removed"), 1500)
        lines.append(second.on().split("\n")[0])
    second.page.keyboard.press("Tab")
    second.page.keyboard.press("Enter")
    ray_back = until(lambda: second.page.get_by_role("button", name="Remove ray@example.test").count() == 1, 1500) and second.line("Removed dana@example.test.").count() == 1

    fixed = at_client()
    fixed.page.click("button[aria-label^='Change: Jarvis will send Dana']")
    fixed.page.fill("[aria-label='Correct this note']", "Jarvis will send Dana the Tustin list on Thursday, December 17.")
    fixed.press(fixed.page.locator("main button:text-is('Save')"))
    fixed.onto(fixed.line("Corrected by you."))

    # Two notes answered five seconds apart: the second has its own eight seconds.
    pages_two = dict(own, answerFact=lambda a: {"ok": True})
    two = Seat(f"/agent?project={PID}", pages_two, wait="h1:has-text('Dana Whitfield')")
    while two.page.locator("section h3 button[aria-expanded=false]").count():
        two.page.locator("section h3 button[aria-expanded=false]").first.click()
    two.page.wait_for_timeout(500)

    def not_right(words, new):
        note = two.page.locator("[id^='note-']", has_text=words)
        note.locator("button[aria-expanded=false]").click()
        note.locator("button:text-is('Not right')").click()
        two.page.fill("[id^='note-'] textarea", new)
        two.press(two.page.locator("[id^='note-'] button:text-is('Save')"))
        note.locator("[role=status]", has_text="Sent to VA1.").wait_for()
        two.away()
        return note.locator("[role=status]", has_text="Sent to VA1.")

    one = not_right("The home needs three bedrooms.", "The home needs four bedrooms.")
    two.page.wait_for_timeout(3000)
    other = not_right("Dana ruled out 55 Alder Court", "Dana liked 55 Alder Court.")
    said_other = time.monotonic()
    two.onto(other)
    two.page.wait_for_timeout(max(0, int(9000 - (time.monotonic() - said_other) * 1000)))
    stood = other.count()
    two.away()
    check("R110: in Deal status the line of one note leaves alone what was said about the next, which stays under the mouse and goes after it", stood == 1 and not one.count() and until(lambda: not other.count()), str(stood))

    files.page.wait_for_timeout(max(0, int(9500 - (time.monotonic() - began) * 1000)))
    check("R109: a removed address waits while the mouse is on its line", card.line("Removed dana@example.test.").count() == 1 and card.sent("removeClientContact") == [], str(card.sent("removeClientContact")))
    check("R107: answered with the mouse the line goes by itself, also when a key was used before", until(lambda: not mouse.line("Sent to VA1.").count()), mouse.on())
    check("R109: with the mouse away it goes once, when its line goes", quick.sent("removeClientContact") == [{"project_id": PID, "contact_id": "k1"}] and quick.line("Removed dana@example.test.").count() == 0, str(quick.sent("removeClientContact")))
    check("R108: a file removed with a finger goes once, when its line goes", until(lambda: files.sent("deleteFile") == [{"file_id": "f1"}] and files.line("Removed Survey.pdf.").count() == 0), str(files.sent("deleteFile")))
    check("R107: with the keyboard on Undo the line stays", at_undo == "Undo" and yes.line("Added.").count() == 1 and yes.on() == "Undo", f"{at_undo} {yes.on()}")
    if yes.on() == "Undo":
        yes.page.keyboard.press("Enter")
    check("R109: of two contacts removed by key the focus is on the line of the last one, and its Undo brings that one back", lines == ["Removed dana@example.test.", "Removed ray@example.test."] and ray_back, f"{lines} {ray_back}")
    check("R109: nobody holds the line of the first one, which goes by itself", until(lambda: [a["contact_id"] for a in second.sent("removeClientContact")] == ["k1"]), str(second.sent("removeClientContact")))
    check("R112: after Undo by key the focus is back in the row, on its answer", until(lambda: yes.on() == "That is right", 2000), yes.on())
    tap(undo(card, "Removed dana@example.test."))
    fixed.page.wait_for_timeout(300)
    check("R110: Undo of a correction stays while the mouse is on its line", undo(fixed, "Corrected by you.").count() == 1)
    fixed.away()
    check("R110: and goes once the mouse has left, and nothing more is sent", until(lambda: not undo(fixed, "Corrected by you.").count()) and len(fixed.sent("correctFact")) == 1, str(fixed.sent("correctFact")))
    card.page.wait_for_timeout(500)
    card.page.keyboard.press("Escape")
    card.page.wait_for_timeout(500)
    check("R109: an address put back is never removed", card.sent("removeClientContact") == [], str(card.sent("removeClientContact")))
    check("R107: the answer that was taken back was sent once each way", [a["answer"] for a in yes.sent("answerFact")] == ["yes", "undo"], str(yes.sent("answerFact")))
    for s in seats:
        s.ctx.close()
    seats.clear()

    # The page where the assistant checks the notes.
    ai = lambda i, sure, **more: dict(fact(i, "needs", "Must have", None, f"The home needs {('two', 'three', 'four', 'five')[i - 1]} bedrooms.", True), confidence=sure, evidence=[{"idx": 1, "quote": f"The home needs {('two', 'three', 'four', 'five')[i - 1]} bedrooms.", "line_id": "line1", "speaker": "Dana", "start_ms": None}]) | more

    def at_notes(notes, **more):
        rows = copy.deepcopy(notes)

        def verdict(a):
            f = next(r for r in rows if r["id"] == a["fact_id"])
            f.update(verdict=a.get("verdict", f["verdict"]))
            return dict(f)

        pages = {"vaCounts": queue["vaCounts"], "vaMessages": queue["vaMessages"], "userNote": queue["userNote"], "setVerdict": verdict, "deleteFact": lambda a: {"ok": True},
                 "getEvent": lambda a: {"event": dict(event(EV2, "Call with Dana", "in_review"), source="transcript_upload"), "project": PROJECT, "facts": rows, "audioUrl": None, "position": {"index": 1, "total": 1}, "verify_by": None, "canReopen": False, "openItems": [], "ticketed": [], "escalated_by": None, "lead_answer": None, "handed_over": [],
                                        "lines": [{"id": f"line{i}", "event_id": EV2, "idx": i, "start_ms": None, "speaker": "Dana", "text": f"The home needs {n} bedrooms."} for i, n in enumerate(("two", "three", "four", "five"), 1)]}}
        return Seat(f"/va?view=event&agent={UID}&id={EV2}", pages, va=True, wait="[id^='fact-']", **more)

    verdicts = lambda s: s.sent("setVerdict")
    bulk = at_notes([ai(1, 0.97), ai(2, 0.97), ai(3, 0.5)])
    bulk.press(bulk.page.locator("button:text-is('Approve 2 clear notes')"))
    bulk.page.clock.set_fixed_time("2026-12-14T17:10:40+00:00")
    bulk.press(bulk.page.locator("[data-modal] button:text-is('Approve 2 notes')"))
    bulk.onto(bulk.line("2 notes approved"))
    began_bulk = time.monotonic()
    for key in ("Enter", "Space"):
        bulk.page.keyboard.press(key)
        bulk.page.wait_for_timeout(200)
    check("R112: after a bulk approval by mouse neither Enter nor Space takes it back", [a.get("verdict") for a in verdicts(bulk)] == ["approved"] * 2 and undo(bulk, "2 notes approved").count() == 1, str([a.get("verdict") for a in verdicts(bulk)]))
    # Nobody pressed anything here. When the line goes, the focus is on no button either: the next one is Submit.
    done = at_notes([ai(1, 0.97), ai(2, 0.97)])
    done.press(done.page.locator("button:text-is('Approve 2 clear notes')"))
    done.page.clock.set_fixed_time("2026-12-14T17:10:40+00:00")
    done.press(done.page.locator("[data-modal] button:text-is('Approve 2 notes')"))
    done.line("2 notes approved").wait_for()
    done.away()
    removed = at_notes([ai(1, None, origin="va", verdict="approved"), ai(2, 0.5)])
    removed.press(removed.page.locator("[id^='fact-'] button:text-is('Remove')"))
    removed.page.wait_for_timeout(300)
    removed.page.keyboard.press("Enter")
    removed.page.wait_for_timeout(300)
    check("R112: after Remove by mouse the next Enter does not bring the note back", removed.line("Removed").count() == 1 and verdicts(removed) == [], f"{removed.line('Removed').count()} {removed.on()}")
    accept = at_notes([ai(1, 0.8), ai(2, 0.8)])
    accept.press(accept.page.locator("[id^='fact-'] button:has-text('Approve')").first)
    accept.page.wait_for_timeout(400)
    accept.page.keyboard.press("Enter")
    accept.page.wait_for_timeout(300)
    check("R112: after Approve by mouse the next Enter decides nothing", len(verdicts(accept)) == 1, str(verdicts(accept)))

    # The senders keep their own way: the keyboard goes on to the next one.
    mailbox = {"status": "on", "last_sync_at": NOW, "syncing": False, "last_error": None, "last_result": None, "check_again_at": None}
    people = [{"email": f"{n}@example.test", "name": n.title(), "message_count": 2, "last_sent_at": NOW, "suggested_project_id": None} for n in ("ray", "mia", "tom")]
    senders = Seat(f"/va?view=sources&agent={UID}", dict(queue, mailStatus=lambda a: {"available": True, "mailbox": mailbox, "senders": people, "projects_with_email": 1}, checkMail=lambda a: {"available": True, "mailbox": mailbox.update(check_again_at="2026-12-14T17:20:00+00:00") or mailbox, "senders": people, "projects_with_email": 1}, resolveMailSender=lambda a: {"available": True, "mailbox": mailbox, "senders": people[1:], "projects_with_email": 1}), va=True, wait="text=Who are these senders?")
    senders.page.keyboard.press("Tab")
    senders.page.locator("button:text-is('Not a client')").first.focus()
    senders.page.keyboard.press("Enter")
    check("R112: a sender answered by key hands the keyboard to the next one", until(lambda: senders.on() == "Client for Mia", 2000), senders.on())
    now = senders.page.locator("button:text-is('Check now')")
    now.focus()
    senders.page.keyboard.press("Enter")
    until(lambda: now.is_disabled(), 2000)
    senders.page.keyboard.press("Enter")
    senders.page.wait_for_timeout(300)
    check("R112: a button that is switched off by its own press can still hold the keyboard, and a second press does nothing", senders.on() == "Check now" and now.evaluate("(e) => !e.disabled && e.ariaDisabled === 'true'") and len(senders.sent("checkMail")) == 1, senders.on())

    # Try again: slow, then failed, then fine.
    again = Seat("/agent", {}, wait="[data-tour='project-list']")
    again.down.add("listProjects")
    again.page.goto(f"{BASE}/agent")
    retry = again.page.get_by_role("button", name="Try again")
    retry.wait_for()
    look = retry.evaluate("(e) => { const [c, box] = [getComputedStyle(e), getComputedStyle(e.closest('[role=alert]'))]; return [c.textDecorationLine, c.fontSize === box.fontSize, c.lineHeight === box.lineHeight, c.color === box.color, c.fontWeight]; }")
    again.late["listProjects"] = held = []
    again.page.keyboard.press("Tab")
    retry.focus()
    again.page.evaluate("""() => { const b = document.activeElement; window.seen = []; const t = performance.now(); b.addEventListener('click', () => { const at = performance.now(); (function look() { window.seen.push([performance.now() - at, !!b.querySelector('.animate-spin')]); if (performance.now() - at < 900) requestAnimationFrame(look); })(); }); }""")
    again.page.keyboard.press("Enter")
    again.page.keyboard.press("Enter")
    again.page.wait_for_timeout(1100)
    seen = again.page.evaluate("window.seen")
    first_sign = next((at for at, busy in seen if busy), None)
    check("R113: Try again shows that it works, not before a slow answer is slow, and asks once", first_sign is not None and first_sign >= 250 and seen[-1][1] and len(held) == 1, f"{first_sign} {len(held)}")
    for send in held:
        send("down")
    check("R113: after another failure it can be pressed again and still has the keyboard", until(lambda: again.page.locator("[aria-busy=true]").count() == 0 and again.on() == "Try again", 2000), again.on())
    # One that fails at once shows it too.
    again.late.clear()
    again.page.evaluate("window.seen = []")
    again.page.keyboard.press("Enter")
    again.page.wait_for_timeout(1100)
    check("R113: a try that fails at once is seen as a try", any(busy for _, busy in again.page.evaluate("window.seen")))
    again.down.clear()
    again.page.keyboard.press("Enter")
    check("R113: and a try that works shows the list", until(lambda: again.page.locator("[data-tour='project-list']").count() == 1, 3000))
    check("R113: Try again looks as before", look == ["underline", True, True, True, "500"], str(look))

    # The message at the foot of the page, for the keyboard.
    toast = Seat(f"/agent?project={PID}&tab=requests", dict(own), wait="button:text-is('New request')")
    toast.late["createTask"] = held = []
    toast.page.keyboard.press("Tab")
    toast.page.locator("button:text-is('New request')").first.focus()
    toast.page.keyboard.press("Enter")
    toast.page.locator("[data-modal] textarea").first.fill("Find a roofer")
    toast.page.locator("[data-modal] button:has-text('Send to VA1')").click()
    toast.page.wait_for_timeout(300)
    toast.page.locator("[data-modal] button[aria-label='Close']").click()
    toast.page.wait_for_selector("[data-modal]", state="detached")
    held.pop()("down")
    message = toast.page.locator(".toast", has_text="Not sent: \"Find a roofer\"")
    message.wait_for()
    toast.page.keyboard.press("Tab")
    toast.page.locator("button:text-is('New request')").first.focus()
    message.get_by_role("button", name="Try again").focus()
    began_toast = time.monotonic()

    # A list that opens hands the keyboard on.
    many = Seat("/agent", {"listProjects": lambda a: [dict(PROJECT, id=f"c{i}", client_name=f"Client {i:02d}", event_count=1, pending_events=0, open_tasks=0, waiting=[], with_assistant=[], failed_events=0, to_confirm=0, last_activity=NOW, coming=[], finished=[]) for i in range(20)]}, wait="[data-tour='project-list']")
    many.page.keyboard.press("Tab")
    more = many.page.locator("button:has-text('Show all 20')")
    rows = many.page.locator("[data-tour='project-list'] li").count()
    more.focus()
    many.page.keyboard.press("Enter")
    many.page.wait_for_timeout(500)
    at = many.page.evaluate("[...document.querySelectorAll(\"[data-tour='project-list'] li\")].findIndex((e) => e.contains(document.activeElement))")
    check("R112: Show all hands the keyboard to the first row that is new", at == rows, f"{at} of {rows}")

    # The User's messages on a phone.
    REQUEST = "t0000001-0000-4000-8000-000000000001"
    said = lambda a: {"id": a.get("id"), "task_id": a["task_id"], "sender_id": UID, "sender_role": "agent", "body": a["body"], "created_at": NOW}
    write = Seat(f"/agent?project={PID}&request={REQUEST}", dict(own, sendTaskMessage=said), wait="[data-modal] textarea", **PHONE)
    field = write.page.locator("[data-modal] textarea").last
    in_field = lambda s: s.page.evaluate("document.activeElement.tagName") == "TEXTAREA"
    send_button = write.page.locator("[data-modal] button:text-is('Send')")
    field.tap()
    field.fill("Any news?")
    write.page.evaluate("window.left = 0; document.activeElement.addEventListener('blur', () => window.left++)")
    send_button.tap()
    write.page.wait_for_timeout(400)
    check("R114: a tap on Send leaves the User in the field, which never lost the focus", in_field(write) and write.page.evaluate("window.left") == 0 and len(write.sent("sendTaskMessage")) == 1, f"{write.on()} {write.page.evaluate('window.left')}")
    write.page.keyboard.type("Thanks")
    write.page.keyboard.press("Tab")
    write.page.wait_for_timeout(100)
    at_send = write.on()
    if at_send == "Send":
        write.page.keyboard.press("Enter")
    write.page.wait_for_timeout(400)
    check("R114: sent with a key on the button, the next words go into the field", at_send == "Send" and in_field(write) and len(write.sent("sendTaskMessage")) == 2, f"{at_send} {write.on()}")
    field.fill("One more thing")
    write.page.evaluate("document.activeElement.blur()")
    send_button.tap()
    write.page.wait_for_timeout(400)
    check("R114: a User who was not in the field gets no keyboard by Send", not in_field(write) and len(write.sent("sendTaskMessage")) == 3, write.on())

    # The category of a ticket.
    mine = dict(task(2, "in_progress", "in_app", "Find a roofer"), promised=None, day_kind=None, corrected=None, new_message=None, changed_since=[], agent_name="Jarvis Lin", eta_older=False, maybe_dropped=None)

    def category(a):
        mine.update({k: v for k, v in a.items() if k == "category"})
        return dict(mine)

    ticket_pages = {"vaCounts": queue["vaCounts"], "vaMessages": queue["vaMessages"], "userNote": queue["userNote"], "clientQuestions": lambda a: {"questions": []}, "vaTasks": lambda a: [dict(mine)], "updateTask": category,
                    "getTask": lambda a: {"task": dict(mine), "project": PROJECT, "messages": [], "files": [], "contextEvents": [], "draft": None, "eta_set_at": None}}
    ticket = Seat(f"/va?view=project&agent={UID}&id={PID}&tab=tickets&task={mine['id']}", ticket_pages, va=True, wait="[aria-label=Category]")
    select = ticket.page.get_by_label("Category", exact=True)
    kinds = [o for o in select.locator("option").all_inner_texts() if o != "Research"][:3]
    ticket.late["updateTask"] = held = []
    ticket.page.keyboard.press("Tab")
    select.focus()
    width = select.bounding_box()["width"]
    select.select_option(kinds[0])
    ticket.page.wait_for_timeout(500)
    check("R115: a category stands at once, keeps the keyboard and says that it saves", (select.input_value(), select.get_attribute("aria-busy"), select.is_enabled(), ticket.on()) == (kinds[0], "true", True, "Category"), f"{select.input_value()} {ticket.on()}")
    if select.is_enabled():
        select.select_option(kinds[1])
        select.select_option(kinds[2])
    ticket.page.wait_for_timeout(200)
    sent_at_once = len(ticket.sent("updateTask"))
    del ticket.late["updateTask"]
    for send in held:
        send()
    check("R115: a choice made while it saves waits, and only the last one goes after it", until(lambda: [a["category"] for a in ticket.sent("updateTask")] == [kinds[0], kinds[2]] and select.get_attribute("aria-busy") is None, 4000) and sent_at_once == 1 and select.input_value() == kinds[2], str(ticket.sent("updateTask")))
    ticket.down.add("updateTask")
    select.select_option(kinds[1])
    check("R115: what could not be saved gives way to the category before, with the reason", until(lambda: select.input_value() == kinds[2] and ticket.page.locator("main [role=alert]:visible").count() > 0, 4000), select.input_value())

    # The account menu.
    menu = Seat("/agent", {}, wait="[data-tour='project-list']")
    account = menu.page.get_by_role("button", name="Account menu")
    is_open = lambda s: s.page.locator("[role=menu]:not([data-closing])").count() == 1
    menu.page.keyboard.press("Tab")
    account.focus()
    menu.page.keyboard.press("Enter")
    menu.page.wait_for_timeout(300)
    first = menu.on()
    menu.page.keyboard.press("End")
    last = menu.on()
    menu.page.keyboard.press("ArrowDown")
    round_ = menu.on()
    menu.page.keyboard.press("ArrowUp")
    menu.page.keyboard.press("Tab")
    check("R116: Enter opens the menu on its first line, End goes to the last, the arrows go round, Tab stays and the page does not move", (first, last, round_, menu.on(), menu.page.evaluate("scrollY")) == ("Help", "Sign out", "Help", "Sign out", 0), str((first, last, round_, menu.on())))
    menu.page.keyboard.press("Escape")
    check("R116: Escape gives the keyboard back to its button", menu.on() == "Account menu" and not is_open(menu), menu.on())
    menu.page.keyboard.press("ArrowUp")
    menu.page.wait_for_timeout(200)
    check("R116: the arrow up opens it on the last line", menu.on() == "Sign out", menu.on())
    menu.page.keyboard.press("Escape")

    # A press beside it only closes it.
    menu.page.goto(f"{BASE}/agent")
    menu.page.wait_for_selector("[data-tour='project-list']")
    menu.page.wait_for_timeout(500)
    client = menu.page.locator("[data-tour='project-list'] li button, [data-tour='project-list'] li a").first
    account.click()
    menu.page.wait_for_timeout(300)
    menu.press(client)
    menu.page.wait_for_timeout(500)
    stayed = "project=" not in menu.page.url and not is_open(menu)
    if stayed:
        menu.press(client)
    check("R116: a press beside the menu only closes it, and the next press opens the client", stayed and until(lambda: "project=" in menu.page.url, 3000), f"{stayed} {menu.page.url}")
    finger = Seat("/agent", {}, wait="[data-tour='project-list']", **PHONE)
    row = finger.page.locator("[data-tour='project-list'] li button, [data-tour='project-list'] li a").first
    row.scroll_into_view_if_needed()
    finger.page.wait_for_timeout(300)
    finger.page.get_by_role("button", name="Account menu").tap()
    finger.page.wait_for_timeout(300)
    was = is_open(finger)
    box = row.bounding_box()
    finger.page.touchscreen.tap(box["x"] + 40, box["y"] + box["height"] / 2)
    finger.page.wait_for_timeout(800)
    check("R116: so does a finger", was and not is_open(finger) and "project=" not in finger.page.url, finger.page.url)
    low = Seat("/agent", {}, wait="[data-tour='project-list']", viewport={"width": 800, "height": 260})
    low.page.keyboard.press("Tab")
    low.page.get_by_role("button", name="Account menu").focus()
    low.page.keyboard.press("Enter")
    low.page.wait_for_timeout(300)
    low.page.keyboard.press("End")
    low.page.wait_for_timeout(300)
    box = low.page.get_by_role("menuitem", name="Sign out").bounding_box()
    check("R116: in a low window the last line comes into sight", box["y"] >= 0 and box["y"] + box["height"] <= 260 and low.on() == "Sign out", str(box))
    # The keys of the notes do not hear what is typed in the menu.
    before_menu = len(verdicts(accept))
    accept.page.get_by_role("button", name="Account menu").click()
    accept.page.wait_for_timeout(300)
    for key in ("a", "Enter", "d", "j"):
        accept.page.keyboard.press(key)
    accept.page.wait_for_timeout(300)
    check("R116: with the menu open no key decides a note", len(verdicts(accept)) == before_menu and is_open(accept), str(verdicts(accept)[before_menu:]))

    # The clocks that ran meanwhile.
    many.page.wait_for_timeout(max(0, int(9500 - (time.monotonic() - max(began_bulk, began_toast)) * 1000)))
    check("R110: Undo of a bulk approval stays while the mouse is on its line", undo(bulk, "2 notes approved").count() == 1)
    tap(undo(bulk, "2 notes approved"))
    until(lambda: not done.line("2 notes approved").count())
    done.page.wait_for_timeout(200)
    check("R112: when the line of a bulk approval goes by itself, the focus is on no button", done.page.evaluate("[document.activeElement === document.body, document.activeElement.matches('button')]") == [False, False], done.on())
    check("R110: and takes both back", until(lambda: [a.get("verdict") for a in verdicts(bulk)] == ["approved"] * 2 + ["pending"] * 2, 3000), str([a.get("verdict") for a in verdicts(bulk)]))
    check("R108: a removed note goes once, when its line goes", until(lambda: len(removed.sent("deleteFact")) == 1 and not removed.line("Removed").count()), str(removed.sent("deleteFact")))
    check("R108: a sender goes once, when its line goes", until(lambda: len(senders.sent("resolveMailSender")) == 1), str(senders.sent("resolveMailSender")))
    check("R111: a message stays while the keyboard is on it", message.count() == 1 and toast.on() == "Try again", toast.on())
    toast.page.keyboard.press("Enter")
    check("R111: pressed by key, it gives the keyboard back to where it was, and sends once more", until(lambda: toast.on() == "New request" and len(toast.sent("createTask")) == 2, 2000), f"{toast.on()} {len(toast.sent('createTask'))}")
    for s in seats:
        s.ctx.close()
    seats.clear()

    # After the join. By key, Undo goes back to what was pressed. A row that never had the focus takes it itself, so the next Enter presses nothing.
    back = at_queue()
    back.page.keyboard.press("Tab")
    delete(back).focus()
    back.page.keyboard.press("Enter")
    until(back.at_line, 2000)
    back.page.keyboard.press("Tab")
    back.page.keyboard.press("Enter")
    check("R112: after Undo by key the focus is on what was pressed, not on the first button of the row", until(lambda: back.on() == "Delete Note about a roof", 2000) and back.sent("retryEvent") == [], back.on())
    bare = at_queue()
    delete(bare).evaluate("(e) => e.click()")
    bare.line(ROOF).wait_for()
    bare.page.wait_for_timeout(500)
    bare.page.keyboard.press("Tab")
    undo(bare, ROOF).focus()
    bare.page.keyboard.press("Enter")
    delete(bare).wait_for()
    bare.page.wait_for_timeout(400)
    stands = bare.page.evaluate("[document.activeElement.hasAttribute('data-stood'), document.activeElement.innerText.includes('Note about a roof')]")
    bare.page.keyboard.press("Enter")
    bare.page.wait_for_timeout(200)
    check("R112: a row that never had the focus takes it itself, and the next Enter presses nothing in it", stands == [True, True] and bare.sent("retryEvent") == [], f"{stands} {bare.sent('retryEvent')}")
    need = Seat("/agent", wait="button:has-text('Still need it')")
    need.page.keyboard.press("Tab")
    need.page.locator("button:has-text('Still need it')").focus()
    need.page.keyboard.press("Enter")
    until(need.at_line, 2000)
    need.page.keyboard.press("Tab")
    need.page.keyboard.press("Enter")
    check("R112: also on a request that may not be needed any more", until(lambda: need.on() == "Still need it", 2000), need.on())

    # Enter in a field sends, and puts the focus on the line. The hand is in no line by that, and a second Enter takes nothing back.
    asked = dict(answerFact=lambda a: {"ok": True})
    typed = [Seat(f"/agent?project={PID}", asked, wait="h1:has-text('Dana Whitfield')", **more) for more in ({}, PHONE)]
    for s in typed:
        box = s.page.locator("textarea[aria-label^='Your answer: Would Dana']")
        box.tap() if s is typed[1] else box.click()
        box.fill("Only in Irvine.")
        box.press("Enter")
        s.line("Sent to VA1.").wait_for()
    began = time.monotonic()
    where = []
    for s in typed:
        until(s.at_line, 2000)
        for gap in (0, 300, 400):
            s.page.wait_for_timeout(gap)
            s.page.keyboard.press("Enter")
        s.page.wait_for_timeout(300)
        where.append((s.at_line(), [a["answer"] for a in s.sent("answerFact")]))
    check("R112: Enter pressed again after an answer does not take it back, at the desk and on a phone", where == [(True, ["answer"])] * 2, str(where))

    # A dialog whose opener has gone, or has another name now, by the time it closes.
    people_here = []
    here = {**{k: queue[k] for k in ("vaCounts", "vaMessages", "userNote")}, "getProject": lambda a: dict(handle("getProject", a), contacts=people_here), "addClientContact": lambda a: people_here.append(contacts[0]) or people_here}
    gone = Seat(f"/va?view=project&agent={UID}&id={PID}&tab=profile", here, va=True, wait="main button:has-text('Add contact')")
    gone.page.keyboard.press("Tab")
    gone.page.locator("main button:has-text('Add contact')").focus()
    gone.page.keyboard.press("Enter")
    gone.page.get_by_label("Email address").fill("dana@example.test")
    gone.page.keyboard.press("Enter")
    until(lambda: gone.page.locator("main button:has-text('Edit contacts')").count(), 3000)
    gone.page.keyboard.press("Escape")
    check("R117: a dialog whose button has changed meanwhile gives the focus to the one in its place", until(lambda: gone.on() == "Edit contacts", 2000), gone.on())
    drop = Seat("/agent", wait="main button:text-is('Cancel request')")
    drop.page.keyboard.press("Tab")
    drop.page.locator("main button:text-is('Cancel request')").focus()
    drop.page.keyboard.press("Enter")
    drop.page.locator("[data-modal] button", has_text="Cancel request").focus()
    drop.page.keyboard.press("Enter")
    until(lambda: drop.line("Request cancelled.").count() and not drop.page.locator("[data-modal]").count(), 3000)
    drop.page.wait_for_timeout(500)
    held_by = drop.page.evaluate("document.activeElement === document.body")
    check("R117: and one whose row was answered in it gives the focus to what follows", not held_by and drop.sent("cancelTask") != [], drop.on())
    # A dialog opened from another one that goes with the press.
    inner = Seat(f"/va?view=project&agent={UID}&id={PID}&tab=profile", dict(here, getProject=lambda a: dict(handle("getProject", a), contacts=[], empty=True)), va=True, wait="[aria-label='Edit client']")
    seen = []
    for how in ("Escape", "Keep client"):
        inner.page.keyboard.press("Tab")
        inner.page.get_by_role("button", name="Edit client").first.focus()
        inner.page.keyboard.press("Enter")
        inner.page.locator("[data-modal] button:text-is('Delete client')").click()
        inner.page.locator("[data-modal] button:text-is('Keep client')").wait_for()
        inner.page.wait_for_timeout(500)
        if how == "Escape":
            inner.page.keyboard.press("Escape")
        else:
            inner.page.locator("[data-modal] button:text-is('Keep client')").click()
        inner.page.wait_for_timeout(500)
        seen.append(inner.on())
        inner.page.keyboard.press("Escape")
        inner.page.wait_for_selector("[data-modal]", state="detached")
        inner.page.wait_for_timeout(200)
        seen.append(inner.on())
    check("R117: a dialog opened from another one gives the focus back to its button, and the first one to the button that opened it", seen == ["Delete client", "Edit client"] * 2, str(seen))

    # A message over a dialog.
    over = Seat(f"/agent?project={PID}", dict(own), wait="button:text-is('New request')", **PHONE)
    over.late["createTask"] = held = []
    over.page.locator("button:text-is('New request')").first.tap()
    over.page.locator("[data-modal] textarea").first.fill("Find a roofer")
    over.page.locator("[data-modal] button:has-text('Send to VA1')").tap()
    over.page.wait_for_timeout(300)
    over.page.locator("[data-modal] button[aria-label='Close']").tap()
    over.page.wait_for_selector("[data-modal]", state="detached")
    over.page.get_by_role("button", name="Account menu").tap()
    over.page.get_by_role("menuitem", name="Your details").tap()
    name = over.page.locator("[data-modal] input").first
    name.tap()
    name.fill("Jarvis Lind")
    held.pop()("down")
    message = over.page.locator(".toast", has_text="Not sent")
    message.wait_for()
    over.page.wait_for_timeout(400)
    in_name = lambda: name.evaluate("(e) => e === document.activeElement && e.value === 'Jarvis Lind'")
    box = message.bounding_box()
    over.page.touchscreen.tap(box["x"] + 8, box["y"] + 8)
    over.page.wait_for_timeout(300)
    beside = in_name(), over.page.locator("[data-modal]").count()
    del over.late["createTask"]
    message.get_by_role("button", name="Try again").tap()
    check("R111: a message over a dialog leaves the hand in its field, also when it is pressed", beside == (True, 1) and until(lambda: in_name() and len(over.sent("createTask")) == 2, 2000) and over.page.locator("text=Leave without saving?").count() == 0, f"{beside} {over.on()} {len(over.sent('createTask'))}")

    # The phone's Back and the menu.
    menu = Seat("/help", wait="header", **PHONE)
    menu.page.goto(f"{BASE}/agent")
    menu.page.wait_for_selector("[data-tour='project-list']")
    menu.page.wait_for_timeout(500)
    account = menu.page.get_by_role("button", name="Account menu")
    menu.page.evaluate("scrollTo(0, 120)")
    height = menu.page.evaluate("scrollY")
    account.tap()
    menu.page.wait_for_timeout(300)
    was = is_open(menu)
    menu.page.go_back()
    menu.page.wait_for_timeout(400)
    check("R118: the phone's Back closes the account menu, and the page stays where it is", was and height > 0 and menu.page.url.endswith("/agent") and not is_open(menu) and menu.on() == "Account menu" and menu.page.evaluate("scrollY") == height, f"{was} {menu.page.url} {menu.on()} {height} {menu.page.evaluate('scrollY')}")
    if not menu.page.url.endswith("/agent"):
        menu.page.goto(f"{BASE}/agent")
        menu.page.wait_for_selector("[data-tour='project-list']")
        menu.page.wait_for_timeout(500)
    account.tap()
    menu.page.wait_for_timeout(300)
    menu.page.keyboard.press("Escape")
    menu.page.wait_for_timeout(300)
    menu.page.go_back()
    menu.page.wait_for_timeout(600)
    check("R118: closed another way, one Back leaves the page", menu.page.url.endswith("/help"), menu.page.url)
    # What the menu or a dialog leaves in the history is stepped over in the direction the person goes.
    menu.forward()
    first = menu.page.url
    menu.forward()
    at_end = menu.page.url
    menu.page.go_back()
    menu.page.wait_for_timeout(600)
    check("R118: Forward with no page ahead stays, and one Back still leaves", first.endswith("/agent") and at_end.endswith("/agent") and menu.page.url.endswith("/help"), f"{first} {at_end} {menu.page.url}")
    ahead = Seat("/agent", {}, wait="[data-tour='project-list']", **PHONE)
    ahead.page.get_by_role("button", name="Account menu").tap()
    ahead.page.get_by_role("menuitem", name="Help").tap()
    ahead.page.wait_for_url("**/help")
    ahead.page.wait_for_timeout(500)
    seen = []
    for _ in range(2):
        ahead.page.go_back()
        ahead.page.wait_for_timeout(700)
        seen.append(ahead.page.url.removeprefix(BASE))
        ahead.forward()
        seen.append(ahead.page.url.removeprefix(BASE))
    check("R118: after Help from the menu, Back and Forward go between the two pages", seen == ["/agent", "/help"] * 2, str(seen))
    # A dialog, closed, and then a client.
    ahead = Seat("/agent", {}, wait="[data-tour='project-list']")
    ahead.page.locator("main button:text-is('New request')").first.click()
    ahead.page.wait_for_timeout(500)
    ahead.page.keyboard.press("Escape")
    ahead.page.wait_for_selector("[data-modal]", state="detached")
    ahead.press(ahead.page.locator("[data-tour='project-list'] li button, [data-tour='project-list'] li a").first)
    until(lambda: "project=" in ahead.page.url, 3000)
    ahead.page.wait_for_timeout(500)
    ahead.page.go_back()
    ahead.page.wait_for_timeout(700)
    was = "project=" not in ahead.page.url
    ahead.forward()
    check("R118: so they do when a dialog was closed before the next page", was and "project=" in ahead.page.url, f"{was} {ahead.page.url}")
    # At the desk a look into the menu leaves the pages ahead where they are.
    ahead = Seat("/agent", {}, wait="[data-tour='project-list']")
    ahead.press(ahead.page.locator("[data-tour='project-list'] li button, [data-tour='project-list'] li a").first)
    until(lambda: "project=" in ahead.page.url, 3000)
    ahead.page.wait_for_timeout(500)
    ahead.page.go_back()
    ahead.page.wait_for_selector("[data-tour='project-list']")
    ahead.page.wait_for_timeout(500)
    ahead.page.get_by_role("button", name="Account menu").click()
    ahead.page.wait_for_timeout(300)
    was = is_open(ahead) and "project=" not in ahead.page.url
    ahead.page.keyboard.press("Escape")
    ahead.page.wait_for_timeout(300)
    ahead.forward()
    check("R118: with a mouse the menu leaves the pages ahead alone, and Forward still finds the client", was and "project=" in ahead.page.url, f"{was} {ahead.page.url}")

    typed[0].page.wait_for_timeout(max(0, int(9500 - (time.monotonic() - began) * 1000)))
    check("R106: an answer sent with Enter in a field goes by itself after eight seconds, at the desk and on a phone", all(s.line("Sent to VA1.").count() == 0 for s in typed) and not any(s.page.evaluate("document.activeElement === document.body") for s in typed), f"{[s.line('Sent to VA1.').count() for s in typed]} {[s.on() for s in typed]}")
    for s in seats:
        s.ctx.close()
    seats.clear()

    check("No script errors with the clocks", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def desk_lists(browser, session):
    """R90, R91: the VA finds a client and a ticket by typing, the words are still there on the way back, and a client's page stands still when a ticket opens."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    errors = []
    names = ["Walt Jensen", "Nora Beck", "Lena Duarte", "Irene Sato", "Hugo Marchetti", "Emil Fontaine", "Dora Lindqvist", "Ben Okafor", "Adele Novak", "Kim Aoki", "Olga Ruiz"]
    # The later in this list, the more lately spoken to. One has no conversation and was added between two others.
    people = [dict(PROJECT, id=f"c{i}", client_name=n, event_count=1, pending_events=0, open_tasks=0, waiting=[], failed_events=0, last_activity=f"2026-12-{i + 1:02d}T10:00:00Z") for i, n in enumerate(names)]
    people[0].update(last_activity=None, event_count=0, created_at="2026-12-05T20:00:00Z")
    people.append(dict(people[1], id="old", client_name="Jonas Pike", archived_at=NOW))
    base = S["tasks"][1]
    base.update(origin_fact_id=None)
    statuses = ["received"] * 9 + ["suggested", "suggested", "delivered"]
    tickets = [dict(base, id=f"t{i}", number=701 + i, title=f"Order yard sign {i + 1}", status=st, project_name=names[i % 11], delivered_at=NOW if st == "delivered" else None) for i, st in enumerate(statuses)]
    tickets[2]["title"], tickets[9]["title"], tickets[11]["title"] = "Call about 74 Juniper Road", "Photos of 74 Juniper Road", "Plan of 9 Juniper Road"
    tickets[4].update(title="Compare lenders for a $540,000 purchase", title_parts=[{"text": "Compare lenders for a "}, {"text": "$540,000", "now": "$560,000"}, {"text": " purchase"}])
    contacts = [{"id": "k1", "project_id": PID, "kind": "email", "value": "dana.whitfield@homes.example", "person": None, "created_at": NOW}, {"id": "k2", "project_id": PID, "kind": "phone", "value": "+15125550148", "person": None, "created_at": NOW}]
    server = {"tickets": tickets, "contacts": contacts}

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        data = handle(fn, args) if fn != "getTask" else None
        whole = lambda t: dict(t, promised=None, corrected=None, new_message=None, changed_since=[], agent_name="Jarvis Lin", eta_older=False, maybe_dropped=None)
        now = {"listProjects": lambda: people, "vaTasks": lambda: server["tickets"], "vaCounts": lambda: {"queue": 0, "tasks": 9, "checkin": 0, "mail": 0}, "vaMessages": lambda: {"waiting": 0},
               "clientQuestions": lambda: {"questions": []}, "getProject": lambda: dict(data, project=dict(PROJECT, client_name="Dana Whitfield"), tasks=server["tickets"], contacts=server["contacts"]),
               "getTask": lambda: {"task": whole(next(t for t in tickets if t["id"] == args["task_id"])), "project": PROJECT, "messages": [], "files": [], "contextEvents": [], "draft": None}}
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": now[fn]() if fn in now else data}))

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1440, "height": 900}, **more})
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.clock.set_fixed_time(NOW)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("main h1").wait_for()
        page.wait_for_timeout(1000)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    cards = lambda page: page.locator("main .grid > button")
    rows = lambda page: page.locator("main .divide-y > button")
    field = lambda page, what: page.get_by_label(f"Find a {what}", exact=True)
    said = lambda page: " ".join(page.locator("main [role=status]").inner_text().split()) if page.locator("main [role=status]").count() else ""
    chosen = lambda page: page.locator("main [role=tab][aria-selected=true]").inner_text().split("\n")[0] if page.locator("main [role=tab]").count() else None

    # Clients.
    ctx, page = opened(f"/va?view=projects&agent={UID}")
    order = [cards(page).nth(i).inner_text().split("\n")[0] for i in range(cards(page).count())]
    check("R90: clients stand by the last conversation, one without any at the day it was added", order == ["Olga Ruiz", "Kim Aoki", "Adele Novak", "Ben Okafor", "Dora Lindqvist", "Emil Fontaine", "Walt Jensen", "Hugo Marchetti", "Irene Sato", "Lena Duarte", "Nora Beck"], str(order))
    top = cards(page).first.bounding_box()["y"]
    check("R90: the field stands in the title line, so the clients start where they did", top == 128 and field(page, "client").bounding_box()["y"] == 76, f"{top} {field(page, 'client').bounding_box()}")
    field(page, "client").fill("pike")
    check("R90: a past client is found too, and says so", cards(page).count() == 1 and "Jonas Pike\nPast client, Buyer" in cards(page).first.inner_text(), cards(page).first.inner_text())
    field(page, "client").fill("Ward")
    check("R90: nobody by that name is said in one sentence", said(page) == 'No client named "Ward".' and cards(page).count() == 0, said(page))
    field(page, "client").fill("ruIZ")
    page.wait_for_url("**find=ruIZ**")
    cards(page).first.click()
    page.get_by_label("All clients").wait_for()
    page.go_back()
    field(page, "client").wait_for()
    page.wait_for_timeout(400)
    back = field(page, "client").input_value(), cards(page).count()
    cards(page).first.click()
    page.get_by_label("All clients").click()
    field(page, "client").wait_for()
    page.wait_for_timeout(400)
    check("R90: after a client, Back and the arrow both find the words and the result again", [back, (field(page, "client").input_value(), cards(page).count())] == [("ruIZ", 1)] * 2, f"{back} {page.url}")
    ctx.close()

    # Tickets.
    ctx, page = opened(f"/va?view=tasks&agent={UID}")
    place = field(page, "ticket").bounding_box()
    at_rest = page.locator("main [role=tablist]").bounding_box()
    seen = []
    field(page, "ticket").focus()
    for letter in "juniper":
        page.keyboard.type(letter)
        page.wait_for_timeout(30)
        seen.append((field(page, "ticket").bounding_box() == place, page.locator("main [role=tab]").count()))
    check("R90: while words stand in the field the tabs are gone and the field does not move", set(seen) == {(True, 0)} and at_rest["y"] == place["y"] == 128, f"{seen} {at_rest} {place}")
    found = [rows(page).nth(i).inner_text().split("\n")[0] for i in range(rows(page).count())]
    check("R90: a ticket is found by its title on every tab, open ones first, under Found with the count", found == ["NQ-703", "NQ-710", "NQ-712"] and said(page) == "Found3" and page.locator("main h2").all_inner_texts() == ["Found3"], f"{found} {said(page)}")
    by = []
    for typed in ("okafor", "706", "nq-706", "okafor sign", "sign lindqvist 7"):
        field(page, "ticket").fill(typed)
        page.wait_for_timeout(50)
        by.append([rows(page).nth(i).inner_text().split("\n")[0] for i in range(rows(page).count())])
    check("R90: and by its client, by its number, and by words from both", by == [["NQ-708"], ["NQ-706"], ["NQ-706"], ["NQ-708"], ["NQ-707"]], str(by))
    by = []
    for typed in ("$540,000", "560,000", "$560,000 purchase"):
        field(page, "ticket").fill(typed)
        page.wait_for_timeout(50)
        by.append([rows(page).nth(i).inner_text().split("\n")[0] for i in range(rows(page).count())])
    check("R97: a ticket whose amount has changed is found by the old amount and by the one that counts now", by == [["NQ-705"]] * 3, str(by))
    field(page, "ticket").fill("lockbox")
    check("R90: nothing found is one sentence", said(page) == 'No ticket found for "lockbox".' and rows(page).count() == 0 and page.locator("main h2").count() == 0, said(page))
    field(page, "ticket").fill("")
    page.get_by_role("tab", name="Suggested").click()
    page.wait_for_url("**list=suggested**")
    # A dialog that was closed leaves its entry in the history. The words must not end up on it.
    page.get_by_role("button", name="Log a request from Jarvis").click()
    page.locator("[data-modal]").wait_for()
    page.locator("[data-modal] button[aria-label='Close']").click()
    page.locator("[data-modal]").wait_for(state="detached")
    long = page.evaluate("history.length")
    field(page, "ticket").press_sequentially("juniper", delay=15)
    page.wait_for_url("**find=juniper**")
    check("R90: typing makes no new entries in the history", page.evaluate("history.length") <= long, str(page.evaluate("history.length") - long))

    def left():
        """What stands on Tickets, and the tab under the words once they are cleared."""
        field(page, "ticket").wait_for()
        page.wait_for_timeout(500)
        return field(page, "ticket").input_value(), said(page), "list=suggested" in page.url

    whole = ("juniper", "Found3", True)
    rows(page).first.click()
    page.get_by_label("Back to Tickets").wait_for()
    page.go_back()
    by_back = left()
    rows(page).first.click()
    page.get_by_label("Back to Tickets").wait_for()
    page.locator("main").get_by_role("tab", name="Files").click()
    page.wait_for_url("**tab=documents**")
    page.reload()
    page.get_by_label("Back to Tickets").click()
    by_arrow = left()
    page.reload()
    check("R90: after a ticket the words, the result and the tab are there: by Back, by the arrow, and after a reload", [by_back, by_arrow, left()] == [whole] * 3, f"{by_back} {by_arrow} {page.url}")
    field(page, "ticket").fill("")
    check("R90: cleared, the tab that was open is back", chosen(page) == "Suggested", str(chosen(page)))
    field(page, "ticket").fill("juniper")
    page.wait_for_url("**find=juniper**")
    page.locator("nav[aria-label=Sections]").first.get_by_role("button", name="Tickets").click()
    page.wait_for_url(lambda u: "find=" not in u)
    page.wait_for_timeout(300)
    check("R90: the section pressed again shows the list without words", field(page, "ticket").input_value() == "" and rows(page).count() == 2, field(page, "ticket").input_value())
    ctx.close()

    server["tickets"] = tickets[:9]
    ctx, page = opened(f"/va?view=tasks&agent={UID}&find=juniper")
    check("R90: under ten tickets there is no field, and no words that nobody can see", field(page, "ticket").count() == 0 and rows(page).count() == 9 and chosen(page) == "Open", f"{rows(page).count()}")
    ctx.close()
    server["tickets"] = tickets
    ctx, page = opened(f"/va?view=tasks&agent={UID}")
    field(page, "ticket").type("juni")
    server["tickets"] = tickets[:9]
    with page.expect_response(lambda r: "vaTasks" in (r.request.post_data or "")):
        page.evaluate("window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(300)
    page.keyboard.type("per")
    fewer = field(page, "ticket").count() and field(page, "ticket").input_value()
    page.wait_for_timeout(300)
    if fewer:
        field(page, "ticket").fill("")
        page.wait_for_timeout(300)
    check("R157: the field stays under the hand when the list falls under ten rows, until its words are gone", (fewer, field(page, "ticket").count()) == ("juniper", 0), f"{fewer} {field(page, 'ticket').count()}")
    ctx.close()
    server["tickets"] = tickets

    # Typed fast on a slow computer. What is typed is never replaced by what the address said some letters ago.
    typed = "the lender about the inspection"
    for what, view in (("ticket", "tasks"), ("client", "projects")):
        ctx, page = opened(f"/va?view={view}&agent={UID}")
        slow = ctx.new_cdp_session(page)
        wrong = []
        for rate in (4, 6):
            slow.send("Emulation.setCPUThrottlingRate", {"rate": rate})
            for pause in (0, 15, 30, 60):
                for _ in range(3):
                    field(page, what).fill("")
                    page.wait_for_timeout(400)
                    field(page, what).press_sequentially(typed, delay=pause)
                    page.wait_for_timeout(800)
                    now = field(page, what).input_value(), page.evaluate("new URLSearchParams(location.search).get('find')")
                    if now != (typed, typed):
                        wrong.append((rate, pause, *now))
        check(f"R97: words typed fast on a slow computer stay as typed in Find a {what} and in the address", not wrong, f"{len(wrong)} of 24: {wrong[:3]}")
        # Next.js can put an address back that is some letters old. The words of now are written there again.
        page.evaluate("history.replaceState(null, '', location.search.replace(/find=[^&]*/, 'find=the'))")
        page.wait_for_timeout(1500)
        now = field(page, what).input_value(), page.evaluate("new URLSearchParams(location.search).get('find')")
        check(f"R97: an older address put back changes nothing in Find a {what}, and the address says the words of now again", now == (typed, typed), str(now))
        # Pressed right after the last letter, the row takes the whole words along. The section pressed again and Back on the same list are read from the address.
        field(page, what).fill("")
        page.wait_for_timeout(400)
        word = "juniper" if what == "ticket" else "olga"
        field(page, what).press_sequentially(word, delay=15)
        (rows(page) if what == "ticket" else cards(page)).first.click()
        page.get_by_label("Back to Tickets" if what == "ticket" else "All clients").wait_for()
        page.wait_for_timeout(500)
        ways = []
        for step in (page.go_back, lambda: page.locator("nav[aria-label=Sections]").first.get_by_role("button", name="Tickets" if what == "ticket" else "Clients").click(), page.go_back, page.go_forward):
            step()
            field(page, what).wait_for()
            page.wait_for_timeout(1500)
            ways.append(field(page, what).input_value())
        check(f"R97: on a slow computer Find a {what} has the words after Back, none when the section is pressed again, and the right ones for Back and Forward", ways == [word, "", word, ""], str(ways))
        ctx.close()

    # Back on a searched list that takes its time: the words are deleted and new ones typed before the rows are there.
    for what, view, fn, word in (("ticket", "tasks", "vaTasks", "juniper"), ("client", "projects", "listProjects", "olga")):
        ctx, page = opened(f"/va?view={view}&agent={UID}&find={word}")
        (rows(page) if what == "ticket" else cards(page)).first.click()
        page.get_by_label("Back to Tickets" if what == "ticket" else "All clients").wait_for()
        page.wait_for_timeout(500)
        held = []

        def hold(route):
            if json.loads(route.request.post_data or "{}").get("fn") == fn:
                held.append(route)
            else:
                route.fallback()

        page.route("**/api/rpc", hold)
        page.go_back()
        field(page, what).wait_for()
        page.wait_for_timeout(300)
        field(page, what).click()
        page.keyboard.press("Control+A")
        page.keyboard.press("Backspace")
        page.wait_for_timeout(300)
        page.keyboard.type("nobody", delay=60)
        early = len(held) > 0 and (rows(page) if what == "ticket" else cards(page)).count() == 0
        page.unroute("**/api/rpc", hold)
        for route in held:
            answer(route)
        field(page, what).wait_for()
        page.wait_for_timeout(1000)
        now = field(page, what).input_value(), page.evaluate("new URLSearchParams(location.search).get('find')"), page.evaluate("document.activeElement.getAttribute('aria-label')")
        check(f"R97: words deleted and typed anew before the list has arrived stay in Find a {what}, and so does the keyboard", early and now == ("nobody", "nobody", f"Find a {what}"), f"{early} {now}")
        ctx.close()

    # The page of a client, with and without an open ticket.
    BOXES = """() => {
      const m = document.querySelector('main'), box = (e) => e.getBoundingClientRect(), title = [...m.querySelectorAll('h2')].find((h) => h.innerText.startsWith('Call about')), line = m.querySelector('[role=tablist]');
      const name = (b) => (b.getAttribute('aria-label') || b.innerText).trim().split('\\n')[0];
      const row = [...m.querySelectorAll('.divide-y > button')].find((b) => box(b).width);
      const all = [...m.querySelectorAll('button')].filter((b) => box(b).width && box(b).top < box(row).top && !(title && b.closest('.px-4.pt-4')));
      const over = [];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => { const [p, q] = [box(a), box(b)]; if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 0.5 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 0.5) over.push(name(a) + ' / ' + name(b)); }));
      const middle = (e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.top + b.height / 2; };
      const log = all.find((b) => name(b).startsWith('Log a request')), tab = line.firstElementChild;
      return { row: box(row).top, open: !!title, names: all.map(name).filter((n) => /^(See what|Add conv|Log a|Suggest to|Edit)/.test(n)).sort(), over, off: Math.abs((box(log).top + box(log).bottom) / 2 - middle(tab)), beside: box(log).top >= box(line).top - 1 && box(log).bottom <= box(line).bottom + 1, cut: line.scrollWidth - line.clientWidth, side: document.documentElement.scrollWidth - innerWidth };
    }"""
    every = sorted(["See what Jarvis sees", "Add conversation", "Log a request from Jarvis", "Suggest to Jarvis", "Edit client", "Edit contacts"])
    for name, more in (("1440", {"viewport": {"width": 1440, "height": 900}}), ("1280", {"viewport": {"width": 1280, "height": 680}}), ("1280 with touch", {"viewport": {"width": 1280, "height": 680}, "has_touch": True, "is_mobile": True})):
        ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=tickets", **more)
        states = [page.evaluate(BOXES)]
        page.locator("main .divide-y > button", has_text="Call about").first.click()
        page.locator("main h2", has_text="Call about").wait_for()
        page.wait_for_timeout(500)
        states.append(page.evaluate(BOXES))
        page.locator("main").get_by_role("tab", name="Tickets").click()
        page.locator("main h2", has_text="Call about").wait_for(state="detached")
        states.append(page.evaluate(BOXES))
        check(f"R91: at {name} the first ticket in the list stands at the same height before, with and after an open ticket", [x["open"] for x in states] == [False, True, False] and len({x["row"] for x in states}) == 1, str([x["row"] for x in states]))
        check(f"R91: at {name} all four actions and both ways to edit are there in every state, and none lies over another", all(x["names"] == every and not x["over"] for x in states), str([(x["names"], x["over"]) for x in states])[:600])
        check(f"R91: at {name} the ticket buttons stand on the middle line of the tabs, which are not cut", all(x["off"] <= 1 and x["beside"] and x["cut"] <= 0 and x["side"] <= 0 for x in states), str([(x["off"], x["beside"], x["cut"], x["side"]) for x in states]))
        ctx.close()
    ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=tickets")
    page.locator("main").get_by_role("button", name="Edit contacts").click()
    page.locator("[data-modal]").wait_for()
    opens = "dana.whitfield@homes.example" in page.inner_text("[data-modal]")
    shows = " ".join(page.inner_text("[data-modal]").split())
    page.keyboard.press("Escape")
    page.locator("[data-modal]").wait_for(state="detached")
    page.locator("main").get_by_role("tab", name="Files").click()
    page.wait_for_url("**tab=documents**")
    page.wait_for_timeout(300)
    check("R91: Edit contacts opens the contacts, and the ticket buttons belong to the Tickets tab", opens and page.locator("main button:visible", has_text="Log a request from Jarvis").count() == 0, shows[:300])
    ctx.close()
    check("No script errors on the VA's lists and a client's page", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def home_field(browser, session):
    """R90: on the phone the search of clients comes up under the header, and gives back the height it kept."""
    S.update(fresh_state())
    errors = []
    # One client now and eleven past ones: the list is shorter than the screen.
    rows = [dict(PROJECT, id=f"c{i}", client_name=f"Client {i}", event_count=1, pending_events=0, open_tasks=0, waiting=[], with_assistant=[], failed_events=0, to_confirm=0, last_activity=NOW, coming=[], finished=[], archived_at=NOW if i else None) for i in range(12)]
    rows[0]["coming"] = [{"id": f"n{i}", "day": f"2026-12-{15 + i}", "text": f"Something on day {i}.", "unverified": False} for i in range(5)]

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        data = handle(body.get("fn"), body.get("args") or {})
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": rows if body.get("fn") == "listProjects" else data}))

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="America/Los_Angeles", reduced_motion="reduce")
    ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
    page = ctx.new_page()
    page.clock.set_fixed_time(NOW)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/api/rpc", answer)
    page.route("**://*.supabase.co/**", lambda r: r.abort())
    page.goto(f"{BASE}/agent")
    page.wait_for_selector("[data-tour='project-list']")
    while page.locator("button:text-is('Got it'), button:text-is('Skip')").count():
        page.locator("button:text-is('Got it'), button:text-is('Skip')").first.click()
        page.wait_for_timeout(300)
    field = page.get_by_label("Find a client")
    tall = lambda: page.evaluate("document.documentElement.scrollHeight")
    first = tall()
    field.tap()
    page.wait_for_timeout(300)
    up = field.bounding_box()["y"]
    page.keyboard.type("client 7")
    page.wait_for_timeout(200)
    row = page.locator("[data-tour='project-list'] li").first.bounding_box()
    check("R90: a touch on Find a client brings it under the header, and a result stands right below it", round(up) == 64 and round(field.bounding_box()["y"]) == 64 and row["y"] + row["height"] < 300, f"{up} {row}")
    field.evaluate("e => e.blur()")
    page.wait_for_timeout(600)
    check("R90: left with words in it, the field stays where it is", round(field.bounding_box()["y"]) == 64 and tall() > first, f"{tall()} {first}")
    field.tap()
    field.fill("")
    field.evaluate("e => e.blur()")
    page.wait_for_timeout(600)
    check("R90: left empty, the page has its own height again", tall() == first, f"{tall()} {first}")
    field.tap()
    page.wait_for_timeout(300)
    page.locator("[data-tour='project-list'] li button").first.tap()
    page.locator("button:has-text('All clients')").wait_for()
    check("R90: from the empty field a tap on a client still opens it", "c0" in page.url, page.url)
    check("No script errors with the field on the phone", not errors, "; ".join(errors)[:300])
    ctx.close()


def second_tap(browser, session):
    """R147 to R156: the second tap of a double tap does nothing to what moved under it, "Still need it" is sent on the way out, and typed words outlive Delete client and a link."""
    before = copy.deepcopy(ME)
    errors, pages = [], {}
    PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}
    people = [dict(PROJECT, id=f"c{i}", client_name=f"Client {i}", event_count=1, pending_events=0, open_tasks=0, waiting=[], with_assistant=[], failed_events=0, to_confirm=0, last_activity=NOW, coming=[], finished=[]) for i in range(24)]

    def fresh():
        S.update(fresh_state())
        for k in ("moved", "own", "earlier", "files", "news", "question", "not_read", "said"):
            S.pop(k, None)

    def opened(path, wait, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1440, "height": 900}, **more})
        # Only where nothing is kept yet, so signing out lasts.
        ctx.add_init_script(f"if (!sessionStorage.getItem('in')) {{ sessionStorage.setItem('in', '1'); localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))}); }}")
        page = ctx.new_page()
        page.clock.set_fixed_time(NOW)
        page.on("pageerror", lambda e: errors.append(str(e)))

        def answer(route):
            body = json.loads(route.request.post_data or "{}")
            fn, args = body.get("fn"), body.get("args") or {}
            if fn in pages:
                S["calls"].append((fn, args))
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn](args) if fn in pages else handle(fn, args)}))

        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator(wait).first.wait_for()
        page.wait_for_timeout(900)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    sent = lambda fn: [a for f, a in S["calls"] if f == fn]
    middle = lambda spot: (lambda b: (b["x"] + b["width"] / 2, b["y"] + b["height"] / 2))(spot.bounding_box())
    top = lambda page: page.locator("[data-modal]").last
    on = lambda page: page.evaluate("(document.activeElement.ariaLabel || document.activeElement.innerText || document.activeElement.tagName).trim().slice(0, 40)")

    # The next note moves up to where Send answer was.
    given = {}
    for gap in (120, 250, 400):
        fresh()
        ctx, page = opened(f"/agent?project={PID}", "button:text-is('Send answer')", **PHONE)
        page.locator("textarea[aria-label^='Your answer']").first.fill("Only in Irvine.")
        send = page.locator("button:text-is('Send answer')").first
        send.scroll_into_view_if_needed()
        page.wait_for_timeout(200)
        # Its upper part is where That is right of the next note comes to stand.
        at = middle(send)[0], send.bounding_box()["y"] + 8
        page.touchscreen.tap(*at)
        page.wait_for_timeout(gap)
        page.touchscreen.tap(*at)
        page.wait_for_timeout(700)
        given[gap] = len(sent("answerFact"))
        if gap == 400:
            for own in page.locator("button:text-is('That is right')").all()[:1]:
                own.tap()
            page.wait_for_timeout(500)
            given["meant"] = len(sent("answerFact"))
        ctx.close()
    check("R147: a double tap on Send answer answers one note, and the next note waits for a tap of its own", given == {120: 1, 250: 1, 400: 1, "meant": 2}, str(given))

    # The X of a sheet, with a row right behind it. The same button twice is two presses.
    fresh()
    pages["listProjects"] = lambda a: people
    ctx, page = opened("/agent", "[data-tour='project-list']", **PHONE)
    page.evaluate("window.scrollTo(0, 500)")
    fell = {}
    for gap in (60, 200, 350):
        page.evaluate("[...document.querySelectorAll('main button')].find((b) => b.innerText === 'New request').click()")
        top(page).wait_for()
        page.wait_for_timeout(600)
        at = middle(top(page).locator("button[aria-label='Close']"))
        page.evaluate("(y) => { const r = [...document.querySelectorAll('[data-tour=project-list] li button')].map((b) => b.getBoundingClientRect()).find((r) => r.top < y && r.bottom > y); window.behind = !!r; }", at[1])
        page.touchscreen.tap(*at)
        page.wait_for_timeout(gap)
        page.touchscreen.tap(*at)
        page.wait_for_timeout(700)
        fell[gap] = page.evaluate("window.behind"), page.url.split("/")[-1], page.locator("[data-modal]").count()
        if "project=" in page.url:
            page.go_back()
            page.locator("[data-tour='project-list']").wait_for()
            page.evaluate("window.scrollTo(0, 500)")
    check("R148: a double tap on the X of a sheet closes it and opens nothing behind it", all(v == (True, "agent", 0) for v in fell.values()), str(fell))
    ctx.close()
    pages.clear()

    # Still need it, and out at once. In the back, the line goes with the answer.
    def doubt():
        fresh()
        S["tasks"][0]["maybe_dropped"] = "Dana called"
        ctx, page = opened("/agent", "button:has-text('Still need it')", **PHONE)
        page.locator("button:has-text('Still need it')").tap()
        page.locator("[role=status]", has_text="Still with VA1.").wait_for()
        return ctx, page

    ctx, page = doubt()
    page.wait_for_timeout(600)
    order = []
    page.on("request", lambda q: order.append(("keep" if q.headers.get("authorization") else "keep, too late") if "/api/rpc" in q.url and "keepTask" in (q.post_data or "") else "out" if "/logout" in q.url else ""))
    page.get_by_role("button", name="Account menu").tap()
    page.wait_for_timeout(300)
    page.locator("[role=menuitem]:has-text('Sign out')").tap()
    page.wait_for_url("**/login*")
    page.wait_for_timeout(300)
    check("R149: Still need it is sent before the sign out that follows it", [o for o in order if o] == ["keep", "out"], str([o for o in order if o]))
    ctx.close()
    ctx, page = doubt()
    line = page.locator("[role=status]", has_text="Still with VA1.")
    could = line.get_by_role("button", name="Undo").count()
    page.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(900)
    page.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(600)
    check("R150: once the page was in the back the answer is sent, and Undo is not on offer any more", (could, len(sent("keepTask")), line.count(), page.locator("button:has-text('Still need it')").count()) == (1, 1, 0, 0), f"{could} {sent('keepTask')} {line.count()}")
    ctx.close()

    # The desk: words typed about a client.
    def as_staff(role):
        ME.update(profile=dict(before["profile"], name="Patrick Reyes", role=role, onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)

    fresh()
    as_staff("va")
    pages.update(vaCounts=lambda a: {"queue": 0, "tasks": 0, "checkin": 0, "mail": 0}, vaMessages=lambda a: {"waiting": 0}, clientQuestions=lambda a: {"questions": []}, getProject=lambda a: dict(handle("getProject", a), contacts=[], empty=True), listProjects=lambda a: people, deleteProject=lambda a: {"ok": True})
    ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=profile", "[aria-label='Edit client']")
    kept = {}
    page.get_by_role("button", name="Edit client").first.click()
    top(page).get_by_label("Area").fill("Irvine, Tustin")
    for how in ("Escape", "Close", "Keep client"):
        top(page).locator("button:text-is('Delete client')").click()
        top(page).locator("button:text-is('Keep client')").wait_for()
        page.wait_for_timeout(550)
        if how == "Escape":
            page.keyboard.press("Escape")
        elif how == "Close":
            top(page).locator("button[aria-label='Close']").click()
        else:
            top(page).locator("button:text-is('Keep client')").click()
        page.wait_for_timeout(550)
        kept[how] = page.locator("[data-modal]").count() and top(page).get_by_label("Area").input_value(), on(page)
        if not page.locator("[data-modal]").count():
            page.get_by_role("button", name="Edit client").first.click()
            top(page).get_by_label("Area").fill("Irvine, Tustin")
    check("R151: Keep client leads back to Edit client with the words typed there", all(v == ("Irvine, Tustin", "Delete client") for v in kept.values()), str(kept))
    top(page).locator("button:text-is('Delete client')").click()
    top(page).locator("button:text-is('Delete')").click()
    page.wait_for_url("**view=projects*")
    page.wait_for_timeout(500)
    check("R151: and Delete deletes it, closes both and shows the clients", sent("deleteProject") == [{"project_id": PID}] and page.locator("[data-modal]").count() == 0, f"{sent('deleteProject')} {page.locator('[data-modal]').count()}")
    ctx.close()
    as_staff("admin")
    ctx, page = opened(f"/va?view=projects&agent={UID}", "main button:text-is('New client')")
    page.locator("main button:text-is('New client')").click()
    top(page).get_by_label("Client name").fill("Harriet Boon")
    link = top(page).get_by_role("link", name="Add a User")
    asks = lambda: page.locator("[data-modal] :text('Leave without saving?')").count()
    link.click()
    page.wait_for_timeout(500)
    first = "/admin" in page.url, asks()
    if not first[0]:
        top(page).locator("button:text-is('Keep editing')").click()
        stays = top(page).get_by_label("Client name").input_value(), asks()
        for _ in range(2):
            link.click()
            page.wait_for_timeout(550)
        again = "/admin" in page.url, asks()
        top(page).locator("button:text-is('Discard')").click()
        page.wait_for_url("**/admin*")
    check("R152: a link in a dialog asks before typed words are lost, and Discard goes where it leads", first == (False, 1) and (stays, again) == (("Harriet Boon", 0), (False, 1)) and "add=user" in page.url, f"{first} {page.url}")
    ctx.close()

    # The account menu gives the focus back.
    as_staff("va")
    pages.clear()
    pages.update(vaCounts=lambda a: {"queue": 0, "tasks": 0, "checkin": 0, "mail": 0}, vaMessages=lambda a: {"waiting": 0}, vaDone=lambda a: [], vaWorklist=lambda a: {"groups": [{"key": "tickets", "total": 1, "more": None, "items": [{"key": "ticket:1", "kind": "ticket", "user_id": UID, "user_name": "Jarvis Lin", "client": "Dana Whitfield", "title": "Get the HOA rules", "reason": "Due today", "tone": "today", "when": "5:00 PM PST", "open": {"to": "ticket", "project_id": PID, "task_id": "t1"}}]}]})
    ctx, page = opened("/va?view=today", "main h1:has-text('Today')")
    page.get_by_role("button", name="Account menu").focus()
    page.keyboard.press("Enter")
    page.locator("[role=menuitem]:has-text('Show tips again')").focus()
    page.keyboard.press("Enter")
    page.locator("[data-coach] button:text-is('Got it')").wait_for()
    page.wait_for_timeout(400)
    tips = page.locator("[data-coach]").count(), on(page)
    ctx.close()
    ME.clear()
    ME.update(copy.deepcopy(before), assistant_phone="+13105550123")
    pages.clear()
    fresh()
    ctx, page = opened("/agent", "[data-tour='project-list']")
    page.evaluate("document.addEventListener('click', (e) => e.target.closest('a[href^=sms]') && e.preventDefault())")
    page.get_by_role("button", name="Account menu").click()
    page.locator("[role=menuitem][href^=sms]").click()
    page.wait_for_timeout(500)
    check("R153: after Show tips again and after Text the focus is not lost", tips[0] == 1 and len(tips[1]) < 30 and on(page) == "Account menu", f"{tips} {on(page)}")
    ctx.close()

    # The question before words are lost, on two phones. And a house number with its street.
    asked = {}
    for wide in (320, 390):
        fresh()
        S["tasks"][0]["title"] = "Send the disclosure package to the lender for 11 Alder Way"
        ctx, page = opened(f"/agent?project={PID}", "main button:text-is('New request')", **dict(PHONE, viewport={"width": wide, "height": 640}))
        page.locator("[role=tab]:has-text('Requests')").tap()
        page.wait_for_timeout(300)
        held = "for 11\u00a0Alder Way" in page.evaluate("document.querySelector('main').textContent")
        page.get_by_role("button", name="Account menu").tap()
        page.locator("[role=menuitem]:has-text('Change password')").tap()
        top(page).locator("input").nth(1).fill("something new")
        page.wait_for_timeout(300)
        top(page).locator("button[aria-label='Close']").tap()
        page.wait_for_timeout(300)
        words, keep, leave = (page.locator(f"[data-modal] {what}").bounding_box() for what in ("[role=alert]", "button:text-is('Keep editing')", "button:text-is('Discard')"))
        asked[wide] = words["width"] > 180 and words["height"] < 70 and keep["y"] == leave["y"] >= words["y"] + words["height"], held
        ctx.close()
    check("R154: on a phone the question stands over its two answers, and those stay side by side", all(v[0] for v in asked.values()), str(asked))
    check("R156: a house number stays on the line of its street in the title of a request", all(v[1] for v in asked.values()), str(asked))

    # A password copied out of a message brings a space along.
    tried = []
    ctx = browser.new_context(timezone_id="America/Los_Angeles", **PHONE)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/api/rpc", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"data": handle(json.loads(r.request.post_data)["fn"], {})})))

    def service(route):
        cors = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*"}
        if route.request.method == "OPTIONS":
            return route.fulfill(status=200, headers=cors)
        if "/token" not in route.request.url:
            return route.abort()
        word = json.loads(route.request.post_data)["password"]
        tried.append(word)
        right = word == "harborlight731"
        route.fulfill(status=200 if right else 400, headers=cors, content_type="application/json", body=json.dumps(session if right else {"code": 400, "error_code": "invalid_credentials", "msg": "Invalid login credentials"}))

    page.route("**://*.supabase.co/**", service)
    page.goto(f"{BASE}/login")
    page.get_by_label("Email").fill("jarvis@example.test ")
    for word in ("harborlight730", " harborlight731 "):
        page.locator("input[autocomplete=current-password]").fill(word)
        page.locator("button:text-is('Sign in')").tap()
        page.wait_for_timeout(700)
        if word.endswith("0"):
            wrong = page.locator("text=That email and password do not match.").count()
    page.wait_for_url("**/agent*")
    check("R155: a password with a space around it signs in, and a wrong one is tried once", (tried, wrong) == (["harborlight730", " harborlight731 ", "harborlight731"], 1), f"{tried} {wrong}")
    ctx.close()
    check("No script errors with double taps", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)
    fresh()


def way_back(browser, session):
    """R158 to R163: back on a long list the same row stands where it stood, what was opened is open, and the focus and Forward go where the person goes."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    for k in ("moved", "own", "earlier", "files", "news", "question", "not_read", "said"):
        S.pop(k, None)
    errors, pages = [], {}
    PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}
    DESK = {"viewport": {"width": 1440, "height": 900}}

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn in pages:
            S["calls"].append((fn, args))
        data = pages[fn](args) if fn in pages else handle(fn, args)
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    def opened(path, size):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", reduced_motion="reduce", **size)
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.clock.set_fixed_time(NOW)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(900)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    def travel(page, way):
        page.evaluate(f"void setTimeout(() => history.{way}(), 0)")
        page.wait_for_timeout(900)

    y = lambda page: page.evaluate("scrollY")
    names = [f"{a} {b}" for a in ("Alma", "Bruno", "Carla", "Diego", "Elena") for b in ("Abbott", "Barnes", "Castro", "Dunlap", "Ellis", "Foster")]
    WHO = names[20]
    ids = [PID if n == WHO else f"c{i}" for i, n in enumerate(names)]
    clients = [dict(PROJECT, id=ids[i], client_name=n, event_count=1, pending_events=0, open_tasks=0, waiting=[], with_assistant=[], failed_events=0, to_confirm=0, last_activity=NOW, coming=[], finished=[]) for i, n in enumerate(names)]
    pages["listProjects"] = lambda a: clients

    # The home of the User, with all clients shown and the card about notices above them.
    ME.update(push_key="BPdj", notices={"phone": 0, "email": False, "text": False}, timezone_answered=True)
    for size, at in ((PHONE, "on a phone"), (DESK, "at the desk")):
        ctx, page = opened("/agent", size)
        row = page.locator("[data-tour='project-list'] li button", has_text=WHO)
        page.locator("main button", has_text="Show all").last.click()
        row.scroll_into_view_if_needed()
        page.evaluate("scrollBy(0, 90)")
        page.wait_for_timeout(300)
        was, seen = y(page), []
        for way in ("back", "arrow", "help"):
            if way == "help":
                page.get_by_role("button", name="Account menu").click()
                page.get_by_role("menuitem", name="Help").click()
                page.wait_for_url("**/help")
                page.wait_for_timeout(500)
            else:
                row.click()
                page.wait_for_url("**project=**")
                page.wait_for_timeout(500)
            if way == "arrow":
                page.locator("main button", has_text="All clients").first.click()
                page.wait_for_timeout(900)
            else:
                travel(page, "back")
            seen.append(y(page) if row.count() else None)
            if seen[-1] != was:
                break
        check(f"R158: {at} home stands where it was left, with all clients shown, by Back, by All clients and after Help", was > 500 and seen == [was] * 3, f"{was} {seen}")
        if row.count():
            row.click()
            page.wait_for_url("**project=**")
            page.locator("header a[aria-label='All clients']").click()
            page.wait_for_timeout(900)
        check(f"R158: {at} the name of the product starts home at the top", y(page) == 0 and row.count() == 0, f"{y(page)} {row.count()}")
        ctx.close()
    for k in ("push_key", "notices"):
        ME.pop(k, None)

    # The three long lists of the assistant.
    ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)
    first = S["tasks"][0]
    talk = lambda i, title, status="in_review", **more: dict(event(i, title, status), agent_id=UID, project_name="Dana Whitfield", error=None, escalation_note=None, no_retry=False, file_name=None, fact_count=3, resolved_count=0)
    notes = [dict(S["facts"][0], id=f"n{i}", origin="va", verdict="approved", statement=w) for i, w in enumerate(("Dana likes a big kitchen.", "Dana has two dogs.", "Dana works from home."))]
    talks = {"events": [talk(EV2 if n == WHO else f"e{i}", f"Call with {n}") for i, n in enumerate(names)], "processing": []}
    pages.update(
        vaTasks=lambda a: [dict(first, id=first["id"] if n == WHO else f"t{i}", title=f"Call {n}", project_name=n, status="in_progress") for i, n in enumerate(names)],
        vaCounts=lambda a: {"queue": 30, "tasks": 30, "checkin": 0, "mail": 0}, vaMessages=lambda a: {"waiting": 0}, userNote=lambda a: None, clientQuestions=lambda a: {"questions": []},
        vaQueue=lambda a: dict(talks, sources={"email": {"count_week": 0, "last_at": None}}, projects=[]),
        getEvent=lambda a: {"event": dict(event(EV2, "Call with Dana", "in_review"), source="transcript_upload"), "project": PROJECT, "facts": notes, "audioUrl": None, "position": {"index": 1, "total": 1}, "verify_by": None, "canReopen": False, "openItems": [], "ticketed": [], "escalated_by": None, "lead_answer": None, "handed_over": [], "lines": []},
        deleteFact=lambda a: {"ok": True})
    for view, word in (("projects", "Clients"), ("tasks", "Tickets"), ("queue", "Conversations")):
        ctx, page = opened(f"/va?view={view}&agent={UID}", DESK)
        row = page.locator("main button", has_text=WHO).first
        row.scroll_into_view_if_needed()
        page.evaluate("scrollBy(0, 120)")
        page.wait_for_timeout(300)
        was, seen = y(page), []
        for way in ("back", "arrow"):
            row.click()
            page.wait_for_url("**id=**")
            page.wait_for_timeout(700)
            if way == "arrow":
                page.locator("main button[aria-label='All clients'], main button[aria-label^='Back to']").first.click()
                page.wait_for_timeout(900)
            else:
                travel(page, "back")
            seen.append(y(page))
        check(f"R159: {word} stand where they were left, by Back and by the arrow", was > 300 and seen == [was] * 2, f"{was} {seen}")
        if view != "queue":
            row.click()
            page.wait_for_url("**id=**")
            page.wait_for_timeout(500)
            page.locator("nav[aria-label=Sections] button:visible", has_text=word).first.click()
            page.wait_for_timeout(900)
            check(f"R159: {word} pressed in the sidebar start at the top", y(page) == 0, str(y(page)))
        ctx.close()

    # The focus after Undo of a note that was removed, and after a conversation was moved.
    on = lambda page: page.evaluate("(() => { const e = document.activeElement; return [e.id, e.tagName, e.innerText?.trim().slice(0, 40)]; })()")
    ctx, page = opened(f"/va?view=event&agent={UID}&id={EV2}", DESK)
    page.locator("#fact-n1").click()
    page.locator("#fact-n1 button:text-is('Remove')").focus()
    page.keyboard.press("Enter")
    undo = page.locator("[data-undo-line] button:text-is('Undo')")
    undo.focus()
    page.keyboard.press("Enter")
    page.wait_for_timeout(300)
    at = on(page)
    check("R160: after Undo the keyboard is on the note that came back, and on none of its buttons", at[0] == "fact-n1" and page.locator("[data-undo-line]").count() == 0, str(at))
    ctx.close()
    talks.update(events=[], processing=[talk(f"e{i}", w, "failed") for i, w in enumerate(("Note about a roof", "Call about a fence", "Call about a pool"))])
    pages.update(moveEvent=lambda a: (talks["processing"].pop(0), {"ok": True, "client_name": "Alma Barnes"})[1], retryEvent=lambda a: {"ok": True})
    ctx, page = opened(f"/va?view=queue&agent={UID}", DESK)
    page.get_by_role("button", name="Move Note about a roof to another client").focus()
    page.keyboard.press("Enter")
    page.locator("[data-modal] select").select_option(label="Alma Barnes")
    page.locator("[data-modal] button:text-is('Move')").focus()
    page.keyboard.press("Enter")
    page.wait_for_function("!document.querySelector('main').innerText.includes('Note about a roof')")
    page.wait_for_timeout(500)
    at = on(page)
    page.keyboard.press("Enter")
    page.wait_for_timeout(300)
    check("R161: after a conversation was moved the keyboard is at the next one and on no button, so Enter tries nothing again", at[1] not in ("BUTTON", "BODY") and not any(f == "retryEvent" for f, _ in S["calls"]), str(at))
    ctx.close()

    # Forward, with the page of a deleted client behind.
    ME.clear()
    ME.update(before)
    gone = []
    pages.update(listProjects=lambda a: [c for c in clients[18:23] if c["id"] not in gone], deleteProject=lambda a: (gone.append(a["project_id"]), {"ok": True})[1], getProject=lambda a: dict(handle("getProject", a), events=[], tasks=[], facts=[], contacts=[], empty=True))
    for size, at in ((PHONE, "on a phone"), (DESK, "at the desk")):
        gone.clear()
        ctx, page = opened("/help", size)
        page.goto(f"{BASE}/agent")
        # A window that was closed leaves its entry on home, and the client comes after it.
        page.locator("main button:text-is('New request')").first.click()
        page.locator("[data-modal]").wait_for()
        page.keyboard.press("Escape")
        page.wait_for_selector("[data-modal]", state="detached")
        page.wait_for_timeout(500)
        page.locator("[data-tour='project-list'] li button", has_text=WHO).click()
        page.locator("[aria-label='Edit client']").click()
        page.locator("button:text-is('Delete client')").click()
        page.locator("[data-modal] button:text-is('Delete')").last.click()
        page.wait_for_selector("[data-tour='project-list']")
        page.wait_for_timeout(900)
        travel(page, "back")
        seen = [page.url.removeprefix(BASE)]
        for _ in range(2):
            travel(page, "forward")
            seen.append(page.url.removeprefix(BASE))
        check(f"R162: {at} Forward never goes back, also where a deleted client was", seen == ["/agent"] * 3, str(seen))
        page.wait_for_timeout(300)
        for _ in range(3):
            if page.url.endswith("/agent"):
                travel(page, "back")
        check(f"R162: {at} and Back still leaves", page.url.endswith("/help"), page.url)
        ctx.close()
    check("No script errors on the way back", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)
    S.clear()
    S.update(fresh_state())


def leaving(browser, session):
    """R98 to R105: every way out of a dialog does the same, nothing typed or chosen goes silently, and the page behind stays where it is."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    for k in ("moved", "own", "earlier", "files", "news", "question", "not_read", "said"):
        S.pop(k, None)
    errors, pages = [], {}
    clients = [dict(PROJECT, id=f"c{i}", client_name=f"Client {i}", event_count=1, pending_events=0, open_tasks=0, waiting=[], with_assistant=[], failed_events=0, to_confirm=0, last_activity=NOW, coming=[], finished=[]) for i in range(24)]
    PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        if fn in pages:
            S["calls"].append((fn, args))
        data = pages[fn](args) if fn in pages else handle(fn, args)
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data}))

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", reduced_motion="reduce", **{"viewport": {"width": 1440, "height": 900}, **more})
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.clock.set_fixed_time(NOW)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(1000)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    dialogs = lambda page: page.locator("[data-modal]").count()
    top = lambda page: page.locator("[data-modal]").last
    y = lambda page: page.evaluate("scrollY")

    def gone(page, left=0):
        """Until only so many dialogs stand, and what they leave behind is done."""
        page.wait_for_function("(n) => document.querySelectorAll('[data-modal]').length === n && !document.querySelector('[data-closing]')", arg=left)
        page.wait_for_timeout(100)

    def out(page, how):
        """Asks to leave the top dialog in one of the four ways."""
        page.wait_for_timeout(500)
        if how == "close":
            top(page).locator("button[aria-label='Close']").click()
        elif how == "escape":
            page.keyboard.press("Escape")
        elif how == "beside":
            page.mouse.click(8, 8)
        else:
            page.go_back()
        page.wait_for_timeout(100)

    # The page stays where it is after the phone's Back.
    pages["listProjects"] = lambda a: clients
    ctx, page = opened("/agent", **PHONE)
    page.wait_for_selector("[data-tour='project-list']")
    long = page.evaluate("history.length")

    def twice(first, then):
        """A dialog opened and closed at one place, and the page scrolled to another."""
        page.evaluate("(y) => scrollTo(0, y)", first)
        page.evaluate("[...document.querySelectorAll('main button')].find((b) => b.innerText === 'New request').click()")
        top(page).wait_for()
        out(page, "close")
        gone(page)
        page.evaluate("(y) => scrollTo(0, y)", then)
        page.wait_for_timeout(200)

    def account(name):
        page.click("header button[aria-haspopup]")
        page.locator(f"[role=menuitem]:has-text('{name}')").click()
        top(page).wait_for()

    twice(0, 300)
    account("Change password")
    out(page, "back")
    gone(page)
    page.wait_for_timeout(300)
    again = y(page)
    account("Your details")
    out(page, "back")
    gone(page)
    check("R98: after the phone's Back from a second and a third dialog the page is where it was", (again, y(page)) == (300, 300), f"{again} {y(page)}")
    check("R98: three dialogs one after another add one entry to the history at most", page.evaluate("history.length") <= long + 1, f"{long} {page.evaluate('history.length')}")
    twice(0, 250)
    page.evaluate("[...document.querySelectorAll('[data-tour=project-list] li button')].find((b) => b.getBoundingClientRect().top > 100).click()")
    page.locator("button:has-text('All clients')").wait_for()
    page.go_back()
    page.wait_for_selector("[data-tour='project-list']")
    page.wait_for_timeout(400)
    check("R98: and coming back from a client the list is where it was, also when a dialog was open before", y(page) == 250, str(y(page)))
    ctx.close()
    pages.clear()

    # Beside a dialog, at the desk.
    ctx, page = opened(f"/agent?project={PID}", viewport={"width": 1440, "height": 900})

    def fresh_window():
        page.locator("main button:text-is('New request')").click()
        top(page).wait_for()
        page.wait_for_timeout(500)

    def press(down, up, button="left"):
        page.mouse.move(*down)
        page.mouse.down(button=button)
        page.mouse.move(*up)
        page.mouse.up(button=button)
        page.wait_for_timeout(300)
        return dialogs(page)

    INSIDE, BESIDE = (720, 450), (40, 450)
    fresh_window()
    kept = {"right button": press(BESIDE, BESIDE, "right"), "began in the dialog": press(INSIDE, BESIDE), "ended in the dialog": press(BESIDE, INSIDE)}
    check("R99: a press beside a dialog that is not one whole press with the main button leaves it open", all(kept.values()), str(kept))
    if not dialogs(page):
        fresh_window()
    press(BESIDE, BESIDE)
    check("R99: a whole press beside it closes it, and the focus is on the button that opened it", dialogs(page) == 0 and page.evaluate("document.activeElement.innerText") == "New request", f"{dialogs(page)} {page.evaluate('document.activeElement.tagName')}")
    if dialogs(page):
        page.keyboard.press("Escape")
        gone(page)
    # A double click on Send. The window is lower once the request is sent, so the second press lands beside it.
    held = []
    pages["createUpload"] = lambda a: {"path": "a/b/leak.png", "token": "made-up"}
    page.route("**/storage/v1/**", lambda r: held.append(r))
    fresh_window()
    top(page).locator("textarea").first.fill("Look at the leak")
    top(page).locator("input[type=file]").set_input_files({"name": "leak.png", "mimeType": "image/png", "buffer": b"photo"})
    page.wait_for_timeout(300)
    spot = top(page).locator("button:text-is('Send to VA1')").bounding_box()
    at = spot["x"] + spot["width"] / 2, spot["y"] + spot["height"] / 2
    page.mouse.click(*at)
    page.wait_for_selector("[data-modal] >> text=Sending leak.png")
    beside = page.evaluate("([x, y]) => document.elementFromPoint(x, y).hasAttribute('data-modal')", at)
    page.mouse.click(*at, click_count=2)
    page.wait_for_timeout(300)
    check("R99: the second click on Send lands beside the lower window and does not stop the photo", beside and dialogs(page) == 1 and "Sending leak.png" in top(page).inner_text(), f"{beside} {dialogs(page)}")
    for r in held:
        r.fulfill(status=200, content_type="application/json", body="{}")
    ctx.close()
    pages.clear()
    S.update(fresh_state())

    # One way out, whichever it is.
    def as_va():
        ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)

    def as_user():
        ME.clear()
        ME.update(copy.deepcopy(before))

    asks = lambda page: next(iter(top(page).locator(":text('Leave without saving?')").all_inner_texts()), None)
    on = lambda page: page.evaluate("(document.activeElement.innerText || document.activeElement.value || document.activeElement.tagName).slice(0, 40)")

    def answer_it(page, how):
        page.wait_for_timeout(450)
        top(page).locator(f"button:text-is('{how}')").click()
        page.wait_for_timeout(100)

    WORDS, FILE, BOTH = "Leave without saving? What you typed here will be lost.", "Leave without saving? The file you chose will be lost.", "Leave without saving? What you typed and the file you chose will be lost."
    as_va()
    pages.update(listProjects=lambda a: clients, vaCounts=lambda a: {"queue": 0, "tasks": 0, "checkin": 0, "mail": 0}, vaMessages=lambda a: {"waiting": 0}, clientQuestions=lambda a: {"questions": []})
    ctx, page = opened(f"/va?view=projects&agent={UID}")
    new_client = page.locator("main button:text-is('New client')")
    name = lambda: top(page).locator("input").first
    new_client.click()
    name().fill("Harriet Boon")
    seen = {}
    for how in ("close", "escape", "beside", "back"):
        out(page, how)
        seen[how] = (dialogs(page), dialogs(page) and asks(page), dialogs(page) and name().input_value(), on(page))
        if not dialogs(page):
            new_client.click()
            name().fill("Harriet Boon")
            continue
        if asks(page):
            answer_it(page, "Keep editing")
        seen[how] += (asks(page), on(page))
    check("R100: the X, Escape, a press beside and Back all ask before typed words are lost, and Keep editing leads back into the field", all(v == (1, WORDS, "Harriet Boon", "Keep editing", None, "Harriet Boon") for v in seen.values()), str(seen))
    out(page, "escape")
    page.keyboard.press("Escape")
    check("R100: Escape on the question is Keep editing", dialogs(page) == 1 and asks(page) is None and on(page) == "Harriet Boon", f"{dialogs(page)} {on(page)}")
    if dialogs(page):
        out(page, "close")
        answer_it(page, "Discard")
        gone(page)
    new_client.click()
    page.wait_for_timeout(200)
    check("R100: Discard closes it, and opened again it is empty", name().input_value() == "", name().input_value())
    out(page, "escape")
    gone(page)
    ctx.close()
    pages.clear()
    as_user()
    # A second tap where the X was, on a phone. The question has moved the sheet up by then.
    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    fresh_window()
    top(page).locator("textarea").first.fill("Look at the leak")
    top(page).locator("input[type=file]").set_input_files({"name": "leak.png", "mimeType": "image/png", "buffer": b"photo"})
    page.wait_for_timeout(500)
    spot = top(page).locator("button[aria-label='Close']").bounding_box()
    for _ in range(2):
        page.touchscreen.tap(spot["x"] + spot["width"] / 2, spot["y"] + spot["height"] / 2)
        page.wait_for_timeout(60)
    check("R100: a double tap on the X asks, and does not answer as well", dialogs(page) == 1 and asks(page) is not None, str(dialogs(page)))
    ctx.close()
    # A dialog on a dialog: only the upper one goes.
    done = S["tasks"][1]
    done.update(status="delivered", delivered_at=NOW)
    pages["getTask"] = lambda a: dict(handle("getTask", a), files=[{"id": "file1", "project_id": PID, "task_id": done["id"], "event_id": None, "kind": "deliverable", "status": "delivered", "name": "List.pdf", "path": "a/b/list.pdf", "url": None, "size": 60, "mime": "application/pdf", "note": None, "uploaded_by": "va1", "uploaded_role": "va", "uploaded_by_name": "VA1 Reyes", "delivered_by": "VA1 Reyes", "created_at": NOW}])
    ctx, page = opened(f"/agent?project={PID}&request={done['id']}")
    page.click("[data-modal] button:text-is('Ask for changes')")
    page.wait_for_function("document.querySelectorAll('[data-modal]').length === 2")
    top(page).locator("textarea").fill("Shorter, please.")
    out(page, "close")
    first = dialogs(page), "Leave without" in page.inner_text("body")
    out(page, "close")
    gone(page)
    check("R100: with a dialog on a dialog the X closes one after the other, and nobody asks about words that are kept", first == (1, False), str(first))
    ctx.close()
    pages.clear()
    S.update(fresh_state())

    # The dialogs of the User. Each look: how it was left, what was asked, how many dialogs still stood.
    def shut(page):
        """Everything closed, whatever is asked."""
        for _ in range(6):
            if not dialogs(page):
                break
            if asks(page):
                answer_it(page, "Discard")
            else:
                out(page, "escape")
        gone(page)

    line = lambda page: page.locator("[data-modal] >> text=Restored from earlier.").count() == 1
    fields = lambda page: top(page).evaluate("(d) => [...d.querySelectorAll('textarea, input:not([type=file]):not([type=radio]):not([type=checkbox])')].map((e) => e.value)")
    PHOTO = {"name": "leak.png", "mimeType": "image/png", "buffer": b"photo"}

    def begin(page, press):
        press()
        top(page).wait_for()
        page.wait_for_timeout(300)

    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    ask_for = lambda: begin(page, lambda: page.click("main button:text-is('New request')"))
    ask_for()
    top(page).locator("textarea").first.fill("Look at the leak")
    top(page).locator("input[type=file]").set_input_files(PHOTO)
    out(page, "close")
    first = dialogs(page) and asks(page)
    shut(page)
    ask_for()
    check("R101: New request names the words and the photo, and Discard clears both", first == BOTH and fields(page) == ["", ""] and not line(page) and "leak.png" not in top(page).inner_text(), f"{first} {fields(page)}")
    top(page).locator("textarea").first.fill("Look at the leak")
    out(page, "back")
    first = dialogs(page)
    shut(page)
    ask_for()
    check("R101: words alone are kept without a question, and it says so", first == 0 and fields(page)[0] == "Look at the leak" and line(page), f"{first} {fields(page)}")
    top(page).locator("button:text-is('Cancel')").click()
    gone(page)
    ask_for()
    top(page).locator("button:text-is('Add a day you need it by')").click()
    top(page).locator("input[type=date]").fill("2027-01-15")
    out(page, "close")
    shut(page)
    ask_for()
    check("R101: a day alone is there again", "2027-01-15" in fields(page) and line(page), str(fields(page)))
    if "2027-01-15" in fields(page):
        top(page).locator("button:text-is('Clear text')").click()
    shut(page)
    # A photo that is on its way is not lost, so nothing asks. The words of an edit are asked about, once they are other words.
    S["tasks"][0].update(status="received", is_request=True)
    page.goto(f"{BASE}/agent?project={PID}&request={S['tasks'][0]['id']}")
    edit = lambda: begin(page, lambda: page.click("[data-modal] button:text-is('Edit request')"))
    pages["updateTask"] = lambda a: (S["tasks"][0].update(title=a["title"]), S["tasks"][0])[1]
    edit()
    out(page, "close")
    first = dialogs(page)
    edit()
    top(page).locator("textarea").first.fill("Look up the tax rates")
    out(page, "escape")
    asked = dialogs(page) == 2 and asks(page)
    if dialogs(page) == 1:
        edit()
        top(page).locator("textarea").first.fill("Look up the tax rates")
    elif asked:
        answer_it(page, "Keep editing")
    top(page).locator("button:text-is('Save')").click()
    page.wait_for_function("document.querySelectorAll('[data-modal]').length === 1")
    check("R101: Edit request asks only when something was changed, and a save closes it without a question", (first, asked) == (1, WORDS) and last_call("updateTask")["title"] == "Look up the tax rates", f"{first} {asked}")
    pages.pop("updateTask")
    ctx.close()

    # Ask for changes says that the words are from before.
    done = S["tasks"][1]
    done.update(status="delivered", delivered_at=NOW)
    pages["getTask"] = lambda a: dict(handle("getTask", a), files=[{"id": "file1", "project_id": PID, "task_id": done["id"], "event_id": None, "kind": "deliverable", "status": "delivered", "name": "List.pdf", "path": "a/b/list.pdf", "url": None, "size": 60, "mime": "application/pdf", "note": None, "uploaded_by": "va1", "uploaded_role": "va", "uploaded_by_name": "VA1 Reyes", "delivered_by": "VA1 Reyes", "created_at": NOW}])
    ctx, page = opened(f"/agent?project={PID}&request={done['id']}", **PHONE)
    change = lambda: begin(page, lambda: page.click("[data-modal] button:text-is('Ask for changes')"))
    change()
    new = line(page)
    top(page).locator("textarea").fill("Shorter, please.")
    out(page, "close")
    change()
    check("R101: Ask for changes says that its words are from before", not new and line(page) and fields(page) == ["Shorter, please."], str(fields(page)))
    if line(page):
        page.click("[data-modal] button:text-is('Clear text')")
        page.wait_for_timeout(100)
        check("R101: Clear text empties it and the line goes", fields(page) == [""] and not line(page), str(fields(page)))
    ctx.close()
    pages.clear()
    S.update(fresh_state())

    # A new client of the User.
    pages["listProjects"] = lambda a: clients
    ctx, page = opened("/agent", **PHONE)
    add = lambda: begin(page, lambda: page.click("main button:text-is('New client')"))
    add()
    top(page).locator("input").fill("Harriet Boon")
    out(page, "close")
    first = dialogs(page)
    shut(page)
    page.reload()
    page.wait_for_selector("[data-tour='project-list']")
    add()
    there = fields(page), line(page)
    top(page).locator("button:text-is('Cancel')").click()
    gone(page)
    add()
    check("R101: the name of a new client is kept, also over a reload, and says so. Cancel clears it", (first, there, fields(page), line(page)) == (0, (["Harriet Boon"], True), [""], False), f"{first} {there} {fields(page)}")
    shut(page)
    # The account menu.
    ME["phone"] = "+13105550100"
    account("Change password")
    top(page).locator("input").nth(1).fill("a new password")
    out(page, "escape")
    new = dialogs(page) and asks(page)
    shut(page)
    account("Change password")
    page.wait_for_timeout(300)
    check("R101: a new password that was typed is asked about, and never kept", new == WORDS and fields(page) == ["", ""], f"{new} {fields(page)}")
    top(page).locator("input").first.fill("the current one")
    out(page, "close")
    alone = dialogs(page)
    shut(page)
    account("Your details")
    out(page, "close")
    untouched = dialogs(page)
    if not untouched:
        account("Your details")
    top(page).locator("input[type=tel]").fill("310 555 0199")
    out(page, "close")
    asked = dialogs(page) and asks(page)
    shut(page)
    check("R101: Your details asks when the number was changed, and not when nothing was", (alone, untouched, asked) == (0, 0, WORDS), f"{alone} {untouched} {asked}")
    ME.pop("phone", None)
    ctx.close()
    pages.clear()

    # A contact typed in Edit client.
    pages["getProject"] = lambda a: dict(handle("getProject", a), contacts=[])
    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    pencil = lambda: begin(page, lambda: page.click("[aria-label='Edit client']"))
    pencil()
    new = line(page)
    top(page).locator("[aria-label='Phone number']").fill("206 555 0144")
    out(page, "back")
    first = dialogs(page)
    shut(page)
    pencil()
    check("R101: a number typed in Edit client is kept without a question, and it says so", (new, first, line(page)) == (False, 0, True) and "206 555 0144" in fields(page), f"{new} {first} {fields(page)}")
    top(page).locator("input").first.fill("Dana Whitfeld")
    out(page, "close")
    asked = dialogs(page) and asks(page)
    shut(page)
    pencil()
    check("R101: with another name for the client it asks, and Discard clears what was typed", asked == WORDS and fields(page)[0] == PROJECT["client_name"] and "206 555 0144" not in fields(page) and not line(page), f"{asked} {fields(page)}")
    ctx.close()
    pages.clear()

    # Add conversation on the phone.
    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    TAPE = {"name": "walk.m4a", "mimeType": "audio/mp4", "buffer": b"sound"}
    say = lambda: begin(page, lambda: page.click("main button:text-is('Add conversation')"))
    kind = lambda name: page.locator("[data-modal] li button", has_text=name).click()
    step_back = lambda: page.click("[data-modal] button:text-is('Back')")
    has = lambda words: words in top(page).inner_text()
    pick = lambda file: page.set_input_files("[data-modal] input[type=file]", file)
    say()
    kind("Recording")
    pick(TAPE)
    out(page, "close")
    asked = dialogs(page) and asks(page)
    if asked:
        answer_it(page, "Keep editing")
    there = dialogs(page) == 1 and has("walk.m4a")
    if dialogs(page):
        out(page, "back")
    shut(page)
    say()
    kind("Recording")
    check("R102: a chosen recording is asked about. Keep editing leaves it there, and Discard lets it go", asked == FILE and there and not has("walk.m4a"), f"{asked} {there}")
    pick(TAPE)
    step_back()
    kind("Recording")
    check("R102: a step back and the same kind again brings the recording back", has("walk.m4a"), top(page).inner_text())
    if not has("walk.m4a"):
        pick(TAPE)
    step_back()
    kind("Note")
    top(page).locator("textarea").fill("Call Dana")
    out(page, "escape")
    first = dialogs(page)
    shut(page)
    say()
    note = lambda: next(iter(fields(page)), None)
    check("R102: another kind drops it, and a short note is kept without a question, and says so", first == 0 and note() == "Call Dana" and line(page), f"{first} {fields(page)}")
    if line(page):
        step_back()
    kind("File or photo")
    pick(PHOTO)
    out(page, "close")
    asked = dialogs(page) and asks(page)
    if asked:
        answer_it(page, "Keep editing")
        top(page).locator("button[aria-label='Remove leak.png']").click()
        out(page, "close")
    first = dialogs(page)
    shut(page)
    say()
    check("R102: a note and a photo are both named. With the photo taken out it closes, and the note is kept", (asked, first, note()) == (BOTH, 0, "Call Dana"), f"{asked} {first} {fields(page)}")
    if line(page):
        step_back()
    kind("Recording")
    pick(TAPE)
    page.locator("[data-modal] button[aria-label='Remove walk.m4a']").click(timeout=2000) if page.locator("[data-modal] button[aria-label='Remove walk.m4a']").count() else None
    check("R102: one recording can be taken out as well", not has("walk.m4a"), top(page).inner_text())
    if not has("walk.m4a"):
        pick(TAPE)
    out(page, "close")
    shut(page)
    say()
    check("R102: Discard clears the note too, as the question said", not dialogs(page) or (not line(page) and has("Text messages")), top(page).inner_text())
    ctx.close()

    # The VA's dialogs.
    as_va()
    notes = {"body": "Calls in the morning.", "phone": None, "email": "user@example.test", "updated_at": NOW, "updated_by": "VA1"}
    detail = {"event": dict(event(EV2, "Call with Dana", "in_review"), source="transcript_upload"), "project": PROJECT, "facts": [], "audioUrl": None, "position": {"index": 1, "total": 1}, "verify_by": None, "canReopen": False, "openItems": [], "ticketed": [], "escalated_by": None, "lead_answer": None, "handed_over": [],
              "lines": [{"id": "line0", "event_id": EV2, "idx": 0, "start_ms": None, "speaker": "Jarvis", "text": "Hi Dana, how did the visit go?"}]}
    ticket = dict(S["tasks"][0], title="Order yard signs", status="in_progress", eta="2026-12-15T17:00:00+00:00", eta_older=False, promised=None, day_met=False, day_kind=None, day_time=None, corrected=None, new_message=None, changed_since=[], agent_name="Jarvis Lin", maybe_dropped=None)
    pages.update(listProjects=lambda a: clients, vaCounts=lambda a: {"queue": 0, "tasks": 0, "checkin": 0, "mail": 0}, vaMessages=lambda a: {"waiting": 0}, clientQuestions=lambda a: {"questions": []}, vaTasks=lambda a: [ticket], userNote=lambda a: notes, getEvent=lambda a: detail,
                 getTask=lambda a: {"task": ticket, "project": PROJECT, "messages": [], "files": [], "contextEvents": [], "draft": None})
    ctx, page = opened(f"/va?view=tasks&agent={UID}")
    log = lambda: begin(page, lambda: page.click("main button:has-text('Log a request')"))
    log()
    top(page).locator("input:not([type=file])").first.fill("Shortlist homes")
    out(page, "back")
    first = dialogs(page) and (asks(page) or "open")
    shut(page)
    log()
    check("R104: Log a request keeps words without a question", first == 0 and fields(page)[0] == "Shortlist homes" and line(page), f"{first} {fields(page)}")
    top(page).locator("input:not([type=file])").first.fill("Shortlist homes")
    top(page).locator("input[type=file]").set_input_files(PHOTO)
    page.wait_for_timeout(100)
    out(page, "close")
    asked = dialogs(page) and asks(page)
    shut(page)
    log()
    check("R104: with a screenshot it names both, and Discard clears both", asked == BOTH and fields(page)[0] == "" and not line(page) and "leak.png" not in top(page).inner_text(), f"{asked} {fields(page)}")
    shut(page)
    # About a User: private words, so they are put away nowhere, and leaving the page asks.
    warned = "() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"
    about = lambda: begin(page, lambda: page.locator("button:text-is('About Jarvis'):visible").first.click())
    about()
    new = line(page), page.evaluate(warned)
    top(page).locator("textarea").fill("Calls in the morning. Never on Friday.")
    out(page, "back")
    first = dialogs(page)
    shut(page)
    reload = page.evaluate(warned)
    about()
    check("R104: About a User keeps its words without a question and says so, and leaving the page asks", (new, first, reload, line(page)) == ((False, False), 0, True, True) and "Never on Friday" in fields(page)[0], f"{new} {first} {reload} {fields(page)}")
    if line(page):
        page.click("[data-modal] button:text-is('Start over')")
        page.wait_for_timeout(100)
        check("R104: Start over brings back the saved text", fields(page) == [notes["body"]] and not page.evaluate(warned), str(fields(page)))
    ctx.close()
    ctx, page = opened(f"/va?view=project&agent={UID}&id={PID}&tab=tickets&task={ticket['id']}")
    stop = lambda: begin(page, lambda: page.locator("main button:text-is('Cancel ticket')").first.click())
    stop()
    top(page).locator("textarea").fill("Jarvis called it off")
    out(page, "close")
    asked = dialogs(page) and asks(page)
    shut(page)
    stop()
    check("R104: the reason of Cancel ticket is asked about", asked == WORDS and fields(page) == [""], f"{asked} {fields(page)}")
    shut(page)
    # The minutes of a ticket that is ready to go out, and a link.
    pages["getTask"] = lambda a: {"task": ticket, "project": PROJECT, "messages": [], "files": [{"id": "file1", "project_id": PID, "task_id": ticket["id"], "event_id": None, "kind": "deliverable", "status": "draft", "name": "List.pdf", "path": "a/b/list.pdf", "url": None, "size": 60, "mime": "application/pdf", "note": None, "uploaded_by": UID, "uploaded_role": "va", "uploaded_by_name": "Patrick Reyes", "created_at": NOW}], "contextEvents": [], "draft": None}
    page.reload()
    page.locator("main button:text-is('Deliver to Jarvis')").first.wait_for()
    page.wait_for_timeout(500)
    send = lambda: begin(page, lambda: page.locator("main button:text-is('Deliver to Jarvis')").first.click())
    send()
    out(page, "close")
    untouched = dialogs(page)
    if not untouched:
        send()
    top(page).locator("input").first.fill("25")
    out(page, "escape")
    asked = dialogs(page) and asks(page)
    shut(page)
    send()
    check("R104: minutes typed in Deliver are asked about, and not when none were typed", (untouched, asked) == (0, WORDS) and "25" not in fields(page), f"{untouched} {asked} {fields(page)}")
    shut(page)
    link = lambda: begin(page, lambda: page.locator("main button:text-is('Add link')").first.click())
    seen = []
    for at in (0, 1):
        link()
        top(page).locator("input").nth(at).fill("docs.example.test/list")
        out(page, "beside")
        seen.append((dialogs(page) and asks(page)) or None)
        shut(page)
    link()
    check("R104: a link typed in Add link is asked about, and so is its name alone", seen == [WORDS, WORDS] and fields(page) == ["", ""], f"{seen} {fields(page)}")
    shut(page)
    ctx.close()
    ctx, page = opened(f"/va?view=projects&agent={UID}")
    more = lambda: begin(page, lambda: page.locator("main button:text-is('New client')").first.click())
    more()
    top(page).locator("input").first.fill("Harriet Boon")
    out(page, "back")
    asked = dialogs(page) and asks(page)
    shut(page)
    more()
    check("R104: a new client of the VA is asked about, and Discard clears it", asked == WORDS and fields(page)[0] == "", f"{asked} {fields(page)}")
    ctx.close()
    ctx, page = opened(f"/va?view=event&agent={UID}&id={EV2}")
    up = lambda: begin(page, lambda: page.click("main button:text-is('Escalate')"))
    up()
    top(page).locator("textarea").fill("The voices cannot be told apart")
    out(page, "escape")
    asked = dialogs(page) and asks(page)
    shut(page)
    up()
    check("R104: the reason of Escalate is asked about", asked == WORDS and fields(page) == [""], f"{asked} {fields(page)}")
    shut(page)
    wrong = lambda: begin(page, lambda: page.click("main button:text-is('Wrong client')"))
    wrong()
    top(page).locator("select").select_option("new")
    out(page, "close")
    untouched = dialogs(page)
    if not untouched:
        wrong()
        top(page).locator("select").select_option("new")
    top(page).locator("input").fill("Harriet Boon")
    out(page, "close")
    asked = dialogs(page) and asks(page)
    shut(page)
    check("R104: a new client typed in Wrong client is asked about, and a choice alone is not", (untouched, asked) == (0, WORDS), f"{untouched} {asked}")
    ctx.close()
    # The lead answers a VA who passed a conversation on.
    ME["profile"].update(role="admin")
    detail["event"].update(status="escalated", escalation_note="Who is speaking?")
    detail["escalated_by"] = {"id": "va2", "name": "Rosa Lind"}
    ctx, page = opened(f"/va?view=event&agent={UID}&id={EV2}")
    reply = lambda: begin(page, lambda: page.click("main button:text-is('Answer')"))
    reply()
    top(page).locator("textarea").fill("The second voice is Dana")
    out(page, "escape")
    first = dialogs(page)
    shut(page)
    page.reload()
    page.locator("main button:text-is('Answer')").wait_for()
    page.wait_for_timeout(500)
    reply()
    there = fields(page), line(page)
    top(page).locator("button:text-is('Cancel')").click()
    gone(page)
    reply()
    check("R104: the lead's answer is kept, also over a reload, and says so. Cancel clears it", (first, there, fields(page), line(page)) == (0, (["The second voice is Dana"], True), [""], False), f"{first} {there} {fields(page)}")
    ctx.close()
    pages.clear()
    as_user()

    # The admin's dialogs.
    ME["profile"].update(role="admin")
    ways = {"notify": "off", "brief": "off", "phone": "+13105550100", "devices": 0}
    person = lambda id, name, role, **more: {"id": id, "name": name, "role": role, "email": f"{id}@example.test", "timezone": "America/Los_Angeles", "company": "Lin Homes", "assigned_agent_ids": [], "served_by": [], "contact": ways, "last_seen_at": NOW, **more}
    pages.update(adminListUsers=lambda a: [person("u5", "Jarvis Lin", "agent", served_by=["va1"]), person("va1", "Rosa Lind", "va", assigned_agent_ids=["u5"]), person(UID, "Dora Admin", "admin")], reachStatus=lambda a: {"email": True, "sms": True}, adminService=lambda a: {"ok": True, "checks": [], "items": []},
                 adminCreateUser=lambda a: person("u6", a["name"], "va"), adminResetPassword=lambda a: {"email": "u5@example.test"}, adminAccountHolds=lambda a: {"clients": 0, "conversations": 0, "requests": 0, "work": False})
    ctx, page = opened("/admin", viewport={"width": 1440, "height": 900})
    add = lambda: begin(page, lambda: page.locator("main button:text-is('Add person')").first.click())
    add()
    out(page, "escape")
    untouched = dialogs(page)
    if not untouched:
        add()
    top(page).locator("input[type=email]").fill("new@example.test")
    out(page, "beside")
    asked = dialogs(page) and asks(page)
    if asked:
        answer_it(page, "Keep editing")
        top(page).locator("[role=radio]:text-is('VA')").click()
        top(page).locator("input").first.fill("Ben Alder")
        top(page).locator("button:text-is('Create account')").click()
        page.wait_for_selector("[data-modal] h2:has-text('Send Ben')")
        out(page, "close")
    made = dialogs(page)
    shut(page)
    check("R105: Add person asks once something was typed, and not after the account was made", (untouched, asked, made) == (0, WORDS, 0), f"{untouched} {asked} {made}")
    change = lambda: begin(page, lambda: page.click("[aria-label='Edit Jarvis Lin']"))
    change()
    out(page, "close")
    untouched = dialogs(page)
    if not untouched:
        change()
    top(page).locator("input").first.fill("Jarvis Linden")
    out(page, "back")
    asked = dialogs(page) and asks(page)
    if asked:
        answer_it(page, "Keep editing")
        top(page).locator("button.mr-auto").click()
        page.wait_for_function("document.querySelectorAll('[data-modal]').length === 2")
        page.wait_for_timeout(300)
        out(page, "escape")
    stays = dialogs(page) == 1 and fields(page)[0]
    shut(page)
    check("R105: Edit asks once a field is changed, and stays under the window that closes the account", (untouched, asked, stays) == (0, WORDS, "Jarvis Linden"), f"{untouched} {asked} {stays}")
    change()
    top(page).locator("button.mr-auto").click()
    page.wait_for_function("document.querySelector('[data-modal] h2')?.innerText.startsWith('Close')")
    page.wait_for_timeout(300)
    out(page, "escape")
    gone(page)
    check("R117: Close account opened from Edit gives the focus back to the button of that person", page.evaluate("document.activeElement.ariaLabel") == "Edit Jarvis Lin", page.evaluate("document.activeElement.tagName"))
    turn = lambda: begin(page, lambda: page.click("[aria-label='Reset password for Jarvis Lin']"))
    turn()
    # This field has the focus from the start and marks its words whenever it gets it.
    page.keyboard.type("Zed")
    out(page, "close")
    if asks(page):
        answer_it(page, "Keep editing")
    page.keyboard.type("Q")
    check("R100: Keep editing leads back into the field of Reset password, and the next letter comes after the others", fields(page) == ["ZedQ"], str(fields(page)))
    shut(page)
    turn()
    out(page, "close")
    untouched = dialogs(page)
    if not untouched:
        turn()
    top(page).locator("input").fill("river stone lamp 42")
    out(page, "escape")
    asked = dialogs(page) and asks(page)
    if asked:
        answer_it(page, "Keep editing")
        top(page).locator("button:text-is('Change password')").click()
        page.wait_for_selector("[data-modal] h2:has-text('the new password')")
        out(page, "close")
    made = dialogs(page)
    shut(page)
    check("R105: Reset password asks when the password is another one than was filled in, and not once it is changed", (untouched, asked, made) == (0, WORDS, 0), f"{untouched} {asked} {made}")
    ctx.close()
    pages.clear()
    as_user()

    check("No script errors on the way out of the dialogs", not errors, "; ".join(errors)[:300])
    ME.clear()
    ME.update(before)


def repairs(pw, session):
    """R92, R93: a dialog holds the keyboard and the page behind, and small repairs. The scrollbars of this browser take room, as on Windows."""
    before = copy.deepcopy(ME)
    S.update(fresh_state())
    for k in ("moved", "own", "earlier", "files", "news", "question", "not_read", "said"):
        S.pop(k, None)
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"], ignore_default_args=["--hide-scrollbars"])
    errors = []
    base = S["tasks"][1]
    tickets = [dict(base, id=f"t{i}", number=i + 1, title=f"Order yard sign {i + 1}", status="in_progress", eta=None, eta_older=False, promised=None, day_met=False, day_kind=None, day_time=None) for i in range(30)]
    pages = {
        "vaCounts": lambda a: {"queue": 0, "tasks": 30, "checkin": 0, "mail": 0},
        "vaMessages": lambda a: {"waiting": 0},
        "vaTasks": lambda a: tickets,
        "userNote": lambda a: {"body": "", "phone": None, "email": "user@example.test", "updated_at": None, "updated_by": None},
        "getEvent": lambda a: {"event": dict(event(EV2, "Call with Dana", "in_review"), source="transcript_upload"), "project": PROJECT, "facts": [], "audioUrl": None, "position": {"index": 1, "total": 1}, "verify_by": None, "canReopen": False, "openItems": [], "ticketed": [], "escalated_by": None, "lead_answer": None, "handed_over": [],
                               "lines": [{"id": f"line{i}", "event_id": EV2, "idx": i, "start_ms": None, "speaker": who, "text": words} for i, (who, words) in enumerate([("Jarvis", "Hi Dana, how did the visit go?"), ("Dana", "The kitchen is small. A new kitchen costs $30,000."), ("Jarvis", "I will ask about the roof.")])]},
    }

    def answer(route):
        body = json.loads(route.request.post_data or "{}")
        fn, args = body.get("fn"), body.get("args") or {}
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": pages[fn](args) if fn in pages else handle(fn, args)}))

    PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}

    def opened(path, **more):
        ctx = browser.new_context(timezone_id="America/Los_Angeles", **{"viewport": {"width": 1440, "height": 900}, **more})
        ctx.add_init_script(f"localStorage.setItem('sb-crrrdtqdkocgwrxvxqcd-auth-token', {json.dumps(json.dumps(session))});")
        page = ctx.new_page()
        page.clock.set_fixed_time(NOW)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api/rpc", answer)
        page.route("**://*.supabase.co/**", lambda r: r.abort())
        page.goto(f"{BASE}{path}")
        page.locator("header").wait_for()
        page.wait_for_timeout(1000)
        while page.locator("button:text-is('Got it')").count():
            page.locator("button:text-is('Got it')").first.click()
            page.wait_for_timeout(300)
        return ctx, page

    # The two unseen edges of a dialog hand the focus on. One that keeps it is not a place inside.
    has_focus = lambda page: page.evaluate("[...document.querySelectorAll('[data-modal]')].pop().contains(document.activeElement) && !document.activeElement.hasAttribute('data-edge')")
    on = lambda page: page.evaluate("document.activeElement.ariaLabel || document.activeElement.innerText || document.activeElement.tagName")

    def walk(page, key, times):
        """Presses a key so often, and says after each press whether the focus is in the top dialog."""
        out = []
        for _ in range(times):
            page.keyboard.press(key)
            out.append(has_focus(page))
        return out

    def wheel(page, x, y):
        page.mouse.move(x, y)
        at = page.evaluate("scrollY")
        page.mouse.wheel(0, 500)
        page.wait_for_timeout(300)
        return page.evaluate("scrollY") - at

    def as_va():
        ME.update(profile=dict(ME["profile"], name="Patrick Reyes", role="va", onboarded_at="2026-01-05T00:00:00+00:00"), agents=[{"id": UID, "name": "Jarvis Lin", "company": None, "timezone": "America/Los_Angeles", "pending_events": 0}], assistant=None)

    def as_user():
        ME.clear()
        ME.update(copy.deepcopy(before))

    # The VA logs a request over a long list.
    as_va()
    ctx, page = opened(f"/va?view=tasks&agent={UID}")
    page.get_by_text("Order yard sign 30", exact=True).wait_for()
    PLACES = "() => [innerWidth - document.documentElement.clientWidth, ...['header', 'h1', '[role=tablist]', 'header button:last-of-type'].flatMap((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right]; })]"
    rest = page.evaluate(PLACES)
    row = page.evaluate("(() => { const e = document.querySelector('[role=tablist]'); return [e.offsetWidth - e.clientWidth, e.offsetHeight]; })()")
    check("R93: the row of tabs has no scrollbar of its own", row == [0, 40], str(row))
    page.click("button:has-text('Log a request')")
    page.wait_for_selector("[data-modal] textarea")
    page.wait_for_timeout(400)
    over = page.evaluate(PLACES)
    check("R92: where the scrollbar takes room it goes while a dialog is open, and nothing moves sideways", rest[0] > 0 and over[0] == 0 and over[1:] == rest[1:], f"{rest} {over}")
    check("R92: twelve times Tab and more stay in Log a request", all(walk(page, "Tab", 14)))
    page.locator("[data-modal] button[aria-label='Close']").focus()
    page.keyboard.press("Shift+Tab")
    last = on(page)
    page.keyboard.press("Tab")
    check("R92: Shift+Tab from the first control goes to the last, and Tab from there to the first", (last, on(page)) == ("Create ticket", "Close"), f"{last}, {on(page)}")
    moved = wheel(page, 60, 800), wheel(page, 720, 450)
    check("R92: the wheel over the backdrop and over the dialog leaves the page behind where it is", moved == (0, 0) and page.locator("[data-modal]").count() == 1, str(moved))
    page.keyboard.press("Escape")
    page.wait_for_selector("[data-modal]", state="detached")
    page.wait_for_timeout(300)
    check("R92: closed, the scrollbar is back, nothing has moved and the page scrolls", page.evaluate(PLACES) == rest and wheel(page, 60, 800) > 0, f"{rest} {page.evaluate(PLACES)}")
    ctx.close()
    as_user()

    # A dialog on a dialog, on a low window so that the page behind has something to scroll.
    ctx, page = opened(f"/agent?project={PID}&request={base['id']}", viewport={"width": 1440, "height": 420})
    page.click("[data-modal] button:text-is('Edit request')")
    page.wait_for_function("document.querySelectorAll('[data-modal]').length === 2")
    inside = walk(page, "Tab", 20) + walk(page, "Shift+Tab", 20)
    check("R92: with a dialog on a dialog the upper one has the keyboard, and the page stands", all(inside) and wheel(page, 40, 400) == 0, str(inside))
    page.keyboard.press("Escape")
    page.wait_for_function("document.querySelectorAll('[data-modal]').length === 1")
    check("R92: the lower one has it then, and the page still stands", all(walk(page, "Tab", 20)) and wheel(page, 40, 400) == 0)
    page.keyboard.press("Escape")
    page.wait_for_selector("[data-modal]", state="detached")
    page.wait_for_timeout(300)
    check("R92: with both closed the page scrolls again", wheel(page, 40, 400) > 0)
    ctx.close()

    # The sheet on a phone.
    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    page.click("button:text-is('New request')")
    page.wait_for_selector("[data-modal] textarea")
    page.wait_for_timeout(500)
    page.locator("[data-modal] input[type=file]").set_input_files({"name": "sign.png", "mimeType": "image/png", "buffer": b"x"})
    page.go_back()
    page.wait_for_selector("[data-modal] >> text=Leave without saving?")
    walked = walk(page, "Tab", 20)
    check("R92: on a phone Back still asks before a photo is lost, and the keyboard stays in the sheet", page.locator("[data-modal]").count() == 1 and f"project={PID}" in page.url and all(walked), str(walked))

    def drag(y, to):
        at, touch = page.evaluate("scrollY"), ctx.new_cdp_session(page)
        touch.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 195, "y": y}]})
        for i in range(1, 11):
            touch.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 195, "y": y + (to - y) * i / 10}]})
            page.wait_for_timeout(16)
        touch.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(500)
        return page.evaluate("scrollY") - at

    top = page.locator("[data-modal] [role=dialog]").bounding_box()["y"]
    still = drag(top - 10, 5), drag(top + 30, 5)
    page.click("[data-modal] button:text-is('Discard')")
    page.wait_for_selector("[data-modal]", state="detached")
    page.wait_for_timeout(300)
    check("R92: a finger on the sheet or beside it leaves the page behind where it is, and moves it once the sheet is closed", still == (0, 0) and drag(600, 300) > 0, str(still))
    ctx.close()

    # A day field that was opened and left empty.
    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    S["calls"].clear()
    page.click("button:text-is('New request')")
    page.wait_for_selector("[data-modal] textarea")
    page.locator("[data-modal] textarea").first.fill("Order a yard sign")
    page.click("[data-modal] button:text-is('Add a day you need it by')")
    page.click("[data-modal] button:text-is('Send to VA1')")
    page.wait_for_timeout(300)
    said = page.locator("[data-modal] [role=alert]").all_inner_texts()
    check("R93: a request with an open and empty day field is not sent, and the field says why", last_call("createTask") is None and said == ["Choose a day or remove it."], f"{last_call('createTask')} {said}")
    page.click("[data-modal] button:text-is('Remove day')")
    check("R93: Remove day takes the field and its line away, and leads back to the button", page.locator("[data-modal] input[type=date], [data-modal] [role=alert]").count() == 0 and on(page) == "Add a day you need it by", on(page))
    page.click("[data-modal] button:text-is('Send to VA1')")
    page.wait_for_function("!document.querySelector('[data-modal] textarea') || document.querySelector('[data-modal] h2').innerText.includes('yard sign')")
    check("R93: then it goes, without a day", (last_call("createTask") or {}).get("title") == "Order a yard sign" and "needed_by" not in last_call("createTask"), str(last_call("createTask")))
    ctx.close()

    # Buttons that take something away stand apart.
    ctx, page = opened(f"/agent?project={PID}&request={base['id']}", **PHONE)
    button = lambda name: page.locator(f"button:text-is('{name}')").first.bounding_box()
    page.wait_for_selector("[data-modal] button:text-is('Cancel request')")
    page.wait_for_timeout(500)

    def beside(name):
        """The room between Cancel request and a button on its line. A line of its own counts as far."""
        a, b = button(name), button("Cancel request")
        return b["x"] - a["x"] - a["width"] if abs(a["y"] - b["y"]) < 20 else 999

    with_edit = beside("Edit request"), beside("Add file")
    ctx.close()
    base["status"] = "in_progress"
    ctx, page = opened(f"/agent?project={PID}&request={base['id']}", **PHONE)
    page.wait_for_selector("[data-modal] button:text-is('Cancel request')")
    page.wait_for_timeout(500)
    check("R93: on a phone Cancel request stands apart from Edit request and from Add file", min(*with_edit, beside("Add file")) >= 60, f"{with_edit} {beside('Add file')}")
    ctx.close()
    base["status"] = "received"
    as_va()
    ctx, page = opened(f"/va?view=event&agent={UID}&id={EV2}")
    page.wait_for_selector("button:text-is('Wrong client')")
    wrong, gone = button("Wrong client"), button("Delete")
    apart = gone["x"] - wrong["x"] - wrong["width"], page.locator("button[aria-label='Keyboard shortcuts']").bounding_box()["x"] - gone["x"] - gone["width"]
    check("R93: Delete stands apart from Wrong client, on the same line", min(apart) >= 24 and gone["y"] == wrong["y"], str(apart))
    ctx.close()
    as_user()

    # Today of a VA with a User whose first name is long.
    as_va()
    ME["agents"] = [dict(ME["agents"][0], id=f"user{i}", name=name) for i, name in enumerate(["Jarvis Lin", "Bartholomew Featherstone-Lindqvist"])]
    work = lambda i, who, title: {"key": f"ticket:{i}", "kind": "ticket", "user_id": f"user{i}", "user_name": who, "client": "Dana Whitfield", "title": title, "mark": None, "open": {"to": "ticket", "project_id": PID, "task_id": f"t{i}"}, "reason": "Due today", "tone": "today", "when": None}
    rows = [work(0, "Jarvis Lin", "Order yard signs"), work(1, "Bartholomew Featherstone-Lindqvist", "Call the inspector")]
    pages["vaWorklist"] = lambda a: {"groups": [{"key": "tickets", "items": rows, "total": 2, "more": None}]}
    ctx, page = opened("/va")
    page.get_by_text("Call the inspector").wait_for()
    seen = page.evaluate("""() => [...document.querySelectorAll('main section button.w-full')].map((b) => { const [who, title] = b.children, name = who.firstElementChild; const r = document.createRange(); r.selectNodeContents(name);
        return { name: who.innerText.trim(), whole: r.getBoundingClientRect().right <= who.getBoundingClientRect().right + 0.5 && r.getClientRects().length === 1 && getComputedStyle(name).textOverflow === 'clip', at: title.getBoundingClientRect().x }; })""")
    check("R93: on Today a long first name of a User is whole, and the titles stay in one line", [s["name"] for s in seen] == ["Jarvis", "Bartholomew"] and all(s["whole"] for s in seen) and seen[0]["at"] == seen[1]["at"], str(seen))
    ctx.close()
    as_user()

    # A file let go beside the place that takes it, and on that place.
    as_va()
    pages["vaQueue"] = lambda a: {"events": [], "processing": [], "sources": {"email": {"count_week": 0, "last_at": None}}, "projects": []}
    ctx, page = opened(f"/va?view=queue&agent={UID}")
    DROP = """(at) => {
      const data = new DataTransfer(); data.items.add(new File(['hello'], 'call.txt', { type: 'text/plain' }));
      return ['dragover', 'drop'].map((type) => { const e = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }); (at ? document.querySelector(at) : [...document.querySelectorAll('[data-modal] button')].find((b) => b.innerText.includes('or drop here'))).dispatchEvent(e); return e.defaultPrevented; });
    }"""
    plain = page.evaluate("() => { const data = new DataTransfer(); data.setData('text/plain', 'words'); const e = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }); document.body.dispatchEvent(e); return e.defaultPrevented; }")
    on_page = page.evaluate(DROP, "main")
    page.locator("button:has-text('Add conversation')").first.click()
    page.wait_for_selector("[data-modal]")
    page.locator("[data-modal]").get_by_text("Email or transcript").first.click()
    page.wait_for_selector("[data-modal] button:has-text('or drop here')")
    beside_it = page.evaluate(DROP, "[data-modal] h2")
    nothing = "call.txt" not in page.inner_text("[data-modal]")
    page.evaluate(DROP, None)
    page.wait_for_timeout(200)
    check("R93: a file dropped beside the place that takes it does nothing, and words can still be dragged", on_page == beside_it == [True, True] and nothing and not plain, f"{on_page} {beside_it} {nothing} {plain}")
    check("R93: a file dropped on that place is taken", "call.txt" in page.inner_text("[data-modal]"), page.inner_text("[data-modal]"))
    ctx.close()
    as_user()

    # Search in a transcript.
    as_va()
    ctx, page = opened(f"/va?view=event&agent={UID}&id={EV2}")
    page.get_by_label("Search transcript").fill("KITCHEN")
    page.wait_for_selector("[id^=line-] mark")
    look = page.evaluate("[...document.querySelectorAll('[id^=line-]')].map((e) => [getComputedStyle(e).opacity, [...e.querySelectorAll('mark')].map((m) => m.innerText)])")
    check("R93: a search in a transcript marks the words and leaves the other lines as they are", look == [["1", []], ["1", ["kitchen", "kitchen"]], ["1", []]] and page.get_by_text("1 line", exact=True).count() == 1, str(look))
    page.get_by_label("Search transcript").fill("the")
    page.wait_for_function("document.querySelectorAll('[id^=line-] mark').length === 3")
    check("R97: the number beside the search counts the lines Enter goes through, and says so", page.get_by_text("3 lines", exact=True).count() == 1)
    ctx.close()
    as_user()

    # A thumb has 44 by 44 for "Text", for "call" beside it, and for the pencil beside a client's name.
    AREA = """([one, others]) => {
      const mine = (e, x, y) => { const at = document.elementFromPoint(x, y); return !!at && (at === e || e.contains(at)); };
      const square = (e) => [...e.getClientRects()].some((r) => { for (let x = r.left - 44; x < r.right; x += 0.5) for (let y = r.top - 44; y < r.bottom; y += 0.5) if ([1, 22, 43].every((i) => [1, 22, 43].every((j) => mine(e, x + i, y + j)))) return true; return false; });
      return [one, ...others].map((s) => square(document.querySelector(s)));
    }"""
    S["contact"] = {"name": "Aaron", "phone": "+13105550123", "email": None}
    pages["getProject"] = lambda a: dict(handle("getProject", a), contacts=[])
    areas = {}
    for wide in (390, 320):
        ctx, page = opened("/help", **dict(PHONE, viewport={"width": wide, "height": 844}))
        page.locator("a[href^=sms]").scroll_into_view_if_needed()
        areas[f"help {wide}"] = page.evaluate(AREA, ["a[href^=sms]", ["a[href^=tel]"]])
        ctx.close()
    ctx, page = opened(f"/agent?project={PID}", **PHONE)
    page.wait_for_selector("button[aria-label='Edit client']")
    areas["pencil"] = page.evaluate(AREA, ["button[aria-label='Edit client']", []])
    check("R93: Text, call and the pencil each take a tap on 44 by 44", all(all(a) for a in areas.values()), str(areas))
    ctx.close()
    short = {}
    for name in ("Al Wu", "Li", "Dana Whitfield", "Bartholomew Featherstone Lindqvist and Marguerite"):
        pages["getProject"] = lambda a, name=name: (lambda d: dict(d, contacts=[], project=dict(d["project"], client_name=name)))(handle("getProject", a))
        ctx, page = opened(f"/agent?project={PID}", **PHONE)
        page.wait_for_selector("button[aria-label='Edit client']")
        page.evaluate("[...document.querySelectorAll('main button')].find((b) => b.innerText.trim() === 'All clients').id = 'all-clients'")
        both = page.evaluate(AREA, ["button[aria-label='Edit client']", ["#all-clients"]])
        taken = page.evaluate("""() => { const all = document.getElementById('all-clients'), r = all.getBoundingClientRect(); let n = 0; for (let x = r.left + 1; x < r.right; x++) for (let y = r.top + 1; y < r.bottom; y++) if (!all.contains(document.elementFromPoint(x, y))) n++; return n; }""")
        icon = page.evaluate("document.querySelector('button[aria-label=\"Edit client\"] svg').getBoundingClientRect().left - document.querySelector('main h1').getBoundingClientRect().right")
        short[name] = both, taken, round(icon), page.evaluate("document.documentElement.scrollWidth")
        ctx.close()
    check("R97: also beside a very short name the pencil and All clients take a tap on 44 by 44, All clients loses nothing, and the pencil stands at the name", all(v == ([True, True], 0, 19, 390) for v in short.values()), str(short))
    S.pop("contact")
    pages.pop("getProject")

    check("No script errors with the repairs", not errors, "; ".join(errors)[:300])
    browser.close()
    ME.clear()
    ME.update(before)


if __name__ == "__main__":
    main()
