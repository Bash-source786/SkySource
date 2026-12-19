import os
import unittest

from playwright.sync_api import sync_playwright


SUPABASE_STUB = r"""
window.supabase = {
  createClient: () => {
    window.__cloudClientCreated = true;
    let listener = null;
    const readSession = () => JSON.parse(localStorage.getItem("__mockSession") || "null");
    const saveTables = (tables) => localStorage.setItem("__mockTables", JSON.stringify(tables));
    const auth = {
      onAuthStateChange(callback) {
        listener = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      async getSession() { return { data: { session: readSession() }, error: null }; },
      async signInWithPassword({ email }) {
        const session = { user: { id: "test-user-1", email } };
        localStorage.setItem("__mockSession", JSON.stringify(session));
        if (listener) listener("SIGNED_IN", session);
        return { data: { session }, error: null };
      },
      async signUp() { return { data: { session: null }, error: null }; },
      async signOut() {
        localStorage.removeItem("__mockSession");
        if (listener) listener("SIGNED_OUT", null);
        return { error: null };
      }
    };
    function from(table) {
      let action = "select", filters = [], setFilters = [], rows = [];
      const query = {
        select() { return query; },
        eq(key, value) { filters.push([key, value]); return query; },
        in(key, values) { setFilters.push([key, values]); return query; },
        order() { return query; },
        limit() { return query; },
        upsert(value) { action = "upsert"; rows = Array.isArray(value) ? value : [value]; return query; },
        update(value) { action = "update"; rows = [value]; return query; },
        delete() { action = "delete"; return query; },
        then(resolve, reject) {
          try {
            const tables = JSON.parse(localStorage.getItem("__mockTables") || "{}");
            const current = tables[table] || [];
            const matches = row => filters.every(([key, value]) => row[key] === value) &&
              setFilters.every(([key, values]) => values.includes(row[key]));
            let data = [];
            if (action === "select") data = current.filter(matches);
            if (action === "upsert") {
              const keys = table === "skysource_files" ? ["workspace_id", "path"] : ["id"];
              for (const row of rows) {
                const index = current.findIndex(item => keys.every(key => item[key] === row[key]));
                if (index < 0) current.push({ ...row });
                else current[index] = { ...current[index], ...row };
              }
              tables[table] = current;
              saveTables(tables);
              data = rows;
            }
            if (action === "update") {
              for (const row of current) if (matches(row)) Object.assign(row, rows[0]);
              tables[table] = current;
              saveTables(tables);
              data = current.filter(matches);
            }
            if (action === "delete") {
              tables[table] = current.filter(row => !matches(row));
              saveTables(tables);
            }
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          } catch (error) {
            return Promise.reject(error).then(resolve, reject);
          }
        }
      };
      return query;
    }
    return { auth, from };
  }
};
"""


