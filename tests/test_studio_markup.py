from html.parser import HTMLParser
from pathlib import Path
import unittest


class StudioMarkupParser(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.ids = []
        self.iframe_ids = []
        self.script_sources = []
        self.iframe_count = 0
        self.unclosed_iframe = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        in_iframe = "iframe" in self.stack
        if "id" in attrs:
            self.ids.append(attrs["id"])
            if in_iframe:
                self.iframe_ids.append(attrs["id"])
        if tag == "iframe":
            self.iframe_count += 1
        if tag == "script" and attrs.get("src"):
            self.script_sources.append((attrs["src"], in_iframe))
        if tag not in self.VOID:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        if tag == "iframe" and tag not in self.stack:
            self.unclosed_iframe = True
            return
        if tag in self.stack:
            index = len(self.stack) - 1 - self.stack[::-1].index(tag)
            del self.stack[index:]


class StudioMarkupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.parser = StudioMarkupParser()
        cls.parser.feed(Path("studio/index.html").read_text(encoding="utf-8"))
        cls.parser.close()

    def test_cloud_account_controls_are_in_parent_document(self):
        self.assertIn("accountModal", self.parser.ids)
        self.assertIn("accountOpen", self.parser.ids)
        self.assertIn("installApp", self.parser.ids)
        self.assertIn("createAgentModal", self.parser.ids)
        self.assertIn("newAgentName", self.parser.ids)
        self.assertIn("newAgentInstructions", self.parser.ids)
        self.assertIn("createFileModal", self.parser.ids)
        self.assertIn("newFilePath", self.parser.ids)
        self.assertIn("agentNameInput", self.parser.ids)
        self.assertIn("agentInstructionsInput", self.parser.ids)
        self.assertIn("agentMemoryInput", self.parser.ids)
        for element_id in ("terminalPane", "terminalOutput", "browserPane", "browserImage",
                           "railwayConnect", "railwayProjectSelect", "railwayEnvironmentSelect",
                           "cloudKeySave", "removeCloudKey", "terminalStart", "terminalStop",
                           "cancelCloudTask", "browserGo", "browserApply", "browserScreenshot"):
            self.assertIn(element_id, self.parser.ids)
        self.assertNotIn("accountModal", self.parser.iframe_ids)
        self.assertNotIn("accountOpen", self.parser.iframe_ids)

    def test_preview_is_a_single_isolated_iframe(self):
        self.assertEqual(self.parser.iframe_count, 1)
        self.assertFalse(self.parser.unclosed_iframe)
        self.assertNotIn("accountModal", self.parser.iframe_ids)

    def test_cloud_auth_loads_after_application_code(self):
        sources = [src for src, _ in self.parser.script_sources]
        self.assertEqual(sources.count("./app.js"), 1)
        self.assertEqual(sources.count("./cloud-auth.js"), 1)
        self.assertEqual(sources.count("./runtime.js"), 1)
        self.assertLess(sources.index("./app.js"), sources.index("./cloud-auth.js"))
        self.assertLess(sources.index("./cloud-auth.js"), sources.index("./runtime.js"))
        self.assertFalse(next(in_iframe for src, in_iframe in self.parser.script_sources if src == "./cloud-auth.js"))

    def test_ids_are_unique(self):
        duplicates = sorted({value for value in self.parser.ids if self.parser.ids.count(value) > 1})
        self.assertEqual(duplicates, [])

    def test_installable_offline_web_app_metadata(self):
        html = Path("studio/index.html").read_text(encoding="utf-8")
        manifest = Path("studio/manifest.webmanifest").read_text(encoding="utf-8")
        worker = Path("studio/sw.js").read_text(encoding="utf-8")
        css = Path("studio/styles.css").read_text(encoding="utf-8")
        self.assertIn('rel="manifest"', html)
        self.assertIn('rel="apple-touch-icon"', html)
        self.assertIn('name="apple-mobile-web-app-capable" content="yes"', html)
        self.assertIn('name="apple-mobile-web-app-title" content="SkySource"', html)
        self.assertIn('"display":"standalone"', manifest)
        self.assertIn('"start_url":"./"', manifest)
        self.assertIn('./icons/icon-192.png', manifest)
        self.assertIn("self.skipWaiting()", worker)
        self.assertIn("self.clients.claim()", worker)
        self.assertIn("request.mode==='navigate'", worker)
        self.assertIn("SkySource is offline", worker)
        self.assertIn("env(safe-area-inset-top)", css)
        self.assertIn("env(safe-area-inset-bottom)", css)
        self.assertIn("max-height:calc(100dvh", css)
        self.assertIn("-webkit-overflow-scrolling:touch", css)


if __name__ == "__main__":
    unittest.main()
