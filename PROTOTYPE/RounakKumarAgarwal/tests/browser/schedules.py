# `npm run test:browser:schedules`: the Schedules tab (issue #21). Same setup as dashboard.py.
# Screenshots go to docs/evidence/issue-21/. When the EVE server is running (CI), it also proves the
# whole path: EVE's minute dispatcher picks up a due one-time schedule, the bot's agent runs the task
# in the linked web chat conversation, and the reply appears there.
import json, os, subprocess, time, urllib.request
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright, expect

OUT = os.environ.get("EVIDENCE_DIR", "docs/evidence/issue-21")
BASE = os.environ.get("BASE_URL", "http://localhost:8080")
EVE = os.environ.get("EVE_URL", "http://localhost:3000")
DB = os.environ["DATABASE_URL"]
os.makedirs(OUT, exist_ok=True)

def sql(q):
    return subprocess.run(["psql", DB, "-qtAc", q], check=True, capture_output=True, text=True).stdout.strip()

def shot(page, name):
    page.screenshot(path=f"{OUT}/{name}.png", full_page=True)
    print("shot", name)

def eve_running():
    try:
        urllib.request.urlopen(urllib.request.Request(f"{EVE}/eve/v1/web", method="POST", data=b"{}"), timeout=3)
    except urllib.error.HTTPError:
        return True
    except Exception:
        return False
    return True

def sign_in(ctx, email):
    page = ctx.new_page()
    page.goto(BASE)
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill("password-123")
    page.get_by_role("button", name="Sign in", exact=True).click()
    expect(page.get_by_text("Welcome,")).to_be_visible()
    return page

def api(page, method, path, body=None):
    return page.evaluate("""async ([m, p, b]) => { const r = await fetch('/api' + p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, text: await r.text() }; }""", [method, path, body])

