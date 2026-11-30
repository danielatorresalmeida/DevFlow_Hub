"""Real visitor browser journeys against the isolated CI-only demo profile."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:4174"
OUT = Path(os.environ["QA_OUTPUT"])
AXE = Path(os.environ["AXE_SCRIPT"])
OUT.mkdir(parents=True, exist_ok=True)
screens, findings, errors = [], [], []
TASK = "Review release checklist"

def capture(page, name):
    page.screenshot(path=str(OUT / (name + ".png")), full_page=True, animations="disabled")
    if page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 2"):
        findings.append({"screen": name, "type": "page-overflow"})
    page.add_script_tag(path=str(AXE))
    violations = page.evaluate("""async () => (await axe.run({
        runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']}
    })).violations.map(v => ({id:v.id, impact:v.impact, nodes:v.nodes.map(n => n.target)}))""")
    findings.extend({"screen": name, "type": "accessibility", **v} for v in violations)
    screens.append(name)
    print(f"[DEMO QA] {name}: {len(violations)} accessibility rules flagged", flush=True)

def page_for(browser, width=1440, height=900):
    context = browser.new_context(viewport={"width": width, "height": height},
                                  locale="en-GB", color_scheme="light")
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(BASE + "/login")
    expect(page.get_by_role("heading", name="Explore the live demo")).to_be_visible()
    expect(page.get_by_label("Email", exact=True)).to_have_count(0)
    return context, page

def enter(page):
    page.get_by_role("button", name="Start demo", exact=True).click()
    expect(page).to_have_url(BASE + "/dashboard", timeout=20000)
    expect(page.get_by_role("heading", name="Overview", exact=True)).to_be_visible()
    expect(page.locator(".demo-session-notice").get_by_role("timer")).to_be_visible()

def nav(page, name):
    page.locator("nav").get_by_role("link", name=name, exact=True).click()

def task_move(page):
    return page.get_by_label("Move " + TASK, exact=True)

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ca, a = page_for(browser)
        capture(a, "demo-01-entry-en-light")
        a.get_by_label("Language").select_option("pt-PT")
        expect(a.get_by_role("heading", name="Experimentar a demonstração")).to_be_visible()
        a.get_by_label("Aparência").select_option("dark")
        a.set_viewport_size({"width":390,"height":844})
        capture(a, "demo-02-entry-pt-dark-mobile")
        a.get_by_label("Idioma").select_option("en-GB")
        a.get_by_label("Appearance").select_option("light")
        a.set_viewport_size({"width":1440,"height":900})
        enter(a)
        capture(a, "demo-03-dashboard-en-light")
        cb, b = page_for(browser)
        enter(b)
        cc, c = page_for(browser)
        c.get_by_role("button", name="Start demo", exact=True).click()
        expect(c.get_by_role("alert")).to_contain_text("All demo sessions are currently occupied.")
        c.get_by_label("Language").select_option("pt-PT")
        expect(c.get_by_role("alert")).to_contain_text("Todas as sessões de demonstração estão ocupadas")
        capture(c, "demo-04-capacity-pt")

        for page in (a, b):
            nav(page, "Projects")
            expect(page.get_by_role("link", name="Product Release", exact=True)).to_be_visible()
            expect(page.get_by_role("link", name="Platform Sandbox", exact=True)).to_have_count(0)
            nav(page, "Tasks")
            expect(task_move(page)).to_have_value("REVIEW")
            expect(page.get_by_role("link", name="Restricted platform review", exact=True)).to_have_count(0)
        task_move(a).select_option("COMPLETED")
        expect(a.locator(".kanban-column--completed").get_by_role("link", name=TASK, exact=True)).to_be_visible()
        b.reload()
        expect(task_move(b)).to_have_value("REVIEW")
        capture(a, "demo-05-task-moved-a")
        capture(b, "demo-06-task-unchanged-b")

        nav(a, "Projects")
        a.get_by_role("link", name="Product Release", exact=True).click()
        a.locator("button.document-open").filter(has_text="Release brief").click()
        expect(a.get_by_text("File transfers and system administration are unavailable in the demo.", exact=True)).to_be_visible()
        expect(a.get_by_label("Attach file")).to_have_count(0)
        capture(a, "demo-07-document")

        a.get_by_label("Language").select_option("pt-PT")
        a.get_by_label("Aparência").select_option("dark")
        nav(a, "Painel")
        expect(a.locator(".demo-session-notice")).to_contain_text("Tempo restante")
        a.reload()
        expect(a.locator("html")).to_have_attribute("lang", "pt-PT")
        expect(a.locator("html")).to_have_attribute("data-theme", "dark")
        expect(a.get_by_role("heading", name="Visão geral", exact=True)).to_be_visible()
        for width, height, size in [(390,844,"mobile"), (768,1024,"tablet")]:
            a.set_viewport_size({"width":width,"height":height})
            capture(a, "demo-08-dashboard-pt-dark-" + size)
        a.set_viewport_size({"width":1440,"height":900})
        a.get_by_role("button", name="Terminar demonstração", exact=True).click()
        expect(a).to_have_url(BASE + "/login")
        expect(a.get_by_role("button", name="Iniciar demonstração", exact=True)).to_be_visible()
        # B remains authenticated and sees its own unchanged task.
        b.reload()
        expect(task_move(b)).to_have_value("REVIEW")

        # Wait for the maintenance scheduler, using actual UI allocation.
        c.get_by_label("Idioma").select_option("en-GB")
        for _ in range(10):
            with c.expect_response(lambda response: response.url.endswith("/api/demo/session")
                                   and response.request.method == "POST") as allocation:
                c.get_by_role("button", name="Start demo", exact=True).click()
            if allocation.value.status == 200:
                break
            assert allocation.value.status == 429
            expect(c.get_by_role("alert")).to_be_visible()
            c.wait_for_timeout(1000)
        expect(c).to_have_url(BASE + "/dashboard", timeout=10000)
        nav(c, "Tasks")
        expect(task_move(c)).to_have_value("REVIEW")
        capture(c, "demo-09-reseeded-task")
        c.get_by_role("button", name="End demo", exact=True).click()
        expect(c).to_have_url(BASE + "/login")

        # Simulate the passage of browser time only; server expiry is covered
        # separately in the lease/JWT tests. Never shorten the actual lease here.
        b.clock.install()
        b.reload()
        expect(b.locator(".demo-session-notice")).to_be_visible()
        b.clock.fast_forward(16 * 60 * 1000)
        expect(b).to_have_url(BASE + "/login")
        expect(b.get_by_role("button", name="Start demo", exact=True)).to_be_visible()
        assert b.evaluate("sessionStorage.getItem('devflow.demo.session')") is None
        capture(b, "demo-10-client-expiry")
        for context in (ca, cb, cc):
            context.close()
        browser.close()
finally:
    (OUT / "report.json").write_text(json.dumps({
        "screens_checked": screens, "findings": findings, "page_errors": errors,
        "expiry_scope": "Browser clock simulation; server expiry tested separately"
    }, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Demo QA captured {len(screens)} screens; findings={len(findings)}, page errors={len(errors)}", flush=True)

assert not errors, "Browser page errors recorded in report.json"
assert not [f for f in findings if f["type"] == "page-overflow" or f.get("impact") in ("critical", "serious")], "Review demo accessibility/overflow report"