@unittest.skipUnless(os.environ.get("SKYSOURCE_BROWSER_TESTS") == "1", "requires the Studio browser-test workflow")
class StudioBrowserSmokeTests(unittest.TestCase):
    def test_webkit_mobile_layout(self):
        errors = []
        with sync_playwright() as playwright:
            browser = playwright.webkit.launch()
            context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
            page = context.new_page()
            page.route(
                "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1",
                lambda route: route.fulfill(status=200, content_type="application/javascript", body=SUPABASE_STUB),
            )
            page.route(
                "https://vemddzmdagamlvbiorvq.supabase.co/auth/v1/settings",
                lambda route: route.fulfill(status=200, content_type="application/json",
                    body='{"disable_signup":false,"external":{"email":true},"mailer_autoconfirm":false}'),
            )
            page.on("pageerror", lambda error: errors.append(str(error)))
            url = os.environ.get("SKYSOURCE_TEST_URL", "http://127.0.0.1:8000")
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_selector("#projectList .project-item")
            page.locator("#installApp").click()
            self.assertIn("Add to Home Screen", page.locator("#toast").inner_text())
            self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 390)
            for width, height in ((320, 640), (768, 1024), (844, 390)):
                page.set_viewport_size({"width": width, "height": height})
                page.wait_for_timeout(100)
                self.assertLessEqual(
                    page.evaluate("document.documentElement.scrollWidth"),
                    width,
                    f"Horizontal overflow at {width}x{height}",
                )
            page.set_viewport_size({"width": 390, "height": 844})
            page.locator('.tab[data-tab="terminal"]').click()
            self.assertTrue(page.locator("#terminalPane").is_visible())
            page.locator("#settingsTop").click()
            self.assertTrue(page.locator("#railwayConnect").is_visible())
            page.locator("#settingsClose").click()
            page.locator("#mobileMenu").click()
            self.assertTrue(page.locator("#sidebar").evaluate("(el)=>el.classList.contains('open')"))
            page.locator("#newProject").click()
            self.assertTrue(page.locator("#createAgentModal").is_visible())
            page.locator("#newAgentName").fill("Safari agent")
            page.locator("#newAgentInstructions").fill("A mobile coding assistant")
            page.locator("#createAgentConfirm").click()
            self.assertIn("Safari agent", page.locator("#projectList").inner_text())
            page.locator('.tab[data-tab="code"]').click()
            page.locator("#addFile").click()
            page.locator("#newFilePath").fill("../escape.txt")
            page.locator("#createFileConfirm").click()
            self.assertTrue(page.locator("#createFileModal").is_visible())
            page.locator("#newFilePath").fill("src/main.js")
            page.locator("#createFileConfirm").click()
            self.assertIn("src/main.js", page.locator("#fileList").inner_text())
            self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 390)
            context.close()
            browser.close()
        self.assertEqual(errors, [], "WebKit raised JavaScript errors: " + "; ".join(errors))

    def test_desktop_mobile_auth_and_cross_reload_sync(self):
        errors = []
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()
            page.route(
                "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1",
                lambda route: route.fulfill(status=200, content_type="application/javascript", body=SUPABASE_STUB),
            )
            page.route(
                "https://vemddzmdagamlvbiorvq.supabase.co/auth/v1/settings",
                lambda route: route.fulfill(status=200, content_type="application/json",
                    body='{"disable_signup":false,"external":{"email":true},"mailer_autoconfirm":false}'),
            )
            page.on("pageerror", lambda error: errors.append(str(error)))
            url = os.environ.get("SKYSOURCE_TEST_URL", "http://127.0.0.1:8000")
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_selector("#projectList .project-item")
            page.wait_for_function("window.SkySourceStudio !== undefined && window.__cloudClientCreated === true")

            page.locator('.tab[data-tab="terminal"]').click()
            self.assertTrue(page.locator("#terminalPane").is_visible())
            self.assertFalse(page.locator("#browserPane").is_visible())
            page.locator('.tab[data-tab="browser"]').click()
            self.assertTrue(page.locator("#browserPane").is_visible())
            self.assertIn("Connect a Railway computer", page.locator("#browserStatus").inner_text())
            page.locator('.tab[data-tab="preview"]').click()

            page.locator("#accountOpen").click()
            self.assertTrue(page.locator("#accountModal").is_visible())
            page.wait_for_function("document.querySelector('#authSetupNotice').textContent.includes('custom SMTP')")
            self.assertTrue(page.locator("#authSetupNotice").is_visible())
            page.locator("#authMode").click()
            self.assertEqual(page.locator("#authSubmit").inner_text(), "Create account")
            page.locator("#authMode").click()
            page.locator("#authEmail").fill("smoke@example.test")
            page.locator("#authPassword").fill("correct-horse-battery")
            page.locator("#authSubmit").click()
            page.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('Synced')", timeout=10000)

            page.locator("#settingsTop").click()
            page.locator("#agentNameInput").fill("Research Engineer")
            page.locator("#agentInstructionsInput").fill("Plan carefully, write maintainable code and verify changes.")
            page.locator("#agentMemoryInput").fill("The user prefers concise plans and verified changes.")
            page.locator("#provider").select_option("openrouter")
            page.locator("#saveSettings").click()
            page.wait_for_function("JSON.parse(localStorage.getItem('__mockTables')||'{}').skysource_agents?.some(row=>row.name==='Research Engineer')", timeout=10000)
            page.wait_for_function("JSON.parse(localStorage.getItem('__mockTables')||'{}').skysource_memories?.some(row=>row.content==='The user prefers concise plans and verified changes.')", timeout=10000)
            self.assertEqual(page.locator("#projectName").inner_text(), "Research Engineer")
            page.locator("#modelSelect").select_option("deepseek/deepseek-chat")
            page.wait_for_function("JSON.parse(localStorage.getItem('__mockTables')||'{}').skysource_agents?.some(row=>row.name==='Research Engineer' && row.model_name==='deepseek/deepseek-chat')", timeout=10000)
            page.wait_for_function("document.querySelector('#settingsModal').classList.contains('hidden')")
            page.locator("#settingsTop").click()
            page.locator("#provider").select_option("deepseek")
            page.locator("#saveSettings").click()
            self.assertEqual(page.locator("#modelSelect").input_value(), "deepseek-chat")
            self.assertEqual(page.locator("#modelSelect option[value='deepseek/deepseek-chat']").count(), 0)

            page.evaluate("() => window.SkySourceCloud.syncNow()")
            page.evaluate("""() => {
              const project = window.SkySourceStudio.getCurrent();
              const tables = JSON.parse(localStorage.getItem('__mockTables') || '{}');
              const row = (tables.skysource_files || []).find(file => file.workspace_id === project.id && file.path === 'index.html');
              row.content = 'REMOTE VERSION';
              row.updated_at = new Date(Date.now() + 5000).toISOString();
              tables.skysource_files = tables.skysource_files || [];
              tables.skysource_files.push({workspace_id:project.id,owner_id:'test-user-1',path:'remote-only.txt',content:'Created on another device',updated_at:new Date(Date.now()+10000).toISOString(),deleted_at:null});
              localStorage.setItem('__mockTables', JSON.stringify(tables));
            }""")
            page.locator('.tab[data-tab="code"]').click()
            page.locator("#fileList .file-item").filter(has_text="index.html").click()
            page.locator("#editor").fill("LOCAL VERSION")
            try:
                page.wait_for_function("""() => {
                  const project = window.SkySourceStudio.getCurrent();
                  return project.files['index.html'] === 'REMOTE VERSION' &&
                    Object.keys(project.files).some(path => path.includes('.conflict-local-')) &&
                    project.files['remote-only.txt'] === 'Created on another device';
                }""", timeout=15000)
            except Exception:
                print("CLOUD STATUS:", page.locator("#cloudStatus").inner_text())
                print("PROJECT:", page.evaluate("window.SkySourceStudio.getCurrent()"))
                print("REMOTE TABLES:", page.evaluate("localStorage.getItem('__mockTables')"))
                raise

            page.locator("#newProject").click()
            page.locator("#newAgentName").fill("Mobile agent")
            page.locator("#newAgentInstructions").fill("A focused coding assistant")
            page.locator("#createAgentConfirm").click()
            page.wait_for_function("JSON.parse(localStorage.getItem('__mockTables')||'{}').skysource_workspaces?.some(row=>row.name==='Mobile agent')", timeout=10000)
            self.assertIn("Mobile agent", page.locator("#projectList").inner_text())

            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("#projectList .project-item")
            page.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('Synced')", timeout=10000)
            self.assertIn("Research Engineer", page.locator("#projectList").inner_text())
            self.assertIn("Mobile agent", page.locator("#projectList").inner_text())
            page.locator("#projectList .project-item").filter(has_text="Research Engineer").click()
            page.locator("#settingsTop").click()
            self.assertEqual(page.locator("#agentInstructionsInput").input_value(),
                             "Plan carefully, write maintainable code and verify changes.")
            self.assertEqual(page.locator("#agentMemoryInput").input_value(),
                             "The user prefers concise plans and verified changes.")
            self.assertEqual(page.locator("#modelSelect").input_value(), "deepseek-chat")
            page.close()

            mobile = context.new_page()
            mobile.set_viewport_size({"width": 390, "height": 844})
            mobile.route(
                "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1",
                lambda route: route.fulfill(status=200, content_type="application/javascript", body=SUPABASE_STUB),
            )
            mobile.on("pageerror", lambda error: errors.append(str(error)))
            mobile.goto(url, wait_until="domcontentloaded")
            mobile.wait_for_selector("#projectList .project-item")
            mobile.wait_for_function("window.SkySourceStudio !== undefined")
            self.assertLessEqual(
                mobile.evaluate("document.documentElement.scrollWidth"),
                390,
                "Horizontal overflow at 390px",
            )
            mobile.locator('.tab[data-tab="terminal"]').click()
            self.assertTrue(mobile.locator("#terminalPane").is_visible())
            self.assertLessEqual(mobile.evaluate("document.documentElement.scrollWidth"), 390)
            mobile.locator("#settingsTop").click()
            self.assertTrue(mobile.locator("#railwayConnect").is_visible())
            mobile.locator("#settingsClose").click()
            mobile.locator("#accountOpen").click()
            self.assertTrue(mobile.locator("#accountModal").is_visible())
            mobile.locator("#accountClose").click()
            mobile.locator("#mobileMenu").click()
            self.assertTrue(mobile.locator("#sidebar").evaluate("(el)=>el.classList.contains('open')"))
            mobile.locator("#newProject").click()
            mobile.locator("#newAgentName").fill("Phone agent")
            mobile.locator("#newAgentInstructions").fill("A mobile coding assistant")
            mobile.locator("#createAgentConfirm").click()
            mobile.wait_for_function("JSON.parse(localStorage.getItem('__mockTables')||'{}').skysource_workspaces?.some(row=>row.name==='Phone agent')", timeout=10000)
            mobile.close()

            tablet = context.new_page()
            tablet.set_viewport_size({"width": 768, "height": 1024})
            tablet.route(
                "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1",
                lambda route: route.fulfill(status=200, content_type="application/javascript", body=SUPABASE_STUB),
            )
            tablet.on("pageerror", lambda error: errors.append(str(error)))
            tablet.goto(url, wait_until="domcontentloaded")
            tablet.wait_for_selector("#projectList .project-item")
            self.assertLessEqual(
                tablet.evaluate("document.documentElement.scrollWidth"),
                768,
                "Horizontal overflow at 768px tablet width",
            )
            tablet.close()
            context.close()
            browser.close()
        self.assertEqual(errors, [], "Browser runtime raised JavaScript errors: " + "; ".join(errors))


if __name__ == "__main__":
    unittest.main()