with sync_playwright() as p:
    browser = p.chromium.launch()
    new = lambda: browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=2)
    ctx = new()
    page = sign_in(ctx, "owner@example.test")
    page.get_by_role("link", name="Demo tenant").click()
    page.get_by_role("link", name="Front Desk").click()
    bot_id = page.url.rstrip("/").split("/")[-1]
    # Start clean: earlier runs' schedules are deactivated and the test channel removed.
    sql(f"update schedules set status = 'deactivated' where bot_id = '{bot_id}'")
    sql(f"delete from destinations where bot_id = '{bot_id}' and label in ('#team (test)', 'My web chat')")

    live = eve_running()
    if live:
        # A real conversation for the scheduled run to post into: this user's web chat.
        page.get_by_role("tab", name="Chat").click()
        page.get_by_role("button", name="New chat").click()
        page.get_by_label("Message").fill("Hello, I'll get a scheduled message here.")
        page.get_by_role("button", name="Send").click()
        expect(page.get_by_text("Mock reply to:").last).to_be_visible(timeout=60000)
        thread, conn = sql(f"select adapter_thread_id, connection_id from conversations where bot_id = '{bot_id}' and platform = 'web' order by created_at desc limit 1").split("|")
        tenant = sql(f"select tenant_id from bots where id = '{bot_id}'")
        sql(f"insert into destinations (tenant_id, bot_id, connection_id, external_id, role, label) values ('{tenant}', '{bot_id}', '{conn}', '{thread}', 'member', 'My web chat')")
    else:
        tenant = sql(f"select tenant_id from bots where id = '{bot_id}'")
        conn = sql(f"insert into connections (tenant_id, bot_id, platform, adapter_name, external_identity, credential_ref) values ('{tenant}', '{bot_id}', 'demo', 'demo', 'demo-sched-{int(time.time())}', 'test') returning id")
        sql(f"insert into destinations (tenant_id, bot_id, connection_id, external_id, role, label) values ('{tenant}', '{bot_id}', '{conn}', 'demo:server:team', 'provider', '#team (test)')")
    page.reload()

    # 1. A bad timezone is refused.
    page.get_by_role("tab", name="Schedules").click()
    page.get_by_label("Name").fill("Daily digest")
    page.get_by_label("Task for the bot").fill("Post a short summary of the questions still waiting for the team.")
    page.get_by_label("Timezone (IANA)").fill("Mars/Olympus")
    page.get_by_role("button", name="Create schedule").click()
    expect(page.get_by_role("alert")).to_contain_text("Unknown timezone")
    shot(page, "01-invalid-timezone-refused")

    # 2. A daily schedule at 09:00 India time.
    page.get_by_label("Timezone (IANA)").fill("Asia/Kolkata")
    page.get_by_role("button", name="Create schedule").click()
    card = page.get_by_test_id("schedule-Daily digest")
    expect(card).to_contain_text("daily at 09:00 Asia/Kolkata")
    expect(card).to_contain_text("Next run:")
    shot(page, "02-daily-schedule")

    # 3. Pause and resume.
    card.get_by_role("button", name="Pause").click()
    expect(card).to_contain_text("paused")
    card.get_by_role("button", name="Resume").click()
    expect(card.locator(".badge").first).to_have_text("active")

    # 4. A weekly schedule and one that runs when a question is handed to the team.
    page.get_by_label("Name").fill("Weekly report")
    page.get_by_label("Task for the bot").fill("Summarize this week's questions and answers.")
    page.get_by_label("Repeats").select_option("weekly")
    page.get_by_label("Weekdays").get_by_role("button", name="Fri").click()
    page.get_by_role("button", name="Create schedule").click()
    expect(page.get_by_test_id("schedule-Weekly report")).to_contain_text("weekly on Mon, Fri")
    page.get_by_label("Name").fill("New question alert")
    page.get_by_label("Task for the bot").fill("Tell the team a new question is waiting.")
    page.get_by_role("tab", name="On event").click()
    page.get_by_role("button", name="Create schedule").click()
    expect(page.get_by_test_id("schedule-New question alert")).to_contain_text("when a question is handed to the team")
    shot(page, "03-schedules-list")

    # 5. With EVE running: a one-time schedule really runs through EVE's dispatcher.
    if live:
        due = (datetime.now(timezone.utc) + timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M")
        page.get_by_label("Name").fill("Hello from the scheduler")
        page.get_by_label("Task for the bot").fill("Say hello from the scheduler.")
        page.get_by_role("tab", name="Once").click()
        page.get_by_label("Timezone (IANA)").fill("UTC")
        page.get_by_label("Date and time").fill(due)
        page.get_by_label("Post results in").select_option(label="My web chat (member)")
        page.get_by_role("button", name="Create schedule").click()
        sid = sql(f"select id from schedules where bot_id = '{bot_id}' and name = 'Hello from the scheduler' and status <> 'deactivated' order by created_at desc limit 1")
        status = ""
        for _ in range(60):  # up to 5 minutes
            status = sql(f"select coalesce((select status from schedule_runs where schedule_id = '{sid}' order by created_at desc limit 1), 'none')")
            if status in ("succeeded", "failed"):
                break
            time.sleep(5)
        assert status == "succeeded", f"scheduled run status: {status}"
        page.reload()
        page.get_by_role("tab", name="Schedules").click()
        expect(page.get_by_test_id("schedule-Hello from the scheduler")).to_contain_text("succeeded")
        shot(page, "04-run-succeeded")
        page.get_by_role("tab", name="Chat").click()
        page.get_by_text("Hello, I'll get a scheduled", exact=False).first.click()
        # The mock model echoes the end of the message it got, which ends with the stored task.
        expect(page.get_by_text("Task: Say hello from the scheduler", exact=False).last).to_be_visible(timeout=30000)
        shot(page, "05-scheduled-reply-in-chat")
    else:
        print("skip 04-05: EVE server not running")
    ctx.close()

    # 6. A member sees schedules but can't change them.
    mctx = new()
    mpage = sign_in(mctx, "member@example.test")
    mpage.goto(f"{BASE}/b/{bot_id}")
    mpage.get_by_role("tab", name="Schedules").click()
    expect(mpage.get_by_test_id("schedule-Daily digest")).to_be_visible()
    expect(mpage.get_by_role("button", name="Create schedule")).to_have_count(0)
    expect(mpage.get_by_role("button", name="Pause")).to_have_count(0)
    assert api(mpage, "POST", f"/bots/{bot_id}/schedules", {"name": "x", "prompt": "x", "destinationId": "00000000-0000-0000-0000-000000000000", "kind": "event", "eventType": "request_opened"})["status"] == 403
    shot(mpage, "06-member-read-only")
    mctx.close()
    browser.close()

# Leave nothing active behind.
sql(f"update schedules set status = 'deactivated' where bot_id = '{bot_id}'")
print("schedule browser checks: PASS")
