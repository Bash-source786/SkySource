import asyncio
from pathlib import Path

import browser_runtime


class FakePage:
    async def screenshot(self, path, full_page=False):
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"test-image")


def test_browser_screenshot_is_saved_inside_owning_agent_workspace(tmp_path, monkeypatch):
    async def fake_page_for(project_id, data_dir):
        return FakePage()

    monkeypatch.setattr(browser_runtime, "page_for", fake_page_for)

    async def run():
        default = await browser_runtime.screenshot(
            "project123--default-project123", tmp_path
        )
        specialist = await browser_runtime.screenshot(
            "project123--agent456", tmp_path
        )
        return Path(default), Path(specialist)

    default, specialist = asyncio.run(run())

    assert default == (
        tmp_path / "workspaces" / "project123" / ".skysource" /
        "screenshots" / "latest.png"
    )
    assert specialist == (
        tmp_path / "agent-workspaces" / "project123" / "agent456" /
        ".skysource" / "screenshots" / "latest.png"
    )
    assert default.read_bytes() == b"test-image"
    assert specialist.read_bytes() == b"test-image"
