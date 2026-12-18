import os
import unittest

from playwright.sync_api import sync_playwright


class StudioBrowserSmokeTests(unittest.TestCase):
    def test_desktop_mobile_and_agent_settings(self):
        errors = []
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            for viewport in ({"width": 1440, "height": 900}, {"width": 390, "height": 844}):
                page = browser.new_page(viewport=viewport)
                page.route(
                    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1",
                    lambda route: route.fulfill(
                        status=200,
                        content_type="application/javascript",
                        body="""window.supabase={createClient:()=>{window.__cloudClientCreated=true;return {auth:{
                          onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
                          getSession:async()=>({data:{session:null},error:null})
                        }}}};""",
                    ),
                )
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.add_init_script(
                    """window.prompt=(message, fallback)=>message.includes('Name')?'Mobile agent':'A focused coding assistant';"""
                )
                page.goto(os.environ.get("SKYSOURCE_TEST_URL", "http://127.0.0.1:8000"), wait_until="domcontentloaded")
                page.wait_for_selector("#projectList .project-item")
                page.wait_for_function("window.SkySourceStudio !== undefined")
                self.assertTrue(page.evaluate("window.__cloudClientCreated === true"))
                self.assertLessEqual(
                    page.evaluate("document.documentElement.scrollWidth"),
                    viewport["width"],
                    f"Horizontal overflow at {viewport['width']}px",
                )

                page.locator("#accountOpen").click()
                self.assertTrue(page.locator("#accountModal").is_visible())
                page.locator("#authMode").click()
                self.assertEqual(page.locator("#authSubmit").inner_text(), "Create account")
                page.locator("#accountClose").click()

                page.locator("#settingsTop").click()
                page.locator("#agentNameInput").fill("Research Engineer")
                page.locator("#agentInstructionsInput").fill("Plan carefully, write maintainable code and verify changes.")
                page.locator("#saveSettings").click()
                self.assertEqual(page.locator("#projectName").inner_text(), "Research Engineer")

                page.locator("#newProject").click()
                self.assertIn("Mobile agent", page.locator("#projectList").inner_text())
                self.assertEqual(page.locator("#projectName").inner_text(), "Mobile agent")
                page.close()
            browser.close()
        self.assertEqual(errors, [], "Browser runtime raised JavaScript errors: " + "; ".join(errors))


if __name__ == "__main__":
    unittest.main()
