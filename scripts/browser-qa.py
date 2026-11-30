"""Real-browser QA against a disposable devflow_demo database; never production."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:4173"
OUT = Path(os.environ["QA_OUTPUT"])
AXE = Path(os.environ["AXE_SCRIPT"])
PASSWORD = "DevFlowDemo-2026!"
OUT.mkdir(parents=True, exist_ok=True)
findings = []
page_errors = []
checks = []

def login(page, role):
    page.goto(BASE + "/login")
    page.get_by_label("Email", exact=True).fill(role + "@demo.example")
    page.get_by_label("Password", exact=True).fill(PASSWORD)
    page.get_by_role("button", name="Sign in", exact=True).click()
    expect(page).to_have_url(BASE + "/dashboard")
    expect(page.get_by_role("heading", name="Overview")).to_be_visible()

def capture(page, label):
    page.screenshot(path=str(OUT / (label + ".png")), full_page=True, animations="disabled")
    overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 2")
    if overflow:
        findings.append({"screen": label, "type": "page-overflow"})
    page.add_script_tag(path=str(AXE))
    result = page.evaluate("""async () => {
      const result = await axe.run({runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']}});
      return result.violations.map(v => ({id:v.id, impact:v.impact, description:v.description,
        nodes:v.nodes.map(n => ({target:n.target, summary:n.failureSummary}))}));
    }""")
    for item in result:
        findings.append({"screen": label, "type": "accessibility", **item})
        print(f"[QA finding] {label}: {item['id']} {item['impact']} {item['nodes']}", flush=True)
    checks.append(label)
    print(f"[QA] {label}: {len(result)} accessibility rules flagged; page overflow={overflow}", flush=True)

def navigate(page, label):
    page.locator("nav").get_by_role("link", name=label, exact=True).click()

def watch(page):
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        context = browser.new_context(viewport={"width":1440,"height":900}, locale="en-GB", color_scheme="light", accept_downloads=True)
        page = context.new_page()
        watch(page)
        page.goto(BASE + "/login")
        expect(page.get_by_role("heading", name="Sign in")).to_be_visible()
        capture(page, "01-login-en-light-desktop")
        # Verify a real authentication error is localised and changes back live.
        page.get_by_label("Language").select_option("pt-PT")
        page.get_by_label("Email", exact=True).fill("owner@demo.example")
        page.get_by_label("Palavra-passe", exact=True).fill("invalid-password")
        page.get_by_role("button", name="Iniciar sessão", exact=True).click()
        expect(page.get_by_text("Email ou palavra-passe inválidos.", exact=True)).to_be_visible()
        page.get_by_label("Idioma").select_option("en-GB")
        expect(page.get_by_text("Invalid email or password.", exact=True)).to_be_visible()
        login(page, "owner")
        capture(page, "02-dashboard-en-light-desktop")
        page.get_by_role("button", name="Collapse sidebar").click()
        expect(page.get_by_role("button", name="Expand sidebar")).to_have_attribute("aria-expanded", "false")
        page.get_by_role("button", name="Account and preferences").click()
        account = page.get_by_role("dialog", name="Account and preferences")
        expect(account.get_by_label("Language")).to_be_visible()
        expect(account.get_by_label("Appearance")).to_be_visible()
        page.keyboard.press("Escape")
        expect(account).to_have_count(0)
        expect(page.get_by_role("button", name="Account and preferences")).to_be_focused()
        page.get_by_role("button", name="Expand sidebar").click()
        navigate(page, "Projects")
        expect(page.get_by_role("link", name="Interview Workspace", exact=True)).to_be_visible()
        expect(page.get_by_role("link", name="Private Workspace", exact=True)).to_have_count(0)
        page.get_by_label("Search projects").fill("no-such-project")
        expect(page.get_by_role("heading", name="No matching projects")).to_be_visible()
        page.get_by_role("button", name="Clear filters").click()
        capture(page, "03-projects-en-light-desktop")
        page.get_by_role("button", name="List", exact=True).click()
        expect(page.get_by_role("table").get_by_role("link", name="Interview Workspace")).to_be_visible()
        page.get_by_role("button", name="Cards", exact=True).click()
        page.get_by_role("link", name="Interview Workspace", exact=True).click()
        expect(page.locator("button.document-open").filter(has_text="Architecture notes")).to_be_visible()
        project_url = page.url
        page.get_by_role("button", name="New document", exact=True).click()
        page.get_by_label("Title", exact=True).fill("Browser QA note")
        page.get_by_label("Content", exact=True).fill("Disposable browser test fixture.")
        page.get_by_role("button", name="Save document").click()
        expect(page.get_by_text("Document saved.", exact=True)).to_be_visible()
        expect(page.get_by_text("Disposable browser test fixture.", exact=True)).to_be_visible()
        page.get_by_label("Attach file").set_input_files({"name":"qa.txt","mimeType":"text/plain","buffer":b"Browser QA file"})
        page.get_by_role("button", name="Upload file").click()
        expect(page.get_by_text("Attachment uploaded.", exact=True)).to_be_visible()
        with page.expect_download() as downloaded:
            page.get_by_role("button", name="Download qa.txt").click()
        assert Path(downloaded.value.path()).read_bytes() == b"Browser QA file"
        page.get_by_role("button", name="Delete qa.txt").click()
        expect(page.get_by_text("Attachment deleted.", exact=True)).to_be_visible()
        page.get_by_role("button", name="Delete Browser QA note").click()
        expect(page.get_by_text("Document deleted.", exact=True)).to_be_visible()
        capture(page, "04-project-detail-en-light-desktop")
        navigate(page, "Tasks")
        move = page.get_by_label("Move Review resource permissions")
        expect(move).to_be_enabled()
        move.select_option("REVIEW")
        expect(page.get_by_role("region", name="Review", exact=True).get_by_role("link", name="Review resource permissions")).to_be_visible()
        page.reload()
        expect(page.get_by_role("region", name="Review", exact=True).get_by_role("link", name="Review resource permissions")).to_be_visible()
        capture(page, "05-kanban-en-light-desktop")
        page.get_by_role("button", name="Add task in Review").click()
        drawer = page.get_by_role("dialog", name="Create task")
        expect(drawer.get_by_label("Status", exact=True)).to_have_value("REVIEW")
        expect(drawer.get_by_label("Title", exact=True)).to_be_focused()
        capture(page, "05b-task-drawer-en-light-desktop")
        drawer.get_by_role("button", name="Cancel", exact=True).click()
        expect(drawer).to_have_count(0)
        page.get_by_role("button", name="List", exact=True).click()
        expect(page.get_by_role("heading", name="Review resource permissions")).to_be_visible()
        page.get_by_role("button", name="Board", exact=True).click()
        page.get_by_role("link", name="Review resource permissions", exact=True).click()
        expect(page.get_by_role("heading", name="Task controls")).to_be_visible()
        task_url = page.url
        capture(page, "06-task-en-light-desktop")
        navigate(page, "Calendar")
        expect(page.get_by_role("region", name="Selected day")).to_be_visible()
        capture(page, "07-calendar-en-light-desktop")
        page.get_by_role("button", name="Select date range").click()
        page.locator(".calendar-day-number").nth(0).click()
        page.get_by_role("button", name="Create task in range").click()
        drawer = page.get_by_role("dialog", name="Create task")
        start_date = drawer.get_by_label("Planned start date").input_value()
        due_date = drawer.get_by_label("Due date").input_value()
        assert start_date and due_date and start_date <= due_date
        drawer.get_by_role("button", name="Cancel", exact=True).click()
        expect(drawer).to_have_count(0)
        page.get_by_role("button", name="Cancel range").click()
        page.get_by_role("button", name="Week", exact=True).click()
        expect(page.get_by_role("button", name="Week", exact=True)).to_have_attribute("aria-pressed","true")
        page.get_by_label("Language").select_option("pt-PT")
        expect(page.get_by_role("heading", name="Calendário", exact=True)).to_be_visible()
        page.get_by_label("Aparência").select_option("dark")
        expect(page.locator("html")).to_have_attribute("data-theme","dark")
        expect(page.locator("html")).to_have_attribute("lang","pt-PT")
        page.reload()
        expect(page.get_by_role("heading", name="Calendário", exact=True)).to_be_visible()
        expect(page.locator("html")).to_have_attribute("data-theme","dark")
        expect(page.get_by_role("region", name="Dia selecionado")).to_be_visible()
        for width, height, size in [(768,1024,"tablet"), (390,844,"mobile"), (1440,900,"desktop")]:
            page.set_viewport_size({"width":width,"height":height})
            for route, heading, name, ready in [
                ("/dashboard","Painel","dashboard","Visão geral"),
                ("/projects","Projetos","projects","Pesquisar projetos"),
                ("/tasks","Tarefas","kanban","Pesquisar tarefas"),
                ("/calendar","Calendário","calendar","Dia selecionado"),
            ]:
                navigate(page, heading)
                expect(page.get_by_role("heading", name=heading, exact=True)).to_be_visible()
                if route == "/dashboard":
                    expect(page.get_by_role("heading", name=ready, exact=True)).to_be_visible()
                elif route == "/calendar":
                    expect(page.get_by_role("region", name=ready)).to_be_visible()
                else:
                    expect(page.get_by_label(ready, exact=True)).to_be_visible()
                capture(page, f"pt-dark-{size}-{name}")
        # Verify Portuguese grammar in real project and standalone task views.
        page.goto(project_url)
        expect(page.get_by_text("4 membros", exact=True)).to_be_visible()
        expect(page.get_by_text("Guarde notas, decisões e material de referência neste projeto.", exact=True)).to_be_visible()
        navigate(page, "Tarefas")
        page.get_by_role("button", name="Criar tarefa", exact=True).click()
        drawer = page.get_by_role("dialog", name="Criar tarefa")
        drawer.get_by_label("Título", exact=True).fill("QA personal task")
        drawer.get_by_role("button", name="Criar tarefa", exact=True).click()
        expect(drawer).to_have_count(0)
        page.get_by_role("link", name="QA personal task", exact=True).click()
        expect(page.get_by_text("Sem projeto", exact=True)).to_be_visible()
        expect(page.get_by_text("Guarde notas, decisões e material de referência nesta tarefa.", exact=True)).to_be_visible()
        capture(page, "pt-dark-personal-task-detail")
        # A separate browser context cannot inherit the owner's session or permissions.
        viewer = browser.new_context(viewport={"width":1280,"height":800}, locale="en-GB", color_scheme="light")
        vp = viewer.new_page()
        watch(vp)
        login(vp, "viewer")
        vp.goto(project_url)
        expect(vp.locator("button.document-open").filter(has_text="Architecture notes")).to_be_visible()
        expect(vp.get_by_role("button", name="New document")).to_have_count(0)
        expect(vp.get_by_role("button", name="Edit project")).to_have_count(0)
        vp.goto(BASE + "/tasks")
        expect(vp.get_by_role("link", name="Review resource permissions", exact=True)).to_be_visible()
        expect(vp.get_by_label("Move Review resource permissions")).to_have_count(0)
        vp.goto(task_url)
        expect(vp.get_by_role("heading", name="Review resource permissions", level=1, exact=True)).to_be_visible()
        expect(vp.get_by_role("button", name="Edit task")).to_have_count(0)
        expect(vp.get_by_role("button", name="Delete task")).to_have_count(0)
        expect(vp.get_by_role("button", name="Resume timer")).to_have_count(0)
        capture(vp, "viewer-task-readonly")
        outsider = browser.new_context(locale="en-GB", color_scheme="light")
        op = outsider.new_page()
        watch(op)
        login(op,"outsider")
        op.goto(project_url)
        expect(op.get_by_role("heading",name="Project not found")).to_be_visible()
        op.goto(task_url)
        expect(op.get_by_role("heading",name="Task not found")).to_be_visible()
        # Each remaining role gets an independent browser session.
        for role, may_edit in [("manager", True), ("contributor", False)]:
            role_context = browser.new_context(viewport={"width":1280,"height":800}, locale="en-GB", color_scheme="light")
            rp = role_context.new_page()
            watch(rp)
            login(rp, role)
            rp.goto(project_url)
            expect(rp.locator("button.document-open").filter(has_text="Architecture notes")).to_be_visible()
            expect(rp.get_by_role("button", name="New document", exact=True)).to_be_visible()
            expect(rp.get_by_role("button", name="Delete project", exact=True)).to_have_count(0)
            expect(rp.get_by_role("button", name="Transfer ownership", exact=True)).to_have_count(0)
            if may_edit:
                expect(rp.get_by_role("button", name="Edit project", exact=True)).to_be_visible()
            else:
                expect(rp.get_by_role("button", name="Edit project", exact=True)).to_have_count(0)
            rp.get_by_label("Language").select_option("pt-PT")
            expect(rp.get_by_role("heading", name="Documentos", exact=True)).to_be_visible()
            expect(rp.get_by_role("button", name="Novo documento", exact=True)).to_be_visible()
            capture(rp, f"pt-light-{role}-project")
            role_context.close()
        admin_context = browser.new_context(locale="en-GB", color_scheme="light")
        ap = admin_context.new_page()
        watch(ap)
        login(ap, "admin")
        ap.goto(project_url)
        expect(ap.get_by_role("heading", name="Project not found")).to_be_visible()
        ap.goto(task_url)
        expect(ap.get_by_role("heading", name="Task not found")).to_be_visible()
        ap.get_by_label("Language").select_option("pt-PT")
        expect(ap.get_by_role("heading", name="Tarefa não encontrada")).to_be_visible()
        admin_context.close()
        browser.close()
finally:
    (OUT / "report.json").write_text(json.dumps({"screens_checked":checks,"findings":findings,"page_errors":page_errors},indent=2,ensure_ascii=False),encoding="utf-8")
    print(f"QA captured {len(checks)} screens; findings={len(findings)}, page errors={len(page_errors)}",flush=True)

assert not page_errors, page_errors
assert not [f for f in findings if f["type"]=="page-overflow" or f.get("impact") in ("critical","serious")], "Review serious accessibility or overflow findings in report.json"
