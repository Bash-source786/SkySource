import asyncio
import os
import secrets
from pathlib import Path

import httpx
from playwright.async_api import async_playwright


async def main():
    data_dir = Path("/tmp/skysource-arm64-smoke-data")
    data_dir.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    env.update({
        "DATA_DIR": str(data_dir),
        "SKYSOURCE_ACCESS_TOKEN": secrets.token_urlsafe(48),
        "SUPABASE_URL": "",
        "SUPABASE_PUBLISHABLE_KEY": "",
        "MODEL_BASE_URL": "http://127.0.0.1:9/v1",
    })
    server = await asyncio.create_subprocess_exec(
        "python", "-m", "uvicorn", "app:app",
        "--host", "127.0.0.1", "--port", "8765",
        env=env,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with httpx.AsyncClient(timeout=2) as client:
            for _ in range(60):
                try:
                    response = await client.get("http://127.0.0.1:8765/api/health")
                    if response.status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(0.5)
            else:
                raise RuntimeError("SkySource app did not start in the ARM64 image.")

        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            try:
                token = env["SKYSOURCE_ACCESS_TOKEN"]
                mobile = await browser.new_page(
                    viewport={"width": 393, "height": 852},
                    device_scale_factor=3,
                    is_mobile=True,
                    has_touch=True,
                )
                await mobile.add_init_script(f"sessionStorage.setItem('skysource_token', '{token}')")
                await mobile.goto("http://127.0.0.1:8765/", wait_until="domcontentloaded")
                await mobile.wait_for_selector("#mobileWorkspace option", state="attached", timeout=20000)
                await mobile.wait_for_function("document.querySelector('#browserPreview').naturalWidth > 0", timeout=30000)
                assert "SkySource" in await mobile.title()
                for selector in ("#voiceBtn", "#teamRun", "#uploadFile", "#settingsBtnMobile", "#mobileWorkspace", "#mobileNewProject", "#send"):
                    assert await mobile.locator(selector).is_visible(), f"Missing mobile control: {selector}"
                assert await mobile.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Mobile layout overflows horizontally"

                tablet = await browser.new_page(viewport={"width": 768, "height": 1024}, device_scale_factor=2, is_mobile=True, has_touch=True)
                await tablet.add_init_script(f"sessionStorage.setItem('skysource_token', '{token}')")
                await tablet.goto("http://127.0.0.1:8765/", wait_until="domcontentloaded")
                await tablet.wait_for_selector("#mobileWorkspace option", state="attached", timeout=20000)
                assert await tablet.locator("#mobileWorkspace").is_visible()
                assert await tablet.locator("#mobileNewProject").is_visible()
                assert await tablet.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Tablet layout overflows horizontally"

                desktop = await browser.new_page(viewport={"width": 1440, "height": 900})
                await desktop.add_init_script(f"sessionStorage.setItem('skysource_token', '{token}')")
                await desktop.goto("http://127.0.0.1:8765/", wait_until="domcontentloaded")
                await desktop.wait_for_selector("#agentSelect option", state="attached", timeout=20000)
                assert await desktop.locator("#welcome").is_visible()
                assert await desktop.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Desktop layout overflows horizontally"
            finally:
                await browser.close()
    finally:
        if server.returncode is None:
            server.terminate()
            await server.wait()


if __name__ == "__main__":
    asyncio.run(main())
